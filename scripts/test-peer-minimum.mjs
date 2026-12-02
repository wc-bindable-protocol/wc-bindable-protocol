#!/usr/bin/env node
/**
 * The adapters against the ends of the range of their framework: the lowest
 * version they support, and a major version that is newer than the lockfile's.
 *
 *   node scripts/test-peer-minimum.mjs             every adapter in peer-minimums.json, at its lowest version
 *   node scripts/test-peer-minimum.mjs --newer     the adapters with a `newer` major, at that one
 *   node scripts/test-peer-minimum.mjs react vue   only these
 *   node scripts/test-peer-minimum.mjs --check     install nothing: compare the peer ranges and the README with the matrix
 *   node scripts/test-peer-minimum.mjs --check-registry   install nothing: is a major out that nothing here tests?
 *   node scripts/test-peer-minimum.mjs --write-readme   rewrite the README's table of supported frameworks
 *
 * A peer range such as `react >=18.0.0` is a claim about every version from
 * 18.0.0 on. The lockfile installs one version, so the ordinary test run
 * checks one point of the range. This script checks the ends: for each adapter
 * it installs the versions `peer-minimums.json` names, makes sure that is what
 * got installed, and runs the adapter's unit tests.
 *
 * The upper end moves without anything changing here. When a framework
 * releases a major, the range admits it on the same day, and it is what
 * `npm install <framework>` installs: `@wc-bindable/solid` stopped a Solid 2
 * application for two weeks before anyone looked. The release checklist
 * therefore runs `--check-registry`, which asks npm for the latest version of
 * each framework and fails for a major that is neither in the lockfile nor
 * under `newer`. Below 1.0 a minor counts as a major.
 *
 * `--check` is the cheap half, run on every pull request: every package with
 * a framework peer is in the matrix, and its range starts exactly at the
 * matrix's minimum. So the range cannot be widened without the test following.
 * A `newer` entry has to be a newer major than the lockfile's, and the browser
 * suite it names has to pin the same version. It also compares the table of
 * supported frameworks in README.md with the matrix and with the versions in
 * the lockfile: a dependency update that moves one changes the table with it.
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
const checkRegistry = args.includes("--check-registry");
const writeReadme = args.includes("--write-readme");
const newer = args.includes("--newer");
const only = args.filter((arg) => !arg.startsWith("--"));

const matrix = json("peer-minimums.json");
delete matrix["//"];
const lock = json("package-lock.json");
const locked = (peer) => lock.packages?.[`node_modules/${peer}`]?.version ?? null;

/** What a range treats as one compatible line: the major, and below 1.0 the minor with it. */
const line = (version) => {
  const [major, minor] = version.split(".").map(Number);
  return major === 0 ? [0, minor] : [major, 0];
};
const isNewerLine = (a, b) => {
  const [x, y] = [line(a), line(b)];
  return x[0] !== y[0] ? x[0] > y[0] : x[1] > y[1];
};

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
  if (entry.newer) {
    const { version, install, suite } = entry.newer;
    const current = locked(entry.peer);
    if (current !== null && !isNewerLine(version, current)) {
      problems.push(`peer-minimums.json: ${dir} has ${entry.peer} ${version} under "newer", and the lockfile has ${current}: the entry is no longer needed`);
    }
    if (!install.includes(`${entry.peer}@${version}`)) {
      problems.push(`peer-minimums.json: ${dir} does not install ${entry.peer}@${version} under "newer"`);
    }
    // A suite with a manifest of its own pins the framework there. The Angular suite reads the version from this file.
    if (!suite || !existsSync(join(root, suite))) {
      problems.push(`peer-minimums.json: ${dir} names no browser suite under "newer"`);
    } else if (existsSync(join(root, suite, "package.json"))) {
      const pinned = json(`${suite}/package.json`).dependencies?.[entry.peer];
      if (pinned !== version) problems.push(`${suite}/package.json has ${entry.peer} at ${pinned}, and peer-minimums.json has ${version} under "newer"`);
    }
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
const newestTested = (dir) => matrix[dir].newer?.version ?? locked(matrix[dir].peer);
const table = [
  "| Package | Framework | Lowest supported | Newest tested |",
  "|---|---|---|---|",
  ...Object.keys(matrix).sort().map((dir) => {
    const { peer, minimum } = matrix[dir];
    return `| \`@wc-bindable/${dir}\` | \`${peer}\` | ${minimum} | ${newestTested(dir) ?? "?"} |`;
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

const run = (command) => spawnSync(command, { cwd: root, shell: true, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

// --- The registry: is a major out that nothing here tests? ------------------------------
if (checkRegistry) {
  const latest = new Map();
  for (const peer of new Set(Object.values(matrix).map((entry) => entry.peer))) {
    // --prefer-online: a packument npm cached earlier does not know the newest version.
    const answer = run(`npm view ${peer} dist-tags.latest --json --prefer-online`);
    let version = null;
    try {
      version = JSON.parse(answer.stdout || "null");
    } catch {
      version = null;
    }
    if (answer.status !== 0 || typeof version !== "string") problems.push(`npm did not say what the latest ${peer} is`);
    else latest.set(peer, version);
  }
  for (const dir of Object.keys(matrix).sort()) {
    const { peer, minimum } = matrix[dir];
    const out = latest.get(peer);
    const tested = newestTested(dir);
    if (out && tested && isNewerLine(out, tested)) {
      problems.push(`${peer} ${out} is out, the range of @wc-bindable/${dir} (>=${minimum}) admits it, and the newest version tested is ${tested}`);
    }
  }
  if (problems.length > 0) {
    console.error(`${problems.length} problem(s):\n${problems.map((text) => `  ${text}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`Every major that is out is tested: ${[...latest].map(([peer, version]) => `${peer} ${version}`).join(", ")}.`);
  process.exit(0);
}

// --- Install one end of each range and run the adapter's tests ---------------------------
const end = newer ? "a newer major" : "the lowest version";
const installedVersion = (name) => {
  const path = join(root, "node_modules", name, "package.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")).version : null;
};

const selected = Object.keys(matrix)
  .filter((dir) => only.length === 0 || only.includes(dir))
  .filter((dir) => !newer || matrix[dir].newer);
if (selected.length === 0) {
  console.error("no adapter in peer-minimums.json matches");
  process.exit(2);
}

const failed = [];
try {
  for (const dir of selected) {
    const { install } = newer ? matrix[dir].newer : matrix[dir];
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
  console.error(`\n${failed.length} adapter(s) fail at ${end} of their framework: ${failed.join(", ")}`);
  process.exit(1);
}
console.log(`${selected.length} adapters pass at ${end} of their framework.`);
