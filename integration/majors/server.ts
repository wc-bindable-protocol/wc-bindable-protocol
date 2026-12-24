/**
 * Installs and serves the pages of this suite: adapters of this repository
 * with a major version of their framework that is newer than the lockfile's.
 *
 * This directory is a package of its own, outside the workspaces, with a
 * lockfile of its own. The workspace cannot hold these versions next to its
 * own: the examples and the unit tests are built for the older major, and the
 * compilers of the newer ones need a newer Vite.
 *
 * The adapters are installed the way a user's are: `npm pack` of the built
 * packages, and `npm install` of the tarballs next to the frameworks, without
 * `--legacy-peer-deps`. An adapter whose peer range does not admit the newer
 * major fails here.
 *
 * The development server runs as a process of its own, in this directory.
 * Marko looks for its compiler from the working directory, and would find the
 * older one in the repository's `node_modules`. And it is the development
 * server, not a build, because a framework's development build is the one that
 * refuses things: Solid 2 stopped an application that used the adapter of
 * 0.13.0 in development, and not in production.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

export const suiteDir = import.meta.dirname;
const repoRoot = path.resolve(suiteDir, "../..");

/** The packages under test, and what they depend on. */
const PACKAGES = ["core", "marko", "mobx", "preact", "solid"];

export interface IntegrationServer {
  port: number;
  close: () => Promise<void>;
}

/** This suite is started by npm, which hands its own settings down. The installs below are another project's. */
function cleanEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^npm_/i.test(name)));
}

function run(command: string, cwd: string): void {
  const result = spawnSync(command, {
    cwd,
    // npm is a .cmd file on Windows.
    shell: true,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: cleanEnv(),
  });
  if (result.status !== 0) {
    throw new Error(`\`${command}\` failed in ${cwd}:\n${result.stdout ?? ""}${result.stderr ?? ""}`);
  }
}

function install(): void {
  for (const name of PACKAGES) {
    const built = path.join(repoRoot, "packages", name, "dist/index.js");
    if (!fs.existsSync(built)) {
      throw new Error(
        `The suite needs ${built}, which is missing.\n` +
        "Run `npm install --legacy-peer-deps` and `npm run build` from the repository root first.",
      );
    }
  }
  // The frameworks, at the versions of the lockfile. Skipped when they are there already.
  const installedLock = path.join(suiteDir, "node_modules/.package-lock.json");
  const lock = path.join(suiteDir, "package-lock.json");
  if (!fs.existsSync(installedLock) || fs.statSync(installedLock).mtimeMs < fs.statSync(lock).mtimeMs) {
    run("npm ci --no-audit --no-fund", suiteDir);
  }
  // The adapters, as they would be published from this tree.
  fs.rmSync(path.join(suiteDir, "node_modules/@wc-bindable"), { recursive: true, force: true });
  const tarballs = fs.mkdtempSync(path.join(os.tmpdir(), "wc-bindable-majors-"));
  try {
    for (const name of PACKAGES) {
      run(`npm pack --pack-destination "${tarballs}"`, path.join(repoRoot, "packages", name));
    }
    const files = fs.readdirSync(tarballs).map((file) => `"${path.join(tarballs, file)}"`);
    // `--no-save` leaves package.json and the lockfile as they are. The lockfile
    // has to be read: with `--no-package-lock`, npm moves what the frameworks
    // depend on to the newest release their ranges admit.
    run(`npm install --no-save --no-audit --no-fund ${files.join(" ")}`, suiteDir);
  } finally {
    fs.rmSync(tarballs, { recursive: true, force: true });
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => resolve((address as net.AddressInfo).port));
    });
  });
}

export async function startServer(): Promise<IntegrationServer> {
  install();
  const port = await freePort();
  const child: ChildProcess = spawn(
    process.execPath,
    ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    { cwd: suiteDir, env: cleanEnv(), stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  child.stdout?.on("data", (chunk) => { output += String(chunk); });
  child.stderr?.on("data", (chunk) => { output += String(chunk); });
  const close = () => new Promise<void>((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once("exit", () => resolve());
    child.kill();
  });

  const deadline = Date.now() + 60_000;
  for (;;) {
    if (child.exitCode !== null || Date.now() > deadline) {
      await close();
      throw new Error(`The Vite development server did not start:\n${output}`);
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/preact/`);
      if (response.ok) return { port, close };
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** The version of a package that is installed in this directory. */
export function installedVersion(name: string): string {
  const manifest = JSON.parse(fs.readFileSync(path.join(suiteDir, "node_modules", name, "package.json"), "utf8"));
  return (manifest as { version: string }).version;
}
