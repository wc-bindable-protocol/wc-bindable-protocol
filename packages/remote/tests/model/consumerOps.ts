/**
 * The operations a generated run applies to the consumer-side proxy, as plain
 * records. A record describes what to do, never the JavaScript value itself,
 * so that a counterexample prints as data and the reference model can read
 * the same record the harness executes.
 */
import fc from "fast-check";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Values that are not a `JsonValue` (SPEC-extensions.md § Design invariants, invariant 3). */
export const BAD_VALUES = [
  "undefined",
  "NaN",
  "Infinity",
  "function",
  "symbol",
  "bigint",
  "Date",
  "Map",
  "hole",
  "nestedUndefined",
  "accessor",
  "cycle",
  "instance",
] as const;
export type BadValue = (typeof BAD_VALUES)[number];

/** A value passed to a call. */
export type ValueSpec = { k: "json"; v: Json } | { k: "bad"; which: BadValue };

/** The `value` member of an inbound `update` / `return`. */
export type InboundValue =
  | { k: "absent" }
  /** Reachable through the prototype only: not an own key, so it is absent. */
  | { k: "inherited"; v: Json }
  /**
   * An own `value` key that holds `undefined`. JSON cannot produce it, a
   * hand-built envelope can. The key is present, so the message carries the
   * value `undefined` (CONFORMANCE.md vector 25).
   */
  | { k: "ownUndefined" }
  | { k: "json"; v: Json }
  | { k: "bad"; which: Exclude<BadValue, "undefined"> };

export type TimeoutSpec =
  | { k: "omitted" }
  | { k: "ms"; ms: number }
  | { k: "invalid"; which: "negative" | "NaN" | "Infinity" | "string" };

export type SignalSpec =
  | { k: "none" }
  | { k: "fresh" }
  | { k: "aborted" }
  /** An earlier signal, picked modulo the number created so far. */
  | { k: "reuse"; signal: number };

/** What a `sync` response says about one property name. */
export type Disposition = { k: "value"; v: Json } | { k: "undefined" } | { k: "failure" } | { k: "absent" };

export const REFUSED_SYNC_SHAPES = [
  "noValues",
  "valuesIsArray",
  "valuesIsNull",
  "undefinedPropertiesNotArray",
  "undefinedPropertiesHasNonString",
  "getterFailuresNotArray",
  "noCapabilities",
  "capabilitiesNotObject",
  "setAckFalse",
  "undefinedPropertiesCapabilityMissing",
  "getterFailuresCapabilityFalse",
  "noFingerprint",
  "fingerprintNotObject",
  "fingerprintNoProtocol",
  "fingerprintProtocolNotString",
  "protocolMismatch",
] as const;
export const ACCEPTED_SYNC_SHAPES = ["ok", "versionMismatch", "surfaceMismatch", "unknownFields"] as const;
export type SyncShape = (typeof REFUSED_SYNC_SHAPES)[number] | (typeof ACCEPTED_SYNC_SHAPES)[number];

export interface SyncSpec {
  shape: SyncShape;
  /** One disposition per name, in the order the response lists them. */
  props: [string, Disposition][];
  /** Leave `undefinedProperties` / `getterFailures` out when they are empty. */
  omitEmptyLists: boolean;
}

export type NameSpec = { k: "name"; v: string } | { k: "missing" } | { k: "nonString" };

/** Which pending entry a `return` / `throw` names. */
export type TargetSpec =
  /**
   * The id of a call that is awaiting its reply, counted back from the newest
   * one. When no call is, the runner turns this into `call`.
   */
  | { k: "pending"; nth: number }
  /**
   * The id of any call, counted back from the newest one: usually one that
   * has settled already, or was never sent.
   */
  | { k: "call"; call: number }
  | { k: "unknownId" }
  | { k: "missingId" }
  | { k: "nonStringId" };

export type ErrorSpec =
  | { k: "ok"; name: string; message: string; code: string | null; cause: "none" | "json" | "bad" }
  | { k: "missing" }
  | { k: "notObject" }
  | { k: "nameNotString" }
  | { k: "messageNotString" };

