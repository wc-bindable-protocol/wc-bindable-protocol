/**
 * Reference model of the producer-side shell, together with the scripted
 * Core it serves (shellOps.ts describes that Core).
 *
 * Written from SPEC-extensions.md, not from RemoteShellProxy.ts: each rule
 * below names the section it comes from. See consumerModel.ts for how to
 * read a disagreement.
 *
 * What the model leaves out: log output, the `stack` and `cause` of a
 * `throw` (off by default), and the depth limit.
 *
 * Where the spec leaves a choice open, the model takes the one named here:
 * - A `sync` request that arrives while a snapshot is being built is
 *   answered by that snapshot (§ Producer-side shell lifecycle: MAY).
 * - A duplicate of an unanswered id is logged and dropped (the default of
 *   the two routes in § Message types — client → server).
 * - A message the transport fails to take is lost, and the shell carries on.
 *   The spec says what follows for a `sync` response only.
 * - When a message is malformed in its id, nothing else about it is looked
 *   at; a message never carries more than one other fault.
 */
import type { Json } from "./consumerOps.js";
import type {
  BcDetail,
  ClientSpec,
  JobOutcome,
  PropertyName,
  PropertyState,
  ReadEffect,
  RunScript,
  SetterScript,
  ThrowSpec,
  Yield,
} from "./shellOps.js";

const PROPERTIES: readonly PropertyName[] = ["a", "b", "c"];

export const FINGERPRINT = {
  protocol: "wc-bindable",
  version: 1,
  properties: ["a", "b", "c"],
  inputs: ["x", "y"],
  commands: ["job", "missing", "run"],
};

/** A message as the peer receives it. */
export type Wire =
  | {
      type: "sync";
      values: Record<string, Json>;
      /** Sorted; an absent field reads as an empty list. */
      undefinedProperties: string[];
      getterFailures: string[];
      capabilities: { setAck: true; undefinedProperties: true; getterFailures: true };
      declarationFingerprint: typeof FINGERPRINT;
    }
  | { type: "update"; name: string; value?: Json }
  | { type: "return"; id: string; value?: Json }
  /** `name` and `message` are given for an application error; a shell-built error pins its `code` only. */
  | { type: "throw"; id: string; error: { code: string | undefined; name?: string; message?: string } };

/** What the shell did to the Core. */
export type CoreEntry = ["set", string, Json] | ["call", string, Json[]];

/** § Producer-side shell lifecycle. */
export type ShellLifecycle = "Active" | "BuildingSyncSnapshot" | "Disposed";

export class ShellModel {
  lifecycle: ShellLifecycle = "Active";
  readonly outbound: Wire[] = [];
  readonly coreLog: CoreEntry[] = [];
  /** How many times the shell released the transport. */
  released = 0;

  private failNextSend = false;
  /** Updates produced while a snapshot is being built. */
  private buffered: Wire[] = [];
  /** § Message types — client → server: ids of calls that have not been answered. */
  private readonly unanswered = new Set<string>();
  /** `job` calls in the order they started. */
  private readonly jobs: { id: string; running: boolean }[] = [];
  /**
   * Replies that wait for a promise the Core returned already resolved. They
   * go out once the code that is running has finished, in order.
   */
  private later: (() => void)[] = [];

  // The scripted Core.
  private readonly properties: Record<PropertyName, PropertyState>;
  private setterY: SetterScript = { k: "ok" };
  private run: RunScript = { k: "returns", value: { k: "undefined" } };

  constructor(initial: Record<PropertyName, PropertyState>) {
    this.properties = { ...initial };
  }

  // --- Transport ----------------------------------------------------------

  /** Hand a message to the transport. `false` when nothing reached it. */
  private send(message: Wire): boolean {
    // Disposed: nothing is sent.
    if (this.lifecycle === "Disposed") return false;
    if (this.failNextSend) {
      this.failNextSend = false;
      return false;
    }
    this.outbound.push(message);
    return true;
  }

  armSendFailure(): void {
    if (this.lifecycle !== "Disposed") this.failNextSend = true;
  }

  /** `dispose()`, or the transport reporting its close: both lead to Disposed, once. */
  dispose(): void {
    if (this.lifecycle === "Disposed") return;
    this.lifecycle = "Disposed";
    this.buffered = [];
    this.released++;
  }

  // --- Inbound ------------------------------------------------------------

  inbound(message: ClientSpec): void {
    // Disposed: an inbound message is ignored before anything is looked at.
    if (this.lifecycle === "Disposed") return;
    switch (message.t) {
      case "sync":
        // One snapshot at a time: a request that arrives during a build is
        // answered by the response being built.
        if (this.lifecycle === "BuildingSyncSnapshot") return;
        return this.snapshot();
      case "set":
        return this.onSet(message);
      case "cmd":
        return this.onCmd(message);
      case "raw":
        // § Design invariants, invariant 3: an unrecognized `type` is dropped
        // without a reply; so is something that is not an envelope at all.
        return;
    }
  }

