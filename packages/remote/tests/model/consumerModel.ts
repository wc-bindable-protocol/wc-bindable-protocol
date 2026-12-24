/**
 * Reference model of the consumer-side proxy.
 *
 * Written from the state tables and rules of SPEC-extensions.md, not from
 * RemoteCoreProxy.ts: each transition below names the section it comes from.
 * It is the oracle the generated runs compare the implementation against, so
 * it must stay independent of it. When the two disagree, read the cited
 * section first; either side can be the one that is wrong.
 *
 * What the model leaves out:
 * - Log output. Almost every logging rule is a SHOULD.
 * - TransientFailure. A transport that masks an outage looks, from the proxy,
 *   like one that is slow.
 * - `bind()` and its cleanup called from inside a `bind()` callback.
 *
 * Where the spec leaves a choice open, the model takes the one named here:
 * - A fire-and-forget `set` before the `sync` response is queued (the default
 *   profile of § Pre-sync call state machine).
 * - Two deadlines that fall on the same instant fire in the order they were
 *   armed, which is what a timer queue gives. A call's deadline is armed by
 *   the call, the `sync` deadline by attaching the transport.
 * - An `update` that arrives in Active from inside a `bind()` callback is
 *   applied at once, nested in the one being delivered: a subscriber that is
 *   still to be called for the outer event is called for the inner one first.
 * - Initial-sync events are dispatched in the order of the reference
 *   pseudocode: `values` in key order, then `undefinedProperties`.
 */
import type {
  ErrorSpec,
  InboundSpec,
  InboundValue,
  Json,
  NameSpec,
  ReentryPoint,
  SyncSpec,
  TargetSpec,
  TimeoutSpec,
  ValueSpec,
} from "./consumerOps.js";
import { REFUSED_SYNC_SHAPES } from "./consumerOps.js";

export interface ConsumerModelConfig {
  properties: readonly string[];
  inputs: readonly string[];
  commands: readonly string[];
  maxPreSyncQueue: number;
  syncTimeoutMs: number;
  defaultTimeoutMs: number;
}

/** A message handed to a transport. `call` stands for the id the proxy allocated. */
export type Outbound =
  | { type: "sync" }
  | { type: "set"; name: string; value: Json }
  | { type: "set"; name: string; value: Json; call: number }
  | { type: "cmd"; name: string; args: Json[]; call: number };

export type Outcome =
  | { state: "pending" }
  | { state: "resolved"; value: unknown }
  /** `name` and `message` are given only where the spec pins them. */
  | { state: "rejected"; code: string | undefined; name?: string; message?: string };

/**
 * § Remote proxy lifecycle, with the names of its table. SyncProcessing lasts
 * until the queue has been replayed, and only a re-entrant operation sees it.
 * Constructed and Reconnecting last no longer than one step here, and
 * TransientFailure cannot be told from Active; the model in formal/ has all
 * eight.
 */
export type Lifecycle = "PreSync" | "SyncProcessing" | "Active" | "TerminalFailure" | "Disposed";

/** § Pending-call lifecycle, with the names of its table. Created lasts no longer than the call. */
export type Phase = "Queued" | "Sent" | "Resolved" | "Rejected" | "Aborted" | "TimedOut";

const isOpen = (call: { phase: Phase }): boolean => call.phase === "Queued" || call.phase === "Sent";

interface ModelCall {
  index: number;
  kind: "set-ack" | "invoke";
  phase: Phase;
  outcome: Outcome;
  wire: Outbound | null;
  signal: number | null;
  /**
   * Whether the caller has the promise yet. A call can settle before that,
   * when the transport replies or closes from inside `send()`; its caller
   * sees it settle once the method has returned.
   */
  returned: boolean;
}

type QueueEntry = { kind: "set"; message: Outbound } | { kind: "call"; call: ModelCall };

interface Timer {
  at: number;
  seq: number;
  cancelled: boolean;
  /** The call whose deadline this is; absent for the `sync` deadline. */
  call?: ModelCall;
  fire: () => void;
}

/**
 * Codes the registry defines only for consumer-side synthesis (§ Error
 * envelope, emission site B, the exception to pass-through). In a `throw`
 * they are application values and surface as `WC_BINDABLE_REMOTE_THROW`.
 */
