/**
 * Drives a real `RemoteCoreProxy` with the operation records of
 * consumerOps.ts and reports what a caller can observe, in the shape the
 * reference model reports it.
 */
import { unprintable } from "./fcConfig.js";
import { bind } from "@wc-bindable/core";
import { createRemoteCoreProxy } from "../../src/index.js";
import type { ClientMessage, ClientTransport, RemoteCoreProxy, ServerMessage } from "../../src/index.js";
import type { Outbound, Outcome } from "./consumerModel.js";
import type {
  BadValue,
  ErrorSpec,
  InboundSpec,
  InboundValue,
  Json,
  ReentryPoint,
  SyncSpec,
  TimeoutSpec,
  ValueSpec,
} from "./consumerOps.js";
import { DECLARATION } from "./consumerOps.js";

const SILENT = { warn: () => {}, error: () => {} };

/** A value that is not a JsonValue. Built fresh each time: some of them are mutable. */
export function badValue(which: BadValue): unknown {
  switch (which) {
    case "undefined":
      return undefined;
    case "NaN":
      return Number.NaN;
    case "Infinity":
      return Number.POSITIVE_INFINITY;
    case "function":
      return () => 1;
    case "symbol":
      return Symbol("s");
    case "bigint":
      return 1n;
    case "Date":
      return new Date(0);
    case "Map":
      return new Map([["k", 1]]);
    case "hole":
      // eslint-disable-next-line no-sparse-arrays
      return [1, , 3];
    case "nestedUndefined":
      return { k: undefined };
    case "accessor":
      return {
        get k() {
          return 1;
        },
      };
    case "cycle": {
      const cyclic: Record<string, unknown> = {};
      cyclic.self = cyclic;
      return cyclic;
    }
    case "instance":
      return new (class Point {
        x = 1;
      })();
  }
}

export function materialize(value: ValueSpec): unknown {
  return value.k === "json" ? value.v : badValue(value.which);
}

function timeoutMs(timeout: TimeoutSpec): unknown {
  if (timeout.k === "ms") return timeout.ms;
  if (timeout.k === "omitted") return undefined;
  switch (timeout.which) {
    case "negative":
      return -1;
    case "NaN":
      return Number.NaN;
    case "Infinity":
      return Number.POSITIVE_INFINITY;
    case "string":
      return "5";
  }
}

/** Put the `value` member of an `update` / `return` on a message. */
function withValue(message: Record<string, unknown>, value: InboundValue): Record<string, unknown> {
  switch (value.k) {
    case "absent":
      return message;
    case "inherited":
      return Object.assign(Object.create({ value: value.v }) as Record<string, unknown>, message);
    case "ownUndefined":
      return { ...message, value: undefined };
    case "json":
      return { ...message, value: value.v };
    case "bad":
      return { ...message, value: badValue(value.which) };
  }
}

function fingerprint(): Record<string, unknown> {
  return {
    protocol: DECLARATION.protocol,
    version: DECLARATION.version,
    properties: DECLARATION.properties.map((property) => property.name).sort(),
    inputs: DECLARATION.inputs.map((input) => input.name).sort(),
    commands: DECLARATION.commands.map((command) => command.name).sort(),
  };
}

function buildSync(spec: SyncSpec): unknown {
  const values: Record<string, unknown> = {};
  const undefinedProperties: string[] = [];
  const getterFailures: string[] = [];
  for (const [name, disposition] of spec.props) {
    if (disposition.k === "value") values[name] = disposition.v;
    else if (disposition.k === "undefined") undefinedProperties.push(name);
    else if (disposition.k === "failure") getterFailures.push(name);
  }
  const capabilities: Record<string, unknown> = { setAck: true, undefinedProperties: true, getterFailures: true };
  const declarationFingerprint = fingerprint();
  const message: Record<string, unknown> = { type: "sync", values, capabilities, declarationFingerprint };
  if (undefinedProperties.length > 0 || !spec.omitEmptyLists) message.undefinedProperties = undefinedProperties;
  if (getterFailures.length > 0 || !spec.omitEmptyLists) message.getterFailures = getterFailures;

  switch (spec.shape) {
    case "ok":
      break;
    case "versionMismatch":
      declarationFingerprint.version = 2;
      break;
    case "surfaceMismatch":
      declarationFingerprint.properties = ["a", "b", "c", "ghost"];
      declarationFingerprint.commands = ["run"];
      break;
    case "unknownFields":
      message.sequence = 7;
      capabilities.streaming = true;
      declarationFingerprint.checksum = "abc";
      break;
    case "noValues":
      delete message.values;
      break;
    case "valuesIsArray":
      message.values = [];
      break;
    case "valuesIsNull":
      message.values = null;
      break;
    case "undefinedPropertiesNotArray":
      message.undefinedProperties = "a";
      break;
    case "undefinedPropertiesHasNonString":
      message.undefinedProperties = [1];
      break;
    case "getterFailuresNotArray":
      message.getterFailures = { a: true };
      break;
    case "noCapabilities":
      delete message.capabilities;
      break;
    case "capabilitiesNotObject":
      message.capabilities = "all";
      break;
    case "setAckFalse":
      capabilities.setAck = false;
      break;
    case "undefinedPropertiesCapabilityMissing":
      delete capabilities.undefinedProperties;
      break;
    case "getterFailuresCapabilityFalse":
      capabilities.getterFailures = false;
      break;
    case "noFingerprint":
      delete message.declarationFingerprint;
      break;
    case "fingerprintNotObject":
      message.declarationFingerprint = "wc-bindable";
      break;
    case "fingerprintNoProtocol":
      delete declarationFingerprint.protocol;
      break;
    case "fingerprintProtocolNotString":
      declarationFingerprint.protocol = 1;
      break;
    case "protocolMismatch":
      declarationFingerprint.protocol = "wc-bindable-2";
      break;
  }
  return message;
}

