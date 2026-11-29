/**
 * The operations a generated run applies to the producer-side shell and to
 * the scripted Core behind it, as plain records (see consumerOps.ts for why
 * they are records).
 *
 * The Core is test apparatus with a fixed, simple behavior:
 * - properties `a` (default getter: the event's `detail`), and `b` and `c`,
 *   which share one event and read `detail.b` / `detail.c`;
 * - input `x`, whose setter also stores the value as property `a` and
 *   dispatches `a`'s change event, the way a real Core echoes an input;
 * - input `y`, whose setter does what the last `script` operation said;
 * - command `run` (synchronous, scripted), command `job` (returns a promise
 *   the run settles later), and command `missing`, declared but not a method.
 */
import fc from "fast-check";
import { BAD_VALUES } from "./consumerOps.js";
import type { BadValue, Json } from "./consumerOps.js";

export type PropertyName = "a" | "b" | "c";

/** What an event getter, a command or a snapshot read yields. */
export type Yield = { k: "json"; v: Json } | { k: "undefined" } | { k: "bad"; which: Exclude<BadValue, "undefined"> };

/** What a thrown value looks like. */
export type ThrowSpec =
  | { k: "error"; name: string; message: string; code: string | null }
  /** Not an `Error`: canonicalized as `NonErrorThrow`. */
  | { k: "value"; v: string | number | boolean | null | { a: number } };

/** Something a property getter does when a snapshot reads it. */
export type ReadEffect =
  | { e: "emitA"; value: Yield }
  | { e: "emitBC"; detail: BcDetail }
  | { e: "inbound"; message: ClientSpec }
  | { e: "dispose" }
  | { e: "close" };

/** What reading a declared property does. */
export type PropertyState =
  /** `name in core` is false. */
  | { k: "absent" }
  | { k: "yields"; value: Yield }
  | { k: "throws" }
  /** An accessor that runs the effects, then yields. */
  | { k: "effects"; effects: ReadEffect[]; then: Yield };

/** The `detail` of the event `b` and `c` share. `null` makes both getters throw. */
export type BcDetail = null | { b: Yield; c: Yield };

export type IdSpec =
  | { k: "none" }
  /** A new id. */
  | { k: "fresh" }
  /** The id of a call that has not been answered, counted back from the newest; a new id when there is none. */
  | { k: "unanswered"; nth: number }
  | { k: "empty" }
  | { k: "nonString" }
  /** Filled in by the runner. */
  | { k: "id"; id: string };

export type SetFault =
  | "none"
  | "undeclared"
  | "nameNotString"
  | "nameMissing"
  | "valueMissing"
  | "valueOwnUndefined"
  | "valueBad";

export type CmdFault = "none" | "undeclared" | "nameNotString" | "argsNotArray" | "argsMissing" | "argBad";

export type ClientSpec =
  | { t: "sync" }
  | { t: "set"; id: IdSpec; name: "x" | "y"; value: Json; fault: SetFault }
  | { t: "cmd"; id: IdSpec; name: "run" | "job" | "missing"; args: Json[]; fault: CmdFault }
  | { t: "raw"; which: "null" | "string" | "noType" | "unknownType" };

/** What the `y` setter does. */
export type SetterScript = { k: "ok" } | { k: "throws"; thrown: ThrowSpec };

/** What `run` does. */
export type RunScript =
  | { k: "returns"; value: Yield }
  /** Returns a promise that is already resolved with the value. */
  | { k: "resolves"; value: Yield }
  | { k: "throws"; thrown: ThrowSpec }
  /** Disposes the shell from inside the command, then returns. */
  | { k: "disposes" };

export type JobOutcome = { k: "resolve"; value: Yield } | { k: "reject"; thrown: ThrowSpec };

export type ShellOp =
  | { t: "inbound"; message: ClientSpec }
  | { t: "emitA"; value: Yield }
  | { t: "emitBC"; detail: BcDetail }
  | { t: "state"; property: PropertyName; state: PropertyState }
  | { t: "scriptY"; script: SetterScript }
  | { t: "scriptRun"; script: RunScript }
  /** Settle a `job` that is still running, counted back from the newest. */
  | { t: "settleJob"; nth: number; outcome: JobOutcome }
  | { t: "failNextSend" }
  | { t: "close" }
  | { t: "dispose" };

