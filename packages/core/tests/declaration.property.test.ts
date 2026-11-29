// @vitest-environment node
/**
 * Property-based tests for the discovery helpers. The oracle is the list of
 * conditions in SPEC.md § Discovery API: a declaration built to satisfy every
 * one of them is returned as it is, one with a single condition broken is
 * not, and nothing a target can be makes the helpers throw.
 *
 * To replay a failure, pass the seed and path it printed back through
 * `FC_SEED` and `FC_PATH`; `FC_NUM_RUNS` changes the number of runs.
 */
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { getWcBindableDeclaration, isWcBindable } from "../src/index.js";

// Room for a soak run (`FC_NUM_RUNS=20000`); the default number of runs takes well under a second.
vi.setConfig({ testTimeout: 120_000 });

function runParameters<T>(defaultNumRuns: number): fc.Parameters<T> {
  const env = process.env;
  const parameters: fc.Parameters<T> = { numRuns: env.FC_NUM_RUNS ? Number(env.FC_NUM_RUNS) : defaultNumRuns };
  if (env.FC_SEED) parameters.seed = Number(env.FC_SEED);
  if (env.FC_PATH) parameters.path = env.FC_PATH;
  return parameters;
}

type Declaration = Record<string, unknown> & {
  properties: Record<string, unknown>[];
  inputs?: Record<string, unknown>[];
  commands?: Record<string, unknown>[];
};

// --- A declaration that satisfies the Schema -------------------------------

const name = fc.string({ minLength: 1, maxLength: 8 });

/** Fields the Schema does not define: adapters MUST ignore them. */
const unknownFields = fc.dictionary(
  fc.constantFrom("x-vendor", "description", "deprecated", "since"),
  fc.anything(),
  { maxKeys: 2 },
);

const propertyDescriptor = fc.record(
  {
    name,
    event: name,
    getter: fc.constantFrom(undefined, (event: Event) => (event as CustomEvent).detail),
  },
  { requiredKeys: ["name", "event"] },
);
const inputDescriptor = fc.record({ name, attribute: fc.string() }, { requiredKeys: ["name"] });
const commandDescriptor = fc.record(
  { name, async: fc.boolean(), requires: fc.array(name, { maxLength: 3 }) },
  { requiredKeys: ["name"] },
);

/** Descriptors with unique names, each possibly carrying unknown fields. */
function namedList<T extends { name: string }>(descriptor: fc.Arbitrary<T>): fc.Arbitrary<Record<string, unknown>[]> {
  return fc
    .uniqueArray(fc.tuple(descriptor, unknownFields), { maxLength: 4, selector: ([entry]) => entry.name })
    .map((entries) => entries.map(([entry, extra]) => ({ ...extra, ...entry })));
}

const validDeclaration: fc.Arbitrary<Declaration> = fc
  .tuple(
    fc.record(
      {
        protocol: fc.constant("wc-bindable"),
        version: fc.integer({ min: 1, max: 1_000_000 }),
        properties: namedList(propertyDescriptor),
        inputs: namedList(inputDescriptor),
        commands: namedList(commandDescriptor),
      },
      { requiredKeys: ["protocol", "version", "properties"] },
    ),
    unknownFields,
  )
  .map(([declaration, extra]) => ({ ...extra, ...declaration }) as Declaration);

/** A target whose `constructor.wcBindable` is the declaration. */
function targetFor(declaration: unknown): EventTarget {
  class Target extends EventTarget {
    static wcBindable = declaration;
  }
  return new Target();
}

// --- One broken condition ---------------------------------------------------

/**
 * Break exactly one condition of § Discovery API. Returns `null` when the
 * declaration offers no place for this defect (no input to break, say).
 */
