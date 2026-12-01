#!/usr/bin/env node
/**
 * Type-checks the tests of every package.
 *
 *   node scripts/typecheck-tests.mjs              every package that has a tsconfig.test.json
 *   node scripts/typecheck-tests.mjs remote vue   only these
 *
 * vitest strips types and runs: a test file that does not type-check still
 * passes, and a test that asserts on a type asserts nothing. This script is
 * what gives both a meaning. Each package's `tsconfig.test.json` extends the
 * package's own configuration and adds its `tests/` directory; the type
 * tests (`tests/types.test.ts`) are checked with everything else.
 *
 * It reads the TypeScript sources, so it needs no build.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const only = process.argv.slice(2);
const tsc = join(root, "node_modules/typescript/bin/tsc");

const packages = readdirSync(join(root, "packages"))
  .filter((dir) => existsSync(join(root, "packages", dir, "tsconfig.test.json")))
  .filter((dir) => only.length === 0 || only.includes(dir))
  .sort();
if (packages.length === 0) {
  console.error("no package with a tsconfig.test.json matches");
  process.exit(2);
}

let failed = 0;
for (const dir of packages) {
  const result = spawnSync(process.execPath, [tsc, "-p", join("packages", dir, "tsconfig.test.json"), "--pretty", "false"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  const errors = output.split("\n").filter((line) => /error TS\d+/.test(line));
  if (result.status === 0) {
    console.log(`✓ ${dir}`);
    continue;
  }
  failed += 1;
  console.error(`✗ ${dir}: ${errors.length} error(s)`);
  for (const line of errors.slice(0, 40)) console.error(`    ${line}`);
  if (errors.length > 40) console.error(`    … and ${errors.length - 40} more`);
  if (errors.length === 0) console.error(output);
}

if (failed > 0) {
  console.error(`\nThe tests of ${failed} package(s) do not type-check.`);
  process.exit(1);
}
console.log(`The tests of ${packages.length} packages type-check.`);