export interface ShellRun {
  /** The transport reports its close from inside its own `dispose()`. */
  closeOnDispose: boolean;
  /** What the three properties read like when the shell is constructed. */
  initial: Record<PropertyName, PropertyState>;
  ops: ShellOp[];
}

// --- Arbitraries -----------------------------------------------------------

const json: fc.Arbitrary<Json> = fc
  .jsonValue({ maxDepth: 2 })
  .map((value) => JSON.parse(JSON.stringify(value)) as Json);

const badWhich = fc.constantFrom(
  ...BAD_VALUES.filter((which): which is Exclude<BadValue, "undefined"> => which !== "undefined"),
);

const yieldSpec: fc.Arbitrary<Yield> = fc.oneof(
  { weight: 6, arbitrary: json.map((v): Yield => ({ k: "json", v })) },
  { weight: 2, arbitrary: fc.constant<Yield>({ k: "undefined" }) },
  { weight: 1, arbitrary: badWhich.map((which): Yield => ({ k: "bad", which })) },
);

const throwSpec: fc.Arbitrary<ThrowSpec> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      k: fc.constant("error" as const),
      // An empty `name` is canonicalized to "Error".
      name: fc.constantFrom("Error", "RangeError", ""),
      message: fc.constantFrom("boom", ""),
      code: fc.constantFrom(null, "MYAPP_REFUSED", "WC_BINDABLE_REMOTE_THROW"),
    }),
  },
  {
    weight: 1,
    arbitrary: fc
      .constantFrom<string | number | boolean | null | { a: number }>("oops", 42, true, null, { a: 1 })
      .map((v): ThrowSpec => ({ k: "value", v })),
  },
);

const bcDetail: fc.Arbitrary<BcDetail> = fc.oneof(
  { weight: 1, arbitrary: fc.constant<BcDetail>(null) },
  { weight: 6, arbitrary: fc.record({ b: yieldSpec, c: yieldSpec }) },
);

const idSpec: fc.Arbitrary<IdSpec> = fc.oneof(
  { weight: 8, arbitrary: fc.constant<IdSpec>({ k: "fresh" }) },
  { weight: 2, arbitrary: fc.nat(2).map((nth): IdSpec => ({ k: "unanswered", nth })) },
  { weight: 1, arbitrary: fc.constantFrom<IdSpec>({ k: "empty" }, { k: "nonString" }) },
);

const setSpec: fc.Arbitrary<ClientSpec> = fc.record({
  t: fc.constant("set" as const),
  id: fc.oneof({ weight: 1, arbitrary: fc.constant<IdSpec>({ k: "none" }) }, { weight: 2, arbitrary: idSpec }),
  name: fc.constantFrom("x" as const, "y" as const),
  value: json,
  fault: fc.oneof(
    { weight: 6, arbitrary: fc.constant<SetFault>("none") },
    {
      weight: 2,
      arbitrary: fc.constantFrom<SetFault>(
        "undeclared",
        "nameNotString",
        "nameMissing",
        "valueMissing",
        "valueOwnUndefined",
        "valueBad",
      ),
    },
  ),
});

const cmdSpec: fc.Arbitrary<ClientSpec> = fc.record({
  t: fc.constant("cmd" as const),
  id: fc.oneof({ weight: 12, arbitrary: idSpec }, { weight: 1, arbitrary: fc.constant<IdSpec>({ k: "none" }) }),
  name: fc.oneof(
    { weight: 4, arbitrary: fc.constant("run" as const) },
    { weight: 4, arbitrary: fc.constant("job" as const) },
    { weight: 1, arbitrary: fc.constant("missing" as const) },
  ),
  args: fc.array(json, { maxLength: 2 }),
  fault: fc.oneof(
    { weight: 6, arbitrary: fc.constant<CmdFault>("none") },
    {
      weight: 2,
      arbitrary: fc.constantFrom<CmdFault>("undeclared", "nameNotString", "argsNotArray", "argsMissing", "argBad"),
    },
  ),
});