export const RAW_MESSAGES = ["null", "string", "array", "noType", "unknownType"] as const;
export type RawSpec = (typeof RAW_MESSAGES)[number];

export type InboundSpec =
  | { t: "sync"; sync: SyncSpec }
  | { t: "update"; name: NameSpec; value: InboundValue }
  | { t: "return"; target: TargetSpec; value: InboundValue }
  | { t: "throw"; target: TargetSpec; error: ErrorSpec }
  | { t: "raw"; which: RawSpec };

/**
 * Something done from inside the proxy's own work: while it calls a `bind()`
 * callback, or while it is inside `transport.send()`. `inbound` and `close`
 * come from the newest transport.
 */
export type ReentrantOp =
  | { t: "set"; name: string; value: ValueSpec }
  | { t: "setWithAck"; name: string; value: ValueSpec; timeout: TimeoutSpec; signal: SignalSpec }
  | { t: "invoke"; name: string; args: ValueSpec[]; timeout: TimeoutSpec; signal: SignalSpec }
  | { t: "abort"; signal: number }
  | { t: "inbound"; message: Extract<InboundSpec, { t: "sync" | "update" }> }
  /**
   * Answer the message that is being sent, before `send()` returns
   * (§ Transport adapter contract, invariant 9). Does nothing in a callback,
   * or when the message carries no id.
   */
  | { t: "reply"; value: InboundValue }
  | { t: "close" }
  | { t: "reconnect"; closeOnDispose: boolean }
  | { t: "dispose" }
  /** Arm another one, so that what this one causes is interrupted in turn. */
  | Reenter;

/** Run `ops` once, inside a later operation: at the first `at` point after `skip` others. */
export interface Reenter {
  t: "reenter";
  at: ReentryPoint;
  skip: number;
  ops: ReentrantOp[];
}

/** Where a re-entrant operation runs. */
export type ReentryPoint =
  /** In a `bind()` callback, for an event the proxy dispatches. */
  | "delivery"
  /** Inside `transport.send()`, once the transport has taken the message. */
  | "send";

export type ConsumerOp =
  | { t: "set"; name: string; value: ValueSpec }
  | { t: "setWithAck"; name: string; value: ValueSpec; timeout: TimeoutSpec; signal: SignalSpec }
  | { t: "invoke"; name: string; args: ValueSpec[]; timeout: TimeoutSpec; signal: SignalSpec }
  /** Abort a signal, counted back from the newest one. */
  | { t: "abort"; signal: number }
  | { t: "advance"; ms: number }
  /** Deliver a message. `via` counts transports back from the newest one. */
  | { t: "inbound"; via: number; message: InboundSpec }
  /** The transport reports its close. */
  | { t: "close"; via: number }
  /** The newest transport's next `send` throws. */
  | { t: "failNextSend" }
  | { t: "reconnect"; closeOnDispose: boolean }
  | { t: "dispose" }
  | { t: "bind" }
  | { t: "unbind"; subscriber: number }
  | Reenter;

export interface ConsumerRun {
  maxPreSyncQueue: number;
  syncTimeoutMs: number;
  /** The first transport reports its close from inside its own `dispose()`. */
  closeOnDispose: boolean;
  ops: ConsumerOp[];
}

/** The declaration every run uses. `ghost` and `nope` are deliberately not in it. */
export const DECLARATION = {
  protocol: "wc-bindable",
  version: 1,
  properties: [
    { name: "a", event: "a-changed" },
    { name: "b", event: "b-changed" },
    { name: "c", event: "c-changed" },
  ],
  inputs: [{ name: "x" }, { name: "y" }],
  commands: [{ name: "run" }, { name: "stop" }],
} as const;

export const DEFAULT_TIMEOUT_MS = 30_000;

// --- Arbitraries -----------------------------------------------------------