const CONSUMER_ONLY_CODES = new Set([
  "WC_BINDABLE_TIMEOUT",
  "WC_BINDABLE_ABORTED",
  "WC_BINDABLE_DISPOSED",
  "WC_BINDABLE_TERMINAL_FAILURE",
  "WC_BINDABLE_PRE_SYNC_QUEUE_FULL",
  "WC_BINDABLE_INVALID_ACK_OPTIONS",
  "WC_BINDABLE_SET_ACK_UNSUPPORTED",
]);

const REFUSED = new Set<string>(REFUSED_SYNC_SHAPES);

export class ConsumerModel {
  lifecycle: Lifecycle = "PreSync";
  /** Messages handed to each transport, by transport index. */
  readonly outbound: Outbound[][] = [];
  /** How many times the proxy released each transport. */
  readonly released: number[] = [];
  /** The per-property cache: a key is present exactly when `name in proxy`. */
  readonly cache = new Map<string, unknown>();
  readonly calls: ModelCall[] = [];
  /** Call indices in the order they settled. */
  readonly settled: number[] = [];
  readonly subscribers: { active: boolean; deliveries: [string, unknown][] }[] = [];
  /** One entry per signal: whether it has been aborted. */
  readonly signals: boolean[] = [];

  /** The transport in use, or `null` in TerminalFailure and Disposed. */
  private attached: number | null = null;
  private failNextSend = false;
  /** Calls waiting to be sent. An entry leaves when it is handed to the transport, or settles. */
  private queue: QueueEntry[] = [];
  /** `update`s that arrived in SyncProcessing before the replay; `null` when none is to be held. */
  private held: { name: NameSpec; value: InboundValue }[] | null = null;
  private now = 0;
  private timers: Timer[] = [];
  private timerSeq = 0;
  private syncTimer: Timer | null = null;

  /**
   * Called at each point where code outside the proxy runs inside its work.
   * `transport` and `call` describe the message being sent. Whatever this
   * does, it does through the public methods, so every rule below has to hold
   * for a proxy that is in the middle of something.
   */
  reenter: (at: ReentryPoint, sending?: { transport: number; call: number | null }) => void = () => {};

  constructor(private readonly config: ConsumerModelConfig) {
    this.attach();
  }

  // --- Transport ----------------------------------------------------------

  /** Constructed → PreSync, and Reconnecting → PreSync: a fresh transport carries a fresh `sync`. */
  private attach(): void {
    const index = this.outbound.length;
    this.outbound.push([]);
    this.released.push(0);
    this.attached = index;
    this.failNextSend = false;
    this.held = null;
    this.lifecycle = "PreSync";
    // § Message types — client → server, "Consumer-side `sync` response
    // timeout": the deadline starts when the request is issued.
    this.syncTimer = this.arm(this.config.syncTimeoutMs, () => this.terminal("WC_BINDABLE_SYNC_TIMEOUT"));
    this.outbound[index].push({ type: "sync" });
    this.reenter("send", { transport: index, call: null });
  }

  /** Hand a message to the transport. `false` when its `send` threw. */
  private send(message: Outbound): boolean {
    if (this.attached === null) return false;
    if (this.failNextSend) {
      // § Transport lifecycle vocabulary: a `send` that throws is terminal.
      this.failNextSend = false;
      this.terminal("WC_BINDABLE_TERMINAL_FAILURE");
      return false;
    }
    const transport = this.attached;
    this.outbound[transport].push(message);
    this.reenter("send", { transport, call: "call" in message ? message.call : null });
    return true;
  }

  /**
   * → TerminalFailure (§ Remote proxy lifecycle): every pending and queued
   * entry rejects in caller order, nothing further is sent, and the proxy
   * releases the transport exactly once. `code` is what the entries carry:
   * `WC_BINDABLE_TERMINAL_FAILURE` for an outage, `WC_BINDABLE_PROTOCOL_ERROR`
   * when the `sync` response was refused, `WC_BINDABLE_SYNC_TIMEOUT` when it
   * never came. Calls made afterwards report `WC_BINDABLE_TERMINAL_FAILURE`
   * either way.
   */
  private terminal(code: string): void {
    const transport = this.attached;
    if (transport === null) return;
    this.attached = null;
    this.lifecycle = "TerminalFailure";
    this.cancel(this.syncTimer);
    this.rejectEveryPending(code);
    this.queue = [];
    this.released[transport]++;
  }