const clientSpec: fc.Arbitrary<ClientSpec> = fc.oneof(
  { weight: 4, arbitrary: fc.constant<ClientSpec>({ t: "sync" }) },
  { weight: 6, arbitrary: setSpec },
  { weight: 8, arbitrary: cmdSpec },
  {
    weight: 1,
    arbitrary: fc
      .constantFrom("null" as const, "string" as const, "noType" as const, "unknownType" as const)
      .map((which): ClientSpec => ({ t: "raw", which })),
  },
);

const readEffect: fc.Arbitrary<ReadEffect> = fc.oneof(
  { weight: 4, arbitrary: yieldSpec.map((value): ReadEffect => ({ e: "emitA", value })) },
  { weight: 4, arbitrary: bcDetail.map((detail): ReadEffect => ({ e: "emitBC", detail })) },
  { weight: 6, arbitrary: clientSpec.map((message): ReadEffect => ({ e: "inbound", message })) },
  { weight: 1, arbitrary: fc.constantFrom<ReadEffect>({ e: "dispose" }, { e: "close" }) },
);

const propertyState: fc.Arbitrary<PropertyState> = fc.oneof(
  { weight: 6, arbitrary: yieldSpec.map((value): PropertyState => ({ k: "yields", value })) },
  { weight: 2, arbitrary: fc.constant<PropertyState>({ k: "absent" }) },
  { weight: 1, arbitrary: fc.constant<PropertyState>({ k: "throws" }) },
  {
    weight: 4,
    arbitrary: fc.record({
      k: fc.constant("effects" as const),
      effects: fc.array(readEffect, { minLength: 1, maxLength: 3 }),
      then: yieldSpec,
    }),
  },
);

const shellOp: fc.Arbitrary<ShellOp> = fc.oneof(
  { weight: 24, arbitrary: clientSpec.map((message): ShellOp => ({ t: "inbound", message })) },
  { weight: 5, arbitrary: yieldSpec.map((value): ShellOp => ({ t: "emitA", value })) },
  { weight: 5, arbitrary: bcDetail.map((detail): ShellOp => ({ t: "emitBC", detail })) },
  {
    weight: 6,
    arbitrary: fc.record({
      t: fc.constant("state" as const),
      property: fc.constantFrom<PropertyName>("a", "b", "c"),
      state: propertyState,
    }),
  },
  {
    weight: 2,
    arbitrary: fc
      .oneof(
        fc.constant<SetterScript>({ k: "ok" }),
        throwSpec.map((thrown): SetterScript => ({ k: "throws", thrown })),
      )
      .map((script): ShellOp => ({ t: "scriptY", script })),
  },
  {
    weight: 4,
    arbitrary: fc
      .oneof(
        { weight: 4, arbitrary: yieldSpec.map((value): RunScript => ({ k: "returns", value })) },
        { weight: 2, arbitrary: yieldSpec.map((value): RunScript => ({ k: "resolves", value })) },
        { weight: 3, arbitrary: throwSpec.map((thrown): RunScript => ({ k: "throws", thrown })) },
        { weight: 1, arbitrary: fc.constant<RunScript>({ k: "disposes" }) },
      )
      .map((script): ShellOp => ({ t: "scriptRun", script })),
  },
  {
    weight: 6,
    arbitrary: fc.record({
      t: fc.constant("settleJob" as const),
      nth: fc.nat(2),
      outcome: fc.oneof(
        yieldSpec.map((value): JobOutcome => ({ k: "resolve", value })),
        throwSpec.map((thrown): JobOutcome => ({ k: "reject", thrown })),
      ),
    }),
  },
  { weight: 1, arbitrary: fc.constant<ShellOp>({ t: "failNextSend" }) },
  { weight: 1, arbitrary: fc.constant<ShellOp>({ t: "close" }) },
  { weight: 1, arbitrary: fc.constant<ShellOp>({ t: "dispose" }) },
);

export const shellRun: fc.Arbitrary<ShellRun> = fc.record({
  closeOnDispose: fc.boolean(),
  initial: fc.record({ a: propertyState, b: propertyState, c: propertyState }),
  // `size: "max"`: see consumerOps.ts.
  ops: fc.array(shellOp, { maxLength: 40, size: "max" }),
});
