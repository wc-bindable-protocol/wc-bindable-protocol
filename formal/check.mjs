#!/usr/bin/env node
/**
 * Model-checks remote.qnt in the scopes of scopes.qnt and compares each
 * result with what is expected of it.
 *
 *   node check.mjs                 the default run: what CI runs
 *   node check.mjs --all           also the larger scopes (minutes on a workstation)
 *   node check.mjs --only calls,liveness
 *   node check.mjs --traces        print the counterexample of each check that fails a property
 *   node check.mjs --list          the checks, without running them
 *
 * Three kinds of check:
 *
 * - A scope that describes the protocol as the spec defines it must hold:
 *   every invariant in every reachable state, or the liveness property in
 *   every run.
 * - A scope with one rule taken out must FAIL the property named for it. A
 *   model that passed those too would prove nothing.
 * - The witnesses must be reachable, so that an invariant does not hold
 *   merely because the interesting states cannot be reached.
 *
 * It needs Node, a JDK (17 or later) on PATH or in JAVA_HOME, and `npm ci` in
 * this directory. On its first run Quint downloads the model checker into
 * ~/.quint.
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const quintCli = join(dirname(require.resolve("@informalsystems/quint/package.json")), "dist/src/cli.js");

const WITNESSES = [
  "reachesSyncProcessing",
  "reachesTransientFailure",
  "reachesReconnecting",
  "resyncs",
  "shellBuildsSnapshot",
  "callResolves",
  "callIsRejectedByThrow",
  "callIsRejectedByMalformedReply",
  "callIsRejectedByRefusedSync",
  "callIsRejectedByMissingSync",
  "callIsRejectedByTerminalFailure",
  "callIsRejectedByDispose",
  "callIsAborted",
  "callTimesOutWhileSent",
  "queuedSetIsLost",
  "replyComesTooLate",
  "failedEntryDoesNotCancelTheNext",
  "commandOutlivesItsShell",
  "legacyProducerIsRefused",
  "updateArrivesBeforeSync",
  "resyncRemovesProperty",
  "getterFailureKeepsCache",
  "undefinedIsDelivered",
];

/**
 * `expect: "holds"` checks every invariant of the scope, or `temporal` when
 * one is named. `expect: "fails"` checks the one property named.
 */
const CHECKS = [
  // The protocol as the spec defines it.
  { scope: "calls", expect: "holds", what: "properties 1 and 2: three calls, one reconnect, every channel fault" },
  { scope: "cache", expect: "holds", what: "property 3: three changes of the property, one failed read" },
  { scope: "combined", expect: "holds", witnesses: WITNESSES, what: "all three, two calls and one change; the witnesses" },
  { scope: "liveness", expect: "holds", temporal: "everyCallSettles", what: "property 1, liveness: two calls, with and without a deadline" },

  // Larger scopes.
  { scope: "full", expect: "holds", large: true, what: "all three, three calls and one change" },
  { scope: "liveness3", expect: "holds", temporal: "everyCallSettles", large: true, what: "liveness with three calls" },

  // The protocol with one rule taken out.
  { scope: "withoutSyncTimeout", expect: "fails", temporal: "everyCallSettles", what: "no deadline on the sync request" },
  { scope: "sendsBeforeBaseline", expect: "fails", invariant: "nothingBeforeBaseline", what: "calls are sent before the sync response is checked" },
  { scope: "sendsBeforeBaseline", expect: "fails", invariant: "legacyProducerAppliesNothing", what: "the same: a producer without the baseline applies a call" },
  { scope: "sendsBeforeBaseline", expect: "fails", invariant: "callerOrder", what: "the same: calls overtake each other" },
  { scope: "appliesEarlyUpdate", expect: "fails", invariant: "absentBeforeFirstSync", what: "an update before the sync response is applied" },
  { scope: "appliesEarlyUpdate", expect: "fails", invariant: "cacheSurvivesFailure", what: "the same, after a reconnect" },
  { scope: "keepsSettledEntry", expect: "fails", invariant: "settledAtMostOnce", what: "a settled entry stays in the pending table" },
  { scope: "keepsSettledEntry", expect: "fails", invariant: "tablesMatchPhases", what: "the same: the tables and the phases disagree" },
  { scope: "sendsUpdatesDuringSnapshot", expect: "fails", invariant: "convergesAtRest", what: "the shell does not buffer updates during a snapshot" },
  { scope: "keepsUnreportedProperty", expect: "fails", invariant: "convergesAtRest", what: "a re-sync keeps a property the producer no longer reports" },
  { scope: "losesFramesTowardConsumer", expect: "fails", invariant: "convergesAtRest", what: "the transport loses a frame on its way to the consumer" },
];