  private rejectEveryPending(code: string): void {
    for (const call of this.calls) {
      if (isOpen(call)) this.settle(call, "Rejected", { state: "rejected", code });
    }
  }

  /**
   * Whether a call waits in the queue: before the `sync` response, while it is
   * processed, and while the queue is replayed, when a new call goes "after
   * the entries still waiting" (§ Pre-sync call state machine).
   */
  private get queues(): boolean {
    return this.lifecycle === "PreSync" || this.lifecycle === "SyncProcessing";
  }

  // --- Call surface -------------------------------------------------------

  /**
   * `set` (§ Methods): returns the code of the error it throws, or `null`.
   * The checks run in the order of § Order of call-site checks.
   */
  set(name: string, value: ValueSpec): string | null {
    if (!this.config.inputs.includes(name)) return "WC_BINDABLE_UNDECLARED_INPUT";
    if (this.lifecycle === "Disposed") return "WC_BINDABLE_DISPOSED";
    if (this.lifecycle === "TerminalFailure") return "WC_BINDABLE_TERMINAL_FAILURE";
    if (value.k !== "json") return "WC_BINDABLE_INVALID_JSON_VALUE";
    const message: Outbound = { type: "set", name, value: value.v };
    if (this.queues) {
      if (this.queue.length >= this.config.maxPreSyncQueue) return "WC_BINDABLE_PRE_SYNC_QUEUE_FULL";
      this.queue.push({ kind: "set", message });
      return null;
    }
    return this.send(message) ? null : "WC_BINDABLE_TERMINAL_FAILURE";
  }

  /**
   * `setWithAck` / `setWithAckOptions` / `invoke` / `invokeWithOptions`
   * (§ Methods). Every failure is a rejection, never a throw, so the method
   * always returns the index of a call; a failed check leaves it Rejected.
   */
  call(
    kind: "set-ack" | "invoke",
    name: string,
    payload: ValueSpec[],
    timeout: TimeoutSpec,
    signal: number | null,
  ): number {
    const call: ModelCall = {
      index: this.calls.length,
      kind,
      phase: "Queued",
      outcome: { state: "pending" },
      wire: null,
      signal,
      returned: false,
    };
    this.calls.push(call);
    this.start(call, name, payload, timeout);
    call.returned = true;
    if (!isOpen(call)) this.settled.push(call.index);
    return call.index;
  }

  private start(call: ModelCall, name: string, payload: ValueSpec[], timeout: TimeoutSpec): void {
    const { kind, signal } = call;
    const reject = (code: string, errorName?: string): void => {
      // Created → Rejected: a call-site check failed.
      this.settle(call, "Rejected", errorName === undefined ? { state: "rejected", code } : { state: "rejected", code, name: errorName });
    };

    // § Order of call-site checks, steps 1 to 7.
    const declared = kind === "set-ack" ? this.config.inputs : this.config.commands;
    if (!declared.includes(name)) {
      return reject(kind === "set-ack" ? "WC_BINDABLE_UNDECLARED_INPUT" : "WC_BINDABLE_UNDECLARED_COMMAND");
    }
    if (this.lifecycle === "Disposed") return reject("WC_BINDABLE_DISPOSED");
    if (this.lifecycle === "TerminalFailure") return reject("WC_BINDABLE_TERMINAL_FAILURE");
    const values: Json[] = [];
    for (const value of payload) {
      if (value.k !== "json") return reject("WC_BINDABLE_INVALID_JSON_VALUE");
      values.push(value.v);
    }
    // § AckOptions: an invalid `timeoutMs` is RangeError-shaped.
    if (timeout.k === "invalid") return reject("WC_BINDABLE_INVALID_ACK_OPTIONS", "RangeError");
    // § AckOptions: a pre-aborted signal rejects at once, AbortError-shaped.
    if (signal !== null && this.signals[signal]) return reject("WC_BINDABLE_ABORTED", "AbortError");
    if (this.queues && this.queue.length >= this.config.maxPreSyncQueue) {
      return reject("WC_BINDABLE_PRE_SYNC_QUEUE_FULL");
    }

    call.wire =
      kind === "set-ack"
        ? { type: "set", name, value: values[0], call: call.index }
        : { type: "cmd", name, args: values, call: call.index };

    // § AckOptions: `timeoutMs` is the longest the proxy keeps the promise
    // open, so the deadline counts from the call, whether the entry is then
    // Queued or Sent (§ Pending-call lifecycle, TimedOut). `0` disables it.
    const ms = timeout.k === "omitted" ? this.config.defaultTimeoutMs : timeout.ms;
    if (ms !== 0) {
      this.arm(ms, () => {
        if (isOpen(call)) {
          this.settle(call, "TimedOut", { state: "rejected", code: "WC_BINDABLE_TIMEOUT", name: "TimeoutError" });
        }
      }).call = call;
    }

    if (this.queues) {
      // Created → Queued (§ Pre-sync call state machine: MUST queue).
      this.queue.push({ kind: "call", call });
    } else {
      // Created → Sent. The entry is in the pending table before the send, so
      // a `send` that throws settles it with the rest.
      call.phase = "Sent";
      this.send(call.wire);
    }
  }