function buildError(error: ErrorSpec): Record<string, unknown> {
  switch (error.k) {
    case "missing":
      return {};
    case "notObject":
      return { error: "boom" };
    case "nameNotString":
      return { error: { name: 7, message: "boom" } };
    case "messageNotString":
      return { error: { name: "Error", message: null } };
    case "ok": {
      const payload: Record<string, unknown> = { name: error.name, message: error.message };
      if (error.code !== null) payload.code = error.code;
      if (error.cause === "json") payload.cause = { detail: [1, "two"] };
      if (error.cause === "bad") payload.cause = new Map();
      return { error: payload };
    }
  }
}

class FakeTransport implements ClientTransport {
  readonly sent: ClientMessage[] = [];
  disposeCount = 0;
  registrations = 0;
  failNextSend = false;
  private handler: ((message: ServerMessage) => void) | null = null;
  private closeHandler: (() => void) | null = null;
  private closed = false;

  constructor(
    private readonly closeOnDispose: boolean,
    /** Runs inside `send()`, once the message has been taken. */
    private readonly onSent: (id: string | null) => void,
  ) {}

  send(message: ClientMessage): void {
    if (this.failNextSend) {
      this.failNextSend = false;
      throw new Error("FakeTransport: send failed");
    }
    // A copy: what crossed the boundary, not what the object became later.
    this.sent.push(structuredClone(message));
    const id = (message as { id?: unknown }).id;
    this.onSent(typeof id === "string" ? id : null);
  }

  onMessage(handler: (message: ServerMessage) => void): void {
    this.registrations++;
    this.handler = handler;
  }

  onClose(handler: () => void): void {
    this.closeHandler = handler;
  }

  dispose(): void {
    this.disposeCount++;
    if (this.closeOnDispose) this.close();
  }

  deliver(message: unknown): void {
    this.handler?.(message as ServerMessage);
  }

  /** `onClose` fires at most once per transport (§ Transport adapter contract). */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.closeHandler?.();
  }
}

interface CallRecord {
  outcome: Outcome;
  settleCount: number;
}

interface TrackedSignal {
  controller: AbortController;
  /** Listeners the proxy has added and not yet removed. */
  listeners: Set<unknown>;
}

export interface ConsumerObservation {
  outbound: Outbound[][];
  released: number[];
  /** `name in proxy` and the value read, for each declared property. `null` once disposed. */
  cache: Record<string, { present: boolean; value: unknown }> | null;
  calls: Outcome[];
  settled: number[];
  deliveries: [string, unknown][][];
}

export class ConsumerHarness {
  readonly proxy: RemoteCoreProxy;
  readonly transports: FakeTransport[] = [];
  readonly calls: CallRecord[] = [];
  readonly settled: number[] = [];
  readonly signals: TrackedSignal[] = [];
  readonly subscribers: { unbind: () => void; deliveries: [string, unknown][] }[] = [];
  /** Things no observation carries: a throw where none is allowed, a cache that disagrees with a delivery. */
  readonly violations: string[] = [];
  /** The wire id of each call, learnt from the messages the proxy sent. */
  private readonly idOfCall = new Map<number, string>();
  private readonly callOfId = new Map<string, number>();
  /**
   * Called where code outside the proxy runs inside its work (see
   * ConsumerModel.reenter). `sending.id` is the wire id of the message.
   */
  reenter: (at: ReentryPoint, sending?: { transport: number; id: string | null }) => void = () => {};
  /** Set once something was done re-entrantly, until the next observation. */
  reentered = false;

  constructor(options: { maxPreSyncQueue: number; syncTimeoutMs: number; closeOnDispose: boolean }) {
    const transport = this.newTransport(options.closeOnDispose);
    this.proxy = createRemoteCoreProxy(DECLARATION as never, transport, {
      maxPreSyncQueue: options.maxPreSyncQueue,
      syncTimeoutMs: options.syncTimeoutMs,
      logger: SILENT,
    });
  }

