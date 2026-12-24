#!/usr/bin/env node
/**
 * Power check for the generated-sequence tests: put one known defect back
 * into the source, run the tests that are supposed to notice, and expect
 * them to fail. A suite that stays green with a defect in place is not
 * checking what it claims to check.
 *
 *   node scripts/check-model-power.mjs               every mutant, 3 seeds each
 *   node scripts/check-model-power.mjs --seeds 5     more seeds per mutant
 *   node scripts/check-model-power.mjs --only vector-6,shell-absent-property
 *   node scripts/check-model-power.mjs --list        the mutants, without running
 *
 * Each mutant is an exact text replacement. If the source has changed and a
 * replacement no longer applies, the script stops and says which: update the
 * mutant rather than delete it.
 *
 * The script edits files in the working tree and restores them when it is
 * done, including on Ctrl+C. If it is killed outright, `git diff` shows the
 * leftover mutation and `git checkout -- <file>` removes it. It is not part
 * of `npm test` or CI: it takes a few minutes, and it rewrites source files.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const CONSUMER = "packages/remote/src/RemoteCoreProxy.ts";
const SHELL = "packages/remote/src/RemoteShellProxy.ts";
const JSON_VALUE = "packages/remote/src/jsonValue.ts";
const CORE = "packages/core/src/index.ts";

const CONSUMER_TEST = "packages/remote/tests/modelBased.consumer.test.ts";
const SHELL_TEST = "packages/remote/tests/modelBased.shell.test.ts";
const JSON_VALUE_TEST = "packages/remote/tests/jsonValue.property.test.ts";
const CORE_TEST = "packages/core/tests/declaration.property.test.ts";

/**
 * `edits` are [find, replace] pairs; `find` must occur exactly once, or
 * `count` times when a third element gives a count.
 */
