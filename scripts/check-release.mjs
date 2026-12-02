#!/usr/bin/env node
/**
 * Checks that the tree is a consistent lockstep release, and — after the
 * operator has published — that every package is on the registry.
 *
 *   node scripts/check-release.mjs                     lockstep only: what CI runs on every pull request
 *   node scripts/check-release.mjs 0.12.0              before publishing: is this tree the release of 0.12.0?
 *   node scripts/check-release.mjs 0.12.0 --published  after publishing: is every package there at 0.12.0,
 *                                                      published from the tag v0.12.0?
 *
 * The first two read files and nothing else. `--published` asks the npm
 * registry for each public package name, and is the gate for pushing the
 * tag: a tag must not announce a version that is not completely published.
 * It also compares each package's `gitHead` — the commit npm records at
 * publish time — with the local tag `v<version>`, so a release published
 * from another checkout is caught. 0.12.0 was: the version was there, and the
 * code was an unreleased branch's. And it looks at the dist-tag: `latest` for
 * a release, `next` for a prerelease, with `latest` left on a release.
 *
 * The registry may list a version only minutes after the publish, and not in
 * the order it was sent: at 0.13.0 the last of the twenty appeared about four
 * minutes after the first. So `--published` asks again every 30 seconds for
 * what is not there yet, for ten minutes; `--wait=<seconds>` changes that, and
 * `--wait=0` asks once.
 *
 * The release checklist is .claude/skills/release/SKILL.md.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const json = (path) => JSON.parse(read(path));

/** The dist-tag of prereleases. scripts/check-publish.mjs names it too. */
const PRERELEASE_TAG = "next";
const isPrerelease = (text) => /^\d+\.\d+\.\d+-/.test(text);

const args = process.argv.slice(2);
const published = args.includes("--published");
const version = args.find((arg) => !arg.startsWith("--")) ?? null;
if (version !== null && !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error(`not a version: ${version}`);
  process.exit(2);
}
if (published && version === null) {
  console.error("--published needs the version that was published");
  process.exit(2);
}
const waitSeconds = Number(args.find((arg) => arg.startsWith("--wait="))?.slice("--wait=".length) ?? 600);
if (!(waitSeconds >= 0)) {
  console.error("--wait takes a number of seconds");
  process.exit(2);
}

const problems = [];
const problem = (text) => problems.push(text);

// --- The packages on disk: `ls packages/` is the source of truth --------------
const packages = readdirSync(join(root, "packages"))
  .filter((dir) => existsSync(join(root, "packages", dir, "package.json")))
  .map((dir) => ({ dir: `packages/${dir}`, manifest: json(`packages/${dir}/package.json`) }));
const names = new Set(packages.map(({ manifest }) => manifest.name));

const versions = new Set(packages.map(({ manifest }) => manifest.version));
if (versions.size !== 1) {
  problem(`the packages do not share one version: ${[...versions].join(", ")}`);
}
const current = [...versions][0];
if (version !== null && current !== version) {
  problem(`the packages are at ${current}, not ${version}`);
}
const expected = version ?? current;

for (const { dir, manifest } of packages) {
  if (manifest.private) problem(`${dir} is private and would not be published`);
  if (!existsSync(join(root, dir, "README.md"))) problem(`${dir} has no README.md`);
}

// --- Every workspace that depends on a sibling names the release version -------
// Not only packages/*: a workspace elsewhere (an example) that is left on the
// previous range stops linking to the sibling and asks the registry for it.
const DEPENDENCY_FIELDS = ["dependencies", "peerDependencies", "devDependencies", "optionalDependencies"];

function workspaceDirs() {
  const dirs = [];
  for (const pattern of json("package.json").workspaces ?? []) {
    if (pattern.endsWith("/*")) {
      const base = pattern.slice(0, -2);
      for (const dir of readdirSync(join(root, base))) {
        if (existsSync(join(root, base, dir, "package.json"))) dirs.push(`${base}/${dir}`);
      }
    } else if (existsSync(join(root, pattern, "package.json"))) {
      dirs.push(pattern);
    }
  }
  return dirs;
}