  /** § AckOptions: an abort rejects every unsettled call that carries the signal. */
  abort(signal: number): void {
    if (this.signals[signal]) return;
    this.signals[signal] = true;
    for (const call of this.calls) {
      if (call.signal === signal && isOpen(call)) {
        this.settle(call, "Aborted", { state: "rejected", code: "WC_BINDABLE_ABORTED", name: "AbortError" });
      }
    }
  }

  /** A terminal transition of § Pending-call lifecycle; the entry leaves the queue or the pending table. */
  private settle(call: ModelCall, phase: "Resolved" | "Rejected" | "Aborted" | "TimedOut", outcome: Outcome): void {
    call.phase = phase;
    call.outcome = outcome;
    if (call.returned) this.settled.push(call.index);
    this.queue = this.queue.filter((entry) => entry.kind !== "call" || entry.call !== call);
  }

  // --- Lifecycle methods --------------------------------------------------

  /** § Lifecycle methods: `reconnect` throws on a disposed proxy and while a transport is in use. */
  reconnect(): "attached" | "threw" {
    if (this.lifecycle === "Disposed") return "threw";
    if (this.attached !== null) return "threw";
    this.attach();
    return "attached";
  }

  /** § Lifecycle methods; "`dispose()` and a transport close: whichever comes first decides". */
  dispose(): void {
    if (this.lifecycle === "Disposed") return;
    const transport = this.attached;
    this.attached = null;
    this.lifecycle = "Disposed";
    this.cancel(this.syncTimer);
    this.rejectEveryPending("WC_BINDABLE_DISPOSED");
    this.queue = [];
    // In TerminalFailure the transport was released when the proxy got there.
    if (transport !== null) this.released[transport]++;
  }

  /** The transport reports its close. */
  close(transport: number): void {
    // A close reported after `dispose()`, or by a transport the proxy no
    // longer uses, is ignored.
    if (this.lifecycle === "Disposed" || transport !== this.attached) return;
    this.terminal("WC_BINDABLE_TERMINAL_FAILURE");
  }

  /** The newest transport's next `send` throws. */
  armSendFailure(): void {
    if (this.attached !== null) this.failNextSend = true;
  }

  // --- Time ---------------------------------------------------------------

  private arm(ms: number, fire: () => void): Timer {
    const timer: Timer = { at: this.now + ms, seq: this.timerSeq++, cancelled: false, fire };
    this.timers.push(timer);
    return timer;
  }

  private cancel(timer: Timer | null): void {
    if (timer) timer.cancelled = true;
  }

  advance(ms: number): void {
    const target = this.now + ms;
    for (;;) {
      const due = this.timers
        .filter((timer) => !timer.cancelled && timer.at <= target)
        .sort((x, y) => x.at - y.at || x.seq - y.seq)[0];
      if (!due) break;
      this.now = due.at;
      due.cancelled = true;
      due.fire();
    }
    this.now = target;
  }