/** JSON values as `JSON.parse` would produce them: plain prototypes, no `-0`. */
const json: fc.Arbitrary<Json> = fc
  .jsonValue({ maxDepth: 2 })
  .map((value) => JSON.parse(JSON.stringify(value)) as Json);

const badValue = fc.constantFrom(...BAD_VALUES);

const valueSpec: fc.Arbitrary<ValueSpec> = fc.oneof(
  { weight: 5, arbitrary: json.map((v): ValueSpec => ({ k: "json", v })) },
  { weight: 1, arbitrary: badValue.map((which): ValueSpec => ({ k: "bad", which })) },
);

const inboundValue: fc.Arbitrary<InboundValue> = fc.oneof(
  { weight: 5, arbitrary: json.map((v): InboundValue => ({ k: "json", v })) },
  { weight: 2, arbitrary: fc.constant<InboundValue>({ k: "absent" }) },
  { weight: 1, arbitrary: json.map((v): InboundValue => ({ k: "inherited", v })) },
  { weight: 1, arbitrary: fc.constant<InboundValue>({ k: "ownUndefined" }) },
  {
    weight: 1,
    arbitrary: fc
      .constantFrom(...BAD_VALUES.filter((which): which is Exclude<BadValue, "undefined"> => which !== "undefined"))
      .map((which): InboundValue => ({ k: "bad", which })),
  },
);

const timeoutSpec: fc.Arbitrary<TimeoutSpec> = fc.oneof(
  { weight: 4, arbitrary: fc.constant<TimeoutSpec>({ k: "omitted" }) },
  { weight: 4, arbitrary: fc.constantFrom(0, 10, 30).map((ms): TimeoutSpec => ({ k: "ms", ms })) },
  {
    weight: 1,
    arbitrary: fc
      .constantFrom("negative" as const, "NaN" as const, "Infinity" as const, "string" as const)
      .map((which): TimeoutSpec => ({ k: "invalid", which })),
  },
);

const signalSpec: fc.Arbitrary<SignalSpec> = fc.oneof(
  { weight: 5, arbitrary: fc.constant<SignalSpec>({ k: "none" }) },
  { weight: 3, arbitrary: fc.constant<SignalSpec>({ k: "fresh" }) },
  { weight: 1, arbitrary: fc.constant<SignalSpec>({ k: "aborted" }) },
  { weight: 1, arbitrary: fc.nat(3).map((signal): SignalSpec => ({ k: "reuse", signal })) },
);

const disposition: fc.Arbitrary<Disposition> = fc.oneof(
  { weight: 4, arbitrary: json.map((v): Disposition => ({ k: "value", v })) },
  { weight: 3, arbitrary: fc.constant<Disposition>({ k: "undefined" }) },
  { weight: 1, arbitrary: fc.constant<Disposition>({ k: "failure" }) },
  { weight: 2, arbitrary: fc.constant<Disposition>({ k: "absent" }) },
);

const syncSpec: fc.Arbitrary<SyncSpec> = fc.record({
  shape: fc.oneof(
    { weight: 12, arbitrary: fc.constant<SyncShape>("ok") },
    { weight: 2, arbitrary: fc.constantFrom<SyncShape>("versionMismatch", "surfaceMismatch", "unknownFields") },
    { weight: 3, arbitrary: fc.constantFrom<SyncShape>(...REFUSED_SYNC_SHAPES) },
  ),
  props: fc
    .shuffledSubarray(["a", "b", "c", "ghost"], { minLength: 4 })
    .chain((names) => fc.tuple(...names.map((name) => fc.tuple(fc.constant(name), disposition)))),
  omitEmptyLists: fc.boolean(),
});

const nameSpec: fc.Arbitrary<NameSpec> = fc.oneof(
  { weight: 8, arbitrary: fc.constantFrom("a", "b", "c").map((v): NameSpec => ({ k: "name", v })) },
  { weight: 1, arbitrary: fc.constant<NameSpec>({ k: "name", v: "ghost" }) },
  { weight: 1, arbitrary: fc.constantFrom<NameSpec>({ k: "missing" }, { k: "nonString" }) },
);