  /** Answer a refused message: a `throw` against a well-formed id, a drop otherwise. */
  private refuse(id: string | null, code: string): void {
    if (id !== null) this.send({ type: "throw", id, error: { code } });
  }

  private onSet(message: Extract<ClientSpec, { t: "set" }>): void {
    // § Message types — client → server: an id that is present but empty or
    // not a string is malformed, and cannot be echoed: log and drop.
    if (message.id.k === "empty" || message.id.k === "nonString") return;
    const id = message.id.k === "id" ? message.id.id : null;
    // A message that reuses an unanswered id is not executed and gets no reply.
    if (id !== null && this.unanswered.has(id)) return;

    // § Design invariants, invariant 3: validation comes before the Core.
    switch (message.fault) {
      case "nameNotString":
      case "nameMissing":
      // "A `set` without `value` is malformed", an own `undefined` included.
      case "valueMissing":
      case "valueOwnUndefined":
        return this.refuse(id, "WC_BINDABLE_PROTOCOL_ERROR");
      case "undeclared":
        // § `setWithAck` end-to-end: a `throw` with the id, not a silent drop.
        return this.refuse(id, "WC_BINDABLE_UNDECLARED_INPUT");
      case "valueBad":
        return this.refuse(id, "WC_BINDABLE_INVALID_JSON_VALUE");
      case "none":
        break;
    }

    // § Applier profile, A2: the value is applied as it was handed over.
    this.coreLog.push(["set", message.name, message.value]);
    if (message.name === "x") {
      // The Core echoes the input: `a` holds it and its change event fires,
      // inside the assignment and so before the acknowledgement.
      this.properties.a = { k: "yields", value: { k: "json", v: message.value } };
      this.emitA({ k: "json", v: message.value });
    } else if (this.setterY.k === "throws") {
      // § `setWithAck` end-to-end: a setter that throws is answered with a
      // `throw`; without an id there is nobody to tell.
      if (id !== null) this.send({ type: "throw", id, error: thrownEnvelope(this.setterY.thrown) });
      return;
    }
    // § Return envelope value field: the acknowledgement carries no `value`.
    if (id !== null) this.send({ type: "return", id });
  }

  private onCmd(message: Extract<ClientSpec, { t: "cmd" }>): void {
    // A `cmd` without a well-formed id cannot be answered: log and drop.
    if (message.id.k !== "id") return;
    const id = message.id.id;
    if (this.unanswered.has(id)) return;

    switch (message.fault) {
      case "nameNotString":
      case "argsNotArray":
      case "argsMissing":
        return this.refuse(id, "WC_BINDABLE_PROTOCOL_ERROR");
      case "undeclared":
        return this.refuse(id, "WC_BINDABLE_UNDECLARED_COMMAND");
      case "argBad":
        return this.refuse(id, "WC_BINDABLE_INVALID_JSON_VALUE");
      case "none":
        break;
    }

    // § `invoke` end-to-end: a declared command the Core does not implement.
    if (message.name === "missing") return this.refuse(id, "WC_BINDABLE_REMOTE_THROW");

    // § Applier profile, A3: called with the given arguments.
    this.coreLog.push(["call", message.name, message.args]);
    if (message.name === "job") {
      // The id is unanswered until the promise settles.
      this.unanswered.add(id);
      this.jobs.push({ id, running: true });
      return;
    }
    switch (this.run.k) {
      case "returns":
        return this.reply(id, this.run.value);
      case "resolves": {
        // A thenable is adopted: the call settles with its outcome, which
        // even for a promise that is already resolved is after the current
        // code has run. Until then the id is unanswered.
        const value = this.run.value;
        this.unanswered.add(id);
        this.later.push(() => {
          this.unanswered.delete(id);
          this.reply(id, value);
        });
        return;
      }
      case "throws":
        this.send({ type: "throw", id, error: thrownEnvelope(this.run.thrown) });
        return;
      case "disposes":
        // A command still running when the shell is disposed gets no reply.
        this.dispose();
        return;
    }
  }

  /** § `invoke` end-to-end: `undefined` is an absent `value`; a non-JsonValue becomes a `throw`. */
  private reply(id: string, value: Yield): void {
    if (value.k === "undefined") this.send({ type: "return", id });
    else if (value.k === "json") this.send({ type: "return", id, value: value.v });
    else this.send({ type: "throw", id, error: { code: "WC_BINDABLE_INVALID_RETURN_VALUE" } });
  }

  /** Run the replies that were waiting for the current code to finish. */
  flush(): void {
    while (this.later.length > 0) this.later.shift()!();
  }

  /** The `job` calls still running, as indices in the order the calls started. */
  runningJobs(): number[] {
    return this.jobs.flatMap((job, index) => (job.running ? [index] : []));
  }