  /** Create a transport and give it the next index. */
  private newTransport(closeOnDispose: boolean): FakeTransport {
    const index = this.transports.length;
    const transport = new FakeTransport(closeOnDispose, (id) => this.reenter("send", { transport: index, id }));
    this.transports.push(transport);
    return transport;
  }

  // --- Calls --------------------------------------------------------------

  /** Returns the `code` of the error `set` threw, or `null`. */
  set(name: string, value: ValueSpec): string | null | undefined {
    try {
      this.proxy.set(name, materialize(value));
      return null;
    } catch (error) {
      return (error as { code?: string }).code;
    }
  }

  /** Create a signal and return its index. Its listeners are counted. */
  newSignal(aborted: boolean): number {
    const tracked: TrackedSignal = { controller: new AbortController(), listeners: new Set() };
    const signal = tracked.controller.signal;
    const add = signal.addEventListener.bind(signal);
    const remove = signal.removeEventListener.bind(signal);
    // Count what stays registered. A `{ once: true }` listener removes itself when it runs.
    const wrappers = new Map<unknown, EventListener>();
    signal.addEventListener = ((type: string, listener: EventListener, options?: AddEventListenerOptions) => {
      const wrapper: EventListener = (event) => {
        if (options?.once) {
          tracked.listeners.delete(listener);
          wrappers.delete(listener);
        }
        listener.call(signal, event);
      };
      wrappers.set(listener, wrapper);
      tracked.listeners.add(listener);
      add(type, wrapper, options);
    }) as typeof signal.addEventListener;
    signal.removeEventListener = ((type: string, listener: EventListener) => {
      const wrapper = wrappers.get(listener);
      tracked.listeners.delete(listener);
      wrappers.delete(listener);
      if (wrapper) remove(type, wrapper);
    }) as typeof signal.removeEventListener;
    if (aborted) tracked.controller.abort();
    this.signals.push(tracked);
    return this.signals.length - 1;
  }

  call(kind: "set-ack" | "invoke", name: string, payload: ValueSpec[], timeout: TimeoutSpec, signal: number | null): void {
    const index = this.calls.length;
    const record: CallRecord = { outcome: { state: "pending" }, settleCount: 0 };
    this.calls.push(record);
    const values = payload.map(materialize);
    const plain = timeout.k === "omitted" && signal === null;
    const options: Record<string, unknown> = {};
    if (timeout.k !== "omitted") options.timeoutMs = timeoutMs(timeout);
    if (signal !== null) options.signal = this.signals[signal].controller.signal;

    let promise: Promise<unknown>;
    try {
      if (kind === "set-ack") {
        promise = plain
          ? this.proxy.setWithAck(name, values[0])
          : this.proxy.setWithAckOptions(name, values[0], options as never);
      } else {
        promise = plain ? this.proxy.invoke(name, ...values) : this.proxy.invokeWithOptions(name, values, options as never);
      }
    } catch (error) {
      // § Methods: every protocol-level failure is a rejection.
      this.violations.push(`call ${index} threw synchronously: ${String(error)}`);
      record.outcome = { state: "rejected", code: "<threw synchronously>" };
      return;
    }
    promise.then(
      (value) => {
        record.settleCount++;
        record.outcome = { state: "resolved", value };
        this.settled.push(index);
      },
      (error: unknown) => {
        record.settleCount++;
        const shape = error as { code?: unknown; name?: unknown; message?: unknown };
        if (!(error instanceof Error)) this.violations.push(`call ${index} rejected with a non-Error: ${String(error)}`);
        record.outcome = {
          state: "rejected",
          code: shape?.code as string | undefined,
          name: shape?.name as string,
          message: shape?.message as string,
        };
        this.settled.push(index);
      },
    );
  }

  abort(signal: number): void {
    this.signals[signal].controller.abort();
  }

  // --- Transport events ---------------------------------------------------

  /** The id a `return` / `throw` carries for a call: the real one once it was sent. */
  private idFor(call: number): string {
    return this.idOfCall.get(call) ?? `never-sent-${call}`;
  }

  inbound(transport: number, message: InboundSpec): void {
    this.transports[transport].deliver(this.buildMessage(message));
  }

  /** Answer a message by its wire id, which the runner may not have matched to a call yet. */
  replyTo(transport: number, id: string, value: InboundValue): void {
    this.transports[transport].deliver(withValue({ type: "return", id }, value));
  }

