#!/usr/bin/env node
/**
 * Run by every package's `prepublishOnly`. It refuses to publish unless the
 * checkout is exactly the release:
 *
 *   1. HEAD is the commit that the tag `v<version>` points to, where <version>
 *      is the version in the package's own package.json;
 *   2. the working tree is clean: no change to a tracked file, and no
 *      untracked file outside .gitignore;
 *   3. the last root `npm run build` ran at that same commit, on a clean tree
 *      (`.build-stamp.json`, which scripts/stamp-build.mjs writes at the end
 *      of the root build).
 *
 * What a package publishes is `dist/`, which is not in the repository, and
 * the package.json and README on disk. `npm publish` takes whatever is
 * there. 0.12.0 went out that way from a checkout that was on an unreleased
 * branch, with `dist/` built from yet another one.
 *
 * Running `npm publish --ignore-scripts` skips this check. Do not.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const git = (...args) => {
  const result = spawnSync("git", args, { encoding: "utf8" });
  // trimEnd, not trim: a porcelain status line starts with a meaningful space.
  return { ok: result.status === 0, out: (result.stdout ?? "").trimEnd() };
};

const manifest = JSON.parse(readFileSync("package.json", "utf8"));
const tag = `v${manifest.version}`;
const problems = [];

const top = git("rev-parse", "--show-toplevel");
if (!top.ok) {
  console.error(`${manifest.name}: not in a git checkout. A release is published from a checkout of its tag.`);
  process.exit(1);
}
const root = top.out;
const head = git("rev-parse", "HEAD").out;
const tagged = git("rev-parse", "-q", "--verify", `refs/tags/${tag}^{commit}`);

if (!tagged.ok) {
  problems.push(`there is no tag ${tag} in this checkout. Tag the release commit first (the release checklist, step 6).`);
} else if (tagged.out !== head) {
  problems.push(`HEAD is ${head.slice(0, 7)}, and ${tag} is ${tagged.out.slice(0, 7)}. Check out the tag: git checkout ${tag}`);
}

const status = git("status", "--porcelain");
if (status.out !== "") {
  const lines = status.out.split("\n");
  problems.push(
    `the working tree is not clean:\n${lines.slice(0, 10).map((line) => `      ${line}`).join("\n")}${lines.length > 10 ? `\n      … and ${lines.length - 10} more` : ""}`,
  );
}

const stampPath = join(root, ".build-stamp.json");
if (!existsSync(stampPath)) {
  problems.push("there is no record of a root build. Run `npm run build` at the repository root.");
} else {
  const stamp = JSON.parse(readFileSync(stampPath, "utf8"));
  if (stamp.head !== head) {
    problems.push(
      `dist/ was last built at ${String(stamp.head).slice(0, 7)}, not at HEAD (${head.slice(0, 7)}). Run \`npm run build\` at the repository root.`,
    );
  } else if (stamp.clean !== true) {
    problems.push("dist/ was built from a working tree with changes. Run `npm run build` at the repository root on the clean tree.");
  }
}

if (problems.length > 0) {
  console.error(`${manifest.name}@${manifest.version} is not published:\n${problems.map((text) => `  - ${text}`).join("\n")}`);
  process.exit(1);
}
console.log(`${manifest.name}@${manifest.version}: the checkout is ${tag}, clean, and built at that commit.`);