  /** Ids of calls that have not been answered, oldest first. */
  unansweredIds(): string[] {
    return [...this.unanswered];
  }

  settleJob(index: number, outcome: JobOutcome): void {
    const job = this.jobs[index];
    if (!job || !job.running) return;
    job.running = false;
    this.unanswered.delete(job.id);
    // A settlement that arrives after the shell was disposed sends nothing.
    if (outcome.k === "resolve") this.reply(job.id, outcome.value);
    else this.send({ type: "throw", id: job.id, error: thrownEnvelope(outcome.thrown) });
  }

  // --- Change events ------------------------------------------------------

  /** Active: send the `update`. BuildingSyncSnapshot: buffer it. Disposed: not observed. */
  private publish(message: Wire): void {
    if (this.lifecycle === "Disposed") return;
    if (this.lifecycle === "BuildingSyncSnapshot") this.buffered.push(message);
    else this.send(message);
  }

  /**
   * One property's value from a change event (§ Update envelope value field;
   * § Design invariants, invariant 3): `undefined` is an `update` without
   * `value`, and a value that is not a JsonValue is dropped, never converted.
   */
  private change(name: PropertyName, value: Yield): void {
    if (value.k === "undefined") this.publish({ type: "update", name });
    else if (value.k === "json") this.publish({ type: "update", name, value: value.v });
  }

  /** `a` has the default getter, which reads the event's `detail`. */
  emitA(value: Yield): void {
    // A `CustomEvent` built with `detail: undefined` reads `null`.
    this.change("a", value.k === "undefined" ? { k: "json", v: null } : value);
  }

  /** `b` and `c` share the event; a `detail` of `null` makes both getters throw. */
  emitBC(detail: BcDetail): void {
    // § Update-time getter failure: the update is dropped, nothing else changes.
    if (detail === null) return;
    this.change("b", detail.b);
    this.change("c", detail.c);
  }

  // --- The sync snapshot --------------------------------------------------

  /** § Undefined enumeration; § `getterFailures` semantics; § Producer-side shell lifecycle. */
  private snapshot(): void {
    this.lifecycle = "BuildingSyncSnapshot";
    const values: Record<string, Json> = {};
    const undefinedProperties: string[] = [];
    const getterFailures: string[] = [];
    for (const name of PROPERTIES) {
      const state = this.properties[name];
      // `name in core` is false: in none of the lists.
      if (state.k === "absent") continue;
      if (state.k === "throws") {
        getterFailures.push(name);
        continue;
      }
      if (state.k === "effects") for (const effect of state.effects) this.effect(effect);
      const value = state.k === "effects" ? state.then : state.value;
      if (value.k === "undefined") undefinedProperties.push(name);
      else if (value.k === "json") values[name] = value.v;
      // Read, but not transmittable: a getter failure, not `undefined`.
      else getterFailures.push(name);
    }
    const sent = this.send({
      type: "sync",
      values,
      undefinedProperties: undefinedProperties.sort(),
      getterFailures: getterFailures.sort(),
      capabilities: { setAck: true, undefinedProperties: true, getterFailures: true },
      declarationFingerprint: FINGERPRINT,
    });
    // A getter may have disposed the shell; otherwise back to Active.
    if (this.lifecycle === "BuildingSyncSnapshot") this.lifecycle = "Active";
    const buffered = this.buffered;
    this.buffered = [];
    // Buffered updates follow the snapshot, in order, and are not sent at
    // all when the response could not be handed to the transport.
    if (sent) for (const message of buffered) this.send(message);
  }

  /** What a property getter does while a snapshot reads it. */
  private effect(effect: ReadEffect): void {
    switch (effect.e) {
      case "emitA":
        return this.emitA(effect.value);
      case "emitBC":
        return this.emitBC(effect.detail);
      case "inbound":
        return this.inbound(effect.message);
      case "dispose":
      case "close":
        return this.dispose();
    }
  }

  // --- The scripted Core --------------------------------------------------

  setState(property: PropertyName, state: PropertyState): void {
    this.properties[property] = state;
  }

  scriptY(script: SetterScript): void {
    this.setterY = script;
  }

  scriptRun(script: RunScript): void {
    this.run = script;
  }
}

/**
 * § Error envelope, "Canonical mapping for non-Error throws": an `Error`
 * keeps its `name` (or "Error") and `message`, and a `code` it carries;
 * anything else is `NonErrorThrow` with the value's string form.
 */
function thrownEnvelope(thrown: ThrowSpec): { code: string | undefined; name: string; message: string } {
  if (thrown.k === "value") return { code: undefined, name: "NonErrorThrow", message: String(thrown.v) };
  return { code: thrown.code ?? undefined, name: thrown.name || "Error", message: thrown.message };
}