const targetSpec: fc.Arbitrary<TargetSpec> = fc.oneof(
  { weight: 6, arbitrary: fc.nat(3).map((nth): TargetSpec => ({ k: "pending", nth })) },
  { weight: 2, arbitrary: fc.nat(7).map((call): TargetSpec => ({ k: "call", call })) },
  { weight: 1, arbitrary: fc.constantFrom<TargetSpec>({ k: "unknownId" }, { k: "missingId" }, { k: "nonStringId" }) },
);

const errorSpec: fc.Arbitrary<ErrorSpec> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      k: fc.constant("ok" as const),
      name: fc.constantFrom("Error", "TypeError", "NonErrorThrow"),
      message: fc.constantFrom("boom", ""),
      code: fc.constantFrom(
        null,
        "WC_BINDABLE_REMOTE_THROW",
        "WC_BINDABLE_INVALID_JSON_VALUE",
        "MYAPP_REFUSED",
        // Codes only a consumer may synthesize; in a `throw` they are application values.
        "WC_BINDABLE_DISPOSED",
        "WC_BINDABLE_TIMEOUT",
      ),
      cause: fc.constantFrom("none" as const, "json" as const, "bad" as const),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.constantFrom<ErrorSpec>(
      { k: "missing" },
      { k: "notObject" },
      { k: "nameNotString" },
      { k: "messageNotString" },
    ),
  },
);

const inboundSpec: fc.Arbitrary<InboundSpec> = fc.oneof(
  { weight: 6, arbitrary: syncSpec.map((sync): InboundSpec => ({ t: "sync", sync })) },
  {
    weight: 6,
    arbitrary: fc.record({ t: fc.constant("update" as const), name: nameSpec, value: inboundValue }),
  },
  {
    weight: 6,
    arbitrary: fc.record({ t: fc.constant("return" as const), target: targetSpec, value: inboundValue }),
  },
  {
    weight: 5,
    arbitrary: fc.record({ t: fc.constant("throw" as const), target: targetSpec, error: errorSpec }),
  },
  { weight: 1, arbitrary: fc.constantFrom(...RAW_MESSAGES).map((which): InboundSpec => ({ t: "raw", which })) },
);

/** Mostly the newest transport; now and then one the proxy no longer uses. */
const via = fc.oneof({ weight: 9, arbitrary: fc.constant(0) }, { weight: 1, arbitrary: fc.nat(2) });

const inputName = fc.oneof(
  { weight: 8, arbitrary: fc.constantFrom("x", "y") },
  { weight: 1, arbitrary: fc.constant("nope") },
);
const commandName = fc.oneof(
  { weight: 8, arbitrary: fc.constantFrom("run", "stop") },
  { weight: 1, arbitrary: fc.constant("nope") },
);

const reentrantUpdate: fc.Arbitrary<ReentrantOp> = fc
  .record({ t: fc.constant("update" as const), name: nameSpec, value: inboundValue })
  .map((message): ReentrantOp => ({ t: "inbound", message }));

const reentrantOp: fc.Arbitrary<ReentrantOp> = fc.oneof(
  { weight: 4, arbitrary: fc.record({ t: fc.constant("set" as const), name: inputName, value: valueSpec }) },
  {
    weight: 5,
    arbitrary: fc.record({
      t: fc.constant("setWithAck" as const),
      name: inputName,
      value: valueSpec,
      timeout: timeoutSpec,
      signal: signalSpec,
    }),
  },
  {
    weight: 5,
    arbitrary: fc.record({
      t: fc.constant("invoke" as const),
      name: commandName,
      args: fc.array(valueSpec, { maxLength: 2 }),
      timeout: timeoutSpec,
      signal: signalSpec,
    }),
  },
  { weight: 2, arbitrary: fc.record({ t: fc.constant("abort" as const), signal: fc.nat(3) }) },
  { weight: 6, arbitrary: reentrantUpdate },
  { weight: 2, arbitrary: syncSpec.map((sync): ReentrantOp => ({ t: "inbound", message: { t: "sync", sync } })) },
  { weight: 3, arbitrary: inboundValue.map((value): ReentrantOp => ({ t: "reply", value })) },
  { weight: 1, arbitrary: fc.constant<ReentrantOp>({ t: "close" }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant("reconnect" as const), closeOnDispose: fc.boolean() }) },
  { weight: 1, arbitrary: fc.constant<ReentrantOp>({ t: "dispose" }) },
);

