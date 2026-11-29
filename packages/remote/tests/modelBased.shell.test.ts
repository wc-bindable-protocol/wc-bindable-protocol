// @vitest-environment node
/**
 * Generated sequences of operations, applied to `RemoteShellProxy` and to a
 * reference model written from SPEC-extensions.md (tests/model/shellModel.ts).
 * After every operation the two must agree on what the peer received, on
 * what the shell did to the Core, and on how often it released the
 * transport.
 *
 * The Core is scripted by the run: what its properties read like (including
 * getters that dispatch events, deliver messages or dispose the shell while a
 * snapshot is being built), what its setter and its commands do, and when an
 * asynchronous command settles.
 *
 * Time budget: the 500 runs of the default take about two seconds. See
 * tests/model/fcConfig.ts for replaying a failure from its seed and for
 * running more. scripts/check-model-power.mjs checks that the suite fails
 * when a known defect is put back.
 */
import fc from "fast-check";
import { describe, it } from "vitest";
import { runParameters } from "./model/fcConfig.js";
import { shellRun } from "./model/shellOps.js";
import { runShell } from "./model/shellRunner.js";

describe("RemoteShellProxy against the reference model", () => {
  it(
    "agrees with the model after every operation of a generated sequence",
    async () => {
      await fc.assert(fc.asyncProperty(shellRun, runShell), runParameters(500));
    },
    600_000,
  );
});