  // --- Inbound messages ---------------------------------------------------

  inbound(transport: number, message: InboundSpec): void {
    // A disposed proxy processes nothing, and neither does one handed a
    // message by a transport it no longer uses.
    if (this.lifecycle === "Disposed" || transport !== this.attached) return;
    switch (message.t) {
      case "sync":
        return this.onSync(message.sync);
      case "update":
        return this.onUpdate(message.name, message.value);
      case "return":
        return this.onReturn(message.target, message.value);
      case "throw":
        return this.onThrow(message.target, message.error);
      case "raw":
        // § Consumer-side malformed message handling: a non-object, and an
        // envelope whose `type` is missing or unknown, are dropped.
        return;
    }
  }

  private onSync(sync: SyncSpec): void {
    // "What a consumer does with a message outside its window": a response
    // that answers no outstanding request is dropped, whatever it contains.
    if (this.lifecycle !== "PreSync") return;
    this.cancel(this.syncTimer);

    // § Consumer-side malformed message handling, first row; § Wire baseline;
    // § Declaration fingerprint, "`protocol` differs".
    if (REFUSED.has(sync.shape)) {
      this.terminal("WC_BINDABLE_PROTOCOL_ERROR");
      return;
    }

    // SyncProcessing (§ Consumer-side sync-response handling). If a callback
    // takes the proxy out of this state, the rest of the processing stops: no
    // further event, no further cache entry, no held update, no replay.
    this.lifecycle = "SyncProcessing";
    this.held = [];
    const transport = this.attached;
    const left = (): boolean => this.attached !== transport;
    const declared = this.config.properties;
    const previouslyCached = new Set(this.cache.keys());
    for (const [name, disposition] of sync.props) {
      if (disposition.k !== "value" || !declared.includes(name)) continue;
      this.cache.set(name, disposition.v);
      this.dispatch(name, disposition.v);
      if (left()) return;
    }
    for (const [name, disposition] of sync.props) {
      if (disposition.k !== "undefined" || !declared.includes(name)) continue;
      this.cache.set(name, undefined);
      this.dispatch(name, undefined);
      if (left()) return;
    }
    // `getterFailures` touches nothing. A cached name in none of the three
    // lists is removed, and nothing is dispatched for it (§ Cache validity
    // across transport lifecycle, the diff rule).
    const listed = new Set(sync.props.filter(([, disposition]) => disposition.k !== "absent").map(([name]) => name));
    for (const name of declared) {
      if (previouslyCached.has(name) && !listed.has(name)) this.cache.delete(name);
    }

    // An `update` that arrived before the replay was held. They are applied in
    // arrival order, one that arrives while they are being applied included.
    for (let update = this.held.shift(); update !== undefined; update = this.held.shift()) {
      this.applyUpdate(update.name, update.value);
      if (left()) return;
    }
    this.held = null;

    // The queue is replayed in caller order once the response has been fully
    // processed (§ Pre-sync call state machine). A call made meanwhile joins
    // the end of it.
    for (let entry = this.queue.shift(); entry !== undefined; entry = this.queue.shift()) {
      if (entry.kind === "set") {
        this.send(entry.message);
      } else {
        entry.call.phase = "Sent";
        this.send(entry.call.wire!);
      }
      // A `send` that throws during the replay is terminal: the entries not
      // yet sent reject with the ones already sent, in caller order. So is a
      // close reported from inside it, and `dispose()` ends the replay too.
      if (left()) return;
    }
    this.lifecycle = "Active";
  }

  private onUpdate(name: NameSpec, value: InboundValue): void {
    // Before the `sync` response an `update` is dropped; while the response
    // is processed, up to the replay, it is held.
    if (this.lifecycle === "PreSync") return;
    if (this.held !== null) this.held.push({ name, value });
    else this.applyUpdate(name, value);
  }

  private applyUpdate(name: NameSpec, value: InboundValue): void {
    // Malformed `update`: no `name`, or one that is not a string.
    if (name.k !== "name") return;
    // § Undeclared-name update handling.
    if (!this.config.properties.includes(name.v)) return;
    // A present `value` that fails `JsonValue` validation: dropped, cache untouched.
    if (value.k === "bad") return;
    // § Update envelope value field: without an own `value` key the property
    // became `undefined`. An own key that holds `undefined` carries that
    // value, so it ends in the same place (CONFORMANCE.md vector 25).
    const next = value.k === "json" ? value.v : undefined;
    this.cache.set(name.v, next);
    this.dispatch(name.v, next);
  }

