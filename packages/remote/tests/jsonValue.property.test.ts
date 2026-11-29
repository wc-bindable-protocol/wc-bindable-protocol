// @vitest-environment node
/**
 * Property-based tests for `JsonValue` validation (SPEC-extensions.md
 * § Design invariants, invariant 3).
 *
 * The oracle is the alternative the spec itself allows: serialize, parse,
 * and compare the result structurally with the original. It shares no code
 * with the walker in src/jsonValue.ts, which decides the same question from
 * property descriptors without serializing anything.
 *
 * See tests/model/fcConfig.ts for replaying a failure from its seed.
 */
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import {
  describeNonJsonArguments,
  describeNonJsonValue,
  isJsonValue,
  toJsonArguments,
  toJsonValue,
} from "../src/jsonValue.js";
import { runParameters } from "./model/fcConfig.js";

// Room for a soak run (`FC_NUM_RUNS=20000`); the default number of runs takes about a second.
vi.setConfig({ testTimeout: 120_000 });

// --- The oracle --------------------------------------------------------------

/** Whether `original` is, node for node, what `parsed` (its JSON round trip) says it is. */
function sameAsParsed(original: unknown, parsed: unknown): boolean {
  if (parsed === null) return original === null;
  // `===`, so that `-0` and `0` agree, as they do on the wire.
  if (typeof parsed !== "object") return typeof original === typeof parsed && original === parsed;
  if (Array.isArray(parsed)) {
    if (!Array.isArray(original) || Object.getPrototypeOf(original) !== Array.prototype) return false;
    // The indices and `length`, nothing else: no hole, no extra property, no symbol.
    if (original.length !== parsed.length || Reflect.ownKeys(original).length !== parsed.length + 1) return false;
    for (let index = 0; index < parsed.length; index++) {
      const descriptor = Object.getOwnPropertyDescriptor(original, index);
      if (!descriptor || !("value" in descriptor) || !sameAsParsed(descriptor.value, parsed[index])) return false;
    }
    return true;
  }
  if (original === null || typeof original !== "object" || Array.isArray(original)) return false;
  const prototype = Object.getPrototypeOf(original);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const keys = Reflect.ownKeys(original);
  if (keys.length !== Object.keys(parsed).length) return false;
  for (const key of keys) {
    if (typeof key !== "string" || !Object.prototype.hasOwnProperty.call(parsed, key)) return false;
    const descriptor = Object.getOwnPropertyDescriptor(original, key);
    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) return false;
    if (!sameAsParsed(descriptor.value, (parsed as Record<string, unknown>)[key])) return false;
  }
  return true;
}

/** "`JSON.stringify` followed by a structural compare of the parsed result to the original." */
function survivesRoundTrip(value: unknown): boolean {
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch {
    return false;
  }
  return typeof text === "string" && sameAsParsed(value, JSON.parse(text));
}

/** Every object reachable from a JsonValue. */
function objectsOf(value: unknown, into = new Set<object>()): Set<object> {
  if (value !== null && typeof value === "object") {
    into.add(value);
    for (const child of Object.values(value)) objectsOf(child, into);
  }
  return into;
}

// --- Arbitraries -------------------------------------------------------------

const anything = fc.anything({
  withBigInt: true,
  withBoxedValues: true,
  withDate: true,
  withMap: true,
  withNullPrototype: true,
  withObjectString: true,
  withSet: true,
  withSparseArray: true,
  withTypedArray: true,
  maxDepth: 3,
});

const json = fc.jsonValue({ maxDepth: 3 });

/** A path of identifier keys and array indices, so that its printed form is unambiguous. */
const path = fc.array(fc.oneof(fc.constantFrom("a", "b", "items"), fc.nat(2)), { maxLength: 4 });

function printed(segments: readonly (string | number)[]): string {
  return "$" + segments.map((segment) => (typeof segment === "number" ? `[${segment}]` : `.${segment}`)).join("");
}

/** A JsonValue-shaped tree with `leaf` at `segments`. */
function plant(segments: readonly (string | number)[], leaf: unknown, filler: unknown): unknown {
  if (segments.length === 0) return leaf;
  const [head, ...rest] = segments;
  const child = plant(rest, leaf, filler);
  if (typeof head === "number") return [...Array.from({ length: head }, () => filler), child];
  return { other: filler, [head]: child };
}

/**
 * Things that are not a JsonValue, each with the path, below the place it is
 * planted, that the reason is expected to name.
 */
