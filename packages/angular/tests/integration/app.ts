/**
 * Builds a real Angular application that uses `@wc-bindable/angular`, for one
 * Angular version, and returns the directory to serve.
 *
 * Why an application and not a page with an import map, as the other
 * integration suites use: a directive only exists for Angular once the
 * Angular compiler has seen it. An application's build reads the directive's
 * metadata from the package's `.d.ts` and links its partial declaration, and
 * dependency injection and the template only run in the result. None of
 * that happens when a test constructs the directive by hand, which is all the
 * unit suite does.
 *
 * The application is built the way a user's is:
 *
 *   1. `npm pack` of `@wc-bindable/core` and `@wc-bindable/angular` — the
 *      files a registry install would deliver, built `dist/` included;
 *   2. `npm install` of those tarballs next to the requested Angular and its
 *      command-line tools, in a temporary directory outside the repository,
 *      so that the versions are the ones asked for and not the workspace's;
 *   3. `ng build`.
 *
 * It needs the network (step 2) and takes about a minute per version.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface AngularTarget {
  /** Exact version of `@angular/core` and the packages released with it. */
  angular: string;
  /** A TypeScript version that this Angular's compiler accepts. */
  typescript: string;
  /** The Node versions that this Angular's command-line tools accept, if they need a newer one than the packages do. */
  node?: string;
}

const repoRoot = path.resolve(import.meta.dirname, "../../../../");

/**
 * The environment for the commands below. This suite is started by `npm run`
 * or `npx`, which hand their own configuration down as `npm_config_*`
 * variables. An `npm install` in another project must not inherit it: it is
 * that project's install, with that project's settings.
 */
function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (!/^npm_/i.test(name)) env[name] = value;
  }
  return { ...env, NG_CLI_ANALYTICS: "false", CI: "true" };
}