  /** The entry an id names: only a Sent entry is in the `id → pending` table. */
  private pendingEntry(target: TargetSpec): ModelCall | undefined {
    // The runner has turned a `pending` target into the call it picked.
    if (target.k !== "call") return undefined;
    const call = this.calls[target.call];
    return call !== undefined && call.phase === "Sent" ? call : undefined;
  }

  private onReturn(target: TargetSpec, value: InboundValue): void {
    // No `id`, an `id` that is not a string, or one that names no pending
    // entry (a late envelope): dropped.
    const call = this.pendingEntry(target);
    if (!call) return;
    // Malformed `return`: the entry is rejected, not resolved.
    if (value.k === "bad") {
      this.settle(call, "Rejected", { state: "rejected", code: "WC_BINDABLE_PROTOCOL_ERROR" });
      return;
    }
    // § Return envelope value field: `setWithAck` resolves with `undefined`
    // whatever `value` holds; `invoke` with the own `value`, or `undefined`.
    const resolved = call.kind === "invoke" && value.k === "json" ? value.v : undefined;
    this.settle(call, "Resolved", { state: "resolved", value: resolved });
  }

  private onThrow(target: TargetSpec, error: ErrorSpec): void {
    const call = this.pendingEntry(target);
    if (!call) return;
    // Malformed `throw`: rejected with an error the proxy builds itself.
    if (error.k !== "ok") {
      this.settle(call, "Rejected", { state: "rejected", code: "WC_BINDABLE_PROTOCOL_ERROR" });
      return;
    }
    // § Error envelope: `name`, `message` and `code` pass through, except a
    // consumer-only code. A `cause` that is not a JsonValue is dropped and
    // the rest of the error still rejects the entry.
    const code = error.code === null ? undefined : CONSUMER_ONLY_CODES.has(error.code) ? "WC_BINDABLE_REMOTE_THROW" : error.code;
    this.settle(call, "Rejected", { state: "rejected", code, name: error.name, message: error.message });
  }

  // --- bind() -------------------------------------------------------------

  private dispatch(name: string, value: unknown): void {
    for (const subscriber of this.subscribers) {
      if (!subscriber.active) continue;
      subscriber.deliveries.push([name, value]);
      this.reenter("delivery");
    }
  }

  /**
   * `bind()` (SPEC.md § Initial Value Synchronization): one initial delivery
   * for each declared property that is `in` the target, in declaration order.
   */
  bind(): number {
    const deliveries: [string, unknown][] = [];
    for (const name of this.config.properties) {
      if (this.cache.has(name)) deliveries.push([name, this.cache.get(name)]);
    }
    this.subscribers.push({ active: true, deliveries });
    return this.subscribers.length - 1;
  }

  unbind(subscriber: number): void {
    this.subscribers[subscriber].active = false;
  }

  newSignal(aborted: boolean): number {
    this.signals.push(aborted);
    return this.signals.length - 1;
  }

  // --- Observation --------------------------------------------------------

  /** Calls in the `id → pending` table: sent, and awaiting a reply. */
  sentCalls(): number[] {
    return this.calls.filter((call) => call.phase === "Sent").map((call) => call.index);
  }

  /**
   * Deadlines that can still fire: the `sync` deadline while it is awaited,
   * and one per unsettled call that has one. An implementation needs no
   * timer beyond these.
   */
  liveDeadlines(): number {
    return this.timers.filter((timer) => !timer.cancelled && (!timer.call || isOpen(timer.call))).length;
  }

  /** Unsettled calls that carry a signal: the only ones that need a listener on it. */
  callsListeningForAbort(): number {
    return this.calls.filter((call) => call.signal !== null && isOpen(call)).length;
  }

  /** Calls that have not settled. */
  pendingCalls(): number[] {
    return this.calls.filter((call) => isOpen(call)).map((call) => call.index);
  }
}