const DEFECTS: Record<string, () => { value: unknown; at: (string | number)[] }> = {
  undefined: () => ({ value: undefined, at: [] }),
  NaN: () => ({ value: Number.NaN, at: [] }),
  "-Infinity": () => ({ value: Number.NEGATIVE_INFINITY, at: [] }),
  bigint: () => ({ value: 10n, at: [] }),
  symbol: () => ({ value: Symbol("s"), at: [] }),
  function: () => ({ value: () => 1, at: [] }),
  Date: () => ({ value: new Date(0), at: [] }),
  Map: () => ({ value: new Map(), at: [] }),
  "typed array": () => ({ value: new Uint8Array(2), at: [] }),
  "boxed string": () => ({ value: Object("s"), at: [] }),
  "class instance": () => ({ value: new (class Point {})(), at: [] }),
  "array subclass": () => ({ value: new (class List extends Array {})(), at: [] }),
  "object with a substituted prototype": () => ({ value: Object.create({ inherited: 1 }), at: [] }),
  // eslint-disable-next-line no-sparse-arrays
  "sparse array": () => ({ value: [1, , 3], at: [] }),
  "array with a trailing hole": () => {
    const value = [1];
    value.length = 2;
    return { value, at: [] };
  },
  "array with an extra property": () => ({ value: Object.assign([1], { extra: 1 }), at: [] }),
  "array with a symbol key": () => ({ value: Object.assign([1], { [Symbol("s")]: 1 }), at: [] }),
  "symbol key": () => ({ value: { ok: 1, [Symbol("s")]: 1 }, at: [] }),
  accessor: () => ({ value: Object.defineProperty({}, "k", { get: () => 1, enumerable: true }), at: ["k"] }),
  "accessor in an array": () => ({ value: Object.defineProperty([0], 0, { get: () => 1 }), at: [0] }),
  "non-enumerable property": () => ({ value: Object.defineProperty({}, "k", { value: 1, enumerable: false }), at: ["k"] }),
  "nested undefined": () => ({ value: { k: undefined }, at: ["k"] }),
  "undefined element": () => ({ value: [0, undefined], at: [1] }),
  "own toJSON": () => ({ value: { toJSON: () => 1 }, at: ["toJSON"] }),
  cycle: () => {
    const value: Record<string, unknown> = {};
    value.self = value;
    return { value, at: ["self"] };
  },
  "cycle through an array": () => {
    const value: unknown[] = [];
    value.push([value]);
    return { value, at: [0, 0] };
  },
};

const TRAPS = [
  "getPrototypeOf",
  "ownKeys",
  "getOwnPropertyDescriptor",
  "get",
  "has",
  "set",
  "defineProperty",
  "deleteProperty",
  "isExtensible",
] as const;
type Trap = (typeof TRAPS)[number] | "revoked";

function hostile(target: object, trap: Trap): object {
  if (trap === "revoked") {
    const { proxy, revoke } = Proxy.revocable(target, {});
    revoke();
    return proxy;
  }
  return new Proxy(target, {
    [trap]: () => {
      throw new Error(`hostile ${trap} trap`);
    },
  });
}