function run(command: string, cwd: string): string {
  const result = spawnSync(command, {
    cwd,
    // npm and npx are .cmd files on Windows.
    shell: true,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: cleanEnv(),
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (result.status !== 0) {
    throw new Error(`\`${command}\` failed in ${cwd}:\n${output}`);
  }
  return output;
}

/** `npm pack` one workspace into `destination` and return the tarball's path. */
function pack(workspace: string, destination: string): string {
  const dir = path.join(repoRoot, "packages", workspace);
  if (!fs.existsSync(path.join(dir, "dist/index.js"))) {
    throw new Error(
      `Integration suite needs ${path.join(dir, "dist/index.js")}, which is missing.\n` +
      `Run \`npm install --legacy-peer-deps\` and \`npm run build\` from the repository root first.`,
    );
  }
  const before = new Set(fs.readdirSync(destination));
  run(`npm pack --pack-destination "${destination}"`, dir);
  const created = fs.readdirSync(destination).filter((name) => !before.has(name) && name.endsWith(".tgz"));
  if (created.length !== 1) throw new Error(`npm pack of ${workspace} produced ${created.length} tarballs`);
  return path.join(destination, created[0]);
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** The usage example of the package README, with ids the spec can find. */
const APP_COMPONENT = `import { Component, CUSTOM_ELEMENTS_SCHEMA } from "@angular/core";
import { WcBindableDirective } from "@wc-bindable/angular";

@Component({
  selector: "app-root",
  standalone: true,
  imports: [WcBindableDirective],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: \`
    <my-late id="target" wcBindable (wcBindableChange)="onUpdate($event)"></my-late>
    <span id="out">{{ value }}</span>
    <span id="updates">{{ updates }}</span>
  \`,
})
export class AppComponent {
  value = "";
  updates = 0;

  onUpdate(event: { name: string; value: unknown }) {
    this.updates += 1;
    if (event.name === "value") this.value = String(event.value);
  }
}
`;

const MAIN = `import { bootstrapApplication } from "@angular/platform-browser";
import { AppComponent } from "./app";

const ready = document.getElementById("ready")!;
bootstrapApplication(AppComponent)
  .then(() => { ready.textContent = "ready"; })
  .catch((error) => { ready.textContent = "failed: " + String(error); });
`;

// `my-late` is deliberately not defined when the page loads. The spec defines
// it afterwards, which is the whole scenario.
const INDEX = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>wc-bindable Angular integration fixture</title>
  <base href="/" />
</head>
<body>
  <app-root></app-root>
  <div id="ready">starting</div>
</body>
</html>
`;

export interface BuiltApp {
  /** The directory `ng build` wrote the browser bundle to. */
  browserDir: string;
  /** The `@angular/core` version that was installed. */
  installed: string;
  /** Removes the temporary directory. */
  remove: () => void;
}

export function buildApp(target: AngularTarget): BuiltApp {
  const major = Number(target.angular.split(".")[0]);
  // Zoneless change detection is the default from 21 and stable from 20;
  // older versions need zone.js.
  const zone = major < 20;
  // The application builder moved to its own package in 18.
  const builderPackage = major >= 18 ? "@angular/build" : "@angular-devkit/build-angular";

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `wc-bindable-angular-${target.angular}-`));
  const remove = () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  try {
    return writeAndBuild(dir, target, { zone, builderPackage, major }, remove);
  } catch (error) {
    // A failed install or build reports its output in the error; the
    // directory itself is several hundred megabytes and is not kept.
    remove();
    throw error;
  }
}

function writeAndBuild(
  dir: string,
  target: AngularTarget,
  { zone, builderPackage, major }: { zone: boolean; builderPackage: string; major: number },
  remove: () => void,
): BuiltApp {
  const tarballs = path.join(dir, "tarballs");
  fs.mkdirSync(tarballs);
  fs.mkdirSync(path.join(dir, "src"));
  const core = pack("core", tarballs);
  const adapter = pack("angular", tarballs);

  fs.writeFileSync(path.join(dir, "package.json"), json({
    name: "wc-bindable-angular-fixture",
    private: true,
    dependencies: {
      "@angular/common": target.angular,
      "@angular/compiler": target.angular,
      "@angular/core": target.angular,
      "@angular/platform-browser": target.angular,
      "@wc-bindable/core": `file:${core.replace(/\\/g, "/")}`,
      "@wc-bindable/angular": `file:${adapter.replace(/\\/g, "/")}`,
      rxjs: "^7.8.0",
      tslib: "^2.6.0",
      ...(zone ? { "zone.js": major < 18 ? "~0.14.2" : "~0.15.0" } : {}),
    },
    devDependencies: {
      "@angular/cli": `^${major}.0.0`,
      [builderPackage]: `^${major}.0.0`,
      "@angular/compiler-cli": target.angular,
      typescript: target.typescript,
    },
  }));
  fs.writeFileSync(path.join(dir, "angular.json"), json({
    version: 1,
    cli: { analytics: false },
    projects: {
      app: {
        projectType: "application",
        root: "",
        sourceRoot: "src",
        architect: {
          build: {
            builder: `${builderPackage}:application`,
            options: {
              outputPath: "dist",
              index: "src/index.html",
              browser: "src/main.ts",
              tsConfig: "tsconfig.json",
              polyfills: zone ? ["zone.js"] : [],
            },
          },
        },
      },
    },
  }));
  fs.writeFileSync(path.join(dir, "tsconfig.json"), json({
    compilerOptions: {
      target: "ES2022",
      module: "ES2022",
      moduleResolution: "bundler",
      strict: true,
      // Off on purpose: the package's own .d.ts is checked with the application.
      skipLibCheck: false,
      experimentalDecorators: true,
      lib: ["ES2022", "DOM"],
      types: [],
    },
    angularCompilerOptions: { strictTemplates: true },
    files: ["src/main.ts"],
  }));
  fs.writeFileSync(path.join(dir, "src/index.html"), INDEX);
  fs.writeFileSync(path.join(dir, "src/app.ts"), APP_COMPONENT);
  fs.writeFileSync(path.join(dir, "src/main.ts"), MAIN);

  // --legacy-peer-deps: the command-line tools of an older Angular declare
  // peer ranges that the exact versions pinned above can fall outside of.
  run("npm install --no-audit --no-fund --legacy-peer-deps", dir);
  run("npx ng build", dir);

  const browserDir = path.join(dir, "dist/browser");
  if (!fs.existsSync(path.join(browserDir, "index.html"))) {
    throw new Error(`ng build did not write ${browserDir}/index.html`);
  }
  const installed = (JSON.parse(fs.readFileSync(path.join(dir, "node_modules/@angular/core/package.json"), "utf8")) as { version: string }).version;
  return { browserDir, installed, remove };
}

/** The Angular and TypeScript versions the workspace itself is installed with. */
export function workspaceTarget(): AngularTarget {
  const version = (name: string) =>
    (JSON.parse(fs.readFileSync(path.join(repoRoot, "node_modules", name, "package.json"), "utf8")) as { version: string }).version;
  return { angular: version("@angular/core"), typescript: version("typescript") };
}

/** The major newer than the workspace's that `peer-minimums.json` names for Angular (`newer`), if it names one. */
export function newerTarget(): AngularTarget | null {
  const matrix = JSON.parse(fs.readFileSync(path.join(repoRoot, "peer-minimums.json"), "utf8")) as {
    angular: { newer?: { version: string; typescript: string; node: string } };
  };
  const { newer } = matrix.angular;
  return newer ? { angular: newer.version, typescript: newer.typescript, node: newer.node } : null;
}

/** Whether this Node is in `range`: `^a.b.c` and `>=a.b.c`, joined by `||`, which is how Angular's `engines.node` is written. */
export function nodeRuns(range: string): boolean {
  const [major, minor, patch] = process.versions.node.split(".").map(Number);
  return range.split("||").some((part) => {
    const match = /^(\^|>=)(\d+)\.(\d+)\.(\d+)$/.exec(part.trim());
    if (!match) throw new Error(`not a range this suite reads: "${part}"`);
    const [a, b, c] = match.slice(2).map(Number);
    const atLeast = major !== a ? major > a : minor !== b ? minor > b : patch >= c;
    return atLeast && (match[1] === ">=" || major === a);
  });
}
