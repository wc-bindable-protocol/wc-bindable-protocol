/**
 * fast-check parameters shared by the generated-sequence tests.
 *
 * A failure prints its seed and path, and the shrunk counterexample. To
 * replay it, pass them back:
 *
 *   FC_SEED=1234 FC_PATH="12:3:0" npx vitest run packages/remote/tests/modelBased.consumer.test.ts
 *
 * `FC_NUM_RUNS` overrides the number of runs: raise it for a longer soak
 * (`FC_NUM_RUNS=20000`), it does not change what one run does.
 */
import type fc from "fast-check";

function numberFromEnv(name: string): number | undefined {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error(`${name} must be a number, got "${raw}"`);
  return value;
}

export function runParameters<T>(defaultNumRuns: number): fc.Parameters<T> {
  const parameters: fc.Parameters<T> = { numRuns: numberFromEnv("FC_NUM_RUNS") ?? defaultNumRuns };
  const seed = numberFromEnv("FC_SEED");
  if (seed !== undefined) parameters.seed = seed;
  const path = process.env.FC_PATH;
  if (path !== undefined && path !== "") parameters.path = path;
  return parameters;
}

/**
 * What the harnesses send where an operation asks for a `name` or an `id`
 * that is not a string. It is valid JSON, and converting it to a string
 * throws: neither `toString` nor `valueOf` is callable. A receiver that puts
 * the field into a message before it has checked the type throws with it,
 * which a plain number would not show.
 */
export function unprintable(): unknown {
  return JSON.parse('{"toString":1,"valueOf":1}');
}
