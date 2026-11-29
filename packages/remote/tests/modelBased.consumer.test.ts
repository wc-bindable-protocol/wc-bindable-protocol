// @vitest-environment node
/**
 * Generated sequences of operations, applied to `RemoteCoreProxy` and to a
 * reference model written from SPEC-extensions.md (tests/model/consumerModel.ts).
 * After every operation the two must agree on everything a caller can
 * observe: what was handed to each transport, the cache and `name in proxy`,
 * what each `bind()` subscriber received, how each call settled and in which
 * order, and how often each transport was released.
 *
 * Time budget: the 500 runs of the default take about two seconds. See
 * tests/model/fcConfig.ts for replaying a failure from its seed and for
 * running more. scripts/check-model-power.mjs checks that the suite fails
 * when a known defect is put back.
 */
import fc from "fast-check";
import { describe, it } from "vitest";
import { consumerRun } from "./model/consumerOps.js";
import { runConsumer } from "./model/consumerRunner.js";
import { runParameters } from "./model/fcConfig.js";

describe("RemoteCoreProxy against the reference model", () => {
  it(
    "agrees with the model after every operation of a generated sequence",
    async () => {
      await fc.assert(fc.asyncProperty(consumerRun, runConsumer), runParameters(500));
    },
    600_000,
  );
});