const DEFECTS: Record<string, (declaration: Declaration) => unknown | null> = {
  "protocol is another identifier": (d) => ({ ...d, protocol: "wc-bindable-2" }),
  "protocol is missing": ({ protocol: _protocol, ...rest }) => rest,
  "protocol is not a string": (d) => ({ ...d, protocol: 1 }),
  "version is not an integer": (d) => ({ ...d, version: 1.5 }),
  "version is below 1": (d) => ({ ...d, version: 0 }),
  "version is NaN": (d) => ({ ...d, version: Number.NaN }),
  "version is Infinity": (d) => ({ ...d, version: Number.POSITIVE_INFINITY }),
  "version is a numeric string": (d) => ({ ...d, version: "1" }),
  "version is missing": ({ version: _version, ...rest }) => rest,
  "properties is missing": ({ properties: _properties, ...rest }) => rest,
  "properties is an object": (d) => ({ ...d, properties: { 0: d.properties[0], length: 1 } }),
  "a property descriptor is null": (d) => ({ ...d, properties: [...d.properties, null] }),
  "a property descriptor is a string": (d) => ({ ...d, properties: [...d.properties, "value"] }),
  "properties has a hole": (d) => {
    const properties = [...d.properties];
    properties.length += 1;
    return { ...d, properties };
  },
  "a property has no name": (d) => ({ ...d, properties: [...d.properties, { event: "e" }] }),
  "a property has an empty name": (d) => ({ ...d, properties: [...d.properties, { name: "", event: "e" }] }),
  "a property name is not a string": (d) => ({ ...d, properties: [...d.properties, { name: 1, event: "e" }] }),
  "a property has no event": (d) => ({ ...d, properties: [...d.properties, { name: "fresh-name" }] }),
  "a property has an empty event": (d) => ({ ...d, properties: [...d.properties, { name: "fresh-name", event: "" }] }),
  "a property getter is not a function": (d) => ({
    ...d,
    properties: [...d.properties, { name: "fresh-name", event: "e", getter: "detail" }],
  }),
  "a property name is duplicated": (d) =>
    d.properties.length === 0 ? null : { ...d, properties: [...d.properties, { ...d.properties[0] }] },
  "inputs is not an array": (d) => ({ ...d, inputs: { name: "x" } }),
  "an input has no name": (d) => ({ ...d, inputs: [...(d.inputs ?? []), {}] }),
  "an input has an empty name": (d) => ({ ...d, inputs: [...(d.inputs ?? []), { name: "" }] }),
  "an input attribute is not a string": (d) => ({ ...d, inputs: [...(d.inputs ?? []), { name: "fresh-name", attribute: 1 }] }),
  "an input name is duplicated": (d) =>
    !d.inputs || d.inputs.length === 0 ? null : { ...d, inputs: [...d.inputs, { ...d.inputs[0] }] },
  "inputs has a hole": (d) => {
    const inputs = [...(d.inputs ?? [])];
    inputs.length += 1;
    return { ...d, inputs };
  },
  "commands is not an array": (d) => ({ ...d, commands: "run" }),
  "a command has no name": (d) => ({ ...d, commands: [...(d.commands ?? []), { async: true }] }),
  "a command async is not a boolean": (d) => ({ ...d, commands: [...(d.commands ?? []), { name: "fresh-name", async: "yes" }] }),
  "a command requires is not an array": (d) => ({
    ...d,
    commands: [...(d.commands ?? []), { name: "fresh-name", requires: "url" }],
  }),
  "a command requires holds an empty string": (d) => ({
    ...d,
    commands: [...(d.commands ?? []), { name: "fresh-name", requires: ["url", ""] }],
  }),
  "a command requires holds a non-string": (d) => ({
    ...d,
    commands: [...(d.commands ?? []), { name: "fresh-name", requires: [1] }],
  }),
  "a command requires has a hole": (d) => {
    const requires = ["url"];
    requires.length = 2;
    return { ...d, commands: [...(d.commands ?? []), { name: "fresh-name", requires }] };
  },
  "a command name is duplicated": (d) =>
    !d.commands || d.commands.length === 0 ? null : { ...d, commands: [...d.commands, { ...d.commands[0] }] },
};

/** "fresh-name" must not collide with a generated name, or the defect would be a duplicate instead. */
function withoutFreshName(declaration: Declaration): boolean {
  const lists = [declaration.properties, declaration.inputs ?? [], declaration.commands ?? []];
  return lists.every((list) => list.every((entry) => entry.name !== "fresh-name"));
}

// --- Hostile targets ----------------------------------------------------------

const TRAPS = ["get", "has", "ownKeys", "getOwnPropertyDescriptor", "getPrototypeOf"] as const;
type Trap = (typeof TRAPS)[number];

/** A Proxy over `value` whose one trap throws, or one that has been revoked. */
function hostile(value: object, trap: Trap | "revoked"): object {
  if (trap === "revoked") {
    const { proxy, revoke } = Proxy.revocable(value, {});
    revoke();
    return proxy;
  }
  return new Proxy(value, {
    [trap]: () => {
      throw new Error(`hostile ${trap} trap`);
    },
  });
}

const NODES = ["target", "constructor", "declaration", "properties", "a property", "inputs", "a requires list"] as const;
type Node = (typeof NODES)[number];

/** Build a target for the declaration with one node replaced by a hostile Proxy. */
function hostileTarget(declaration: Declaration, node: Node, trap: Trap | "revoked"): unknown {
  let wcBindable: object = declaration;
  switch (node) {
    case "properties":
      wcBindable = { ...declaration, properties: hostile(declaration.properties, trap) };
      break;
    case "a property":
      wcBindable = {
        ...declaration,
        properties: [...declaration.properties, hostile({ name: "hostile", event: "e" }, trap)],
      };
      break;
    case "inputs":
      wcBindable = { ...declaration, inputs: hostile(declaration.inputs ?? [], trap) };
      break;
    case "a requires list":
      wcBindable = {
        ...declaration,
        commands: [...(declaration.commands ?? []), { name: "hostile", requires: hostile(["url"], trap) }],
      };
      break;
    case "declaration":
      wcBindable = hostile(declaration, trap);
      break;
    default:
      break;
  }
  class Target extends EventTarget {
    static wcBindable = wcBindable;
  }
  const target = new Target();
  if (node === "constructor") {
    Object.defineProperty(target, "constructor", { value: hostile(Target, trap) });
  }
  return node === "target" ? hostile(target, trap) : target;
}