for (const dir of workspaceDirs()) {
  const manifest = json(`${dir}/package.json`);
  for (const field of DEPENDENCY_FIELDS) {
    for (const [name, range] of Object.entries(manifest[field] ?? {})) {
      if (names.has(name) && range !== `^${expected}`) {
        problem(`${dir}: ${field}["${name}"] is "${range}", expected "^${expected}"`);
      }
    }
  }
}

// --- The lockfile agrees ---------------------------------------------------------
const lock = json("package-lock.json");
for (const { dir, manifest } of packages) {
  const entry = lock.packages?.[dir];
  if (!entry) {
    problem(`package-lock.json has no entry for ${dir}`);
    continue;
  }
  if (entry.version !== expected) problem(`package-lock.json: ${dir} is at ${entry.version}, expected ${expected}`);
  for (const field of DEPENDENCY_FIELDS) {
    for (const [name, range] of Object.entries(entry[field] ?? {})) {
      if (names.has(name) && range !== manifest[field]?.[name]) {
        problem(`package-lock.json: ${dir} ${field}["${name}"] is "${range}", the manifest says "${manifest[field]?.[name]}"`);
      }
    }
  }
}
for (const [path, entry] of Object.entries(lock.packages ?? {})) {
  // A workspace that was removed from disk can linger in the lockfile.
  if (entry.extraneous) problem(`package-lock.json: ${path} is marked extraneous`);
  if (path.startsWith("packages/") && !path.includes("node_modules") && !packages.some(({ dir }) => dir === path)) {
    problem(`package-lock.json: ${path} has no counterpart on disk`);
  }
}

