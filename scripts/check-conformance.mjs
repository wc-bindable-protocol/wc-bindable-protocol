#!/usr/bin/env node
// Checks that CONFORMANCE.md and the test suites agree.
//
// Every vector in CONFORMANCE.md must be named in the title of at least one
// test (or of a describe block around tests), or be listed in
// conformance-exceptions.json with a reason. A title names a vector as:
//
//   numbered vectors      "vector 23", "vectors 15, 20", "vector 30(h)"
//   applier profile       "AP1"
//   composition profile   "C12", "C53a"
//
// Only titles count — a comment that mentions a vector proves nothing — and
// skipped or todo tests do not count. A test declared with `.fails` names a
// vector the reference implementation is known not to satisfy (the id may be
// in its own title or in the title of the describe block before it). The set
// of those must equal the rows of the table under "## Known divergences in
// the reference implementation" in CONFORMANCE.md, so a vector cannot start
// failing, or stop failing, without that table changing.
//
// Usage: node scripts/check-conformance.mjs [--list]
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const list = process.argv.includes("--list");

// ---------------------------------------------------------------- CONFORMANCE.md
const conformance = readFileSync(join(root, "CONFORMANCE.md"), "utf8").split(/\r?\n/);

const SUMMARY = "Summary";
const DIVERGENCES = "Known divergences in the reference implementation";
const COMPOSITION = "Extension 4 — Composition vectors";

/** Vector ids in document order, with the line that defines each. */
const vectors = new Map();
/** Numbered and AP vectors that have a "### N." body section. */
const sections = new Set();
/** Rows of the known-divergences table. */
const documentedDivergences = new Set();
const problems = [];

let h2 = "";
conformance.forEach((line, index) => {
  let m;
  if ((m = /^## (.+?)\s*$/.exec(line))) { h2 = m[1]; return; }
  if ((m = /^### (\d+|AP\d+)\. /.exec(line))) {
    sections.add(m[1]);
    if (/^AP/.test(m[1])) vectors.set(m[1], index + 1);
    return;
  }
  // The three tables are told apart by the section they sit in: a divergence
  // row starts with the same "| C11 |" a composition row does.
  if (h2 === SUMMARY && (m = /^\| (\d+) \|/.exec(line))) vectors.set(m[1], index + 1);
  else if (h2 === COMPOSITION && (m = /^\| (C\d+[ab]?) \|/.exec(line))) vectors.set(m[1], index + 1);
  else if (h2 === DIVERGENCES && (m = /^\| (?:vector )?(\d+|AP\d+|C\d+[ab]?) \|/.exec(line))) {
    if (documentedDivergences.has(m[1])) problems.push(`the known-divergences table lists ${m[1]} twice`);
    documentedDivergences.add(m[1]);
  }
});

for (const id of vectors.keys()) {
  if (/^\d+$/.test(id) && !sections.has(id)) problems.push(`vector ${id} is in the summary table but has no "### ${id}." section`);
}
for (const id of sections) {
  if (!vectors.has(id)) problems.push(`section "### ${id}." has no row in the summary table`);
}
for (const id of documentedDivergences) {
  if (!vectors.has(id)) problems.push(`the known-divergences table lists ${id}, which is not a vector in CONFORMANCE.md`);
}

// ---------------------------------------------------------------- tests
const isTestFile = (name) => /\.(test|spec)\.tsx?$/.test(name);
function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "test-results") continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, out);
    else if (isTestFile(entry.name)) out.push(path);
  }
  return out;
}

/**
 * Titles of describe / it / test calls in a source text, with the modifiers
 * that were chained before the call (`.skip`, `.fails`, `.each(...)`, …).
 * A regular expression, not a parser: good enough for titles written as a
 * plain string or template literal in the first argument.
 */