describe("discovery, checked against generated declarations", () => {
  it("returns a declaration that satisfies the Schema as it is, unknown fields and all", () => {
    fc.assert(
      fc.property(validDeclaration, (declaration) => {
        const target = targetFor(declaration);
        expect(getWcBindableDeclaration(target)).toBe(declaration);
        expect(isWcBindable(target)).toBe(true);
      }),
      runParameters(300),
    );
  });

  it("rejects a declaration with one condition of the Discovery API broken", () => {
    fc.assert(
      fc.property(
        validDeclaration.filter(withoutFreshName),
        fc.constantFrom(...Object.keys(DEFECTS)),
        (declaration, defect) => {
          const broken = DEFECTS[defect](declaration);
          fc.pre(broken !== null);
          const target = targetFor(broken);
          expect(getWcBindableDeclaration(target), defect).toBeUndefined();
          expect(isWcBindable(target), defect).toBe(false);
        },
      ),
      runParameters(1000),
    );
  });

  it("rejects a valid declaration on a target that cannot be listened to", () => {
    fc.assert(
      fc.property(validDeclaration, fc.constantFrom("addEventListener", "removeEventListener"), (declaration, missing) => {
        const target: Record<string, unknown> = {
          constructor: { wcBindable: declaration },
          addEventListener: () => {},
          removeEventListener: () => {},
        };
        delete target[missing];
        expect(getWcBindableDeclaration(target)).toBeUndefined();
      }),
      runParameters(100),
    );
  });

  it("accepts values read through accessors and symbol-keyed fields it does not know", () => {
    fc.assert(
      fc.property(validDeclaration, (declaration) => {
        const viaAccessors = Object.defineProperties(
          { [Symbol("meta")]: 1 },
          Object.fromEntries(
            Object.entries(declaration).map(([key, value]) => [key, { get: () => value, enumerable: true }]),
          ),
        );
        expect(getWcBindableDeclaration(targetFor(viaAccessors))).toBe(viaAccessors);
      }),
      runParameters(100),
    );
  });

  it("never throws, whatever it is handed", () => {
    fc.assert(
      fc.property(
        fc.anything({
          withBigInt: true,
          withBoxedValues: true,
          withDate: true,
          withMap: true,
          withNullPrototype: true,
          withObjectString: true,
          withSet: true,
          withSparseArray: true,
          withTypedArray: true,
          withUnicodeString: true,
        }),
        (value) => {
          // As the target itself, and as the declaration of a real EventTarget.
          for (const target of [value, targetFor(value)]) {
            const declaration = getWcBindableDeclaration(target);
            expect(isWcBindable(target)).toBe(declaration !== undefined);
          }
        },
      ),
      runParameters(1000),
    );
  });

  it("never throws on a Proxy whose trap throws, or on a revoked one, wherever it sits", () => {
    fc.assert(
      fc.property(
        validDeclaration,
        fc.constantFrom(...NODES),
        fc.constantFrom<Trap | "revoked">(...TRAPS, "revoked"),
        (declaration, node, trap) => {
          const target = hostileTarget(declaration, node, trap);
          const found = getWcBindableDeclaration(target);
          expect(isWcBindable(target)).toBe(found !== undefined);
          // Every read goes through `get`, so a `get` trap that throws, like a
          // revoked Proxy, cannot yield a declaration.
          if (trap === "get" || trap === "revoked") expect(found).toBeUndefined();
        },
      ),
      runParameters(1000),
    );
  });

  it("never throws on an accessor that throws, on the declaration or on a descriptor", () => {
    const thrower = {
      get: () => {
        throw new Error("hostile accessor");
      },
      enumerable: true,
    };
    fc.assert(
      fc.property(
        validDeclaration,
        fc.constantFrom("protocol", "version", "properties", "inputs", "commands", "name", "event", "getter"),
        (declaration, key) => {
          const onDescriptor = key === "name" || key === "event" || key === "getter";
          const broken = onDescriptor
            ? { ...declaration, properties: [...declaration.properties, Object.defineProperty({ name: "n", event: "e" }, key, thrower)] }
            : Object.defineProperty({ ...declaration }, key, thrower);
          expect(getWcBindableDeclaration(targetFor(broken))).toBeUndefined();
        },
      ),
      runParameters(300),
    );
  });
});