describe("JsonValue validation, checked against generated values", () => {
  it("agrees with the round-trip oracle, and never throws", () => {
    fc.assert(
      fc.property(anything, (value) => {
        const expected = survivesRoundTrip(value);
        const copied = toJsonValue(value);
        expect(copied.ok).toBe(expected);
        expect(describeNonJsonValue(value) === null).toBe(expected);
        expect(isJsonValue(value)).toBe(expected);
        if (!copied.ok) {
          expect(typeof copied.reason).toBe("string");
          expect(copied.resourceLimit).toBe(false);
        }
      }),
      runParameters(2000),
    );
  });

  it("copies a JsonValue into fresh plain objects that serialize to the same text", () => {
    fc.assert(
      fc.property(json, (value) => {
        const copied = toJsonValue(value);
        expect(copied.ok).toBe(true);
        if (!copied.ok) return;
        expect(JSON.stringify(copied.value)).toBe(JSON.stringify(value));
        expect(describeNonJsonValue(value)).toBeNull();
        // What is serialized is the copy: it shares no object with the original.
        const originals = objectsOf(value);
        for (const object of objectsOf(copied.value)) {
          expect(originals.has(object)).toBe(false);
          expect(Object.getPrototypeOf(object)).toBe(Array.isArray(object) ? Array.prototype : Object.prototype);
        }
      }),
      runParameters(500),
    );
  });

  it("keeps a `__proto__` key an own property of the copy", () => {
    fc.assert(
      fc.property(json, json, (inner, sibling) => {
        const value = JSON.parse(JSON.stringify({ sibling, wrapper: { ["__proto__"]: inner } })) as {
          wrapper: object;
        };
        const copied = toJsonValue(value);
        expect(copied.ok).toBe(true);
        if (!copied.ok) return;
        const wrapper = (copied.value as { wrapper: object }).wrapper;
        expect(Object.getPrototypeOf(wrapper)).toBe(Object.prototype);
        expect(Object.prototype.hasOwnProperty.call(wrapper, "__proto__")).toBe(true);
        expect(JSON.stringify(copied.value)).toBe(JSON.stringify(value));
      }),
      runParameters(200),
    );
  });

  it("rejects a value with one defect planted anywhere in it, and names the place", () => {
    fc.assert(
      fc.property(path, json, fc.constantFrom(...Object.keys(DEFECTS)), (segments, filler, defect) => {
        const { value, at } = DEFECTS[defect]();
        const root = plant(segments, value, filler);
        const where = printed([...segments, ...at]);

        const copied = toJsonValue(root);
        expect(copied.ok, defect).toBe(false);
        if (!copied.ok) expect(copied.reason.startsWith(`${where} `), `${defect}: ${copied.reason}`).toBe(true);
        const reason = describeNonJsonValue(root);
        expect(reason?.startsWith(`${where} `), `${defect}: ${reason}`).toBe(true);
        expect(isJsonValue(root)).toBe(false);
        // The same value as a command argument.
        expect(toJsonArguments([filler, root]).ok).toBe(false);
        expect(describeNonJsonArguments([filler, root])).not.toBeNull();
      }),
      runParameters(2000),
    );
  });

  it("never throws on a Proxy whose trap throws, or on a revoked one, wherever it sits", () => {
    fc.assert(
      fc.property(
        path,
        json,
        fc.oneof(fc.dictionary(fc.string(), json, { maxKeys: 3 }), fc.array(json, { maxLength: 3 })),
        fc.constantFrom<Trap>(...TRAPS, "revoked"),
        (segments, filler, target, trap) => {
          const root = plant(segments, hostile(target, trap), filler);
          const copied = toJsonValue(root);
          const reason = describeNonJsonValue(root);
          expect(isJsonValue(root)).toBe(reason === null);
          expect(copied.ok).toBe(reason === null);
          // The walker asks for the prototype and the own keys of every
          // object: a Proxy that refuses either cannot be a JsonValue.
          if (trap === "getPrototypeOf" || trap === "ownKeys" || trap === "revoked") expect(copied.ok).toBe(false);
          // A Proxy it does accept is copied from its descriptors: the copy
          // holds what the target holds.
          if (copied.ok) {
            const expected = plant(segments, target, filler);
            expect(JSON.stringify(copied.value)).toBe(JSON.stringify(expected));
          }
        },
      ),
      runParameters(2000),
    );
  });

  it("never throws on an argument list that is not a plain array", () => {
    fc.assert(
      fc.property(
        anything,
        // `null`: use the generated value as it is. The Proxy is built here,
        // not by the arbitrary: fast-check inspects the values it generates.
        fc.option(fc.constantFrom<Trap>(...TRAPS, "revoked"), { nil: null }),
        fc.array(json, { maxLength: 3 }),
        (value, trap, target) => {
          const args = trap === null ? value : hostile(target, trap);
          const copied = toJsonArguments(args);
          const reason = describeNonJsonArguments(args);
          expect(copied.ok).toBe(reason === null);
          if (copied.ok) expect(JSON.stringify(copied.value)).toBe(JSON.stringify(args));
        },
      ),
      runParameters(2000),
    );
  });

  it("applies the depth limit as a resource limit, at exactly the configured depth", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1, max: 12 }), fc.boolean(), (levels, maxDepth, arrays) => {
        let value: unknown = 0;
        for (let level = 0; level < levels; level++) value = arrays ? [value] : { k: value };
        const copied = toJsonValue(value, "$", maxDepth);
        expect(copied.ok).toBe(levels <= maxDepth);
        if (!copied.ok) expect(copied.resourceLimit).toBe(true);
        // The predicate has no limit of its own.
        expect(isJsonValue(value)).toBe(true);
        // An argument list does not count against the limit.
        expect(toJsonArguments([value], maxDepth).ok).toBe(levels <= maxDepth);
      }),
      runParameters(300),
    );
  });
});