// --- RELEASE_NOTES.md ---------------------------------------------------------------
const notes = read("RELEASE_NOTES.md").replace(/\r\n/g, "\n");
const headings = [...notes.matchAll(/^# (.+)$/gm)].map((match) => match[1].trim());
const top = headings[0];

function tableOf(release) {
  const start = notes.indexOf(`\n# v${release}\n`) < 0 && notes.startsWith(`# v${release}\n`) ? 0 : notes.indexOf(`\n# v${release}\n`);
  if (start < 0) return null;
  const next = notes.indexOf("\n# ", start + 1);
  const section = notes.slice(start, next < 0 ? undefined : next);
  const rows = [...section.matchAll(/^\| `(@wc-bindable\/[^`]+)` \| ([^|]+) \|$/gm)];
  return new Map(rows.map((row) => [row[1], row[2].trim()]));
}

if (version !== null) {
  // A release: the notes open with it, and nothing is left under "Unreleased".
  if (top !== `v${version}`) problem(`RELEASE_NOTES.md opens with "# ${top}", expected "# v${version}"`);
  if (headings.includes("Unreleased")) problem('RELEASE_NOTES.md still has an "# Unreleased" section');
} else if (top !== "Unreleased" && top !== `v${current}`) {
  problem(`RELEASE_NOTES.md opens with "# ${top}", expected "# Unreleased" or "# v${current}"`);
}
if (top === `v${expected}`) {
  const table = tableOf(expected);
  if (table === null || table.size === 0) {
    problem(`RELEASE_NOTES.md: the v${expected} section has no package table`);
  } else {
    for (const name of names) {
      if (!table.has(name)) problem(`RELEASE_NOTES.md: the v${expected} table does not list ${name}`);
      else if (table.get(name) !== expected) problem(`RELEASE_NOTES.md: the v${expected} table has ${name} at ${table.get(name)}`);
    }
    for (const name of table.keys()) {
      if (!names.has(name)) problem(`RELEASE_NOTES.md: the v${expected} table lists ${name}, which is not on disk`);
    }
  }
}

// --- SPEC-CHANGELOG.md ----------------------------------------------------------------
// Entries collect under "## Unreleased" between releases. A release names them.
const changelog = read("SPEC-CHANGELOG.md").replace(/\r\n/g, "\n");
const changelogHeadings = [...changelog.matchAll(/^## (.+)$/gm)].map((match) => match[1].trim());
if (version !== null && changelogHeadings.includes("Unreleased")) {
  problem(`SPEC-CHANGELOG.md still has an "## Unreleased" section: rename it to "## ${version}"`);
}

// --- The registry, after the operator has published -----------------------------------
const distTag = version !== null && isPrerelease(version) ? PRERELEASE_TAG : "latest";

/** What the registry holds for one package at the version, or why it did not say. */
function ask(name) {
  // --prefer-online: a packument npm cached before the publish says the version does not exist.
  const result = spawnSync("npm", ["view", `${name}@${version}`, "version", "gitHead", "dist-tags", "--json", "--prefer-online"], {
    cwd: root,
    encoding: "utf8",
    // npm is a .cmd on Windows; the arguments are package names from disk and the checked version.
    shell: true,
  });
  let found = null;
  try {
    found = JSON.parse(result.stdout || "null");
  } catch {
    found = null;
  }
  if (result.status === 0 && found?.version === version) {
    return { gitHead: found.gitHead ?? null, tags: found["dist-tags"] ?? {} };
  }
  // A version that is not there is E404 (or, from some npm versions, no output at all). Anything else is a question
  // that was not answered: no network, a registry error.
  const code = found?.error?.code ?? /npm error code (\S+)/.exec(result.stderr ?? "")?.[1];
  return { absent: code === undefined || code === "E404" ? "is not on the registry" : `could not be checked (npm: ${code})` };
}

if (published && problems.length === 0) {
  const tagged = spawnSync("git", ["rev-parse", "-q", "--verify", `refs/tags/v${version}^{commit}`], { cwd: root, encoding: "utf8" });
  const tagCommit = tagged.status === 0 ? tagged.stdout.trim() : null;
  if (tagCommit === null) {
    problem(`there is no local tag v${version} to compare the published gitHead with`);
  }
  const deadline = Date.now() + waitSeconds * 1000;
  let open = [...names].sort();
  for (;;) {
    // What time can still mend: a package or a dist-tag the registry does not list yet.
    const pending = new Map();
    for (const name of open) {
      const { absent, gitHead, tags } = ask(name);
      if (absent) {
        pending.set(name, `${name}@${version} ${absent}`);
      } else if (tagCommit !== null && gitHead !== tagCommit) {
        problem(
          `${name}@${version} was published from ${gitHead ? String(gitHead).slice(0, 7) : "no git commit"}, not from the tag v${version} (${tagCommit.slice(0, 7)})`,
        );
      } else if (isPrerelease(tags.latest ?? "")) {
        problem(`${name}: the dist-tag "latest" is the prerelease ${tags.latest}, which every plain install now gets`);
      } else if (tags[distTag] !== version) {
        pending.set(name, `${name}: the dist-tag "${distTag}" is ${tags[distTag] ?? "not set"}, not ${version}`);
      }
    }
    open = [...pending.keys()];
    const left = deadline - Date.now();
    if (open.length === 0 || problems.length > 0 || left <= 0) {
      for (const text of pending.values()) problem(text);
      break;
    }
    console.log(`${open.length} of ${names.size} not listed yet (${open.map((name) => name.split("/")[1]).join(", ")}); asking again for up to ${Math.ceil(left / 60_000)} min.`);
    await new Promise((resolve) => setTimeout(resolve, Math.min(30_000, left)));
  }
}

if (problems.length > 0) {
  console.error(`${problems.length} problem(s):\n${problems.map((text) => `  ${text}`).join("\n")}`);
  process.exit(1);
}

if (published) {
  console.log(`${names.size} packages are on the registry at ${version}, published from the tag v${version}, and the dist-tag "${distTag}" names it. The tag can be pushed.`);
} else if (version !== null) {
  console.log(`The tree is a consistent release of ${version}: ${names.size} packages, the lockfile and RELEASE_NOTES.md agree.`);
} else {
  console.log(`Lockstep holds: ${names.size} packages at ${current}; RELEASE_NOTES.md opens with "# ${top}".`);
}