const MUTANTS = [
  // --- Defects fixed after 0.11.0 (the table in #75) -----------------------
  {
    id: "vector-6",
    defect: "bind() receives null for a property that became undefined",
    file: CONSUMER,
    test: CONSUMER_TEST,
    edits: [["    if (value === undefined) UNDEFINED_EVENTS.add(event);\n", ""]],
  },
  {
    id: "vector-21",
    defect: "the shell executes a message that reuses an unanswered id",
    file: SHELL,
    test: SHELL_TEST,
    edits: [["if (!isWellFormedId(id) || !this._unansweredIds.has(id)) return false;", "if (!isWellFormedId(id) || isWellFormedId(id)) return false;"]],
  },
  {
    id: "vector-23",
    defect: "a malformed sync does not end the channel; a queued call with timeoutMs: 0 never settles",
    file: CONSUMER,
    test: CONSUMER_TEST,
    edits: [
      [
        '          this._terminate(createCodedError(\n            "WC_BINDABLE_PROTOCOL_ERROR",\n            `RemoteCoreProxy: the producer sent a malformed sync response: ${malformed}`,\n          ));\n          return;',
        "          return;",
      ],
    ],
  },
  {
    id: "vector-24-return",
    defect: "a malformed return resolves the call",
    file: CONSUMER,
    test: CONSUMER_TEST,
    edits: [
      [
        '          // `update`.\n          const reason = describeNonJsonValue(value, "value", this._maxDepth);',
        "          // `update`.\n          const reason = null as string | null;",
      ],
    ],
  },
  {
    id: "vector-24-throw",
    defect: "a malformed throw rejects the call with an error that carries no code",
    file: CONSUMER,
    test: CONSUMER_TEST,
    edits: [
      [
        "pending.reject(createMalformedThrowError(problem, inbound));",
        'pending.reject(new Error("the producer sent a malformed throw"));',
      ],
    ],
  },
  {
    id: "vector-25",
    defect: "an inherited value counts as the value of an update",
    file: CONSUMER,
    test: CONSUMER_TEST,
    edits: [
      [
        '        // (§ Update envelope value field; CONFORMANCE.md vector 25).\n        const value = Object.prototype.hasOwnProperty.call(envelope, "value") ? envelope.value : undefined;',
        "        // (§ Update envelope value field; CONFORMANCE.md vector 25).\n        const value = envelope.value;",
      ],
    ],
  },
  {
    id: "vector-29",
    defect: "a property the producer no longer reports keeps its cached value",
    file: CONSUMER,
    test: CONSUMER_TEST,
    edits: [["          delete this._values[name];\n", ""]],
  },
  {
    id: "vector-32",
    defect: "a non-JsonValue in an update is cached and delivered",
    file: CONSUMER,
    test: CONSUMER_TEST,
    edits: [
      [
        '          const reason = describeNonJsonValue(value, "value", this._maxDepth);\n          if (reason !== null) {\n            this._peerWarnings.warn(\n              `RemoteCoreProxy: dropped update for',
        '          const reason = null as string | null;\n          if (reason !== null) {\n            this._peerWarnings.warn(\n              `RemoteCoreProxy: dropped update for',
      ],
    ],
  },
  {
    id: "resync-renotify",
    defect: "a re-sync does not re-notify a property that was undefined before and after",
    file: CONSUMER,
    test: CONSUMER_TEST,
    edits: [
      [
        "          this._values[name] = undefined;\n          this._dispatchValue(eventName, undefined);",
        "          const unchanged = Object.prototype.hasOwnProperty.call(this._values, name) && this._values[name] === undefined;\n          this._values[name] = undefined;\n          if (!unchanged) this._dispatchValue(eventName, undefined);",
      ],
    ],
  },

  // --- Defects the lifecycle tables turned up (#74) ------------------------
  {
    id: "update-before-sync",
    defect: "an update that arrives before the sync response is applied",
    file: CONSUMER,
    test: CONSUMER_TEST,
    edits: [["        if (!this._syncAnswered) break;\n", ""]],
  },
  {
    id: "second-sync",
    defect: "a second sync response on the same transport is processed",
    file: CONSUMER,
    test: CONSUMER_TEST,
    edits: [["        if (this._syncAnswered) {", "        if (this._syncAnswered && this._syncAnswered !== true) {"]],
  },
  {
    id: "shell-nested-snapshot",
    defect: "a sync request that arrives during a snapshot starts a second one inside it",
    file: SHELL,
    test: SHELL_TEST,
    edits: [["        if (this._isBuildingSyncSnapshot) break;\n", ""]],
  },

  // --- Defects these tests found (#75) --------------------------------------
  {
    id: "queued-deadline",
    defect: "the deadline of a call that waits in the pre-sync queue does not count from the call",
    file: CONSUMER,
    test: CONSUMER_TEST,
    edits: [
      [
        "cancelDeadline = startDeadline(timeoutMs, onTimeout);",
        "cancelDeadline = startDeadline(queued ? timeoutMs * 2 : timeoutMs, onTimeout);",
      ],
    ],
  },
  {
    id: "caller-order",
    defect: "pending entries do not reject in caller order when the table is drained",
    file: CONSUMER,
    test: CONSUMER_TEST,
    edits: [["for (const [, pending] of this._pending) {", "for (const [, pending] of [...this._pending].reverse()) {"]],
  },
  {
    id: "shell-absent-property",
    defect: "the shell lists a property the Core does not have in undefinedProperties",
    file: SHELL,
    test: SHELL_TEST,
    edits: [["        if (!(prop.name in coreRecord)) continue;\n", ""]],
  },
  {
    id: "shell-malformed-name",
    defect: "the shell answers a set / cmd without a string name as undeclared",
    file: SHELL,
    test: SHELL_TEST,
    edits: [['if (typeof name !== "string") {', 'if (typeof name !== "string" && (false as boolean)) {', 2]],
  },
  {
    id: "shell-non-object",
    defect: "the shell throws out of its message handler on a message that is not an object",
    file: SHELL,
    test: SHELL_TEST,
    edits: [
      ["    try {\n      this._dispatch(msg);\n    } catch (error) {\n      // Nothing a peer sends, and nothing a transport hands over, may throw\n      // out of this handler: under a socket library that is an uncaught\n      // exception, and one frame ends the process. The paths below are\n      // written not to throw; this is the guard for the one that was missed.\n      this._logger.error(\"RemoteShellProxy: dropped an inbound message that could not be handled:\", error);\n    }\n", "    this._dispatch(msg);\n"],
      [
        '    if (typeof msg !== "object" || msg === null) {\n      this._peerWarnings.warn("RemoteShellProxy: ignored an inbound message that is not an object");\n      return;\n    }\n',
        "",
      ],
    ],
  },
  {
    id: "shell-unprintable-name",
    defect: "the shell puts a name into a message before it has checked that it is a string",
    file: SHELL,
    test: SHELL_TEST,
    // With the handler's guard in place the call is dropped instead of answered.
    edits: [["    const label = describePeerValue(name);\n", '    const label = `"${name as string}"`;\n', 2]],
  },
  {
    id: "consumer-handler-throws",
    defect: "the proxy throws out of its message handler on a return whose id cannot be converted to a string",
    file: CONSUMER,
    test: CONSUMER_TEST,
    edits: [
      ["    try {\n      this._dispatch(msg);\n    } catch (error) {\n      // Nothing a peer sends, and nothing a transport hands over, may throw\n      // out of this handler. The paths below are written not to throw; this\n      // is the guard for the one that was missed.\n      this._logger.error(\"RemoteCoreProxy: an inbound message could not be handled:\", error);\n      // If it was the `sync` response, its deadline is already cancelled and\n      // the queue has not drained: nothing would ever settle the queued\n      // calls. End the channel, as for a malformed `sync`.\n      if (this._isPreSync && this._syncAnswered) {\n        this._terminate(createCodedError(\n          \"WC_BINDABLE_PROTOCOL_ERROR\",\n          \"RemoteCoreProxy: the sync response could not be processed\",\n        ));\n      }\n    }\n", "    this._dispatch(msg);\n"],
      [
        "          this._peerWarnings.warn(`RemoteCoreProxy: received return for unknown request id ${describePeerValue(id)}`);\n",
        "          this._peerWarnings.warn(`RemoteCoreProxy: received return for unknown request id ${String(id)}`);\n",
      ],
    ],
  },
  {
    id: "revoked-args",
    defect: "the argument-list validators throw on a revoked Proxy",
    file: JSON_VALUE,
    test: JSON_VALUE_TEST,
    edits: [["  try {\n    return Array.isArray(value);\n  } catch {\n    return false;\n  }", "  return Array.isArray(value);"]],
  },

  // --- Calls and messages from inside a callback or send() (#92) ------------
  {
    id: "replay-overtake",
    defect: "a call made while the queue is replayed goes out ahead of the entries still waiting",
    file: CONSUMER,
    test: CONSUMER_TEST,
    edits: [
      [
        "    const generation = this._transportGeneration;\n    while (generation === this._transportGeneration) {",
        "    const generation = this._transportGeneration;\n    this._isPreSync = false;\n    while (generation === this._transportGeneration) {",
      ],
    ],
  },
  {
    id: "held-update-order",
    defect: "an update that arrives while held updates are applied overtakes the ones still waiting",
    file: CONSUMER,
    test: CONSUMER_TEST,
    edits: [["        const heldUpdates = this._heldUpdates;\n", "        const heldUpdates = this._heldUpdates;\n        this._heldUpdates = null;\n"]],
  },
  {
    id: "update-inside-snapshot",
    defect: "an update that arrives while the snapshot is applied is not held, and the snapshot overwrites it",
    file: CONSUMER,
    test: CONSUMER_TEST,
    edits: [["if (this._heldUpdates !== null && !held) {", "if (this._heldUpdates !== null && !held && held) {"]],
  },
  {
    id: "left-sync-processing",
    defect: "the sync response is processed to its end after a bind() callback disposed the proxy or its transport closed",
    file: CONSUMER,
    test: CONSUMER_TEST,
    edits: [["const leftSyncProcessing = () => generation !== this._transportGeneration;", "const leftSyncProcessing = () => generation < 0;"]],
  },
  {
    id: "pending-after-send",
    defect: "a reply that arrives before send() returns finds no pending entry",
    file: CONSUMER,
    test: CONSUMER_TEST,
    edits: [
      [
        "    this._pending.set(id, call);\n    this._sendPending(transport, call.message(id), id, call.context);\n",
        "    this._sendPending(transport, call.message(id), id, call.context);\n    this._pending.set(id, call);\n",
      ],
    ],
  },

  // --- Other rules the suites are expected to hold --------------------------
  {
    id: "pre-aborted",
    defect: "a call with an already-aborted signal is not rejected at the call site",
    file: CONSUMER,
    test: CONSUMER_TEST,
    edits: [["      if (signal?.aborted) {", "      if (signal?.aborted && signal === undefined) {"]],
  },
  {
    id: "listener-leak",
    defect: "a settled call leaves its abort listener on the signal",
    file: CONSUMER,
    test: CONSUMER_TEST,
    edits: [['          if (signal) signal.removeEventListener("abort", onAbort);\n', ""]],
  },
  {
    id: "timer-leak",
    defect: "dispose() leaves the sync deadline armed",
    file: CONSUMER,
    test: CONSUMER_TEST,
    edits: [
      [
        "    this._transportGeneration++;\n    this._clearSyncTimer();\n    this._rejectPending(error);\n    // Drain any pre-sync queue",
        "    this._transportGeneration++;\n    this._rejectPending(error);\n    // Drain any pre-sync queue",
      ],
    ],
  },
  {
    id: "shell-unbuffered-update",
    defect: "an update produced while a snapshot is built goes out ahead of the sync response",
    file: SHELL,
    test: SHELL_TEST,
    edits: [["          if (this._isBuildingSyncSnapshot) {", "          if (this._isBuildingSyncSnapshot && this._disposed) {"]],
  },
  {
    id: "json-symbol-key",
    defect: "an object with a symbol key passes as a JsonValue",
    file: JSON_VALUE,
    test: JSON_VALUE_TEST,
    edits: [
      [
        '      if (typeof key === "symbol") this.fail(`has a symbol key ${String(key)} (rejected)`);\n      this.segments.push(key);',
        '      if (typeof key === "symbol") continue;\n      this.segments.push(key);',
      ],
    ],
  },
  {
    id: "json-cycle",
    defect: "a cyclic value is not recognized as one",
    file: JSON_VALUE,
    test: JSON_VALUE_TEST,
    edits: [['    if (this.ancestors.has(object)) this.fail("is a cyclic reference");\n', ""]],
  },
  {
    id: "core-duplicate-name",
    defect: "discovery accepts a declaration with a duplicated name",
    file: CORE,
    test: CORE_TEST,
    edits: [["    if (seen.has(entry.name)) return false; // duplicate name within the list\n", ""]],
  },
  {
    id: "core-discovery-throws",
    defect: "discovery throws on a hostile target instead of returning undefined",
    file: CORE,
    test: CORE_TEST,
    edits: [
      [
        "    return decl;\n  } catch {\n    return undefined;\n  }",
        "    return decl;\n  } catch (error) {\n    throw error;\n  }",
      ],
    ],
  },
];