function parseArguments(argv) {
  const options = { all: false, only: null, list: false, traces: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--all") options.all = true;
    else if (argv[i] === "--list") options.list = true;
    else if (argv[i] === "--traces") options.traces = true;
    else if (argv[i] === "--only") options.only = new Set(argv[++i].split(","));
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  return options;
}

function quint(args) {
  const result = spawnSync(process.execPath, [quintCli, ...args], {
    cwd: here,
    encoding: "utf8",
    maxBuffer: 1024 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return { status: result.status, output: `${result.stdout}\n${result.stderr}` };
}

const label = (check) => `${check.scope}${check.invariant ? ` / ${check.invariant}` : ""}${check.temporal ? ` / ${check.temporal}` : ""}`;

/** The actions of a counterexample, in order. */
function traceOf(output, scope) {
  const steps = [];
  for (const line of output.split("\n")) {
    const state = /^State \d+: (.*)$/.exec(line.trim());
    if (!state) continue;
    if (state[1].startsWith("<Initial")) steps.push("init");
    else if (state[1].startsWith("Stuttering")) steps.push("(nothing further happens)");
    else {
      const action = /^<(\S+)/.exec(state[1]);
      steps.push(action ? action[1].replace(`${scope}_remote_`, "") : state[1]);
    }
  }
  return steps;
}

function run(check) {
  const args = ["verify", "scopes.qnt", "--main", check.scope, "--backend", "tlc"];
  if (check.temporal) args.push("--no-invariant", "--temporal", check.temporal);
  else if (check.invariant) args.push("--invariant", check.invariant);
  if (check.witnesses) args.push("--search-observations");

  const started = Date.now();
  const { output } = quint(args);
  const seconds = Math.round((Date.now() - started) / 1000);

  // The first verdict is the one about the properties; a witness search prints more after it.
  const firstOk = output.indexOf("[ok] No violation found");
  const firstViolation = output.indexOf("[violation]");
  const held = firstOk >= 0 && (firstViolation < 0 || firstOk < firstViolation);
  const failed = firstViolation >= 0 && !held;
  if (!held && !failed) {
    console.error(output.split("\n").slice(-40).join("\n"));
    throw new Error(`${label(check)}: the model checker gave no verdict`);
  }

  const states = /([\d,]+) states generated, ([\d,]+) distinct states found, 0 states left on queue/.exec(output);
  const depth = /depth of the complete state graph search is (\d+)/.exec(output);
  const result = {
    held,
    seconds,
    distinct: states ? Number(states[2].replaceAll(",", "")) : null,
    depth: depth ? Number(depth[1]) : null,
    trace: failed ? traceOf(output, check.scope) : null,
    unreached: [],
  };
  if (check.witnesses) {
    for (const witness of check.witnesses) {
      if (!output.includes(`${witness} was observed`)) result.unreached.push(witness);
    }
  }
  return result;
}

const options = parseArguments(process.argv.slice(2));
const selected = CHECKS.filter((check) =>
  options.only !== null ? options.only.has(check.scope) : options.all || !check.large,
);
if (options.only !== null) {
  const known = new Set(CHECKS.map((check) => check.scope));
  const unknown = [...options.only].filter((scope) => !known.has(scope));
  if (unknown.length > 0) throw new Error(`unknown scope: ${unknown.join(", ")}`);
}

if (options.list) {
  for (const check of selected) console.log(`${check.expect.padEnd(6)} ${label(check).padEnd(52)} ${check.what}`);
  process.exit(0);
}

const typecheck = quint(["typecheck", "scopes.qnt"]);
if (typecheck.status !== 0) {
  console.error(typecheck.output);
  throw new Error("scopes.qnt does not type-check");
}

const problems = [];
for (const check of selected) {
  const result = run(check);
  const expected = check.expect === "holds" ? result.held : !result.held;
  const size = result.distinct === null ? "" : `${result.distinct.toLocaleString("en-US")} states, depth ${result.depth}`;
  const verdict = result.held ? "holds" : `fails after ${result.trace.length - 1} steps`;
  console.log(`${expected ? "as expected" : "UNEXPECTED "}  ${label(check).padEnd(52)} ${verdict.padEnd(22)} ${size} (${result.seconds}s)`);
  if (result.trace && (options.traces || !expected)) console.log(`             ${result.trace.join(" → ")}`);
  if (!expected) problems.push(`${label(check)}: expected "${check.expect}"`);
  if (check.witnesses) {
    const reached = check.witnesses.length - result.unreached.length;
    console.log(`             witnesses reached: ${reached} of ${check.witnesses.length}`);
    for (const witness of result.unreached) problems.push(`${check.scope}: the witness ${witness} was not reached`);
  }
}

if (problems.length > 0) {
  console.error(`\n${problems.length} problem(s):\n${problems.map((problem) => `  ${problem}`).join("\n")}`);
  process.exit(1);
}
console.log(`\n${selected.length} checks, each as expected.`);