function titlesIn(source) {
  const titles = [];
  const call = /\b(describe|it|test)((?:\s*\.\s*[A-Za-z]+(?:\((?:[^()]|\([^()]*\))*\))?)*)\s*\(\s*(["'`])/g;
  let m;
  while ((m = call.exec(source))) {
    const quote = m[3];
    let i = call.lastIndex;
    let title = "";
    for (; i < source.length; i++) {
      const ch = source[i];
      if (ch === "\\") { title += source[i + 1] ?? ""; i++; continue; }
      if (ch === quote) break;
      title += ch;
    }
    const modifiers = [...m[2].matchAll(/\.\s*([A-Za-z]+)/g)].map((x) => x[1]);
    titles.push({ kind: m[1], title, modifiers });
  }
  return titles;
}

/** Vector ids a title names. */
function idsIn(title) {
  const ids = new Set();
  for (const m of title.matchAll(/\bvectors?\s+(\d+(?:\s*\([a-z]\))?(?:\s*(?:,|\/|&|and|–|-)\s*(?:\([a-z]\)\s*)?\d*(?:\s*\([a-z]\))?)*)/gi)) {
    for (const n of m[1].matchAll(/\d+/g)) ids.add(n[0]);
  }
  for (const m of title.matchAll(/\bAP\d+\b/g)) ids.add(m[0]);
  for (const m of title.matchAll(/\bC\d+[ab]?\b/g)) ids.add(m[0]);
  return ids;
}

const namedBy = new Map(); // id -> [{ file, title }]
const failing = new Map(); // id -> [{ file, title }]  (tests declared with .fails)
for (const file of walk(join(root, "packages"))) {
  const rel = relative(root, file).split(sep).join("/");
  // Ids of the most recent describe title: a `.fails` test that carries no
  // id of its own belongs to the vector its describe block names.
  let describeIds = new Set();
  for (const { kind, title, modifiers } of titlesIn(readFileSync(file, "utf8"))) {
    if (modifiers.includes("skip") || modifiers.includes("todo")) continue;
    let ids = idsIn(title);
    if (kind === "describe") describeIds = ids;
    const fails = modifiers.includes("fails");
    if (fails && ids.size === 0) ids = describeIds;
    const target = fails ? failing : namedBy;
    for (const id of ids) {
      if (!target.has(id)) target.set(id, []);
      target.get(id).push({ file: rel, title });
    }
  }
}

// ---------------------------------------------------------------- exceptions
const exceptionsPath = join(root, "conformance-exceptions.json");
const exceptions = existsSync(exceptionsPath) ? JSON.parse(readFileSync(exceptionsPath, "utf8")) : {};
const notApplicable = exceptions.notApplicable ?? {};
for (const [id, reason] of Object.entries(notApplicable)) {
  if (!vectors.has(id)) problems.push(`conformance-exceptions.json lists "${id}", which is not a vector in CONFORMANCE.md`);
  if (typeof reason !== "string" || reason.trim().length < 10) problems.push(`conformance-exceptions.json: "${id}" needs a reason`);
  if (namedBy.has(id) || failing.has(id)) problems.push(`"${id}" is listed as not applicable but a test names it`);
}

// ---------------------------------------------------------------- compare
const label = (id) => (/^\d+$/.test(id) ? `vector ${id}` : id);
const missing = [];
for (const id of vectors.keys()) {
  if (namedBy.has(id) || failing.has(id) || id in notApplicable) continue;
  missing.push(id);
}
if (missing.length > 0) {
  problems.push(`${missing.length} vector(s) are named by no test: ${missing.map(label).join(", ")}`);
}

for (const [id, tests] of [...namedBy, ...failing]) {
  if (!vectors.has(id)) {
    problems.push(`${tests[0].file} names "${label(id)}", which is not a vector in CONFORMANCE.md ("${tests[0].title}")`);
  }
}

for (const id of failing.keys()) {
  if (vectors.has(id) && !documentedDivergences.has(id)) {
    problems.push(`${label(id)} has a test declared with .fails, but it is not in the known-divergences table of CONFORMANCE.md`);
  }
}
for (const id of documentedDivergences) {
  if (vectors.has(id) && !failing.has(id)) {
    problems.push(`CONFORMANCE.md lists ${label(id)} as a known divergence, but no test declared with .fails names it`);
  }
}

// ---------------------------------------------------------------- report
if (list) {
  for (const id of vectors.keys()) {
    const tests = [...(namedBy.get(id) ?? []), ...(failing.get(id) ?? []).map((t) => ({ ...t, fails: true }))];
    const state = id in notApplicable ? "n/a" : tests.length === 0 ? "MISSING" : failing.has(id) ? "diverges" : "ok";
    console.log(`${label(id).padEnd(10)} ${state.padEnd(8)} ${tests.length ? `${tests.length} test(s), e.g. ${tests[0].file}` : (notApplicable[id] ?? "")}`);
  }
  console.log("");
}

// A vector with any `.fails` test is a divergence, even when other tests in
// the same describe block pass.
const total = vectors.size;
const diverging = [...vectors.keys()].filter((id) => failing.has(id));
const covered = [...vectors.keys()].filter((id) => namedBy.has(id) && !failing.has(id)).length;
console.log(
  `conformance map: ${total} vectors — ${covered} pass, ` +
    `${diverging.length} known divergence(s)${diverging.length ? ` (${diverging.map(label).join(", ")})` : ""}, ` +
    `${Object.keys(notApplicable).length} not applicable, ${missing.length} missing`,
);

if (problems.length > 0) {
  console.error("");
  for (const p of problems) console.error(`  ✗ ${p}`);
  process.exit(1);
}