// --- Running -----------------------------------------------------------------

function parseArguments(argv) {
  const options = { seeds: 3, only: null, list: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--list") options.list = true;
    else if (argv[i] === "--seeds") options.seeds = Number(argv[++i]);
    else if (argv[i] === "--only") options.only = new Set(argv[++i].split(","));
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  if (!Number.isInteger(options.seeds) || options.seeds < 1) throw new Error("--seeds takes a positive integer");
  return options;
}

function mutate(source, mutant) {
  // Working copies may be checked out with CRLF; the patterns are written with LF.
  const crlf = source.includes("\r\n");
  let text = crlf ? source.replace(/\r\n/g, "\n") : source;
  for (const [find, replace, count = 1] of mutant.edits) {
    const found = text.split(find).length - 1;
    if (found !== count) {
      throw new Error(
        `mutant "${mutant.id}" no longer applies to ${mutant.file}: expected ${count} occurrence(s), found ${found} of\n${find}`,
      );
    }
    text = text.split(find).join(replace);
  }
  return crlf ? text.replace(/\n/g, "\r\n") : text;
}

/** Whether the test file fails, on a property and not on something unrelated like a syntax error. */
function fails(test, seed) {
  const result = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", test], {
    cwd: root,
    env: { ...process.env, FC_SEED: String(seed), FC_NUM_RUNS: "", FC_PATH: "" },
    encoding: "utf8",
  });
  const output = `${result.stdout}\n${result.stderr}`;
  if (result.status === 0) return { failed: false };
  if (!output.includes("Property failed")) {
    return { failed: false, problem: output.split("\n").filter((line) => line.trim() !== "").slice(0, 12).join("\n") };
  }
  const after = /Property failed after (\d+) tests/.exec(output);
  return { failed: true, after: after ? Number(after[1]) : null };
}