const reenter: fc.Arbitrary<Reenter> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      t: fc.constant("reenter" as const),
      at: fc.constantFrom<ReentryPoint>("delivery", "send"),
      skip: fc.nat(2),
      ops: fc.array(reentrantOp, { minLength: 1, maxLength: 3 }),
    }),
  },
  {
    // A burst of updates from a callback, and a callback for one of them that
    // does something in turn. Independent operations rarely line up like this,
    // and this is where a held update was overtaken.
    weight: 1,
    arbitrary: fc
      .record({
        burst: fc.array(reentrantUpdate, { minLength: 2, maxLength: 3 }),
        skip: fc.nat(3),
        ops: fc.array(fc.oneof(reentrantUpdate, reentrantOp), { minLength: 1, maxLength: 2 }),
      })
      .map(({ burst, skip, ops }): Reenter => ({
        t: "reenter",
        at: "delivery",
        skip: 0,
        ops: [...burst, { t: "reenter", at: "delivery", skip, ops }],
      })),
  },
);

const consumerOp: fc.Arbitrary<ConsumerOp> = fc.oneof(
  { weight: 6, arbitrary: fc.record({ t: fc.constant("set" as const), name: inputName, value: valueSpec }) },
  {
    weight: 8,
    arbitrary: fc.record({
      t: fc.constant("setWithAck" as const),
      name: inputName,
      value: valueSpec,
      timeout: timeoutSpec,
      signal: signalSpec,
    }),
  },
  {
    weight: 8,
    arbitrary: fc.record({
      t: fc.constant("invoke" as const),
      name: commandName,
      args: fc.array(valueSpec, { maxLength: 2 }),
      timeout: timeoutSpec,
      signal: signalSpec,
    }),
  },
  { weight: 3, arbitrary: fc.record({ t: fc.constant("abort" as const), signal: fc.nat(3) }) },
  {
    weight: 6,
    // Coarse steps, so that a deadline often falls between two of them.
    arbitrary: fc.record({ t: fc.constant("advance" as const), ms: fc.constantFrom(0, 5, 10, 20, 30_000) }),
  },
  { weight: 22, arbitrary: fc.record({ t: fc.constant("inbound" as const), via, message: inboundSpec }) },
  { weight: 4, arbitrary: fc.record({ t: fc.constant("close" as const), via }) },
  { weight: 1, arbitrary: fc.constant<ConsumerOp>({ t: "failNextSend" }) },
  { weight: 5, arbitrary: fc.record({ t: fc.constant("reconnect" as const), closeOnDispose: fc.boolean() }) },
  { weight: 1, arbitrary: fc.constant<ConsumerOp>({ t: "dispose" }) },
  { weight: 2, arbitrary: fc.constant<ConsumerOp>({ t: "bind" }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant("unbind" as const), subscriber: fc.nat(2) }) },
  { weight: 10, arbitrary: reenter },
);

export const consumerRun: fc.Arbitrary<ConsumerRun> = fc.record({
  // The small values make a full queue and a late `sync` response reachable.
  maxPreSyncQueue: fc.constantFrom(2, 1024, 1024, 1024),
  syncTimeoutMs: fc.constantFrom(25, 30_000, 30_000, 30_000),
  closeOnDispose: fc.boolean(),
  // `size: "max"`: without it fast-check keeps arrays to about five entries,
  // too short to reach a reconnect or a deadline that falls after a drain.
  ops: fc.array(consumerOp, { maxLength: 60, size: "max" }),
});
