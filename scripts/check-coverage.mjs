#!/usr/bin/env node
/**
 * Coverage of every package's source, against a floor per package.
 *
 *   node scripts/check-coverage.mjs            run the unit tests with coverage and compare with coverage-thresholds.json
 *   node scripts/check-coverage.mjs --update   raise the floors to the current figures
 *   node scripts/check-coverage.mjs --report   only print the current figures
 *
 * Coverage is high, and nothing kept it there: it could erode without anyone
 * deciding that it should. coverage-thresholds.json holds, for each package,
 * the lowest figure that is accepted for lines, branches, functions and
 * statements. A run below a floor fails. Raising a floor is `--update` after
 * adding tests; lowering one is an edit to that file, which shows in review.
 * `--update` never lowers a floor, so a run that happens to measure less
 * cannot lower one without anyone noticing.
 *
 * `--update` sets each floor half a point below the figure it measured,
 * where that is higher than the floor already there.
 * The generated-sequence tests draw a new seed on every run and reach
 * slightly different branches each time, so the same tree does not always
 * give the same figure: `@wc-bindable/remote` moves by about a tenth of a
 * point. A floor at the measured figure would fail at random.
 *
 * The figures are per package and not per file: a package is what is
 * published, and a file split must not change the result.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const thresholdsPath = join(root, "coverage-thresholds.json");
const update = process.argv.includes("--update");
const reportOnly = process.argv.includes("--report");
const METRICS = ["lines", "branches", "functions", "statements"];

const reportDir = mkdtempSync(join(os.tmpdir(), "wc-bindable-coverage-"));
let summary;
try {
  const run = spawnSync(
    [
      "npx vitest run --coverage --coverage.provider=v8",
      '--coverage.include="packages/*/src/**/*.ts" --coverage.include="packages/*/src/**/*.tsx"',
      `--coverage.reporter=json-summary --coverage.reportsDirectory="${reportDir.replace(/\\/g, "/")}"`,
    ].join(" "),
    { cwd: root, shell: true, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (run.status !== 0) {
    console.error(`${run.stdout}\n${run.stderr}`);
    console.error("The unit tests failed; coverage was not compared.");
    process.exit(1);
  }
  const summaryPath = join(reportDir, "coverage-summary.json");
  if (!existsSync(summaryPath)) {
    console.error("vitest wrote no coverage summary.");
    process.exit(1);
  }
  summary = JSON.parse(readFileSync(summaryPath, "utf8"));
} finally {
  rmSync(reportDir, { recursive: true, force: true, maxRetries: 3 });
}

// --- Totals per package ---------------------------------------------------------
const totals = {};
for (const [file, data] of Object.entries(summary)) {
  const parts = file.split(/[\\/]/);
  const at = parts.lastIndexOf("packages");
  if (at < 0 || parts[at + 2] !== "src") continue;
  const entry = (totals[parts[at + 1]] ??= Object.fromEntries(METRICS.map((metric) => [metric, [0, 0]])));
  for (const metric of METRICS) {
    entry[metric][0] += data[metric].covered;
    entry[metric][1] += data[metric].total;
  }
}
/** Rounded down to one decimal, so that a floor written from a run is one that run passes. */
const percent = ([covered, total]) => (total === 0 ? 100 : Math.floor((covered / total) * 1000) / 10);
const current = Object.fromEntries(
  Object.keys(totals)
    .sort()
    .map((name) => [name, Object.fromEntries(METRICS.map((metric) => [metric, percent(totals[name][metric])]))]),
);

const row = (name, figures) => `${name.padEnd(10)} ${METRICS.map((metric) => `${metric} ${String(figures[metric]).padStart(5)}`).join("  ")}`;
if (reportOnly) {
  for (const [name, figures] of Object.entries(current)) console.log(row(name, figures));
  process.exit(0);
}
if (update) {
  /** Half a point of room for the run-to-run variation of the generated tests. */
  const MARGIN = 0.5;
  const existing = existsSync(thresholdsPath) ? JSON.parse(readFileSync(thresholdsPath, "utf8")) : {};
  const raised = [];
  const floors = Object.fromEntries(
    Object.entries(current).map(([name, figures]) => [
      name,
      Object.fromEntries(
        METRICS.map((metric) => {
          const measured = Math.max(0, Math.round((figures[metric] - MARGIN) * 10) / 10);
          const before = existing[name]?.[metric];
          if (typeof before === "number" && before >= measured) return [metric, before];
          raised.push(`${name} ${metric}: ${before ?? "none"} -> ${measured}`);
          return [metric, measured];
        }),
      ),
    ]),
  );
  writeFileSync(thresholdsPath, `${JSON.stringify(floors, null, 2)}\n`);
  for (const [name, figures] of Object.entries(current)) console.log(row(name, figures));
  console.log(raised.length > 0 ? `Raised:\n  ${raised.join("\n  ")}` : "No floor raised.");
  console.log(`coverage-thresholds.json: floors for ${Object.keys(current).length} packages written; none was lowered.`);
  process.exit(0);
}

// --- Compare ------------------------------------------------------------------------
const thresholds = JSON.parse(readFileSync(thresholdsPath, "utf8"));
const problems = [];
for (const name of Object.keys(current)) {
  if (!thresholds[name]) problems.push(`${name}: no floor in coverage-thresholds.json`);
}
for (const [name, floor] of Object.entries(thresholds)) {
  const figures = current[name];
  if (!figures) {
    problems.push(`${name}: has a floor and no coverage figures`);
    continue;
  }
  for (const metric of METRICS) {
    if (figures[metric] < floor[metric]) problems.push(`${name}: ${metric} ${figures[metric]}% is below the floor of ${floor[metric]}%`);
  }
}
if (problems.length > 0) {
  console.error(`${problems.length} problem(s):\n${problems.map((text) => `  ${text}`).join("\n")}`);
  console.error("\nAdd tests for what the change left uncovered. To accept a lower figure, edit coverage-thresholds.json and say why in the pull request.");
  process.exit(1);
}
console.log(`Coverage of ${Object.keys(current).length} packages is at or above its floor.`);