const options = parseArguments(process.argv.slice(2));
const selected = MUTANTS.filter((mutant) => options.only === null || options.only.has(mutant.id));
if (options.only !== null && selected.length !== options.only.size) {
  const known = new Set(MUTANTS.map((mutant) => mutant.id));
  throw new Error(`unknown mutant id: ${[...options.only].filter((id) => !known.has(id)).join(", ")}`);
}

if (options.list) {
  for (const mutant of selected) console.log(`${mutant.id.padEnd(26)} ${mutant.defect}`);
  process.exit(0);
}

// Every mutant must apply before anything is run.
const originals = new Map();
for (const mutant of selected) {
  if (!originals.has(mutant.file)) originals.set(mutant.file, readFileSync(join(root, mutant.file), "utf8"));
  mutate(originals.get(mutant.file), mutant);
}

function restore() {
  for (const [file, source] of originals) writeFileSync(join(root, file), source);
}
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    restore();
    process.exit(130);
  });
}

const seeds = Array.from({ length: options.seeds }, (_, index) => index + 1);
const survivors = [];
try {
  // A green baseline first: a suite that already fails proves nothing below.
  for (const test of new Set(selected.map((mutant) => mutant.test))) {
    const baseline = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", test], {
      cwd: root,
      env: { ...process.env, FC_SEED: "1", FC_NUM_RUNS: "", FC_PATH: "" },
      encoding: "utf8",
    });
    if (baseline.status !== 0) throw new Error(`${test} fails without any mutant; fix that first`);
  }

  for (const mutant of selected) {
    const original = originals.get(mutant.file);
    writeFileSync(join(root, mutant.file), mutate(original, mutant));
    const outcomes = [];
    try {
      for (const seed of seeds) outcomes.push(fails(mutant.test, seed));
    } finally {
      writeFileSync(join(root, mutant.file), original);
    }
    const problem = outcomes.find((outcome) => outcome.problem);
    if (problem) throw new Error(`mutant "${mutant.id}" broke the run instead of failing a property:\n${problem.problem}`);
    const caught = outcomes.filter((outcome) => outcome.failed);
    const afters = caught.map((outcome) => outcome.after).filter((after) => after !== null);
    const detail = caught.length === 0 ? "" : ` (after ${Math.min(...afters)}–${Math.max(...afters)} runs)`;
    const verdict = caught.length === seeds.length ? "caught  " : caught.length === 0 ? "MISSED  " : "PARTIAL ";
    console.log(`${verdict} ${caught.length}/${seeds.length} seeds${detail.padEnd(22)} ${mutant.id}: ${mutant.defect}`);
    if (caught.length !== seeds.length) survivors.push(mutant.id);
  }
} finally {
  restore();
}

if (survivors.length > 0) {
  console.error(`\n${survivors.length} mutant(s) were not caught on every seed: ${survivors.join(", ")}`);
  process.exit(1);
}
console.log(`\n${selected.length} mutants, each caught on ${seeds.length} of ${seeds.length} seeds.`);
