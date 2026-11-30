#!/usr/bin/env node
/**
 * The adapters against the lowest version of their framework that they support.
 *
 *   node scripts/test-peer-minimum.mjs             every adapter in peer-minimums.json
 *   node scripts/test-peer-minimum.mjs react vue   only these
 *   node scripts/test-peer-minimum.mjs --check     install nothing: compare the peer ranges and the README with the matrix
 *   node scripts/test-peer-minimum.mjs --write-readme   rewrite the README's table of supported frameworks
 *
 * A peer range such as `react >=18.0.0` is a claim about every version from
 * 18.0.0 on. The lockfile installs one version, the newest at the time it was
 * written, so the ordinary test run checks the top of the range and nothing
 * else. This script checks the bottom: for each adapter it installs the
 * versions `peer-minimums.json` names, makes sure that is what got installed,
 * and runs the adapter's unit tests.
 *
 * `--check` is the cheap half, run on every pull request: every package with
 * a framework peer is in the matrix, and its range starts exactly at the
 * matrix's minimum. So the range cannot be widened without the test following.
 * It also compares the table of supported frameworks in README.md with the
 * matrix and with the versions in the lockfile, which are the newest ones
 * tested: a dependency update that moves one changes the table with it.
 *
 * It installs with `--no-save`, so the manifest and the lockfile are not
 * touched, and it puts the locked versions back when it is done. It still
 * rewrites `node_modules/` while it runs: do not run tests at the same time.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const json = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));
const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const writeReadme = args.includes("--write-readme");
const only = args.filter((arg) => !arg.startsWith("--"));

const matrix = json("peer-minimums.json");
delete matrix["//"];

// --- The peer ranges agree with the matrix ------------------------------------
const problems = [];
const packages = readdirSync(join(root, "packages")).filter((dir) => existsSync(join(root, "packages", dir, "package.json")));
for (const dir of packages) {
  const manifest = json(`packages/${dir}/package.json`);
  const peers = Object.entries(manifest.peerDependencies ?? {}).filter(([name]) => !name.startsWith("@wc-bindable/"));
  const entry = matrix[dir];
  if (peers.length === 0) {
    if (entry) problems.push(`peer-minimums.json lists ${dir}, which has no framework peer`);
    continue;
  }
  if (!entry) {
    problems.push(`packages/${dir} has a framework peer and no entry in peer-minimums.json`);
    continue;
  }
  const range = manifest.peerDependencies[entry.peer];
  if (range !== `>=${entry.minimum}`) {
    problems.push(`packages/${dir}: peerDependencies["${entry.peer}"] is "${range}", and the tested minimum is ${entry.minimum}: expected ">=${entry.minimum}"`);
  }
  if (!entry.install.includes(`${entry.peer}@${entry.minimum}`)) {
    problems.push(`peer-minimums.json: ${dir} does not install ${entry.peer}@${entry.minimum}`);
  }
  for (const [name, peerRange] of peers) {
    // A peer that is pinned to one version (the experimental Qwik 2 entry point) has no range to test.
    if (name !== entry.peer && /^[<>=^~]/.test(peerRange)) {
      problems.push(`packages/${dir}: peer "${name}" has a range and is not covered by peer-minimums.json`);
    }
  }
}
for (const dir of Object.keys(matrix)) {
  if (!packages.includes(dir)) problems.push(`peer-minimums.json lists ${dir}, which is not a package`);
}
// --- The README's table of supported frameworks ---------------------------------
const TABLE_START = "<!-- supported-frameworks:start -->";
const TABLE_END = "<!-- supported-frameworks:end -->";
const lock = json("package-lock.json");
const table = [
  "| Package | Framework | Lowest supported | Newest tested |",
  "|---|---|---|---|",
  ...Object.keys(matrix).sort().map((dir) => {
    const { peer, minimum } = matrix[dir];
    const locked = lock.packages?.[`node_modules/${peer}`]?.version ?? "?";
    return `| \`@wc-bindable/${dir}\` | \`${peer}\` | ${minimum} | ${locked} |`;
  }),
].join("\n");
{
  const readmePath = join(root, "README.md");
  const readme = readFileSync(readmePath, "utf8").replace(/\r\n/g, "\n");
  const start = readme.indexOf(TABLE_START);
  const end = readme.indexOf(TABLE_END);
  if (start < 0 || end < start) {
    problems.push("README.md has no table of supported frameworks between the supported-frameworks markers");
  } else if (writeReadme) {
    writeFileSync(readmePath, `${readme.slice(0, start + TABLE_START.length)}\n${table}\n${readme.slice(end)}`);
    console.log("README.md: the table of supported frameworks is written.");
  } else if (readme.slice(start + TABLE_START.length, end).trim() !== table) {
    problems.push("README.md: the table of supported frameworks differs from peer-minimums.json and the lockfile. Run `node scripts/test-peer-minimum.mjs --write-readme`.");
  }
}

if (problems.length > 0) {
  console.error(`${problems.length} problem(s):\n${problems.map((text) => `  ${text}`).join("\n")}`);
  process.exit(1);
}
if (checkOnly || writeReadme) {
  console.log(`The peer ranges of ${Object.keys(matrix).length} packages start at the tested minimum, and README.md says so.`);
  process.exit(0);
}

// --- Install each minimum and run the adapter's tests ---------------------------------
const run = (command) => spawnSync(command, { cwd: root, shell: true, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const installedVersion = (name) => {
  const path = join(root, "node_modules", name, "package.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")).version : null;
};

const selected = Object.keys(matrix).filter((dir) => only.length === 0 || only.includes(dir));
if (selected.length === 0) {
  console.error("no adapter in peer-minimums.json matches");
  process.exit(2);
}

const failed = [];
try {
  for (const dir of selected) {
    const { install } = matrix[dir];
    const installation = run(`npm install --no-save --no-audit --no-fund --legacy-peer-deps ${install.join(" ")}`);
    if (installation.status !== 0) {
      failed.push(dir);
      console.error(`✗ ${dir}: installing ${install.join(" ")} failed\n${installation.stderr}`);
      continue;
    }
    const wrong = install
      .map((spec) => {
        const at = spec.lastIndexOf("@");
        return [spec.slice(0, at), spec.slice(at + 1)];
      })
      .filter(([name, version]) => installedVersion(name) !== version)
      .map(([name, version]) => `${name} is ${installedVersion(name)}, not ${version}`);
    if (wrong.length > 0) {
      failed.push(dir);
      console.error(`✗ ${dir}: ${wrong.join("; ")}`);
      continue;
    }
    const tests = run(`npx vitest run packages/${dir}`);
    const output = `${tests.stdout}${tests.stderr}`.replace(/\u001b\[[0-9;]*m/g, "");
    const summary = /Tests\s+(.*)/.exec(output)?.[1]?.trim() ?? "no summary";
    if (tests.status === 0) {
      console.log(`✓ ${dir} with ${install.join(" ")}: ${summary}`);
    } else {
      failed.push(dir);
      console.error(`✗ ${dir} with ${install.join(" ")}: ${summary}`);
      console.error(output.split("\n").filter((line) => /FAIL|Error|×/.test(line)).slice(0, 12).map((line) => `    ${line.trim()}`).join("\n"));
    }
  }
} finally {
  // Put the locked versions back. `--no-save` left the lockfile alone, so a plain install restores them.
  const restore = run("npm install --no-audit --no-fund --legacy-peer-deps");
  if (restore.status !== 0) console.error(`Restoring the locked versions failed. Run \`npm ci --legacy-peer-deps\`.\n${restore.stderr}`);
}

if (failed.length > 0) {
  console.error(`\n${failed.length} adapter(s) fail at the lowest version of their framework: ${failed.join(", ")}`);
  process.exit(1);
}
console.log(`${selected.length} adapters pass at the lowest version of their framework.`);
