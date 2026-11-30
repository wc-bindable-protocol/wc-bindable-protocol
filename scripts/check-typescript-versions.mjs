#!/usr/bin/env node
/**
 * Compiles a consumer of the published types under the lowest and the newest
 * TypeScript the packages support.
 *
 *   node scripts/check-typescript-versions.mjs            the versions below
 *   node scripts/check-typescript-versions.mjs 5.4.5      this one instead
 *
 * The repository builds with one TypeScript, the one in the lockfile, and
 * that compiler writes the `.d.ts` files callers compile against with theirs.
 * A newer compiler can emit a construct an older one cannot read. This script
 * installs each version into a temporary directory and compiles
 * integration/types/consumer.ts — which imports the built `.d.ts` of `core`,
 * `remote` and `composite` with `skipLibCheck` off — with it.
 *
 * Needs `npm run build` first, and the network.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The lowest TypeScript the packages support, and the newest one that has
 * been released. Raise the second when a new TypeScript comes out; raising
 * the first is a change to the support matrix in the README.
 */
const VERSIONS = ["5.0.4", "7.0.2"];

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const requested = process.argv.slice(2);
const versions = requested.length > 0 ? requested : VERSIONS;
const project = join(root, "integration/types/tsconfig.json");

for (const dir of ["core", "remote", "composite"]) {
  if (!existsSync(join(root, "packages", dir, "dist/index.d.ts"))) {
    console.error(`packages/${dir}/dist/index.d.ts is missing. Run \`npm run build\` from the repository root first.`);
    process.exit(2);
  }
}

/** An `npm install` in another directory must not inherit this run's npm configuration. */
function cleanEnv() {
  const env = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (!/^npm_/i.test(name)) env[name] = value;
  }
  return env;
}

let failed = 0;
for (const version of versions) {
  const dir = mkdtempSync(join(os.tmpdir(), `wc-bindable-typescript-${version}-`));
  try {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "typescript-probe", private: true }));
    const install = spawnSync(`npm install --no-audit --no-fund typescript@${version}`, {
      cwd: dir,
      shell: true,
      encoding: "utf8",
      env: cleanEnv(),
    });
    if (install.status !== 0) {
      failed += 1;
      console.error(`✗ TypeScript ${version}: could not be installed\n${install.stderr}`);
      continue;
    }
    const tsc = join(dir, "node_modules/typescript/bin/tsc");
    const result = spawnSync(process.execPath, [tsc, "-p", project, "--pretty", "false"], { cwd: root, encoding: "utf8" });
    const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
    if (result.status === 0) {
      console.log(`✓ TypeScript ${version}`);
    } else {
      failed += 1;
      const errors = output.split("\n").filter((line) => /error TS\d+/.test(line));
      console.error(`✗ TypeScript ${version}: ${errors.length} error(s)`);
      for (const line of (errors.length > 0 ? errors : output.split("\n")).slice(0, 20)) console.error(`    ${line}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

if (failed > 0) {
  console.error(`\nThe published types do not compile under ${failed} of ${versions.length} TypeScript version(s).`);
  process.exit(1);
}
console.log(`The published types compile under TypeScript ${versions.join(" and ")}.`);