  private buildMessage(message: InboundSpec): unknown {
    switch (message.t) {
      case "sync":
        return buildSync(message.sync);
      case "update": {
        const envelope: Record<string, unknown> = { type: "update" };
        if (message.name.k === "name") envelope.name = message.name.v;
        if (message.name.k === "nonString") envelope.name = unprintable();
        return withValue(envelope, message.value);
      }
      case "return":
      case "throw": {
        const envelope: Record<string, unknown> = { type: message.t };
        const target = message.target;
        if (target.k === "call") envelope.id = this.idFor(target.call);
        if (target.k === "unknownId") envelope.id = "no-such-id";
        if (target.k === "nonStringId") envelope.id = unprintable();
        return message.t === "return"
          ? withValue(envelope, message.value)
          : { ...envelope, ...buildError(message.error) };
      }
      case "raw":
        switch (message.which) {
          case "null":
            return null;
          case "string":
            return "sync";
          case "array":
            return [{ type: "sync" }];
          case "noType":
            return { values: {} };
          case "unknownType":
            return { type: "heartbeat", id: "x" };
        }
    }
  }

  close(transport: number): void {
    this.transports[transport].close();
  }

  armSendFailure(): void {
    this.transports[this.transports.length - 1].failNextSend = true;
  }

  reconnect(closeOnDispose: boolean): "attached" | "threw" {
    // It has its index before the proxy uses it: the `sync` request is sent
    // from inside `reconnect()`, and what runs in there can name it.
    const transport = this.newTransport(closeOnDispose);
    try {
      this.proxy.reconnect(transport);
    } catch {
      // A refused reconnect must leave the transport it was handed alone.
      if (transport.sent.length > 0 || transport.registrations > 0 || transport.disposeCount > 0) {
        this.violations.push("reconnect() threw after it had used the transport it was given");
      }
      this.transports.pop();
      return "threw";
    }
    return "attached";
  }

  dispose(): void {
    try {
      this.proxy.dispose();
    } catch (error) {
      this.violations.push(`dispose() threw: ${String(error)}`);
    }
  }

  // --- bind() -------------------------------------------------------------

  bind(): void {
    const deliveries: [string, unknown][] = [];
    const proxy = this.proxy as unknown as Record<string, unknown>;
    let initial = true;
    const unbind = bind(this.proxy, (name, value) => {
      deliveries.push([name, value]);
      // § CustomEvent `detail` and undefined preservation: the cache and the
      // delivered value agree, unless a callback called earlier for the same
      // event has made the proxy apply something newer.
      if (!this.reentered && (!(name in proxy) || !Object.is(proxy[name], value))) {
        this.violations.push(`delivery of "${name}" disagrees with the value the proxy reads`);
      }
      // The initial delivery of `bind()` is the caller's work, not the proxy's.
      if (!initial) this.reenter("delivery");
    });
    initial = false;
    this.subscribers.push({ unbind, deliveries });
  }

  unbind(subscriber: number): void {
    this.subscribers[subscriber].unbind();
  }

  // --- Observation --------------------------------------------------------

  /**
   * What a caller can observe. `expected` is the model's outbound log: an id
   * is opaque, so a message is matched to a call by its position in it.
   */
  observe(expected: Outbound[][], disposed: boolean): ConsumerObservation {
    this.reentered = false;
    this.transports.forEach((transport, t) => {
      transport.sent.forEach((message, position) => {
        const id = (message as { id?: unknown }).id;
        const model = expected[t]?.[position] as { call?: number } | undefined;
        if (typeof id !== "string" || model?.call === undefined) return;
        if (!this.callOfId.has(id) && !this.idOfCall.has(model.call)) {
          this.callOfId.set(id, model.call);
          this.idOfCall.set(model.call, id);
        }
      });
    });

    const outbound = this.transports.map((transport) =>
      transport.sent.map((message): Outbound => {
        if (!("id" in message) || message.id === undefined) return message as Outbound;
        const { id, ...rest } = message;
        // § Message types — client → server: an id is a non-empty string.
        if (typeof id !== "string" || id === "") this.violations.push(`the proxy sent an id that is not a non-empty string`);
        return { ...rest, call: this.callOfId.get(id as string) ?? -1 } as Outbound;
      }),
    );

    let cache: ConsumerObservation["cache"] = null;
    if (!disposed) {
      cache = {};
      const proxy = this.proxy as unknown as Record<string, unknown>;
      for (const { name } of DECLARATION.properties) {
        cache[name] = { present: name in proxy, value: proxy[name] };
      }
    }

    return {
      outbound,
      released: this.transports.map((transport) => transport.disposeCount),
      cache,
      calls: this.calls.map((record) => record.outcome),
      settled: [...this.settled],
      deliveries: this.subscribers.map((subscriber) => [...subscriber.deliveries]),
    };
  }

  /** Abort listeners the proxy still holds on any signal. */
  liveAbortListeners(): number {
    return this.signals.reduce((count, tracked) => count + tracked.listeners.size, 0);
  }
}

export type { Json };
