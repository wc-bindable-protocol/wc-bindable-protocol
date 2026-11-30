#!/usr/bin/env node
/**
 * The last step of the root `npm run build`: records which commit `dist/`
 * was built from, and whether the working tree had changes then.
 *
 * scripts/check-publish.mjs, which every package runs before it is
 * published, compares the record with the checkout. `.build-stamp.json` is
 * ignored by git.
 */
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const git = (...args) => {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  return result.status === 0 ? (result.stdout ?? "").trim() : null;
};

const head = git("rev-parse", "HEAD");
const status = git("status", "--porcelain");
writeFileSync(
  join(root, ".build-stamp.json"),
  `${JSON.stringify({ head, clean: status === "", builtAt: new Date().toISOString() }, null, 2)}\n`,
);
