import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bind, getWcBindableDeclaration, isWcBindable } from "@wc-bindable/core";
import type { WcBindableDeclaration } from "@wc-bindable/core";
import { createRemoteCoreProxy } from "../src/RemoteCoreProxy.js";
import type { RemoteCoreProxy, RemoteCoreProxyOptions } from "../src/RemoteCoreProxy.js";
import { WebSocketClientTransport } from "../src/transport/WebSocketClientTransport.js";
import type { ClientMessage, ClientTransport, ServerMessage } from "../src/types.js";
import { BASELINE_CAPABILITIES, MockBrowserWebSocket, baselineSync, vector61Declarations } from "./_helpers.js";

// CONFORMANCE.md vectors for the consumer-side proxy of @wc-bindable/remote:
// 5, 6, 10, 16, 18, 23, 24, 25, 27, 28, 29, 31, 32, 34, 35, 36, 37, 46, 47, 48,
// 50, 51, 55, 56, 57, 58, 59. (Vector 44 lives in syncTimeout.test.ts. Vector
// 59 has a producer half in conformance.producer.test.ts.)
//
// Each `describe` is one vector, written from the vector's Setup / Action /
// Expected. None is declared with `it.fails` at present. One that is, is an
// expectation the vector states and the reference implementation does not
// meet; its title repeats the vector id because scripts/check-conformance.mjs
// reads the id from the title of the call that carries the modifier, and a
// comment next to it says what the implementation does instead.
//
// Two harnesses stand in for the vectors' `RecordingTransport`:
//
//   recordingTransport()   a hand-written, in-process ClientTransport. An
//                          inbound envelope reaches the proxy exactly as the
//                          test built it — nothing parses or validates it.
//                          This is what the vectors' pseudocode describes
//                          (`transport.emitInbound({ ... })`), and every
//                          vector uses it unless a test says otherwise.
//   webSocketTransport()   the bundled WebSocketClientTransport over a mock
//                          socket. An inbound envelope is a JSON text frame
//                          and passes transport/messageValidation.ts before
//                          the proxy sees it.
//
// The malformed-message vectors (23, 24, 32) run against both where the
// envelope can be written as JSON, and each test names its harness: the
// reference implementation validates inbound envelopes in the bundled
// transport, not in the proxy.
//
// The whole file runs on fake timers, so no test waits on a real 30 s default.

type Coded = Error & { code?: unknown; cause?: unknown };
type SetMessage = Extract<ClientMessage, { type: "set" }>;
type CmdMessage = Extract<ClientMessage, { type: "cmd" }>;

const PROTOCOL_ERROR = "WC_BINDABLE_PROTOCOL_ERROR";
const TERMINAL_FAILURE = "WC_BINDABLE_TERMINAL_FAILURE";
const DISPOSED = "WC_BINDABLE_DISPOSED";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

/** The vectors' `await new Promise((resolve) => setTimeout(resolve, 0))`, on the fake clock. */
const flush = () => vi.advanceTimersByTimeAsync(0);

function declare(parts: { properties?: string[]; inputs?: string[]; commands?: string[] }): WcBindableDeclaration {
  return {
    protocol: "wc-bindable",
    version: 1,
    properties: (parts.properties ?? []).map((name) => ({ name, event: `x:${name}-changed` })),
    inputs: (parts.inputs ?? []).map((name) => ({ name })),
    commands: (parts.commands ?? []).map((name) => ({ name, async: true })),
  };
}

function recordingLogger() {
  const warns: unknown[][] = [];
  const errors: unknown[][] = [];
  return {
    warns,
    errors,
    logger: {
      warn: (...args: unknown[]) => { warns.push(args); },
      error: (...args: unknown[]) => { errors.push(args); },
    },
  };
}

const logText = (entries: unknown[][]): string[] => entries.map((entry) => entry.map(String).join(" "));

/** What every harness below exposes to a test. */
interface Harness {
  readonly client: ClientTransport;
  /** Everything the proxy has handed to the transport, in order. */
  outboundMessages(): ClientMessage[];
  /** Deliver one server → client envelope. */
  emitInbound(message: unknown): void;
  /** True once the proxy has called the transport's `dispose()`. */
  readonly disposed: boolean;
}

function recordingTransport() {
  const sent: ClientMessage[] = [];
  let messageHandler: ((message: ServerMessage) => void) | null = null;
  let closeHandler: (() => void) | null = null;
  let mode: "active" | "transient" | "terminal" = "active";
  let disposeCalls = 0;
  const client: ClientTransport = {
    send(message) {
      if (mode === "terminal") throw new Error("transport is terminal");
      if (mode === "transient") return; // masking an outage: silently dropped
      sent.push(message);
    },
    onMessage(handler) { messageHandler = handler; },
    onClose(handler) { closeHandler = handler; },
    dispose() { disposeCalls += 1; },
  };
  return {
    client,
    /** The live list, for vectors that read `transport.sent`. */
    sent,
    outboundMessages: () => [...sent],
    emitInbound(message: unknown) {
      if (!messageHandler) throw new Error("recordingTransport: the proxy has not registered a message handler");
      messageHandler(message as ServerMessage);
    },
    get disposed() { return disposeCalls > 0; },
    /** The transport's own reconnect layer is masking an outage; the proxy is not told. */
    setTransient() { mode = "transient"; },
    /** `onClose` fires and every later `send()` throws. */
    setTerminal() { mode = "terminal"; closeHandler?.(); },
    simulateTerminalFailure() { mode = "terminal"; closeHandler?.(); },
  } satisfies Harness & Record<string, unknown>;
}

function webSocketTransport() {
  const socket = new MockBrowserWebSocket(WebSocket.OPEN);
  const log = recordingLogger();
  const client = new WebSocketClientTransport(socket as unknown as WebSocket, { logger: log.logger });
  const dispose = vi.spyOn(client, "dispose");
  return {
    client,
    /** The transport's own logger — where the bundled validator reports a dropped frame. */
    log,
    outboundMessages: () => socket.sent.map((frame) => JSON.parse(frame) as ClientMessage),
    emitInbound(message: unknown) { socket.emit("message", { data: JSON.stringify(message) }); },
    get disposed() { return dispose.mock.calls.length > 0; },
  } satisfies Harness & Record<string, unknown>;
}

function open(declaration: WcBindableDeclaration, options: RemoteCoreProxyOptions = {}) {
  const transport = recordingTransport();
  const log = recordingLogger();
  const proxy = createRemoteCoreProxy(declaration, transport.client, { logger: log.logger, ...options });
  return { proxy, transport, log };
}

const sets = (harness: Harness) => harness.outboundMessages().filter((m): m is SetMessage => m.type === "set");
const cmds = (harness: Harness) => harness.outboundMessages().filter((m): m is CmdMessage => m.type === "cmd");
const ackSets = (harness: Harness) => sets(harness).filter((m) => m.id !== undefined);

/**
 * A well-formed `sync` response from a producer whose declaration is
 * `declaration`: `values`, the baseline capabilities and the fingerprint
 * (SPEC-extensions.md § Wire baseline). `overrides` replaces fields; a key
 * set to `undefined` is removed.
 */
const syncResponse = baselineSync;

const read = (proxy: RemoteCoreProxy, name: string): unknown => (proxy as unknown as Record<string, unknown>)[name];

interface Outcome {
  state: "pending" | "resolved" | "rejected";
  value?: unknown;
  error?: Coded;
}

/** Observe a call's settlement without awaiting it; `order` records the order of settlements. */
function watch(promise: Promise<unknown>, order?: string[], label = ""): Outcome {
  const outcome: Outcome = { state: "pending" };
  promise.then(
    (value) => { outcome.state = "resolved"; outcome.value = value; order?.push(`${label}:resolved`); },
    (error: unknown) => { outcome.state = "rejected"; outcome.error = error as Coded; order?.push(`${label}:rejected`); },
  );
  return outcome;
}

/**
 * The outcome one microtask after the call returned. It is "rejected" only
 * when the Promise was already rejected at the moment it was returned — the
 * reaction registered by `watch` runs before this function's continuation —
 * which is what the vectors mean by "returns an already-rejected Promise".
 */
async function onReturn(promise: Promise<unknown>): Promise<Outcome> {
  const outcome = watch(promise);
  await Promise.resolve();
  return outcome;
}

const thrownBy = (fn: () => unknown): Coded | undefined => {
  try { fn(); } catch (error) { return error as Coded; }
  return undefined;
};

/** `bind()` with the calls it delivered. */
function observe(proxy: RemoteCoreProxy) {
  const calls: Array<[string, unknown]> = [];
  const unbind = bind(proxy, (name, value) => { calls.push([name, value]); });
  return { calls, unbind };
}

// ---------------------------------------------------------------------------

describe("vector 5: before the sync response, `name in proxy` is false for a declared property", () => {
  const declaration = declare({ properties: ["value", "other"] });

  it("is false while no inbound message has been processed", () => {
    const { proxy, transport } = open(declaration);

    expect(transport.outboundMessages()).toEqual([{ type: "sync" }]);
    expect("value" in proxy).toBe(false);
  });

  it("becomes true once the sync response carries the name in `values`", async () => {
    const { proxy, transport } = open(declaration);

    transport.emitInbound(syncResponse(declaration, { value: 1 }));
    await flush();

    expect("value" in proxy).toBe(true);
    expect(read(proxy, "value")).toBe(1);
  });

  it("becomes true once the sync response lists the name in `undefinedProperties`", async () => {
    const { proxy, transport } = open(declaration);

    transport.emitInbound(syncResponse(declaration, {}, { undefinedProperties: ["value"] }));
    await flush();

    expect("value" in proxy).toBe(true);
    expect(read(proxy, "value")).toBeUndefined();
  });

  it("stays false when the sync response omits the name from both", async () => {
    const { proxy, transport } = open(declaration);

    transport.emitInbound(syncResponse(declaration, { other: "present" }));
    await flush();

    expect("value" in proxy).toBe(false);
    expect("other" in proxy).toBe(true);
  });

  it("so a bind() made before the sync response gets exactly one initial delivery per property", async () => {
    const { proxy, transport } = open(declaration);
    const { calls } = observe(proxy);

    // Nothing is delivered early: `in` is false, so bind() skips its own read.
    expect(calls).toEqual([]);

    transport.emitInbound(syncResponse(declaration, { value: 1 }));
    await flush();

    expect(calls).toEqual([["value", 1]]);
  });
});

// ---------------------------------------------------------------------------

describe("vector 6: an `update` with no `value` key delivers undefined, not null", () => {
  const declaration = declare({ properties: ["value"] });

  /** Sync completes with `value: 1`, a consumer binds, then the producer sends `{ type: "update", name: "value" }`. */
  async function absentValueUpdate() {
    const { proxy, transport } = open(declaration);
    transport.emitInbound(syncResponse(declaration, { value: 1 }));
    await flush();
    const { calls } = observe(proxy);
    const callsBeforeUpdate = calls.slice();

    transport.emitInbound({ type: "update", name: "value" }); // NOTE: no "value" key
    await flush();

    return { proxy, calls, callsBeforeUpdate };
  }

  /** A consumer binds, then the first sync lists the property in `undefinedProperties`. */
  async function undefinedOnInitialSync() {
    const { proxy, transport } = open(declaration);
    const { calls } = observe(proxy);

    transport.emitInbound(syncResponse(declaration, {}, { undefinedProperties: ["value"] }));
    await flush();

    return { proxy, calls };
  }

  it("delivers the update to bind() for \"value\", and the cache reads undefined", async () => {
    const { proxy, calls, callsBeforeUpdate } = await absentValueUpdate();

    expect(callsBeforeUpdate).toEqual([["value", 1]]);
    expect(calls).toHaveLength(2);
    expect(calls[calls.length - 1][0]).toBe("value");
    expect(read(proxy, "value")).toBe(undefined);
    expect("value" in proxy).toBe(true);
  });

  // `new CustomEvent(name, { detail: undefined }).detail` is null (WebIDL),
  // so the proxy's declaration carries a getter that restores the undefined.
  it("vector 6: bind() receives undefined — strictly, not null — for the update with no `value` key", async () => {
    const { calls } = await absentValueUpdate();

    expect(calls[calls.length - 1][1]).toBe(undefined);
  });

  it("initial-sync path: a property listed in `undefinedProperties` is delivered once, and the cache reads undefined", async () => {
    const { proxy, calls } = await undefinedOnInitialSync();

    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe("value");
    expect(read(proxy, "value")).toBe(undefined);
    expect("value" in proxy).toBe(true);
  });

  it("vector 6: initial-sync path — bind() receives undefined, not null, for a property listed in `undefinedProperties`", async () => {
    const { calls } = await undefinedOnInitialSync();

    expect(calls[calls.length - 1][1]).toBe(undefined);
  });

  it("a null value stays null: only undefined is restored", async () => {
    const { proxy, transport } = open(declaration);
    transport.emitInbound(syncResponse(declaration, { value: 1 }));
    await flush();
    const { calls } = observe(proxy);
    calls.length = 0;

    transport.emitInbound({ type: "update", name: "value", value: null });
    await flush();

    expect(calls).toStrictEqual([["value", null]]);
    expect(read(proxy, "value")).toBe(null);
  });

  // The declaration says so to any consumer of the protocol, not only to
  // core's bind(): a listener that applies the declared getter to the event
  // gets the same value.
  it("the declared getter, applied to the dispatched event, returns undefined; the event's own detail stays null", async () => {
    const { proxy, transport } = open(declaration);
    transport.emitInbound(syncResponse(declaration, { value: 1 }));
    await flush();
    const [descriptor] = (proxy.constructor as unknown as { wcBindable: WcBindableDeclaration }).wcBindable.properties;
    const seen: Array<{ detail: unknown; extracted: unknown }> = [];
    proxy.addEventListener(descriptor.event, (event) => {
      seen.push({ detail: (event as CustomEvent).detail, extracted: descriptor.getter!(event) });
    });

    transport.emitInbound({ type: "update", name: "value" });
    await flush();

    expect(seen).toStrictEqual([{ detail: null, extracted: undefined }]);
  });

  it("a bind() made after that sync reads undefined from the proxy on its own initial sync", async () => {
    const { proxy } = await undefinedOnInitialSync();

    expect(observe(proxy).calls).toEqual([["value", undefined]]);
  });
});

// ---------------------------------------------------------------------------

/** The Setup vectors 10, 23 and 36 share: one setWithAck, one invoke and a fire-and-forget set, all before the sync response. */
const handshakeDeclaration = declare({ properties: ["v"], inputs: ["url", "flag"], commands: ["fetch"] });

function callsBeforeSync(harness: Harness) {
  const log = recordingLogger();
  const proxy = createRemoteCoreProxy(handshakeDeclaration, harness.client, { logger: log.logger });
  const order: string[] = [];
  const p1 = watch(proxy.setWithAck("url", "/api/a"), order, "p1");
  const p2 = watch(proxy.invoke("fetch"), order, "p2");
  proxy.set("flag", true); // fire-and-forget
  return { proxy, log, order, p1, p2 };
}

/** What a refused handshake looks like: the malformed-`sync` path, bullet by bullet. */
async function expectHandshakeRefused(harness: Harness, { proxy, order, p1, p2 }: ReturnType<typeof callsBeforeSync>) {
  // Both reject, in caller order, with the trigger code.
  expect(order).toEqual(["p1:rejected", "p2:rejected"]);
  expect(p1.error).toBeInstanceOf(Error);
  expect(p1.error).toMatchObject({ code: PROTOCOL_ERROR });
  expect(p2.error).toBeInstanceOf(Error);
  expect(p2.error).toMatchObject({ code: PROTOCOL_ERROR });
  // The proxy signalled teardown.
  expect(harness.disposed).toBe(true);
  // TerminalFailure: later calls fail with the terminal code, not the trigger code.
  expect(thrownBy(() => proxy.set("flag", false))).toMatchObject({ code: TERMINAL_FAILURE });
  const ack = await onReturn(proxy.setWithAck("url", "/api/b"));
  expect(ack.state).toBe("rejected");
  expect(ack.error).toMatchObject({ code: TERMINAL_FAILURE });
  const invoked = await onReturn(proxy.invoke("fetch"));
  expect(invoked.state).toBe("rejected");
  expect(invoked.error).toMatchObject({ code: TERMINAL_FAILURE });
  // None of the queued calls ever reached the wire.
  expect(harness.outboundMessages()).toEqual([{ type: "sync" }]);
}

const HARNESSES: Array<[string, () => Harness]> = [
  ["in-process transport", recordingTransport],
  ["bundled WebSocketClientTransport", webSocketTransport],
];

describe("vector 10: a `sync` response without the baseline capabilities is refused", () => {
  // What a producer that predates the supported wire format sends, or one
  // that does not implement it. Everything else in the response is
  // well-formed.
  const without = (capabilities: unknown) => syncResponse(handshakeDeclaration, { v: 1 }, { capabilities });
  const belowBaseline: Array<[string, unknown]> = [
    ["`capabilities` omitted entirely", without(undefined)],
    ["`capabilities` is empty", without({})],
    ["`setAck` is absent", without({ undefinedProperties: true, getterFailures: true })],
    ["`setAck` is false", without({ ...BASELINE_CAPABILITIES, setAck: false })],
    ["`undefinedProperties` is absent", without({ setAck: true, getterFailures: true })],
    ["`undefinedProperties` is false", without({ ...BASELINE_CAPABILITIES, undefinedProperties: false })],
    ["`getterFailures` is absent", without({ setAck: true, undefinedProperties: true })],
    ["`getterFailures` is false", without({ ...BASELINE_CAPABILITIES, getterFailures: false })],
    ["a capability is truthy but not `true`", without({ ...BASELINE_CAPABILITIES, setAck: 1 })],
  ];

  for (const [harnessLabel, makeHarness] of HARNESSES) {
    for (const [label, sync] of belowBaseline) {
      it(`vector 10: rejects the queued calls with WC_BINDABLE_PROTOCOL_ERROR and tears down — ${label} (${harnessLabel})`, async () => {
        const transport = makeHarness();
        const scenario = callsBeforeSync(transport);

        transport.emitInbound(sync);
        await flush();

        await expectHandshakeRefused(transport, scenario);
      });
    }
  }

  it("the error and the log name the capability that is missing", async () => {
    const transport = recordingTransport();
    const scenario = callsBeforeSync(transport);

    transport.emitInbound(without({ setAck: true, getterFailures: true }));
    await flush();

    expect((scenario.p1.error as Error).message).toContain("`capabilities.undefinedProperties` is not `true`");
    expect(logText(scenario.log.errors).join("\n")).toContain("`capabilities.undefinedProperties` is not `true`");
  });

  // The snapshot of a refused response is not applied.
  it("nothing from the refused response reaches bind() or the cache", async () => {
    const transport = recordingTransport();
    const { proxy } = callsBeforeSync(transport);
    const { calls } = observe(proxy);

    transport.emitInbound(without(undefined));
    await flush();

    expect(calls).toEqual([]);
    expect("v" in proxy).toBe(false);
  });

  it("vector 10: a response that carries the baseline is accepted — the queued calls go out in caller order and settle on their own replies", async () => {
    const transport = recordingTransport();
    const { proxy, log, p1, p2 } = callsBeforeSync(transport);

    transport.emitInbound(syncResponse(handshakeDeclaration, { v: 1 }));
    await flush();

    expect(log.errors).toEqual([]);
    expect(transport.disposed).toBe(false);
    const outbound = transport.outboundMessages().slice(1);
    expect(outbound).toHaveLength(3);
    expect(outbound[0]).toMatchObject({ type: "set", name: "url", value: "/api/a" });
    expect(outbound[1]).toMatchObject({ type: "cmd", name: "fetch" });
    expect(outbound[2]).toEqual({ type: "set", name: "flag", value: true });
    expect(read(proxy, "v")).toBe(1);

    transport.emitInbound({ type: "return", id: (outbound[0] as SetMessage).id });
    transport.emitInbound({ type: "return", id: (outbound[1] as CmdMessage).id, value: "fetched" });
    await flush();
    expect(p1).toMatchObject({ state: "resolved", value: undefined });
    expect(p2).toMatchObject({ state: "resolved", value: "fetched" });
  });

  // The baseline is a floor, not a closed list: a later capability is additive.
  it("a capability this consumer does not know is ignored", async () => {
    const transport = recordingTransport();
    const { log } = callsBeforeSync(transport);

    transport.emitInbound(without({ ...BASELINE_CAPABILITIES, somethingNewer: true }));
    await flush();

    expect(log.errors).toEqual([]);
    expect(transport.disposed).toBe(false);
    expect(transport.outboundMessages()).toHaveLength(4);
  });
});

// ---------------------------------------------------------------------------

describe("vector 16: the pre-sync queue is FIFO but not transactional", () => {
  const declaration = declare({ inputs: ["url", "badInput"], commands: ["fetch"] });

  it("a queued setWithAck that the producer rejects does not cancel the invoke queued after it", async () => {
    const { proxy, transport } = open(declaration);
    // PreSync: only the initial sync request has been sent.
    expect(transport.outboundMessages()).toEqual([{ type: "sync" }]);

    const settleOrder: string[] = [];
    const setOutcome = watch(proxy.setWithAck("url", "/api/users"), settleOrder, "setWithAck");
    const invokeOutcome = watch(proxy.invoke("fetch"), settleOrder, "invoke");

    expect(transport.outboundMessages()).toEqual([{ type: "sync" }]);

    // The sync response arrives: the queue is replayed in caller order.
    transport.emitInbound(syncResponse(declaration));
    await flush();
    const outbound = transport.outboundMessages().slice(1);
    expect(outbound).toHaveLength(2);
    expect(outbound[0]).toMatchObject({ type: "set", name: "url", value: "/api/users" });
    expect(outbound[1]).toMatchObject({ type: "cmd", name: "fetch" });

    // Producer stub: the setter throws on receipt; the command completes.
    transport.emitInbound({
      type: "throw",
      id: (outbound[0] as SetMessage).id,
      error: { name: "RangeError", message: "url rejected by the setter", code: "WC_BINDABLE_REMOTE_THROW" },
    });
    transport.emitInbound({ type: "return", id: (outbound[1] as CmdMessage).id, value: null });
    await flush();

    expect(settleOrder).toEqual(["setWithAck:rejected", "invoke:resolved"]);
    expect(setOutcome.error).toMatchObject({ name: "RangeError", code: "WC_BINDABLE_REMOTE_THROW" });
    expect(invokeOutcome).toMatchObject({ state: "resolved", value: null });
    // Exactly one `cmd` for "fetch": the rejected entry did not stop it.
    expect(cmds(transport)).toHaveLength(1);
    expect(cmds(transport)[0]).toMatchObject({ type: "cmd", name: "fetch" });
  });

  it("variant, post-sync: a setWithAck the producer answers with `throw` does not stop the invoke issued right after it", async () => {
    const { proxy, transport } = open(declaration);
    transport.emitInbound(syncResponse(declaration));
    await flush();

    // No await between the two calls.
    const p1 = watch(proxy.setWithAck("badInput", "v"));
    const p2 = watch(proxy.invoke("fetch"));

    // Both went onto the wire, in caller order.
    const outbound = transport.outboundMessages().slice(1);
    expect(outbound).toHaveLength(2);
    expect(outbound[0]).toMatchObject({ type: "set", name: "badInput", value: "v" });
    expect(outbound[1]).toMatchObject({ type: "cmd", name: "fetch" });

    // Producer stub: the setter throws on receipt; the command completes.
    transport.emitInbound({
      type: "throw",
      id: (outbound[0] as SetMessage).id,
      error: { name: "RangeError", message: "badInput rejected by the setter", code: "WC_BINDABLE_REMOTE_THROW" },
    });
    transport.emitInbound({ type: "return", id: (outbound[1] as CmdMessage).id, value: "fetched" });
    await flush();

    expect(p1.state).toBe("rejected");
    expect(p1.error).toBeInstanceOf(Error);
    expect(p1.error).toMatchObject({ name: "RangeError", message: "badInput rejected by the setter" });
    expect(p2).toMatchObject({ state: "resolved", value: "fetched" });
  });
});

// ---------------------------------------------------------------------------

describe("vector 18: a late `return` / `throw` after timeout or abort is dropped", () => {
  const declaration = declare({ inputs: ["url"], commands: ["fetch"] });

  const lateEnvelopes: Array<[string, (id: string) => Record<string, unknown>]> = [
    ["return", (id) => ({ type: "return", id, value: null })],
    ["throw", (id) => ({ type: "throw", id, error: { name: "Error", message: "too late" } })],
  ];

  async function timedOutCall(late: (id: string) => Record<string, unknown>) {
    const { proxy, transport, log } = open(declaration);
    transport.emitInbound(syncResponse(declaration));
    await flush();

    const settleSequence: unknown[] = [];
    let rejection: Coded | undefined;
    const callPromise = proxy
      .setWithAckOptions("url", "/api/users", { timeoutMs: 50 })
      .then(() => settleSequence.push("resolved"))
      .catch((err: Coded) => { rejection = err; settleSequence.push(["rejected", err?.name]); });

    // The id the proxy assigned to this setWithAck on the wire.
    const outboundSet = transport.outboundMessages().find((m): m is SetMessage => m.type === "set" && m.id !== undefined)!;
    const id = outboundSet.id!;

    // Past the timeout: the proxy fires its local TimeoutError.
    await vi.advanceTimersByTimeAsync(100);
    const sequenceAfterTimeout = settleSequence.slice();
    const warnsBeforeLate = log.warns.length;

    // The LATE envelope for the same id.
    const lateThrew = thrownBy(() => transport.emitInbound(late(id)));
    await flush();
    await callPromise;

    return { proxy, transport, log, id, settleSequence, sequenceAfterTimeout, rejection, warnsBeforeLate, lateThrew };
  }

  it.each(lateEnvelopes)("a late `%s` does not re-settle the timed-out call", async (_kind, late) => {
    const { settleSequence, sequenceAfterTimeout, rejection, lateThrew } = await timedOutCall(late);

    expect(sequenceAfterTimeout).toEqual([["rejected", "TimeoutError"]]);
    expect(rejection).toMatchObject({ code: "WC_BINDABLE_TIMEOUT" });
    expect(lateThrew).toBeUndefined();
    expect(settleSequence).toHaveLength(1);
    expect(settleSequence[0]).toEqual(["rejected", "TimeoutError"]);
  });

  it.each(lateEnvelopes)("a late `%s` does not close the transport: later invoke and setWithAck work", async (_kind, late) => {
    const { proxy, transport } = await timedOutCall(late);

    // Match the follow-up's own `cmd`, not an earlier one.
    const outboundBefore = transport.outboundMessages().length;
    const followUpPromise = proxy.invoke("fetch");
    const outboundCmd = transport.outboundMessages()
      .slice(outboundBefore)
      .find((m): m is CmdMessage => m.type === "cmd" && m.name === "fetch")!;
    transport.emitInbound({ type: "return", id: outboundCmd.id, value: null });
    const followUp = await followUpPromise;

    expect(followUp).toBeNull();
    expect(transport.disposed).toBe(false);

    const ack = watch(proxy.setWithAck("url", "/api/next"));
    transport.emitInbound({ type: "return", id: ackSets(transport).at(-1)!.id });
    await flush();
    expect(ack.state).toBe("resolved");
  });

  it.each(lateEnvelopes)("a late `%s` is reported at warn level (SHOULD)", async (_kind, late) => {
    const { log, id, warnsBeforeLate } = await timedOutCall(late);

    const added = logText(log.warns.slice(warnsBeforeLate));
    expect(added).toHaveLength(1);
    expect(added[0]).toContain(id);
  });

  /** Variant: an invoke and a setWithAck, each cancelled through its AbortSignal after it was sent; the producer answers both later. */
  async function abortedCalls() {
    const { proxy, transport, log } = open(declaration);
    transport.emitInbound(syncResponse(declaration));
    await flush();

    const invokeAbort = new AbortController();
    const setAbort = new AbortController();
    const settleSequence: unknown[] = [];
    const record = (label: string, promise: Promise<unknown>) => promise
      .then(() => settleSequence.push([label, "resolved"]))
      .catch((err: Coded) => settleSequence.push([label, "rejected", err?.name, err?.code]));
    const invoked = record("invoke", proxy.invokeWithOptions("fetch", [], { signal: invokeAbort.signal, timeoutMs: 0 }));
    const assigned = record("set", proxy.setWithAckOptions("url", "/api/users", { signal: setAbort.signal, timeoutMs: 0 }));
    const cmdId = cmds(transport)[0].id;
    const setId = ackSets(transport)[0].id!;
    const outboundBeforeAbort = transport.outboundMessages();

    invokeAbort.abort();
    setAbort.abort();
    await Promise.all([invoked, assigned]);
    const sequenceAfterAbort = settleSequence.slice();
    const outboundAfterAbort = transport.outboundMessages();

    // The producer finishes the work anyway and answers both ids.
    const warnsBeforeLate = log.warns.length;
    const lateThrew = [
      thrownBy(() => transport.emitInbound({ type: "return", id: cmdId, value: "done" })),
      thrownBy(() => transport.emitInbound({ type: "throw", id: setId, error: { name: "Error", message: "late" } })),
    ];
    await flush();

    return {
      proxy, transport, settleSequence, sequenceAfterAbort, outboundBeforeAbort, outboundAfterAbort, lateThrew,
      lateWarns: log.warns.length - warnsBeforeLate,
    };
  }

  it("variant: a call cancelled through its AbortSignal is not re-settled by a late `return` or `throw`, and no cancellation is sent", async () => {
    const { proxy, transport, settleSequence, sequenceAfterAbort, outboundBeforeAbort, outboundAfterAbort, lateThrew } = await abortedCalls();

    expect(sequenceAfterAbort).toEqual([
      ["invoke", "rejected", "AbortError", "WC_BINDABLE_ABORTED"],
      ["set", "rejected", "AbortError", "WC_BINDABLE_ABORTED"],
    ]);
    // Local-only: nothing was sent to cancel the work on the producer.
    expect(outboundAfterAbort).toEqual(outboundBeforeAbort);

    expect(lateThrew).toEqual([undefined, undefined]);
    expect(settleSequence).toEqual(sequenceAfterAbort);
    expect(transport.disposed).toBe(false);

    const followUp = watch(proxy.invoke("fetch"));
    transport.emitInbound({ type: "return", id: cmds(transport).at(-1)!.id, value: 1 });
    await flush();
    expect(followUp).toMatchObject({ state: "resolved", value: 1 });
  });

  it("variant: each late envelope for an aborted call is reported at warn level (SHOULD)", async () => {
    const { lateWarns } = await abortedCalls();

    expect(lateWarns).toBe(2);
  });
});

// ---------------------------------------------------------------------------

describe("vector 23: a malformed `sync` response puts the consumer in TerminalFailure", () => {
  const declaration = declare({ properties: ["v"], inputs: ["url", "flag"], commands: ["fetch"] });

  // The shapes the vector names. Every one is JSON-representable, so both
  // harnesses can deliver it; all fields other than the malformed one are
  // well-formed, the wire baseline included.
  const malformed = (overrides: Record<string, unknown>) => syncResponse(declaration, {}, overrides);
  const malformedSyncs: Array<[string, unknown]> = [
    ["`values` is missing", malformed({ values: undefined })],
    ["`values` is an array", malformed({ values: [] })],
    ["`values` is a string", malformed({ values: "nope" })],
    ["`capabilities` is not an object", malformed({ capabilities: "setAck" })],
    ["`getterFailures` is not an array of strings", malformed({ getterFailures: [1] })],
    ["`undefinedProperties` is not an array of strings", malformed({ undefinedProperties: "v" })],
    ["a name in both `values` and `undefinedProperties`", malformed({ values: { v: 1 }, undefinedProperties: ["v"] })],
    ["a name in both `undefinedProperties` and `getterFailures`", malformed({ undefinedProperties: ["v"], getterFailures: ["v"] })],
    ["a name twice in `getterFailures`", malformed({ getterFailures: ["v", "v"] })],
  ];
  // Not in the vector's own list, which ends "any wire-shape rule violation on
  // the `sync` envelope follows this path"; named by the SPEC-extensions.md
  // row the vector references ("`declarationFingerprint` ditto").
  const malformedFingerprint: [string, unknown] = [
    "`declarationFingerprint` is not an object",
    malformed({ declarationFingerprint: "v1" }),
  ];

  /** The vector's Setup: one setWithAck, one invoke and a fire-and-forget set, all before the sync response. */
  function setup(harness: Harness) {
    const log = recordingLogger();
    const proxy = createRemoteCoreProxy(declaration, harness.client, { logger: log.logger });
    const order: string[] = [];
    const p1 = watch(proxy.setWithAck("url", "/api/a"), order, "p1");
    const p2 = watch(proxy.invoke("fetch"), order, "p2");
    proxy.set("flag", true); // fire-and-forget
    return { proxy, log, order, p1, p2 };
  }

  /** The vector's Expected, bullet by bullet. */
  async function expectTerminal(harness: Harness, { proxy, order, p1, p2 }: ReturnType<typeof setup>) {
    // Both reject, in caller order, with the trigger code.
    expect(order).toEqual(["p1:rejected", "p2:rejected"]);
    expect(p1.error).toBeInstanceOf(Error);
    expect(p1.error).toMatchObject({ code: PROTOCOL_ERROR });
    expect(p2.error).toBeInstanceOf(Error);
    expect(p2.error).toMatchObject({ code: PROTOCOL_ERROR });
    // The proxy signalled teardown.
    expect(harness.disposed).toBe(true);
    // TerminalFailure: later calls fail with the terminal code, not the trigger code.
    expect(thrownBy(() => proxy.set("flag", false))).toMatchObject({ code: TERMINAL_FAILURE });
    const ack = await onReturn(proxy.setWithAck("url", "/api/b"));
    expect(ack.state).toBe("rejected");
    expect(ack.error).toMatchObject({ code: TERMINAL_FAILURE });
    const invoked = await onReturn(proxy.invoke("fetch"));
    expect(invoked.state).toBe("rejected");
    expect(invoked.error).toMatchObject({ code: TERMINAL_FAILURE });
    // None of the queued calls ever reached the wire.
    expect(harness.outboundMessages()).toEqual([{ type: "sync" }]);
  }

  describe("in-process transport, as the vector's pseudocode delivers it (the proxy receives the envelope unvalidated)", () => {
    // The proxy validates the `sync` envelope itself, before it reads
    // anything from it, so the outcome does not depend on a transport having
    // filtered the message first.
    for (const [label, malformed] of [...malformedSyncs, malformedFingerprint]) {
      it(`vector 23: rejects the queued calls and tears down on receipt — ${label}`, async () => {
        const transport = recordingTransport();
        const scenario = setup(transport);

        transport.emitInbound(malformed);
        await flush();

        await expectTerminal(transport, scenario);
      });
    }

    // What an unvalidated `sync` without `values` used to cost: the handler
    // threw after cancelling the sync deadline, the proxy stayed in PreSync,
    // and a queued call with no timeout of its own was never settled.
    it("vector 23: settles a queued call that has no timeout of its own — `values` is missing", async () => {
      const transport = recordingTransport();
      const proxy = createRemoteCoreProxy(declaration, transport.client, { logger: recordingLogger().logger });
      const queued = watch(proxy.invokeWithOptions("fetch", [], { timeoutMs: 0 }));

      expect(thrownBy(() => transport.emitInbound({ type: "sync" }))).toBeUndefined();
      await flush();

      expect(queued.state).toBe("rejected");
      expect(queued.error).toMatchObject({ code: PROTOCOL_ERROR });
    });
  });

  describe("bundled WebSocketClientTransport (its validator sees the frame before the proxy does)", () => {
    // The transport drops other malformed frames, but hands a malformed
    // `sync` on: only the proxy can settle the calls that were waiting for it.
    for (const [label, malformed] of [...malformedSyncs, malformedFingerprint]) {
      it(`vector 23: rejects the queued calls and tears down on receipt — ${label}`, async () => {
        const transport = webSocketTransport();
        const scenario = setup(transport);

        transport.emitInbound(malformed);
        await flush();

        await expectTerminal(transport, scenario);
      });
    }

    // The end state is stable: nothing changes when `syncTimeoutMs`
    // (30 000 ms by default) later elapses.
    for (const [label, malformed] of [...malformedSyncs, malformedFingerprint]) {
      it(`every Expected bullet still holds once syncTimeoutMs has elapsed — ${label}`, async () => {
        const transport = webSocketTransport();
        const scenario = setup(transport);

        transport.emitInbound(malformed);
        await vi.advanceTimersByTimeAsync(30_000);

        await expectTerminal(transport, scenario);
      });
    }

  });
});

// ---------------------------------------------------------------------------

describe("vector 24: a malformed `return` / `throw` is dropped or rejects only its own entry", () => {
  const declaration = declare({ inputs: ["name"], commands: ["fetch"] });

  async function active(harness: Harness = recordingTransport()) {
    const log = recordingLogger();
    const proxy = createRemoteCoreProxy(declaration, harness.client, { logger: log.logger });
    harness.emitInbound(syncResponse(declaration));
    await flush();
    return { proxy, transport: harness, log };
  }

  /** The channel is still usable: a new setWithAck and a new invoke complete normally. */
  async function expectStillActive(proxy: RemoteCoreProxy, transport: Harness) {
    expect(transport.disposed).toBe(false);
    const ack = watch(proxy.setWithAck("name", "again"));
    transport.emitInbound({ type: "return", id: ackSets(transport).at(-1)!.id });
    const invoked = watch(proxy.invoke("fetch"));
    transport.emitInbound({ type: "return", id: cmds(transport).at(-1)!.id, value: "fetched" });
    await flush();
    expect(ack).toMatchObject({ state: "resolved", value: undefined });
    expect(invoked).toMatchObject({ state: "resolved", value: "fetched" });
  }

  // `error` shapes the wire schema does not allow ({ name: string, message: string, ... }).
  const malformedThrowBodies: Array<[string, Record<string, unknown>]> = [
    ["`error` is missing", {}],
    ["`error` is not an object", { error: "boom" }],
    ["`error.name` / `error.message` are not strings", { error: { code: "X" } }],
  ];

  describe("(a) well-formed id that matches a pending entry, malformed body", () => {
    // A `return` whose value is not a JsonValue cannot arrive as a JSON text
    // frame, so the `return` cases use the in-process transport only.
    //
    // The envelope is checked before it is interpreted. A value that is not a
    // JsonValue makes the `return` malformed whichever call it answers, so
    // the rule that a setWithAck `return` ignores its value (SPEC-extensions.md
    // § Return envelope value field) is not reached.
    it("vector 24: as written — the pending setWithAck rejects with WC_BINDABLE_PROTOCOL_ERROR on a `return` whose value is not a JsonValue, and a following id-less `throw` leaves it alone", async () => {
      const { proxy, transport } = await active();
      const order: string[] = [];
      const pending = watch(proxy.setWithAck("name", "value"), order, "pending");
      const id = ackSets(transport).at(-1)!.id!;

      // (a) the id matches the pending entry; the value is not a JsonValue.
      transport.emitInbound({ type: "return", id, value: { n: Number.NaN } });
      // (b) no usable id.
      transport.emitInbound({ type: "throw", id: 42, error: { code: "X" } });
      await flush();

      expect(pending.state).toBe("rejected");
      expect(pending.error).toBeInstanceOf(Error);
      expect(pending.error).toMatchObject({ code: PROTOCOL_ERROR });
      expect(order).toEqual(["pending:rejected"]);
      await expectStillActive(proxy, transport);
    });

    it("vector 24: a pending invoke rejects with WC_BINDABLE_PROTOCOL_ERROR on a `return` whose value is not a JsonValue", async () => {
      const { proxy, transport } = await active();
      const pending = watch(proxy.invoke("fetch"));
      const id = cmds(transport).at(-1)!.id;
      const value = { when: new Date(0) };

      transport.emitInbound({ type: "return", id, value });
      await flush();

      expect(pending.state).toBe("rejected");
      expect(pending.error).toBeInstanceOf(Error);
      expect(pending.error).toMatchObject({ code: PROTOCOL_ERROR });
      // Built by the proxy: the value that failed is not handed to the caller.
      expect(pending.error).not.toBe(value);
      expect((pending.error as Error & { cause?: unknown }).cause).toBeUndefined();
      await expectStillActive(proxy, transport);
    });

    it("warn-logs the rejection of a malformed `return`, naming the field and the path", async () => {
      const { proxy, transport, log } = await active();
      const pending = watch(proxy.invoke("fetch"));
      const before = log.warns.length;

      transport.emitInbound({ type: "return", id: cmds(transport).at(-1)!.id, value: { list: [1, Number.NaN] } });
      await flush();

      expect(pending.state).toBe("rejected");
      expect(log.warns.length - before).toBe(1);
      expect(String(log.warns.at(-1))).toContain("`value` is not a JsonValue");
      expect(String(log.warns.at(-1))).toContain("value.list[1]");
    });

    it("the entry is settled once: a second `return` for the same id is dropped as a late envelope", async () => {
      const { proxy, transport, log } = await active();
      const order: string[] = [];
      const pending = watch(proxy.invoke("fetch"), order, "pending");
      const id = cmds(transport).at(-1)!.id;

      transport.emitInbound({ type: "return", id, value: new Map() });
      const before = log.warns.length;
      transport.emitInbound({ type: "return", id, value: "late" });
      await flush();

      expect(order).toEqual(["pending:rejected"]);
      expect(pending.error).toMatchObject({ code: PROTOCOL_ERROR });
      expect(log.warns.length - before).toBe(1); // "unknown request id"
    });

    // A JsonValue on a setWithAck `return` is a well-formed envelope: the
    // value is ignored and the call resolves (§ Return envelope value field).
    it("a setWithAck `return` that carries a JsonValue still resolves with undefined", async () => {
      const { proxy, transport, log } = await active();
      const pending = watch(proxy.setWithAck("name", "value"));
      const before = log.warns.length;

      transport.emitInbound({ type: "return", id: ackSets(transport).at(-1)!.id, value: { unexpected: true } });
      await flush();

      expect(pending).toMatchObject({ state: "resolved", value: undefined });
      expect(log.warns.length - before).toBe(1);
    });

    // § Return envelope value field: whether a `return` carries a value is
    // decided by the presence of the `value` key, as for `update` (vector 25).
    it.each([
      ["no `value` key", () => ({}), undefined],
      ["an own `value` key holding undefined", () => ({ value: undefined }), undefined],
      ["an own `value` key holding null", () => ({ value: null }), null],
      ["a `value` that is only inherited", () => Object.create({ value: 7 }) as Record<string, unknown>, undefined],
    ] as Array<[string, () => Record<string, unknown>, unknown]>)("an invoke `return` with %s resolves accordingly", async (_label, body, expected) => {
      const { proxy, transport } = await active();
      const pending = watch(proxy.invoke("fetch"));
      const envelope = Object.assign(body(), { type: "return", id: cmds(transport).at(-1)!.id });

      transport.emitInbound(envelope);
      await flush();

      expect(pending.state).toBe("resolved");
      expect(pending.value).toBe(expected);
    });

    // The bundled validator checks only that a `throw` has a string id, so
    // these reach the proxy on both harnesses.
    for (const [harnessLabel, makeHarness] of [
      ["in-process transport", recordingTransport],
      ["bundled WebSocketClientTransport", webSocketTransport],
    ] as Array<[string, () => Harness]>) {
      for (const [label, body] of malformedThrowBodies) {
        it(`vector 24: a malformed \`throw\` rejects its pending entry with a locally built WC_BINDABLE_PROTOCOL_ERROR — ${label} (${harnessLabel})`, async () => {
          const { proxy, transport } = await active(makeHarness());
          const pending = watch(proxy.invoke("fetch"));
          const id = cmds(transport).at(-1)!.id;

          transport.emitInbound({ type: "throw", id, ...body });
          await flush();

          expect(pending.state).toBe("rejected");
          expect(pending.error).toBeInstanceOf(Error);
          // Built by the proxy, not the inbound `error` passed through —
          // neither as the rejection nor as its cause.
          expect(pending.error).not.toBe(body.error);
          expect((pending.error as Error & { cause?: unknown }).cause).toBeUndefined();
          expect(pending.error).toMatchObject({ code: PROTOCOL_ERROR, name: "Error" });
          await expectStillActive(proxy, transport);
        });
      }
    }

    // SHOULD: the parts of `name` / `message` / `code` that were strings are
    // carried as diagnostics — in the message, since `code` itself is the
    // protocol error's.
    it.each([
      ["a string `code` and nothing else", { code: "X" }, ['code: "X"']],
      ["a string `name` without a `message`", { name: "RangeError", message: 7 }, ['name: "RangeError"']],
      ["a string `message` without a `name`", { message: "out of range", code: "E_RANGE" }, ['message: "out of range"', 'code: "E_RANGE"']],
      ["a raw string, as a producer older than 0.10 sent", "boom", ['received "boom"']],
      ["a raw number", 503, ["received 503"]],
      ["null", null, ["received null"]],
    ] as Array<[string, unknown, string[]]>)("the rejection for a malformed `throw` names what was well-formed — %s", async (_label, error, expected) => {
      const { proxy, transport, log } = await active();
      const pending = watch(proxy.invoke("fetch"));
      const before = log.warns.length;

      transport.emitInbound({ type: "throw", id: cmds(transport).at(-1)!.id, error });
      await flush();

      expect(pending.error).toMatchObject({ code: PROTOCOL_ERROR });
      const message = (pending.error as Error).message;
      for (const part of expected) expect(message).toContain(part);
      // One warning, with the payload attached for the log and not for the caller.
      expect(log.warns.length - before).toBe(1);
      expect(log.warns.at(-1)![1]).toBe(error);
    });

    it("a long string in a malformed `throw` is cut in the message", async () => {
      const { proxy, transport } = await active();
      const pending = watch(proxy.invoke("fetch"));

      transport.emitInbound({ type: "throw", id: cmds(transport).at(-1)!.id, error: "x".repeat(5000) });
      await flush();

      const message = (pending.error as Error).message;
      expect(message.length).toBeLessThan(400);
      expect(message).toContain("…");
    });

    it("an `error` that cannot be inspected rejects the call the same way (in-process transport)", async () => {
      const { proxy, transport } = await active();
      const pending = watch(proxy.invoke("fetch"));
      const hostile = new Proxy({}, { get() { throw new Error("trap"); } });

      expect(thrownBy(() => transport.emitInbound({ type: "throw", id: cmds(transport).at(-1)!.id, error: hostile }))).toBeUndefined();
      await flush();

      expect(pending.error).toMatchObject({ code: PROTOCOL_ERROR });
      await expectStillActive(proxy, transport);
    });

    // Optional fields of the wrong type do not make a `throw` malformed.
    it("a `throw` whose `name` and `message` are strings is well-formed whatever its `stack` and `code` are", async () => {
      const { proxy, transport, log } = await active();
      const pending = watch(proxy.invoke("fetch"));
      const before = log.warns.length;

      transport.emitInbound({
        type: "throw",
        id: cmds(transport).at(-1)!.id,
        error: { name: "RangeError", message: "out of range", stack: 5, code: 7 },
      });
      await flush();

      expect(pending.state).toBe("rejected");
      expect(pending.error).toBeInstanceOf(Error);
      expect(pending.error).toMatchObject({ name: "RangeError", message: "out of range" });
      expect((pending.error as Coded).code).toBeUndefined();
      expect(log.warns.length - before).toBe(0);
    });
  });

  describe("(b) no usable id", () => {
    const unusableIds: Array<[string, Record<string, unknown>]> = [
      ["a `throw` whose id is a number", { type: "throw", id: 42, error: { code: "X" } }],
      ["a `throw` without an id", { type: "throw", error: { name: "Error", message: "lost" } }],
      ["a `return` whose id is a number", { type: "return", id: 42, value: 1 }],
      ["a `return` without an id", { type: "return", value: 1 }],
    ];

    for (const [harnessLabel, makeHarness] of [
      ["in-process transport", recordingTransport],
      ["bundled WebSocketClientTransport", webSocketTransport],
    ] as Array<[string, () => Harness]>) {
      it.each(unusableIds)(`drops %s and leaves the pending entry untouched (${harnessLabel})`, async (_label, envelope) => {
        const { proxy, transport } = await active(makeHarness());
        const order: string[] = [];
        const pending = watch(proxy.setWithAck("name", "value"), order, "pending");
        const id = ackSets(transport).at(-1)!.id!;

        expect(thrownBy(() => transport.emitInbound(envelope))).toBeUndefined();
        await flush();

        // Not affected by the malformed envelope...
        expect(pending.state).toBe("pending");
        expect(transport.disposed).toBe(false);
        // ...and still settled by its own reply.
        transport.emitInbound({ type: "return", id });
        await flush();
        expect(order).toEqual(["pending:resolved"]);
        await expectStillActive(proxy, transport);
      });
    }

    it.each(unusableIds)("warn-logs the drop of %s (in-process transport: the proxy logs)", async (_label, envelope) => {
      const { transport, log } = await active();
      const before = log.warns.length;

      transport.emitInbound(envelope);

      expect(log.warns.length - before).toBe(1);
    });

    it.each(unusableIds)("warn-logs the drop of %s (bundled WebSocketClientTransport: the transport logs)", async (_label, envelope) => {
      const transport = webSocketTransport();
      await active(transport);
      const before = transport.log.warns.length;

      transport.emitInbound(envelope);

      expect(transport.log.warns.length - before).toBe(1);
    });
  });

  describe("neither kind of malformed envelope closes the transport", () => {
    it("the proxy stays Active after a `return` whose value is not a JsonValue and after a malformed `throw`", async () => {
      const { proxy, transport } = await active();
      const first = watch(proxy.setWithAck("name", "value"));
      const second = watch(proxy.invoke("fetch"));

      expect(thrownBy(() => transport.emitInbound({ type: "return", id: ackSets(transport).at(-1)!.id, value: { n: Number.NaN } }))).toBeUndefined();
      expect(thrownBy(() => transport.emitInbound({ type: "throw", id: cmds(transport).at(-1)!.id, error: { code: "X" } }))).toBeUndefined();
      expect(thrownBy(() => transport.emitInbound({ type: "throw", id: 42, error: { code: "X" } }))).toBeUndefined();
      await flush();

      // Each entry settled exactly once, whatever the outcome.
      expect(first.state).not.toBe("pending");
      expect(second.state).not.toBe("pending");
      await expectStillActive(proxy, transport);
    });
  });
});

// ---------------------------------------------------------------------------

describe("vector 25: an absent `update.value` is detected by key presence", () => {
  const declaration = declare({ properties: ["v"] });

  async function active() {
    const opened = open(declaration);
    opened.transport.emitInbound(syncResponse(declaration));
    await flush();
    const { calls: observed } = observe(opened.proxy);
    return { ...opened, observed };
  }

  it("handles the three hand-rolled envelopes: defined value, `value: undefined`, no `value` key", async () => {
    const { proxy, transport, observed } = await active();

    // 1. `value` key present, holds a defined value.
    transport.emitInbound({ type: "update", name: "v", value: 42 });
    expect(observed).toHaveLength(1);
    expect(observed.at(-1)).toEqual(["v", 42]);
    expect(read(proxy, "v")).toBe(42);

    // 2. `value` key present, holds `undefined` (reachable in-process only).
    transport.emitInbound({ type: "update", name: "v", value: undefined });
    expect(observed).toHaveLength(2);
    expect(observed.at(-1)).toStrictEqual(["v", undefined]);
    expect(read(proxy, "v")).toBe(undefined);
    expect("v" in proxy).toBe(true);

    // 3. `value` key entirely absent.
    transport.emitInbound({ type: "update", name: "v" });
    expect(observed).toHaveLength(3);
    expect(observed.at(-1)).toStrictEqual(["v", undefined]);
    expect(read(proxy, "v")).toBe(undefined);
    expect("v" in proxy).toBe(true);
  });

  // In the sequence above envelope 3 finds the cache already undefined. Here
  // each undefined-bearing envelope follows a defined value, so its effect on
  // the cache is a visible transition.
  it.each([
    ["`value` present and undefined", { type: "update", name: "v", value: undefined }],
    ["no `value` key", { type: "update", name: "v" }],
  ])("moves the cache from a defined value to undefined: %s", async (_label, envelope) => {
    const { proxy, transport, observed } = await active();
    transport.emitInbound({ type: "update", name: "v", value: 42 });
    expect(read(proxy, "v")).toBe(42);

    transport.emitInbound(envelope);

    expect(read(proxy, "v")).toBe(undefined);
    expect("v" in proxy).toBe(true);
    expect(observed).toHaveLength(2);
    expect(observed.at(-1)![1]).toBe(undefined);
  });

  // The vector's last Expected bullet — "MUST use Object.hasOwn(msg, "value")
  // (or an equivalent own-key check), not msg.value === undefined" — is not
  // observable through its three envelopes: an own-key check, a value
  // comparison and a plain read of `msg.value` all give the same result for
  // them. An envelope whose `value` is inherited separates them: it has no own
  // `value` key, so it is an absent value, yet `msg.value` reads 7.
  it("vector 25: the check is an own-key check — an envelope with no own `value` key is an absent value even when `msg.value` reads a value", async () => {
    const { proxy, transport } = await active();
    transport.emitInbound({ type: "update", name: "v", value: 42 });

    const envelope = Object.assign(Object.create({ value: 7 }) as Record<string, unknown>, { type: "update", name: "v" });
    expect(Object.prototype.hasOwnProperty.call(envelope, "value")).toBe(false);
    transport.emitInbound(envelope);

    expect(read(proxy, "v")).toBe(undefined);
  });
});

// ---------------------------------------------------------------------------

describe("vector 27: dispose() rejects pending entries in caller order and drops late envelopes", () => {
  const declaration = declare({ properties: ["value"], inputs: ["url", "method", "x"], commands: ["fetch"] });

  async function disposedWithThreePending() {
    const { proxy, transport, log } = open(declaration);
    transport.emitInbound(syncResponse(declaration));
    await flush();
    const { calls } = observe(proxy);

    const settleOrder: unknown[][] = [];
    // Settlements of the calls' own Promises. (The vector's `lateReSettle`
    // probe chains onto the `.catch()` Promises below, which fulfil as soon
    // as the rejection has been handled, so it would read `true` for any
    // implementation; the count is taken on the original Promises instead.)
    const settlements = { p1: 0, p2: 0, p3: 0 };
    const count = (label: keyof typeof settlements, promise: Promise<unknown>) => {
      promise.then(() => { settlements[label] += 1; }, () => { settlements[label] += 1; });
      return promise;
    };
    const p1 = count("p1", proxy.setWithAck("url", "/api/users"))
      .catch((e: Coded) => settleOrder.push(["p1", e?.code, e?.name]));
    const p2 = count("p2", proxy.invoke("fetch"))
      .catch((e: Coded) => settleOrder.push(["p2", e?.code, e?.name]));
    const p3 = count("p3", proxy.setWithAck("method", "POST"))
      .catch((e: Coded) => settleOrder.push(["p3", e?.code, e?.name]));

    // The on-wire ids, captured before dispose so late envelopes can be injected.
    const outbound = transport.outboundMessages();
    const id1 = outbound.find((m): m is SetMessage => m.type === "set" && m.name === "url")!.id!;
    const id2 = outbound.find((m): m is CmdMessage => m.type === "cmd" && m.name === "fetch")!.id;
    const id3 = outbound.find((m): m is SetMessage => m.type === "set" && m.name === "method")!.id!;

    proxy.dispose();
    // One microtask later: reactions queued while dispose() ran have run.
    await Promise.resolve();
    const settledWhenDisposeReturned = { ...settlements };
    await Promise.allSettled([p1, p2, p3]);

    return { proxy, transport, log, calls, settleOrder, settlements, settledWhenDisposeReturned, ids: [id1, id2, id3] as const };
  }

  it("rejects the three pending entries in caller order, each with WC_BINDABLE_DISPOSED", async () => {
    const { settleOrder, transport } = await disposedWithThreePending();

    expect(settleOrder).toHaveLength(3);
    expect(settleOrder.map(([label, code]) => [label, code])).toEqual([
      ["p1", DISPOSED],
      ["p2", DISPOSED],
      ["p3", DISPOSED],
    ]);
    expect(transport.disposed).toBe(true);
  });

  it("has rejected them before dispose() returns", async () => {
    const { settledWhenDisposeReturned } = await disposedWithThreePending();

    expect(settledWhenDisposeReturned).toEqual({ p1: 1, p2: 1, p3: 1 });
  });

  it("rejects entries still on the pre-sync queue the same way", async () => {
    const { proxy, transport } = open(declaration);
    const order: string[] = [];
    const queued = [
      watch(proxy.setWithAck("url", "/api/users"), order, "p1"),
      watch(proxy.invokeWithOptions("fetch", [], { timeoutMs: 0 }), order, "p2"),
      watch(proxy.setWithAckOptions("method", "POST", { timeoutMs: 0 }), order, "p3"),
    ];

    proxy.dispose();
    await flush();

    expect(order).toEqual(["p1:rejected", "p2:rejected", "p3:rejected"]);
    for (const outcome of queued) expect(outcome.error).toMatchObject({ code: DISPOSED });
    expect(transport.outboundMessages()).toEqual([{ type: "sync" }]);
  });

  it("drops late envelopes for the rejected ids: no re-settlement, no throw, no wire traffic, no onUpdate", async () => {
    const { transport, calls, settleOrder, settlements, ids: [id1, id2, id3] } = await disposedWithThreePending();
    const outboundBefore = transport.outboundMessages();
    const callsBefore = calls.slice();

    expect(thrownBy(() => transport.emitInbound({ type: "return", id: id1, value: "should be dropped" }))).toBeUndefined();
    expect(thrownBy(() => transport.emitInbound({ type: "throw", id: id2, error: { name: "X", message: "should be dropped" } }))).toBeUndefined();
    expect(thrownBy(() => transport.emitInbound({ type: "return", id: id3, value: null }))).toBeUndefined();
    // A late `update` does not re-fire onUpdate either.
    expect(thrownBy(() => transport.emitInbound({ type: "update", name: "value", value: "late" }))).toBeUndefined();
    await flush();

    expect(settlements).toEqual({ p1: 1, p2: 1, p3: 1 });
    expect(settleOrder).toHaveLength(3);
    expect(transport.outboundMessages()).toEqual(outboundBefore);
    expect(calls).toEqual(callsBefore);
  });

  it("is idempotent: a second dispose() returns without throwing", async () => {
    const { proxy } = await disposedWithThreePending();

    expect(thrownBy(() => proxy.dispose())).toBeUndefined();
    expect(thrownBy(() => proxy.dispose())).toBeUndefined();
  });

  it("after dispose(): set() throws, and setWithAck / setWithAckOptions / invoke / invokeWithOptions return already-rejected Promises, all with WC_BINDABLE_DISPOSED", async () => {
    const { proxy, transport } = await disposedWithThreePending();
    const outboundBefore = transport.outboundMessages();

    const thrown = thrownBy(() => proxy.set("x", 1));
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).toMatchObject({ code: DISPOSED });

    for (const call of [
      () => proxy.setWithAck("x", 1),
      () => proxy.setWithAckOptions("x", 1, { timeoutMs: 0 }),
      () => proxy.invoke("fetch"),
      () => proxy.invokeWithOptions("fetch", [], { timeoutMs: 0 }),
    ]) {
      const outcome = await onReturn(call());
      expect(outcome.state).toBe("rejected");
      expect(outcome.error).toBeInstanceOf(Error);
      expect(outcome.error).toMatchObject({ code: DISPOSED });
    }
    expect(transport.outboundMessages()).toEqual(outboundBefore);
  });
});

// ---------------------------------------------------------------------------

describe("vector 28: reconnect() after TerminalFailure sends a fresh `sync` and replays nothing", () => {
  const declaration = declare({ properties: ["url"], inputs: ["url"], commands: ["fetch"] });

  async function activeOn(transport = recordingTransport()) {
    const log = recordingLogger();
    const proxy = createRemoteCoreProxy(declaration, transport.client, { logger: log.logger });
    transport.emitInbound(syncResponse(declaration, { url: "/api/old" }));
    await flush();
    return { proxy, transport1: transport, log };
  }

  it("drains the pending entry with WC_BINDABLE_TERMINAL_FAILURE, then reconnects with exactly one fresh `sync` and the cache intact", async () => {
    const { proxy, transport1 } = await activeOn();

    // A pending setWithAck that the TerminalFailure transition drains.
    let drainCode: unknown;
    const drainedPromise = proxy.setWithAck("url", "/api/users")
      .catch((e: Coded) => { drainCode = e?.code; });

    transport1.simulateTerminalFailure();
    await drainedPromise;

    const transport2 = recordingTransport();
    proxy.reconnect(transport2.client);

    expect(drainCode).toBe(TERMINAL_FAILURE);
    expect(transport2.outboundMessages()).toEqual([{ type: "sync" }]);
    expect(sets(transport2)).toEqual([]);
    // Still the pre-failure last-known value.
    expect(read(proxy, "url")).toBe("/api/old");

    // The fresh sync response lands: the new value arrives, and still nothing is replayed.
    transport2.emitInbound(syncResponse(declaration, { url: "/api/new" }));
    await flush();
    expect(read(proxy, "url")).toBe("/api/new");
    expect(transport2.outboundMessages()).toEqual([{ type: "sync" }]);
  });

  it("drains every pending entry in caller order when the transport reaches its terminal state", async () => {
    const { proxy, transport1 } = await activeOn();
    const order: string[] = [];
    const pending = [
      watch(proxy.setWithAckOptions("url", "/api/users", { timeoutMs: 0 }), order, "p1"),
      watch(proxy.invoke("fetch"), order, "p2"),
      watch(proxy.setWithAck("url", "/api/other"), order, "p3"),
    ];

    transport1.simulateTerminalFailure();
    await flush();

    expect(order).toEqual(["p1:rejected", "p2:rejected", "p3:rejected"]);
    for (const outcome of pending) expect(outcome.error).toMatchObject({ code: TERMINAL_FAILURE });

    const transport2 = recordingTransport();
    proxy.reconnect(transport2.client);
    transport2.emitInbound(syncResponse(declaration, { url: "/api/new" }));
    await flush();
    expect(transport2.outboundMessages()).toEqual([{ type: "sync" }]);
  });

  it("throws synchronously when the proxy is already disposed", async () => {
    const { proxy, transport1 } = await activeOn();
    transport1.simulateTerminalFailure();
    proxy.dispose();
    const transport3 = recordingTransport();

    expect(thrownBy(() => proxy.reconnect(transport3.client))).toBeInstanceOf(Error);
    expect(transport3.outboundMessages()).toEqual([]);
  });

  it("throws synchronously while the existing transport is still healthy", async () => {
    const { proxy, transport1 } = await activeOn();
    const another = recordingTransport();

    expect(thrownBy(() => proxy.reconnect(another.client))).toBeInstanceOf(Error);

    // Nothing was attached, and the live connection is untouched.
    expect(another.outboundMessages()).toEqual([]);
    proxy.set("url", "/api/still-here");
    expect(transport1.outboundMessages().at(-1)).toEqual({ type: "set", name: "url", value: "/api/still-here" });
  });
});

// ---------------------------------------------------------------------------

describe("vector 29: the property cache is last-known-value across TerminalFailure and Reconnecting", () => {
  const declaration = declare({ properties: ["value", "label"] });

  async function scenario() {
    const transport1 = recordingTransport();
    const log = recordingLogger();
    const proxy = createRemoteCoreProxy(declaration, transport1.client, { logger: log.logger });
    transport1.emitInbound(syncResponse(declaration, { value: 42, label: "hello" }));
    await flush();
    const { calls } = observe(proxy);
    const callsAfterBind = calls.slice();

    // Step 1: TerminalFailure.
    transport1.simulateTerminalFailure();
    const afterTerminal = {
      value: read(proxy, "value"),
      label: read(proxy, "label"),
      valueIn: "value" in proxy,
      labelIn: "label" in proxy,
      calls: calls.slice(),
    };

    // Step 2: reconnect with a fresh transport; the new sync has not arrived.
    const transport2 = recordingTransport();
    proxy.reconnect(transport2.client);
    const afterReconnect = {
      value: read(proxy, "value"),
      label: read(proxy, "label"),
      valueIn: "value" in proxy,
      labelIn: "label" in proxy,
      calls: calls.slice(),
    };

    // Step 3: the new sync updates `value` and no longer carries `label` in
    // `values` or `undefinedProperties`.
    transport2.emitInbound(syncResponse(declaration, { value: 99 }));
    await flush();
    const afterResync = {
      value: read(proxy, "value"),
      label: read(proxy, "label"),
      valueIn: "value" in proxy,
      labelIn: "label" in proxy,
      newCalls: calls.slice(afterReconnect.calls.length),
    };

    return { callsAfterBind, afterTerminal, afterReconnect, afterResync };
  }

  it("keeps values and `in` through TerminalFailure, without re-notifying bind()", async () => {
    const { callsAfterBind, afterTerminal } = await scenario();

    expect(callsAfterBind).toEqual([["value", 42], ["label", "hello"]]);
    expect(afterTerminal.value).toBe(42);
    expect(afterTerminal.label).toBe("hello");
    expect(afterTerminal.valueIn).toBe(true);
    expect(afterTerminal.labelIn).toBe(true);
    expect(afterTerminal.calls).toEqual(callsAfterBind);
  });

  it("keeps them after reconnect() until the new sync response is processed", async () => {
    const { callsAfterBind, afterReconnect } = await scenario();

    expect(afterReconnect.value).toBe(42);
    expect(afterReconnect.label).toBe("hello");
    expect(afterReconnect.valueIn).toBe(true);
    expect(afterReconnect.labelIn).toBe(true);
    expect(afterReconnect.calls).toEqual(callsAfterBind);
  });

  it("applies the new sync: `value` is updated and onUpdate(\"value\", 99) fires again", async () => {
    const { afterResync } = await scenario();

    expect(afterResync.value).toBe(99);
    expect(afterResync.valueIn).toBe(true);
    expect(afterResync.newCalls).toContainEqual(["value", 99]);
  });

  // The producer accounts for every property it has in one of its lists, so a
  // name in none of them is one it no longer has, and its cache entry goes.
  it("vector 29: a property the new sync omits from `values` and `undefinedProperties` is removed from the cache — it reads undefined", async () => {
    const { afterResync } = await scenario();

    expect(afterResync.label).toBe(undefined);
  });

  it("vector 29: a property the new sync omits from `values` and `undefinedProperties` is removed from the cache — `in` flips back to false", async () => {
    const { afterResync } = await scenario();

    expect(afterResync.labelIn).toBe(false);
  });

  it("a property the new sync lists in `getterFailures` keeps its entry: only a name in none of the three lists is removed", async () => {
    const transport1 = recordingTransport();
    const proxy = createRemoteCoreProxy(declaration, transport1.client, { logger: recordingLogger().logger });
    transport1.emitInbound(syncResponse(declaration, { value: 42, label: "hello" }));
    await flush();
    transport1.simulateTerminalFailure();
    const transport2 = recordingTransport();
    proxy.reconnect(transport2.client);

    transport2.emitInbound(syncResponse(declaration, { value: 99 }, { getterFailures: ["label"] }));
    await flush();

    expect(read(proxy, "label")).toBe("hello");
    expect("label" in proxy).toBe(true);
  });

  it("a removed property comes back when a later `update` carries it", async () => {
    const transport1 = recordingTransport();
    const proxy = createRemoteCoreProxy(declaration, transport1.client, { logger: recordingLogger().logger });
    transport1.emitInbound(syncResponse(declaration, { value: 42, label: "hello" }));
    await flush();
    transport1.simulateTerminalFailure();
    const transport2 = recordingTransport();
    proxy.reconnect(transport2.client);
    transport2.emitInbound(syncResponse(declaration, { value: 99 }));
    await flush();
    const { calls } = observe(proxy);
    calls.length = 0;

    transport2.emitInbound({ type: "update", name: "label", value: "back" });
    await flush();

    expect(read(proxy, "label")).toBe("back");
    expect("label" in proxy).toBe(true);
    expect(calls).toEqual([["label", "back"]]);
  });

  it("dispatches no synthetic removal event for the dropped property", async () => {
    const { afterResync } = await scenario();

    expect(afterResync.newCalls).toEqual([["value", 99]]);
  });

  it("variant: a transient outage the transport masks leaves the cache and `in` untouched and re-fires nothing", async () => {
    const { proxy, transport } = open(declaration);
    transport.emitInbound(syncResponse(declaration, { value: 42, label: "hello" }));
    await flush();
    const { calls } = observe(proxy);
    const callsAfterBind = calls.slice();

    transport.setTransient(); // the proxy is not told
    await flush();

    expect(read(proxy, "value")).toBe(42);
    expect(read(proxy, "label")).toBe("hello");
    expect("value" in proxy).toBe(true);
    expect("label" in proxy).toBe(true);
    expect(calls).toEqual(callsAfterBind);
  });

  // A sync delivers the current state, not a delta: the proxy does not
  // suppress a value that equals what the cache already held.
  it("vector 29: variant — a new sync that changes nothing re-notifies every property it reports, an `undefined` one included", async () => {
    const transport1 = recordingTransport();
    const proxy = createRemoteCoreProxy(declaration, transport1.client, { logger: recordingLogger().logger });
    const unchanged = () => syncResponse(declaration, { value: 42 }, { undefinedProperties: ["label"] });
    transport1.emitInbound(unchanged());
    await flush();
    const { calls } = observe(proxy);
    calls.length = 0;

    transport1.simulateTerminalFailure();
    const transport2 = recordingTransport();
    proxy.reconnect(transport2.client);
    transport2.emitInbound(unchanged());
    await flush();

    // One notification per reported name, each with the value it has.
    expect(calls).toStrictEqual([["value", 42], ["label", undefined]]);
    expect(read(proxy, "value")).toBe(42);
    expect(read(proxy, "label")).toBe(undefined);
    expect("label" in proxy).toBe(true);
  });
});

// ---------------------------------------------------------------------------

describe("vector 31: `getterFailures` leaves the cache alone, and a later `update` recovers", () => {
  const declaration = declare({ properties: ["v"] });

  async function failedGetterResync() {
    const transport1 = recordingTransport();
    const log = recordingLogger();
    const proxy = createRemoteCoreProxy(declaration, transport1.client, { logger: log.logger });

    // First sync: v == 42.
    transport1.emitInbound(syncResponse(declaration, { v: 42 }));
    await flush();

    const { calls } = observe(proxy);
    const sanity = { v: read(proxy, "v"), calls: calls.slice() };
    calls.length = 0;
    const warnsBefore = log.warns.length;

    // Force a re-sync whose response says `v` failed to read. The vector's
    // pseudocode calls reconnect() on a still-healthy transport, which the
    // reconnect vector requires to throw; the first transport is taken to
    // its terminal state first.
    transport1.simulateTerminalFailure();
    const transport2 = recordingTransport();
    proxy.reconnect(transport2.client);
    transport2.emitInbound(syncResponse(declaration, {}, { getterFailures: ["v"] }));
    await flush();

    return { proxy, transport2, calls, sanity, warns: () => logText(log.warns.slice(warnsBefore)) };
  }

  it("keeps the cached value, dispatches nothing, and warns naming the property", async () => {
    const { proxy, calls, sanity, warns } = await failedGetterResync();

    expect(sanity).toEqual({ v: 42, calls: [["v", 42]] });
    // (a) preserved, not reverted to undefined.
    expect(read(proxy, "v")).toBe(42);
    expect("v" in proxy).toBe(true);
    // (b) no onUpdate as part of the failed-getter sync.
    expect(calls).toHaveLength(0);
    // (c) a warn-level message that names `v`.
    expect(warns().length).toBeGreaterThanOrEqual(1);
    expect(warns().some((text) => /"v"/.test(text))).toBe(true);
  });

  it("applies a subsequent `update` normally: the getter failure does not taint the property", async () => {
    const { proxy, transport2, calls } = await failedGetterResync();

    transport2.emitInbound({ type: "update", name: "v", value: 99 });
    await flush();

    expect(read(proxy, "v")).toBe(99);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual(["v", 99]);
  });
});

// ---------------------------------------------------------------------------

describe("vector 32: a malformed `update` is dropped with a warning and the channel stays open", () => {
  const declaration = declare({ properties: ["value"], inputs: ["url"], commands: ["fetch"] });

  async function active(harness: Harness = recordingTransport()) {
    const log = recordingLogger();
    const proxy = createRemoteCoreProxy(declaration, harness.client, { logger: log.logger });
    harness.emitInbound(syncResponse(declaration, { value: "initial" }));
    await flush();
    const { calls } = observe(proxy);
    calls.length = 0; // reset for the malformed-injection phase
    return { proxy, transport: harness, log, calls };
  }

  const missingName = { type: "update", value: "oops" };
  const nonStringName = { type: "update", name: 42, value: "oops" };
  const valueNotJson = () => ({ type: "update", name: "value", value: { d: new Date() } });

  async function expectNextValidUpdateAndCallsWork(proxy: RemoteCoreProxy, transport: Harness, calls: Array<[string, unknown]>) {
    calls.length = 0;
    transport.emitInbound({ type: "update", name: "value", value: "ok" });
    await flush();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual(["value", "ok"]);
    expect(read(proxy, "value")).toBe("ok");

    const ack = watch(proxy.setWithAck("url", "/api"));
    transport.emitInbound({ type: "return", id: ackSets(transport).at(-1)!.id });
    const invoked = watch(proxy.invoke("fetch"));
    transport.emitInbound({ type: "return", id: cmds(transport).at(-1)!.id, value: 1 });
    await flush();
    expect(ack.state).toBe("resolved");
    expect(invoked).toMatchObject({ state: "resolved", value: 1 });
  }

  const namelessUpdates: Array<[string, Record<string, unknown>]> = [
    ["(a) missing `name`", missingName],
    ["(b) non-string `name`", nonStringName],
  ];

  // The vector delivers its envelopes in-process (`transport.emitInbound`),
  // and (c) is reachable no other way: a JSON text frame cannot carry a Date.
  //
  it("vector 32: as written — three malformed updates fire nothing, leave the cache and the transport alone, and the next valid update is processed", async () => {
    const { proxy, transport, calls } = await active();
    expect(transport.disposed).toBe(false);

    // (a) Missing `name`.
    transport.emitInbound(missingName);
    // (b) Non-string `name`.
    transport.emitInbound(nonStringName);
    // (c) Present `value` that fails JsonValue validation.
    transport.emitInbound(valueNotJson());
    await flush();

    const callsAfterBad = calls.slice();
    const transportOpenAfterBad = !transport.disposed;
    const valueAfterBad = read(proxy, "value");

    // (d) A valid update lands normally.
    transport.emitInbound({ type: "update", name: "value", value: "ok" });
    await flush();

    expect(callsAfterBad).toHaveLength(0);
    expect(transportOpenAfterBad).toBe(true);
    expect(valueAfterBad).toBe("initial");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual(["value", "ok"]);
    expect(read(proxy, "value")).toBe("ok");
  });

  // (a) and (b) hold at both layers. In-process the proxy drops the envelope
  // (it finds no declared property under the name); through the bundled
  // transport the validator drops the frame before the proxy sees it.
  for (const [harnessLabel, makeHarness] of [
    ["in-process transport", recordingTransport],
    ["bundled WebSocketClientTransport", webSocketTransport],
  ] as Array<[string, () => Harness]>) {
    it.each(namelessUpdates)(`%s: no throw, no onUpdate, cache untouched, transport open, next valid update processed (${harnessLabel})`, async (_label, envelope) => {
      const { proxy, transport, calls } = await active(makeHarness());

      expect(thrownBy(() => transport.emitInbound(envelope))).toBeUndefined();
      await flush();

      expect(calls).toHaveLength(0);
      expect(read(proxy, "value")).toBe("initial");
      expect(transport.disposed).toBe(false);
      await expectNextValidUpdateAndCallsWork(proxy, transport, calls);
    });
  }

  // (c) cannot arrive as a JSON text frame — JSON has no Date, NaN or Map —
  // so it is reachable only where the proxy is handed an object in-process.
  // A nested `undefined` is (c) too. Only a top-level one is not: it is what
  // an absent `value` means, and is applied (vector 25).
  const notJsonValues: Array<[string, () => unknown]> = [
    ["an object holding a Date", () => ({ d: new Date() })],
    ["NaN", () => Number.NaN],
    ["a Map", () => new Map([["k", 1]])],
    ["an object holding undefined", () => ({ a: undefined })],
    ["an array holding undefined", () => [undefined]],
  ];
  for (const [label, makeValue] of notJsonValues) {
    it(`vector 32: (c) a present \`value\` that is not a JsonValue is dropped before the cache write — ${label} (in-process transport)`, async () => {
      const { proxy, transport, calls } = await active();

      expect(thrownBy(() => transport.emitInbound({ type: "update", name: "value", value: makeValue() }))).toBeUndefined();
      await flush();

      expect(calls).toHaveLength(0);
      expect(read(proxy, "value")).toBe("initial");
      expect(transport.disposed).toBe(false);
    });
  }

  it.each(namelessUpdates)("%s is reported at warn level (SHOULD; in-process transport: the proxy logs)", async (_label, envelope) => {
    const { transport, log } = await active();
    const before = log.warns.length;

    transport.emitInbound(envelope);

    expect(log.warns.length - before).toBe(1);
  });

  it.each(namelessUpdates)("%s is reported at warn level (SHOULD; bundled WebSocketClientTransport: the transport logs)", async (_label, envelope) => {
    const transport = webSocketTransport();
    await active(transport);
    const before = transport.log.warns.length;

    transport.emitInbound(envelope);

    expect(transport.log.warns.length - before).toBe(1);
  });
});

// ---------------------------------------------------------------------------

describe("vector 34: set() throws synchronously on a terminal transport and not on a transient outage", () => {
  const declaration = declare({ inputs: ["x"], commands: ["fetch"] });

  // The vector's mock transport, verbatim.
  class MockTransport implements ClientTransport {
    state: "active" | "transient" | "terminal" = "active";
    sent: ClientMessage[] = [];
    onMessageHandler: ((message: ServerMessage) => void) | null = null;
    onCloseHandler: (() => void) | null = null;
    send(msg: ClientMessage): void {
      if (this.state === "terminal") throw new Error("transport is terminal");
      if (this.state === "transient") { /* silently drop — masking the outage */ return; }
      this.sent.push(msg);
    }
    onMessage(h: (message: ServerMessage) => void): void { this.onMessageHandler = h; }
    onClose(h: () => void): void { this.onCloseHandler = h; }
    emitInbound(m: unknown): void { this.onMessageHandler?.(m as ServerMessage); }
    setTransient(): void { this.state = "transient"; /* NO onClose fired */ }
    setTerminal(): void { this.state = "terminal"; this.onCloseHandler?.(); }
  }

  async function active() {
    const transport = new MockTransport();
    const proxy = createRemoteCoreProxy(declaration, transport, { logger: recordingLogger().logger });
    transport.emitInbound(syncResponse(declaration));
    await flush();
    return { proxy, transport };
  }

  it("does not throw while the outage is transient, then throws WC_BINDABLE_TERMINAL_FAILURE once the transport is terminal", async () => {
    const { proxy, transport } = await active();

    // --- transient path
    transport.setTransient();

    let threwOnTransient = false;
    const sentCountBefore = transport.sent.length;
    try { proxy.set("x", 1); } catch { threwOnTransient = true; }
    const sentCountAfter = transport.sent.length;

    expect(threwOnTransient).toBe(false);
    expect(sentCountAfter).toBe(sentCountBefore);

    // --- terminal path
    transport.setTerminal();

    let threwOnTerminal = false;
    let thrownError: Coded | undefined;
    try { proxy.set("x", 2); } catch (e) { threwOnTerminal = true; thrownError = e as Coded; }

    expect(threwOnTerminal).toBe(true);
    expect(thrownError).toBeInstanceOf(Error);
    expect(thrownError!.code).toBe(TERMINAL_FAILURE);

    // After the throw: the acknowledged calls return already-rejected Promises.
    const ack = await onReturn(proxy.setWithAck("x", 3));
    expect(ack.state).toBe("rejected");
    expect(ack.error).toMatchObject({ code: TERMINAL_FAILURE });
    const invoked = await onReturn(proxy.invoke("fetch"));
    expect(invoked.state).toBe("rejected");
    expect(invoked.error).toMatchObject({ code: TERMINAL_FAILURE });
  });

  it("throws on the terminal path when the proxy has not been through a transient outage first", async () => {
    const { proxy, transport } = await active();
    proxy.set("x", 0);
    expect(transport.sent.at(-1)).toEqual({ type: "set", name: "x", value: 0 });

    transport.setTerminal();

    expect(thrownBy(() => proxy.set("x", 2))).toMatchObject({ code: TERMINAL_FAILURE });
    expect(transport.sent.at(-1)).toEqual({ type: "set", name: "x", value: 0 });
  });

  describe("cross-profile invariant: call-site validation still throws", () => {
    it("during a transient outage: an undeclared name and a non-JsonValue both throw their validation code", async () => {
      const { proxy, transport } = await active();
      transport.setTransient();

      expect(thrownBy(() => proxy.set("not-a-declared-input", 1))).toMatchObject({ code: "WC_BINDABLE_UNDECLARED_INPUT" });
      expect(thrownBy(() => proxy.set("x", { d: new Date() }))).toMatchObject({ code: "WC_BINDABLE_INVALID_JSON_VALUE" });
    });

    it("on a terminal transport: an undeclared name throws its validation code, and a non-JsonValue throws the terminal code", async () => {
      const { proxy, transport } = await active();
      transport.setTerminal();

      // The name is checked before the proxy's state, the value after it
      // (the order of call-site checks; vector 46).
      expect(thrownBy(() => proxy.set("not-a-declared-input", 1))).toMatchObject({ code: "WC_BINDABLE_UNDECLARED_INPUT" });
      const thrown = thrownBy(() => proxy.set("x", { d: new Date() }));
      expect(thrown).toBeInstanceOf(Error);
      expect(thrown).toMatchObject({ code: TERMINAL_FAILURE });
    });
  });
});

// ---------------------------------------------------------------------------

// The local declaration shared by the three fingerprint vectors, verbatim.
const fingerprintDeclaration: WcBindableDeclaration = {
  protocol: "wc-bindable",
  version: 1,
  properties: [{ name: "v", event: "x:v-changed" }],
  inputs: [{ name: "url" }],
  commands: [{ name: "fetch", async: true }],
};

describe("vector 35: a fingerprint `protocol` mismatch is always terminal", () => {
  async function mismatch() {
    const { proxy, transport, log } = open(fingerprintDeclaration);
    const { calls } = observe(proxy);

    // Two queued entries, so that caller-order rejection is observable.
    const order: string[] = [];
    const p1 = watch(proxy.setWithAck("url", "/api/users"), order, "p1");
    const p2 = watch(proxy.invoke("fetch"), order, "p2");

    transport.emitInbound(syncResponse(fingerprintDeclaration, {}, {
      declarationFingerprint: {
        protocol: "wc-bindable-2", // <— the only disagreement
        version: 1,
        properties: ["v"],
        inputs: ["url"],
        commands: ["fetch"],
      },
    }));
    await flush();

    return { proxy, transport, log, calls, order, p1, p2 };
  }

  it("rejects the queued entries in caller order with WC_BINDABLE_PROTOCOL_ERROR", async () => {
    const { order, p1, p2 } = await mismatch();

    expect(p1.state).toBe("rejected");
    expect(p1.error).toBeInstanceOf(Error);
    expect(p1.error).toMatchObject({ code: PROTOCOL_ERROR });
    expect(p2.state).toBe("rejected");
    expect(p2.error).toBeInstanceOf(Error);
    expect(p2.error).toMatchObject({ code: PROTOCOL_ERROR });
    expect(order).toEqual(["p1:rejected", "p2:rejected"]);
  });

  it("leaves the proxy in TerminalFailure: later calls fail with WC_BINDABLE_TERMINAL_FAILURE", async () => {
    const { proxy } = await mismatch();

    const thrown = thrownBy(() => proxy.set("url", "/x"));
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).toMatchObject({ code: TERMINAL_FAILURE });

    const ack = await onReturn(proxy.setWithAck("url", "/x"));
    expect(ack.state).toBe("rejected");
    expect(ack.error).toMatchObject({ code: TERMINAL_FAILURE });
    const invoked = await onReturn(proxy.invoke("fetch"));
    expect(invoked.state).toBe("rejected");
    expect(invoked.error).toMatchObject({ code: TERMINAL_FAILURE });
  });

  it("emits no wire message in response to the offending sync, and disposes the transport", async () => {
    const { proxy, transport, calls } = await mismatch();

    // The only message this proxy ever sent is its own sync request.
    expect(transport.sent).toEqual([{ type: "sync" }]);
    expect(transport.disposed).toBe(true);

    // Later calls add nothing either.
    thrownBy(() => proxy.set("url", "/x"));
    await onReturn(proxy.setWithAck("url", "/x"));
    await onReturn(proxy.invoke("fetch"));
    expect(transport.sent).toEqual([{ type: "sync" }]);
    // And the offending snapshot was not processed.
    expect(calls).toEqual([]);
  });
});

describe("vector 36: a `sync` response without a complete fingerprint is refused", () => {
  // The fingerprint is how a consumer learns the producer's protocol
  // identifier. Without it — or without `protocol` in it — the consumer cannot
  // tell a producer of another protocol from one of its own, so the handshake
  // is refused. Everything else in each response is well-formed.
  const withFingerprint = (declarationFingerprint: unknown) =>
    syncResponse(handshakeDeclaration, {}, { declarationFingerprint });
  const matching = { version: 1, properties: ["v"], inputs: ["flag", "url"], commands: ["fetch"] };
  const unusable: Array<[string, unknown]> = [
    ["no `declarationFingerprint`", withFingerprint(undefined)],
    ["a fingerprint without `protocol`, the four other fields matching", withFingerprint(matching)],
    ["`protocol` is not a string", withFingerprint({ protocol: 1, ...matching })],
    ["`protocol` is null", withFingerprint({ protocol: null, ...matching })],
    // The other four fields: a fingerprint that lacks one, or has one of the
    // wrong type, cannot be compared field by field.
    ["a fingerprint without `commands`", withFingerprint({ protocol: "wc-bindable", version: 1, properties: ["v"], inputs: ["flag", "url"] })],
    ["`version` is a string", withFingerprint({ protocol: "wc-bindable", ...matching, version: "1" })],
    ["`properties` is a string", withFingerprint({ protocol: "wc-bindable", ...matching, properties: "v" })],
    ["`inputs` holds a number", withFingerprint({ protocol: "wc-bindable", ...matching, inputs: [1] })],
  ];

  for (const [harnessLabel, makeHarness] of HARNESSES) {
    for (const [label, sync] of unusable) {
      it(`vector 36: rejects the queued calls with WC_BINDABLE_PROTOCOL_ERROR and tears down — ${label} (${harnessLabel})`, async () => {
        const transport = makeHarness();
        const scenario = callsBeforeSync(transport);

        transport.emitInbound(sync);
        await flush();

        await expectHandshakeRefused(transport, scenario);
      });
    }
  }

  it("the error says which part of the fingerprint is missing", async () => {
    const missing = recordingTransport();
    const first = callsBeforeSync(missing);
    missing.emitInbound(withFingerprint(undefined));
    const noProtocol = recordingTransport();
    const second = callsBeforeSync(noProtocol);
    noProtocol.emitInbound(withFingerprint(matching));
    await flush();

    expect((first.p1.error as Error).message).toContain("`declarationFingerprint` is missing");
    expect((second.p1.error as Error).message).toContain("`declarationFingerprint.protocol` is not a string");
  });

  it("vector 36: a fingerprint with `protocol` and matching fields is accepted without a log entry", async () => {
    const transport = recordingTransport();
    const { log } = callsBeforeSync(transport);

    transport.emitInbound(withFingerprint({ protocol: "wc-bindable", ...matching }));
    await flush();

    expect(log.errors).toEqual([]);
    expect(log.warns).toEqual([]);
    expect(transport.disposed).toBe(false);
    expect(transport.outboundMessages()).toHaveLength(4);
  });
});

describe("vector 37: a non-`protocol` fingerprint mismatch warns and continues by default", () => {
  function emitMismatchingSync(transport: Harness) {
    transport.emitInbound(syncResponse(fingerprintDeclaration, {}, {
      declarationFingerprint: {
        protocol: "wc-bindable", // matches
        version: 1,
        properties: ["v"],
        inputs: ["url"],
        commands: ["fetch", "abort"], // the producer additionally knows "abort"
      },
    }));
  }

  async function defaultMode() {
    const { proxy, transport, log } = open(fingerprintDeclaration);
    const p1 = watch(proxy.setWithAck("url", "/api/users"));
    emitMismatchingSync(transport);
    await flush();
    return { proxy, transport, log, p1 };
  }

  it("default mode: the proxy reaches Active and the transport is not disposed", async () => {
    const { proxy, transport } = await defaultMode();

    expect(transport.disposed).toBe(false);
    expect(thrownBy(() => proxy.set("url", "/api/next"))).toBeUndefined();
    expect(transport.outboundMessages().at(-1)).toEqual({ type: "set", name: "url", value: "/api/next" });
  });

  it("default mode: exactly one warn-level entry identifies the mismatch (`commands`, \"abort\")", async () => {
    const { log } = await defaultMode();

    expect(log.errors).toEqual([]);
    expect(log.warns).toHaveLength(1);
    const [warning] = logText(log.warns);
    expect(warning).toContain("commands");
    expect(warning).toContain("abort");
  });

  it("default mode: the mismatch does not reject the queued setWithAck — it is sent and settles on its own reply", async () => {
    const { transport, p1 } = await defaultMode();

    expect(p1.state).toBe("pending");
    const [set] = ackSets(transport);
    expect(set).toMatchObject({ type: "set", name: "url", value: "/api/users" });

    transport.emitInbound({ type: "return", id: set.id });
    await flush();
    expect(p1.state).toBe("resolved");
  });

  it("default mode: invoke(\"abort\") still fails on the consumer's own undeclared-command check", async () => {
    const { proxy, transport } = await defaultMode();
    const outboundBefore = transport.outboundMessages();

    const outcome = await onReturn(proxy.invoke("abort"));

    expect(outcome.state).toBe("rejected");
    expect(outcome.error).toMatchObject({ code: "WC_BINDABLE_UNDECLARED_COMMAND" });
    expect(transport.outboundMessages()).toEqual(outboundBefore);
  });

  // Strict mode: RemoteCoreProxyOptions offers no `strictFingerprint` (or
  // equivalent) option, so the vector's strict-mode sub-case — and the
  // strict-mode invariance run of the `protocol`-mismatch vector — do not
  // apply to this implementation.
});

// ---------------------------------------------------------------------------

describe("vector 46: when a call fails more than one check, the first check in the normative order decides", () => {
  // name → disposed → terminal → value → options → aborted signal → capacity.
  const declaration = declare({ inputs: ["x"], commands: ["run"] });
  const UNDECLARED_INPUT = "WC_BINDABLE_UNDECLARED_INPUT";
  const UNDECLARED_COMMAND = "WC_BINDABLE_UNDECLARED_COMMAND";
  const INVALID_JSON_VALUE = "WC_BINDABLE_INVALID_JSON_VALUE";
  const INVALID_ACK_OPTIONS = "WC_BINDABLE_INVALID_ACK_OPTIONS";
  const ABORTED = "WC_BINDABLE_ABORTED";
  const QUEUE_FULL = "WC_BINDABLE_PRE_SYNC_QUEUE_FULL";

  const aborted = () => {
    const controller = new AbortController();
    controller.abort();
    return controller.signal;
  };

  /** The code each of the three call shapes fails with, and whether anything reached the wire. */
  async function codes(
    proxy: RemoteCoreProxy,
    transport: Harness,
    call: { set?: () => void; setWithAck?: () => Promise<unknown>; invoke?: () => Promise<unknown> },
  ) {
    const before = transport.outboundMessages().length;
    const result: Record<string, unknown> = {};
    if (call.set) result.set = (thrownBy(call.set) as Coded | undefined)?.code;
    if (call.setWithAck) {
      const outcome = await onReturn(call.setWithAck());
      result.setWithAck = outcome.state === "rejected" ? outcome.error?.code : outcome.state;
    }
    if (call.invoke) {
      const outcome = await onReturn(call.invoke());
      result.invoke = outcome.state === "rejected" ? outcome.error?.code : outcome.state;
    }
    result.sent = transport.outboundMessages().length - before;
    return result;
  }

  async function active() {
    const opened = open(declaration);
    opened.transport.emitInbound(syncResponse(declaration));
    await flush();
    return opened;
  }
  async function terminal() {
    const opened = await active();
    opened.transport.setTerminal();
    return opened;
  }
  async function disposed() {
    const opened = await active();
    opened.proxy.dispose();
    return opened;
  }

  it("vector 46: name before disposed — an undeclared name on a disposed proxy is reported as undeclared", async () => {
    const { proxy, transport } = await disposed();

    expect(await codes(proxy, transport, {
      set: () => proxy.set("nope", 1),
      setWithAck: () => proxy.setWithAck("nope", 1),
      invoke: () => proxy.invoke("nope"),
    })).toEqual({ set: UNDECLARED_INPUT, setWithAck: UNDECLARED_INPUT, invoke: UNDECLARED_COMMAND, sent: 0 });
  });

  it("vector 46: name before terminal and before value", async () => {
    const { proxy, transport } = await terminal();

    expect(await codes(proxy, transport, {
      set: () => proxy.set("nope", undefined),
      setWithAck: () => proxy.setWithAck("nope", undefined),
      invoke: () => proxy.invoke("nope", undefined),
    })).toEqual({ set: UNDECLARED_INPUT, setWithAck: UNDECLARED_INPUT, invoke: UNDECLARED_COMMAND, sent: 0 });
  });

  it("vector 46: disposed before terminal — a proxy disposed after its transport closed reports DISPOSED", async () => {
    const { proxy, transport } = await terminal();
    proxy.dispose();

    expect(await codes(proxy, transport, {
      set: () => proxy.set("x", 1),
      setWithAck: () => proxy.setWithAck("x", 1),
      invoke: () => proxy.invoke("run"),
    })).toEqual({ set: DISPOSED, setWithAck: DISPOSED, invoke: DISPOSED, sent: 0 });
  });

  it("vector 46: disposed before value", async () => {
    const { proxy, transport } = await disposed();

    expect(await codes(proxy, transport, {
      set: () => proxy.set("x", undefined),
      setWithAck: () => proxy.setWithAck("x", new Date(0)),
      invoke: () => proxy.invoke("run", undefined),
    })).toEqual({ set: DISPOSED, setWithAck: DISPOSED, invoke: DISPOSED, sent: 0 });
  });

  it("vector 46: terminal before value — the same for set, setWithAck and invoke", async () => {
    const { proxy, transport } = await terminal();

    expect(await codes(proxy, transport, {
      set: () => proxy.set("x", new Date(0)),
      setWithAck: () => proxy.setWithAck("x", undefined),
      invoke: () => proxy.invoke("run", undefined),
    })).toEqual({ set: TERMINAL_FAILURE, setWithAck: TERMINAL_FAILURE, invoke: TERMINAL_FAILURE, sent: 0 });
  });

  it("vector 46: value before options and before an aborted signal", async () => {
    const { proxy, transport } = await active();

    expect(await codes(proxy, transport, {
      setWithAck: () => proxy.setWithAckOptions("x", undefined, { timeoutMs: -1, signal: aborted() }),
      invoke: () => proxy.invokeWithOptions("run", [undefined], { timeoutMs: -1, signal: aborted() }),
    })).toEqual({ setWithAck: INVALID_JSON_VALUE, invoke: INVALID_JSON_VALUE, sent: 0 });
  });

  it.each([
    ["after the sync response", true],
    ["before the sync response", false],
  ])("vector 46: options before an aborted signal — %s", async (_label, synced) => {
    const { proxy, transport } = synced ? await active() : open(declaration);

    expect(await codes(proxy, transport, {
      setWithAck: () => proxy.setWithAckOptions("x", 1, { timeoutMs: -1, signal: aborted() }),
      invoke: () => proxy.invokeWithOptions("run", [], { timeoutMs: Number.NaN, signal: aborted() }),
    })).toEqual({ setWithAck: INVALID_ACK_OPTIONS, invoke: INVALID_ACK_OPTIONS, sent: 0 });
  });

  it("vector 46: capacity last — with the pre-sync queue full, a bad value, bad options and an aborted signal are each reported as themselves", async () => {
    const { proxy, transport } = open(declaration, { maxPreSyncQueue: 1 });
    const queued = watch(proxy.invoke("run")); // fills the queue

    expect(thrownBy(() => proxy.set("x", undefined))).toMatchObject({ code: INVALID_JSON_VALUE });
    expect(await codes(proxy, transport, {
      setWithAck: () => proxy.setWithAckOptions("x", undefined, {}),
      invoke: () => proxy.invoke("run", undefined),
    })).toEqual({ setWithAck: INVALID_JSON_VALUE, invoke: INVALID_JSON_VALUE, sent: 0 });
    expect(await codes(proxy, transport, {
      setWithAck: () => proxy.setWithAckOptions("x", 1, { timeoutMs: -1 }),
      invoke: () => proxy.invokeWithOptions("run", [], { timeoutMs: -1 }),
    })).toEqual({ setWithAck: INVALID_ACK_OPTIONS, invoke: INVALID_ACK_OPTIONS, sent: 0 });
    expect(await codes(proxy, transport, {
      setWithAck: () => proxy.setWithAckOptions("x", 1, { signal: aborted() }),
      invoke: () => proxy.invokeWithOptions("run", [], { signal: aborted() }),
    })).toEqual({ setWithAck: ABORTED, invoke: ABORTED, sent: 0 });

    // Only a call with nothing else wrong meets the bound.
    expect(await codes(proxy, transport, {
      set: () => proxy.set("x", 1),
      setWithAck: () => proxy.setWithAck("x", 1),
      invoke: () => proxy.invoke("run"),
    })).toEqual({ set: QUEUE_FULL, setWithAck: QUEUE_FULL, invoke: QUEUE_FULL, sent: 0 });
    expect(queued.state).toBe("pending");
  });

  it("vector 46: a call that fails every check reports the name", async () => {
    const { proxy, transport } = await terminal();
    proxy.dispose();

    expect(await codes(proxy, transport, {
      setWithAck: () => proxy.setWithAckOptions("nope", undefined, { timeoutMs: -1, signal: aborted() }),
      invoke: () => proxy.invokeWithOptions("nope", [undefined], { timeoutMs: -1, signal: aborted() }),
    })).toEqual({ setWithAck: UNDECLARED_INPUT, invoke: UNDECLARED_COMMAND, sent: 0 });
  });

  // The order says which code wins, not whether each check runs: alone, each
  // failure still carries its own code (vector 30).
  it("each check alone still reports its own code", async () => {
    const { proxy, transport } = await active();

    expect(await codes(proxy, transport, { set: () => proxy.set("x", undefined) })).toMatchObject({ set: INVALID_JSON_VALUE });
    expect(await codes(proxy, transport, { setWithAck: () => proxy.setWithAckOptions("x", 1, { timeoutMs: -1 }) })).toMatchObject({ setWithAck: INVALID_ACK_OPTIONS });
    expect(await codes(proxy, transport, { invoke: () => proxy.invokeWithOptions("run", [], { signal: aborted() }) })).toMatchObject({ invoke: ABORTED });
  });
});

// ---------------------------------------------------------------------------

describe("vector 47: a `sync` response that answers no request, and an `update` that precedes the response, are dropped", () => {
  const declaration = declare({ properties: ["value", "other"], commands: ["run"] });

  describe("a second `sync` response on the same transport", () => {
    async function afterFirstSync() {
      const opened = open(declaration);
      opened.transport.emitInbound(syncResponse(declaration, { value: 1, other: "kept" }));
      await flush();
      const { calls } = observe(opened.proxy);
      calls.length = 0;
      return { ...opened, calls, warnsBefore: opened.log.warns.length };
    }

    it("vector 47: fires no onUpdate, leaves the cache and `in` alone, and logs one warning", async () => {
      const { proxy, transport, log, calls, warnsBefore } = await afterFirstSync();

      transport.emitInbound(syncResponse(declaration, { value: 2 }, { undefinedProperties: ["other"] }));
      await flush();

      expect(calls).toEqual([]);
      expect(read(proxy, "value")).toBe(1);
      expect(read(proxy, "other")).toBe("kept");
      expect("other" in proxy).toBe(true);
      expect(log.warns.length - warnsBefore).toBe(1);
      expect(log.errors).toEqual([]);
      expect(transport.disposed).toBe(false);
    });

    it("vector 47: the channel stays usable — a pending call and later updates are unaffected", async () => {
      const { proxy, transport, calls } = await afterFirstSync();
      const pending = watch(proxy.invoke("run"));

      transport.emitInbound(syncResponse(declaration, { value: 2 }));
      await flush();
      expect(pending.state).toBe("pending");

      transport.emitInbound({ type: "update", name: "value", value: 3 });
      transport.emitInbound({ type: "return", id: cmds(transport).at(-1)!.id, value: "done" });
      await flush();

      expect(calls).toEqual([["value", 3]]);
      expect(pending).toMatchObject({ state: "resolved", value: "done" });
    });

    // It answers no request, so its content does not matter: a malformed one
    // does not end the channel either.
    it.each([
      ["without `values`", { type: "sync" }],
      ["without the wire baseline", { type: "sync", values: { value: 2 } }],
      ["with a different `protocol`", syncResponse(declaration, {}, { declarationFingerprint: { protocol: "wc-bindable-2", version: 1, properties: ["other", "value"], inputs: [], commands: ["run"] } })],
    ] as Array<[string, unknown]>)("a second response %s is dropped the same way, not treated as a malformed handshake", async (_label, second) => {
      const { proxy, transport, log, calls } = await afterFirstSync();

      transport.emitInbound(second);
      await flush();

      expect(calls).toEqual([]);
      expect(read(proxy, "value")).toBe(1);
      expect(transport.disposed).toBe(false);
      expect(log.errors).toEqual([]);
      expect(thrownBy(() => proxy.invoke("run"))).toBeUndefined();
    });

    it("a second response delivered from inside a bind() callback of the first is dropped too", async () => {
      const { proxy, transport } = open(declaration);
      const calls: Array<[string, unknown]> = [];
      let reentered = false;
      bind(proxy, (name, value) => {
        calls.push([name, value]);
        if (!reentered) {
          reentered = true;
          transport.emitInbound(syncResponse(declaration, { value: "from the nested response" }));
        }
      });

      transport.emitInbound(syncResponse(declaration, { value: 1, other: 2 }));
      await flush();

      expect(calls).toEqual([["value", 1], ["other", 2]]);
      expect(read(proxy, "value")).toBe(1);
    });

    it("after a reconnect the new transport's response is processed: one response per request", async () => {
      const { proxy, transport, calls } = await afterFirstSync();
      transport.simulateTerminalFailure();
      const second = recordingTransport();
      proxy.reconnect(second.client);
      expect(second.outboundMessages()).toEqual([{ type: "sync" }]);

      second.emitInbound(syncResponse(declaration, { value: 2, other: "kept" }));
      second.emitInbound(syncResponse(declaration, { value: 3, other: "kept" })); // a duplicate, again
      await flush();

      expect(calls).toEqual([["value", 2], ["other", "kept"]]);
      expect(read(proxy, "value")).toBe(2);
    });
  });

  describe("an `update` that arrives before the `sync` response", () => {
    // A producer forwards a change that happens before it has read the
    // `sync` request, and on an ordered channel that `update` lands first.
    it("vector 47: is not applied — the property is absent until the response, and the initial state is delivered once", async () => {
      const { proxy, transport, log } = open(declaration);
      const { calls } = observe(proxy);

      transport.emitInbound({ type: "update", name: "value", value: "changed early" });
      await flush();

      expect(calls).toEqual([]);
      expect("value" in proxy).toBe(false);
      expect(read(proxy, "value")).toBeUndefined();
      // Not an error: a producer that does this is conforming.
      expect(log.warns).toEqual([]);
      expect(log.errors).toEqual([]);

      // The snapshot was built after the change, so it carries the value.
      transport.emitInbound(syncResponse(declaration, { value: "changed early" }));
      await flush();

      expect(calls).toEqual([["value", "changed early"]]);
      expect("value" in proxy).toBe(true);
    });

    it("vector 47: after a reconnect, an update that precedes the new response does not change the cache or notify", async () => {
      const { proxy, transport } = open(declaration);
      transport.emitInbound(syncResponse(declaration, { value: "before" }));
      await flush();
      const { calls } = observe(proxy);
      calls.length = 0;
      transport.simulateTerminalFailure();
      const second = recordingTransport();
      proxy.reconnect(second.client);

      second.emitInbound({ type: "update", name: "value", value: "early on the new transport" });
      await flush();

      // The cache is last-known-value until the new snapshot is processed.
      expect(calls).toEqual([]);
      expect(read(proxy, "value")).toBe("before");

      second.emitInbound(syncResponse(declaration, { value: "after" }));
      second.emitInbound({ type: "update", name: "value", value: "later" });
      await flush();
      expect(calls).toEqual([["value", "after"], ["value", "later"]]);
    });

    // The vector's control. A consumer that holds every call until the
    // response has sent none, so a reply that arrives earlier names no entry.
    it("vector 47: a `return` that arrives before the response names no entry — dropped with a warning; the queued call is sent later and settles on its own reply", async () => {
      const { proxy, transport, log } = open(declaration);
      const queued = watch(proxy.invoke("run"));

      transport.emitInbound({ type: "return", id: "1", value: "not for anyone" });
      await flush();

      expect(queued.state).toBe("pending");
      expect(log.warns).toHaveLength(1);
      expect(cmds(transport)).toEqual([]);

      transport.emitInbound(syncResponse(declaration));
      await flush();
      const sent = cmds(transport);
      expect(sent).toHaveLength(1);
      transport.emitInbound({ type: "return", id: sent[0].id, value: "done" });
      await flush();
      expect(queued).toMatchObject({ state: "resolved", value: "done" });
    });
  });

  describe("an `update` that arrives while the `sync` response is processed", () => {
    // A transport that delivers synchronously can hand one over from inside
    // a bind() callback: here the producer changes `other` when the consumer
    // reacts to `value`. It was sent after the snapshot, so it is newer than
    // the snapshot's value for `other`.
    it("vector 47: is applied after the snapshot, not overwritten by it, and before the queue is replayed", async () => {
      const { proxy, transport } = open(declaration);
      const queued = watch(proxy.invoke("run"));
      const calls: Array<[string, unknown, number]> = [];
      let delivered = false;
      bind(proxy, (name, value) => {
        calls.push([name, value, cmds(transport).length]);
        if (name === "value" && !delivered) {
          delivered = true;
          transport.emitInbound({ type: "update", name: "other", value: "newer" });
        }
      });

      transport.emitInbound(syncResponse(declaration, { value: 1, other: "from the snapshot" }));
      await flush();

      expect(calls).toEqual([["value", 1, 0], ["other", "from the snapshot", 0], ["other", "newer", 0]]);
      expect(read(proxy, "other")).toBe("newer");
      expect(cmds(transport)).toHaveLength(1);
      expect(queued.state).toBe("pending");
    });

    // The third update is delivered while the first two are being applied:
    // it still arrived before the replay, so its turn is after theirs.
    it("keeps its place in arrival order when it arrives while held updates are being applied", async () => {
      const { proxy, transport } = open(declaration);
      const calls: Array<[string, unknown]> = [];
      bind(proxy, (name, value) => {
        calls.push([name, value]);
        if (name === "value" && value === 1) {
          transport.emitInbound({ type: "update", name: "other", value: "first" });
          transport.emitInbound({ type: "update", name: "other", value: "second" });
        }
        if (value === "first") transport.emitInbound({ type: "update", name: "other", value: "third" });
      });

      transport.emitInbound(syncResponse(declaration, { value: 1 }));
      await flush();

      expect(calls).toEqual([["value", 1], ["other", "first"], ["other", "second"], ["other", "third"]]);
      expect(read(proxy, "other")).toBe("third");
    });

    it("is dropped with the rest of the processing when a bind() callback disposes the proxy first", async () => {
      const { proxy, transport } = open(declaration);
      const calls: Array<[string, unknown]> = [];
      bind(proxy, (name, value) => {
        calls.push([name, value]);
        if (name === "value") {
          transport.emitInbound({ type: "update", name: "other", value: "newer" });
          proxy.dispose();
        }
      });

      transport.emitInbound(syncResponse(declaration, { value: 1, other: "from the snapshot" }));
      await flush();

      expect(calls).toEqual([["value", 1]]);
    });

    it.each([
      ["the first", [["value", 1], ["other", "first"]]],
      ["the last", [["value", 1], ["other", "first"], ["other", "second"]]],
    ] as Array<[string, Array<[string, unknown]>]>)("stops at a held update whose bind() callback disposes the proxy — %s of two: nothing after it, nothing replayed", async (which, expected) => {
      const { proxy, transport } = open(declaration);
      const queued = watch(proxy.invoke("run"));
      const calls: Array<[string, unknown]> = [];
      const disposeAt = which === "the first" ? "first" : "second";
      bind(proxy, (name, value) => {
        calls.push([name, value]);
        if (name === "value" && value === 1) {
          transport.emitInbound({ type: "update", name: "other", value: "first" });
          transport.emitInbound({ type: "update", name: "other", value: "second" });
        }
        if (value === disposeAt) proxy.dispose();
      });

      transport.emitInbound(syncResponse(declaration, { value: 1 }));
      await flush();

      expect(calls).toEqual(expected);
      expect(queued.error).toMatchObject({ code: DISPOSED });
      expect(cmds(transport)).toEqual([]);
    });
  });
});

// ---------------------------------------------------------------------------

describe("vector 48: `dispose()` and a transport close — whichever comes first decides, and the other changes nothing", () => {
  const declaration = declare({ inputs: ["x"], commands: ["run"] });

  /** A transport whose own `dispose()` reports the close synchronously, as a socket wrapper may. */
  function closingOnDispose() {
    const sent: ClientMessage[] = [];
    let messageHandler: ((message: ServerMessage) => void) | null = null;
    let closeHandler: (() => void) | null = null;
    let disposeCalls = 0;
    const client: ClientTransport = {
      send(message) { sent.push(message); },
      onMessage(handler) { messageHandler = handler; },
      onClose(handler) { closeHandler = handler; },
      dispose() {
        disposeCalls += 1;
        closeHandler?.();
      },
    };
    return {
      client,
      sent,
      emitInbound: (message: unknown) => messageHandler!(message as ServerMessage),
      close: () => closeHandler?.(),
      disposeCalls: () => disposeCalls,
    };
  }

  async function withTwoPending() {
    const transport = closingOnDispose();
    const log = recordingLogger();
    const proxy = createRemoteCoreProxy(declaration, transport.client, { logger: log.logger });
    transport.emitInbound(syncResponse(declaration));
    await flush();
    const order: string[] = [];
    const settlements = { p1: 0, p2: 0 };
    const p1 = proxy.setWithAckOptions("x", 1, { timeoutMs: 0 });
    const p2 = proxy.invokeWithOptions("run", [], { timeoutMs: 0 });
    const w1 = watch(p1, order, "p1");
    const w2 = watch(p2, order, "p2");
    void p1.then(() => { settlements.p1 += 1; }, () => { settlements.p1 += 1; });
    void p2.then(() => { settlements.p2 += 1; }, () => { settlements.p2 += 1; });
    return { transport, proxy, log, order, settlements, w1, w2 };
  }

  it("vector 48: dispose() first — pending calls reject with DISPOSED, once, although the transport reports its close from inside dispose()", async () => {
    const { transport, proxy, order, settlements, w1, w2 } = await withTwoPending();

    proxy.dispose();
    await flush();

    expect(order).toEqual(["p1:rejected", "p2:rejected"]);
    expect(w1.error).toMatchObject({ code: DISPOSED });
    expect(w2.error).toMatchObject({ code: DISPOSED });
    expect(settlements).toEqual({ p1: 1, p2: 1 });
    expect(transport.disposeCalls()).toBe(1);
    // Disposed, not TerminalFailure: later calls say so, and reconnect() is refused.
    expect(thrownBy(() => proxy.set("x", 2))).toMatchObject({ code: DISPOSED });
    expect(thrownBy(() => proxy.reconnect(closingOnDispose().client))).toMatchObject({ code: DISPOSED });
  });

  it("vector 48: close first — pending calls reject with TERMINAL_FAILURE, and a later dispose() settles nothing more", async () => {
    const { transport, proxy, order, settlements, w1, w2 } = await withTwoPending();

    transport.close();
    await flush();
    expect(order).toEqual(["p1:rejected", "p2:rejected"]);
    expect(w1.error).toMatchObject({ code: TERMINAL_FAILURE });
    expect(w2.error).toMatchObject({ code: TERMINAL_FAILURE });
    expect(thrownBy(() => proxy.set("x", 2))).toMatchObject({ code: TERMINAL_FAILURE });

    proxy.dispose();
    await flush();

    expect(settlements).toEqual({ p1: 1, p2: 1 });
    expect(w1.error).toMatchObject({ code: TERMINAL_FAILURE });
    // The proxy released the transport when it closed, and does not do so again.
    expect(transport.disposeCalls()).toBe(1);
    // Now Disposed: the code changes for later calls only.
    expect(thrownBy(() => proxy.set("x", 3))).toMatchObject({ code: DISPOSED });
  });

  it("vector 48: a close reported after dispose() is ignored, and dispose() stays idempotent", async () => {
    const { transport, proxy, log, settlements } = await withTwoPending();
    proxy.dispose();
    await flush();
    const logged = log.warns.length + log.errors.length;

    expect(thrownBy(() => transport.close())).toBeUndefined();
    expect(thrownBy(() => proxy.dispose())).toBeUndefined();
    await flush();

    expect(settlements).toEqual({ p1: 1, p2: 1 });
    expect(transport.disposeCalls()).toBe(1);
    expect(log.warns.length + log.errors.length).toBe(logged);
    expect(thrownBy(() => proxy.set("x", 2))).toMatchObject({ code: DISPOSED });
  });

  it("vector 48: calls queued before the sync response follow the same rule", async () => {
    const transport = closingOnDispose();
    const proxy = createRemoteCoreProxy(declaration, transport.client, { logger: recordingLogger().logger });
    const order: string[] = [];
    const w1 = watch(proxy.setWithAck("x", 1), order, "p1");
    const w2 = watch(proxy.invoke("run"), order, "p2");

    proxy.dispose();
    await flush();

    expect(order).toEqual(["p1:rejected", "p2:rejected"]);
    expect(w1.error).toMatchObject({ code: DISPOSED });
    expect(w2.error).toMatchObject({ code: DISPOSED });
    expect(transport.sent).toEqual([{ type: "sync" }]);
  });

  describe("while the `sync` response is processed", () => {
    // A bind() callback runs while the initial-sync events are dispatched,
    // and an unmount in response to a value is common. Whichever ends the
    // processing — dispose() or the transport's close — the rest stops.
    const withProperties = declare({ properties: ["a", "b", "c"], inputs: ["x"], commands: ["run"] });

    const cases: Array<[string, (t: ReturnType<typeof closingOnDispose>, proxy: RemoteCoreProxy) => void, string]> = [
      ["a bind() callback disposes the proxy", (_t, proxy) => proxy.dispose(), DISPOSED],
      ["the transport closes from inside a bind() callback", (t) => t.close(), TERMINAL_FAILURE],
    ];
    const where: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
      ["at an entry of `values`", { a: 1, b: 2 }, {}],
      ["at an entry of `undefinedProperties`", {}, { undefinedProperties: ["a", "b"] }],
      ["at the last initial-sync event", { a: 1 }, {}],
    ];

    for (const [what, end, code] of cases) {
      for (const [at, values, overrides] of where) {
        it(`vector 48: ${what} ${at} — no further event, nothing replayed, the queued calls reject with ${code.slice("WC_BINDABLE_".length)}`, async () => {
          const transport = closingOnDispose();
          const proxy = createRemoteCoreProxy(withProperties, transport.client, { logger: recordingLogger().logger });
          const order: string[] = [];
          const w1 = watch(proxy.setWithAck("x", 1), order, "p1");
          const w2 = watch(proxy.invoke("run"), order, "p2");
          const calls: Array<[string, unknown]> = [];
          bind(proxy, (name, value) => {
            calls.push([name, value]);
            if (name === "a") end(transport, proxy);
          });

          transport.emitInbound(syncResponse(withProperties, values, overrides));
          await flush();

          // `a` is the first name dispatched in both shapes.
          expect(calls).toEqual([["a", values.a]]);
          expect(order).toEqual(["p1:rejected", "p2:rejected"]);
          expect(w1.error).toMatchObject({ code });
          expect(w2.error).toMatchObject({ code });
          expect(transport.sent).toEqual([{ type: "sync" }]);
          expect(transport.disposeCalls()).toBe(1);
          // Nothing more is written to the cache: `b` was never committed.
          expect("b" in proxy).toBe(false);
        });
      }
    }
  });
});

// ---------------------------------------------------------------------------

describe("vector 50: `timeoutMs` counts from the call, whether the call is then queued or sent", () => {
  const declaration = declare({ inputs: ["x"], commands: ["run"] });
  const TIMEOUT = "WC_BINDABLE_TIMEOUT";

  it("vector 50: a call that waited in the pre-sync queue times out at call + timeoutMs, not at send + timeoutMs", async () => {
    const { proxy, transport } = open(declaration);
    const call = watch(proxy.setWithAckOptions("x", 1, { timeoutMs: 100 }));

    await vi.advanceTimersByTimeAsync(60);
    transport.emitInbound(syncResponse(declaration));
    await flush();
    // Sent 60 ms after the call. The producer never answers.
    expect(ackSets(transport)).toHaveLength(1);
    expect(call.state).toBe("pending");

    await vi.advanceTimersByTimeAsync(39);
    expect(call.state).toBe("pending");
    await vi.advanceTimersByTimeAsync(1);
    expect(call.state).toBe("rejected");
    expect(call.error).toMatchObject({ code: TIMEOUT });
  });

  it("vector 50: the same for `invoke` and the default timeout", async () => {
    const { proxy, transport } = open(declaration);
    const call = watch(proxy.invoke("run"));

    await vi.advanceTimersByTimeAsync(29_000);
    transport.emitInbound(syncResponse(declaration));
    await flush();
    expect(cmds(transport)).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(999);
    expect(call.state).toBe("pending");
    await vi.advanceTimersByTimeAsync(1);
    expect(call.error).toMatchObject({ code: TIMEOUT });
  });

  it("vector 50: a reply that arrives after that deadline is a late envelope", async () => {
    const { proxy, transport, log } = open(declaration);
    const call = watch(proxy.setWithAckOptions("x", 1, { timeoutMs: 100 }));
    await vi.advanceTimersByTimeAsync(60);
    transport.emitInbound(syncResponse(declaration));
    await flush();
    const id = ackSets(transport)[0].id!;
    await vi.advanceTimersByTimeAsync(40);
    expect(call.error).toMatchObject({ code: TIMEOUT });
    const warned = log.warns.length;

    transport.emitInbound({ type: "return", id });
    await flush();

    expect(call.state).toBe("rejected");
    expect(call.error).toMatchObject({ code: TIMEOUT });
    expect(log.warns.length).toBe(warned + 1);
  });

  it("vector 50: a call that reaches its deadline while still queued is never sent", async () => {
    const { proxy, transport } = open(declaration);
    const call = watch(proxy.setWithAckOptions("x", 1, { timeoutMs: 100 }));

    await vi.advanceTimersByTimeAsync(100);
    expect(call.error).toMatchObject({ code: TIMEOUT });
    transport.emitInbound(syncResponse(declaration));
    await flush();

    expect(transport.outboundMessages()).toEqual([{ type: "sync" }]);
  });

  it("vector 50: `timeoutMs: 0` means no deadline, before the queue is replayed and after", async () => {
    const { proxy, transport } = open(declaration);
    const call = watch(proxy.invokeWithOptions("run", [], { timeoutMs: 0 }));

    await vi.advanceTimersByTimeAsync(10_000);
    transport.emitInbound(syncResponse(declaration));
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(call.state).toBe("pending");

    transport.emitInbound({ type: "return", id: cmds(transport)[0].id, value: 7 });
    await flush();
    expect(call).toMatchObject({ state: "resolved", value: 7 });
  });
});

// ---------------------------------------------------------------------------

describe("vector 51: a call that waited in the pre-sync queue keeps its place in caller order", () => {
  const declaration = declare({ inputs: ["x"], commands: ["run"] });

  /** One call made before the `sync` response and replayed, then one made after it and sent directly. */
  async function queuedThenDirect() {
    const { proxy, transport } = open(declaration);
    const order: string[] = [];
    const queued = watch(proxy.setWithAckOptions("x", 1, { timeoutMs: 0 }), order, "queued");
    transport.emitInbound(syncResponse(declaration));
    await flush();
    const direct = watch(proxy.invokeWithOptions("run", [], { timeoutMs: 0 }), order, "direct");
    expect(transport.outboundMessages().map((message) => message.type)).toEqual(["sync", "set", "cmd"]);
    return { proxy, transport, order, queued, direct };
  }

  it("vector 51: a transport close rejects the replayed call before the call sent after it", async () => {
    const { transport, order, queued, direct } = await queuedThenDirect();

    transport.simulateTerminalFailure();
    await flush();

    expect(order).toEqual(["queued:rejected", "direct:rejected"]);
    expect(queued.error).toMatchObject({ code: TERMINAL_FAILURE });
    expect(direct.error).toMatchObject({ code: TERMINAL_FAILURE });
  });

  it("vector 51: dispose() rejects them in the same order", async () => {
    const { proxy, order, queued, direct } = await queuedThenDirect();

    proxy.dispose();
    await flush();

    expect(order).toEqual(["queued:rejected", "direct:rejected"]);
    expect(queued.error).toMatchObject({ code: DISPOSED });
    expect(direct.error).toMatchObject({ code: DISPOSED });
  });

  it("vector 51: a `send` that throws while the queue is replayed rejects every entry in caller order, sent or not", async () => {
    const sent: ClientMessage[] = [];
    let deliver: ((message: ServerMessage) => void) | null = null;
    let disposeCalls = 0;
    const client: ClientTransport = {
      send(message) {
        // The second call of the queue cannot be handed over.
        if (message.type === "cmd") throw new Error("socket is closed");
        sent.push(message);
      },
      onMessage(handler) { deliver = handler; },
      dispose() { disposeCalls += 1; },
    };
    const proxy = createRemoteCoreProxy(declaration, client, { logger: recordingLogger().logger });
    const order: string[] = [];
    const p1 = watch(proxy.setWithAckOptions("x", 1, { timeoutMs: 0 }), order, "p1");
    const p2 = watch(proxy.invokeWithOptions("run", [], { timeoutMs: 0 }), order, "p2");
    const p3 = watch(proxy.setWithAckOptions("x", 3, { timeoutMs: 0 }), order, "p3");
    proxy.set("x", 4);

    deliver!(syncResponse(declaration) as ServerMessage);
    await flush();

    expect(order).toEqual(["p1:rejected", "p2:rejected", "p3:rejected"]);
    for (const call of [p1, p2, p3]) expect(call.error).toMatchObject({ code: TERMINAL_FAILURE });
    // What preceded the failure reached the wire. The rest of the queue did
    // not, the fire-and-forget `set` included.
    expect(sent.map((message) => message.type)).toEqual(["sync", "set"]);
    expect(disposeCalls).toBe(1);
    expect(thrownBy(() => proxy.set("x", 5))).toMatchObject({ code: TERMINAL_FAILURE });
  });
});

// ---------------------------------------------------------------------------

describe("vector 55: the pre-sync queue is bounded, and a full queue refuses the new call", () => {
  const declaration = declare({ inputs: ["x"], commands: ["run"] });
  const QUEUE_FULL = "WC_BINDABLE_PRE_SYNC_QUEUE_FULL";

  it("vector 55: at the bound, set throws and setWithAck / invoke return already-rejected Promises; the queued entries stay and are sent in order", async () => {
    const { proxy, transport } = open(declaration, { maxPreSyncQueue: 2 });

    const p1 = watch(proxy.setWithAckOptions("x", 1, { timeoutMs: 0 })); // queued: 1 of 2
    proxy.set("x", 2);                                                    // queued: 2 of 2

    const thrown = thrownBy(() => proxy.set("x", 3));
    const p3 = await onReturn(proxy.setWithAck("x", 3));
    const p4 = await onReturn(proxy.invoke("run"));

    // At the bound.
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).toMatchObject({ code: QUEUE_FULL });
    expect(p3.state).toBe("rejected");
    expect(p3.error).toMatchObject({ code: QUEUE_FULL });
    expect(p4.state).toBe("rejected");
    expect(p4.error).toMatchObject({ code: QUEUE_FULL });
    // Nothing was evicted or rejected to make room, and nothing was sent.
    expect(p1.state).toBe("pending");
    expect(transport.outboundMessages()).toEqual([{ type: "sync" }]);

    // The sync response: the two queued entries, in caller order, and nothing for the refused calls.
    transport.emitInbound(syncResponse(declaration));
    await flush();
    const outbound = transport.outboundMessages().slice(1);
    expect(outbound).toHaveLength(2);
    expect(outbound[0]).toMatchObject({ type: "set", name: "x", value: 1 });
    expect(typeof (outbound[0] as SetMessage).id).toBe("string");
    expect(outbound[1]).toEqual({ type: "set", name: "x", value: 2 });
    expect(p1.state).toBe("pending");

    // The bound is on the queue: after the replay a call is sent.
    expect(thrownBy(() => proxy.set("x", 4))).toBeUndefined();
    expect(transport.outboundMessages().at(-1)).toEqual({ type: "set", name: "x", value: 4 });
  });

  it("vector 55: the default bound is 1 024 entries", async () => {
    const { proxy, transport } = open(declaration);

    for (let i = 0; i < 1024; i++) proxy.set("x", i);

    expect(thrownBy(() => proxy.set("x", 1024))).toMatchObject({ code: QUEUE_FULL });
    const refused = await onReturn(proxy.invoke("run"));
    expect(refused.state).toBe("rejected");
    expect(refused.error).toMatchObject({ code: QUEUE_FULL });
    expect(transport.outboundMessages()).toEqual([{ type: "sync" }]);

    transport.emitInbound(syncResponse(declaration));
    await flush();
    expect(sets(transport).map((m) => m.value)).toEqual(Array.from({ length: 1024 }, (_, i) => i));
  });
});

// ---------------------------------------------------------------------------

describe("vector 56: setWithAck / invoke on an undeclared name reject through the Promise, and nothing is sent", () => {
  const declaration = declare({ properties: ["v"], inputs: ["x"], commands: ["run"] });
  const UNDECLARED_INPUT = "WC_BINDABLE_UNDECLARED_INPUT";
  const UNDECLARED_COMMAND = "WC_BINDABLE_UNDECLARED_COMMAND";

  const calls = (proxy: RemoteCoreProxy): Array<[string, () => Promise<unknown>, string]> => [
    ["setWithAck(\"nope\")", () => proxy.setWithAck("nope", 1), UNDECLARED_INPUT],
    ["setWithAckOptions(\"nope\")", () => proxy.setWithAckOptions("nope", 1, { timeoutMs: 0 }), UNDECLARED_INPUT],
    ["invoke(\"nope\")", () => proxy.invoke("nope"), UNDECLARED_COMMAND],
    ["invokeWithOptions(\"nope\")", () => proxy.invokeWithOptions("nope", [], { timeoutMs: 0 }), UNDECLARED_COMMAND],
    ["setWithAck of an output", () => proxy.setWithAck("v", 1), UNDECLARED_INPUT],
    ["setWithAck of a command", () => proxy.setWithAck("run", 1), UNDECLARED_INPUT],
    ["invoke of an input", () => proxy.invoke("x"), UNDECLARED_COMMAND],
  ];

  it.each([
    ["before the sync response", false],
    ["on the Active proxy", true],
  ])("vector 56: %s — no throw, an already-rejected Promise with the registry code, no wire message", async (_label, synced) => {
    const { proxy, transport } = open(declaration);
    if (synced) {
      transport.emitInbound(syncResponse(declaration));
      await flush();
    }
    const before = transport.outboundMessages();

    for (const [label, call, code] of calls(proxy)) {
      let returned: unknown;
      expect(thrownBy(() => { returned = call(); }), label).toBeUndefined();
      expect(returned, label).toBeInstanceOf(Promise);
      const outcome = await onReturn(returned as Promise<unknown>);
      expect(outcome.state, label).toBe("rejected");
      expect(outcome.error, label).toBeInstanceOf(Error);
      expect(outcome.error, label).toMatchObject({ code });
    }
    expect(transport.outboundMessages()).toEqual(before);

    // Not queued either: the sync response replays nothing for them.
    if (!synced) {
      transport.emitInbound(syncResponse(declaration));
      await flush();
      expect(transport.outboundMessages()).toEqual([{ type: "sync" }]);
    }
  });

  it("control: set() on an undeclared name throws synchronously with the same code", () => {
    const { proxy } = open(declaration);
    expect(thrownBy(() => proxy.set("nope", 1))).toMatchObject({ code: UNDECLARED_INPUT });
    expect(thrownBy(() => proxy.set("v", 1))).toMatchObject({ code: UNDECLARED_INPUT });
  });
});

// ---------------------------------------------------------------------------

describe("vector 57: calls reach the transport in the order they were made, whichever method made them", () => {
  const declaration = declare({ properties: ["v"], inputs: ["a", "b", "c"], commands: ["run"] });
  /** `type name value-or-args id?` — enough to compare order. */
  const shape = (m: ClientMessage) =>
    m.type === "sync" ? "sync"
      : m.type === "set" ? `set ${m.name}=${JSON.stringify(m.value)}${m.id !== undefined ? " +id" : ""}`
        : `cmd ${m.name}${JSON.stringify(m.args)}`;

  it("vector 57: on the Active proxy, five calls through five methods are five messages in caller order", async () => {
    const { proxy, transport } = open(declaration);
    transport.emitInbound(syncResponse(declaration));
    await flush();

    // No await between the calls.
    watch(proxy.setWithAck("a", 1));
    watch(proxy.invoke("run", "first"));
    proxy.set("b", 2);
    watch(proxy.setWithAckOptions("c", 3, { timeoutMs: 0 }));
    watch(proxy.invokeWithOptions("run", ["second"], { timeoutMs: 0 }));
    await flush();

    expect(transport.outboundMessages().map(shape)).toEqual([
      "sync",
      "set a=1 +id",
      "cmd run[\"first\"]",
      "set b=2",
      "set c=3 +id",
      "cmd run[\"second\"]",
    ]);
  });

  it("vector 57: across the sync response — queued calls, a call from a bind() callback, and a call made afterwards keep caller order", async () => {
    const { proxy, transport } = open(declaration);

    watch(proxy.setWithAck("a", 1));                // before the response
    watch(proxy.invoke("run", "queued"));           // before the response
    bind(proxy, () => { watch(proxy.setWithAck("b", 2)); }); // called while the response is processed
    transport.emitInbound(syncResponse(declaration, { v: "initial" }));
    watch(proxy.setWithAck("c", 3));                // after the response
    await flush();

    expect(transport.outboundMessages().map(shape)).toEqual([
      "sync",
      "set a=1 +id",
      "cmd run[\"queued\"]",
      "set b=2 +id",
      "set c=3 +id",
    ]);
  });
});

// ---------------------------------------------------------------------------

describe("vector 58: a signal that is already aborted rejects the call at once, and nothing is sent", () => {
  const declaration = declare({ inputs: ["x"], commands: ["run"] });
  const ABORTED = "WC_BINDABLE_ABORTED";

  const calls = (proxy: RemoteCoreProxy, signal: AbortSignal): Array<() => Promise<unknown>> => [
    () => proxy.setWithAckOptions("x", 1, { signal }),
    () => proxy.invokeWithOptions("run", [], { signal }),
  ];

  it("vector 58: on the Active proxy — an already-rejected Promise built by the proxy, no wire message, the proxy still usable", async () => {
    const { proxy, transport } = open(declaration);
    transport.emitInbound(syncResponse(declaration));
    await flush();
    const controller = new AbortController();
    controller.abort();
    const before = transport.outboundMessages();

    for (const call of calls(proxy, controller.signal)) {
      let returned: unknown;
      expect(thrownBy(() => { returned = call(); })).toBeUndefined();
      const outcome = await onReturn(returned as Promise<unknown>);
      expect(outcome.state).toBe("rejected");
      expect(outcome.error).toBeInstanceOf(Error);
      expect(outcome.error).toMatchObject({ code: ABORTED, name: "AbortError" });
      // Built by the proxy: never the signal's reason itself (a DOMException whose legacy `code` is 20).
      expect(outcome.error).not.toBe(controller.signal.reason);
      // SHOULD: the reason is the rejection's cause.
      expect(outcome.error!.cause).toBe(controller.signal.reason);
    }
    expect(transport.outboundMessages()).toEqual(before);

    // A call without the signal goes out and settles.
    const next = watch(proxy.setWithAck("x", 2));
    const sent = sets(transport).at(-1)!;
    expect(sent).toMatchObject({ type: "set", name: "x", value: 2 });
    transport.emitInbound({ type: "return", id: sent.id });
    await flush();
    expect(next.state).toBe("resolved");
  });

  it("vector 58: before the sync response — rejected at the call, not queued", async () => {
    const { proxy, transport } = open(declaration);
    const controller = new AbortController();
    controller.abort();
    const queued = watch(proxy.invokeWithOptions("run", [], { timeoutMs: 0 })); // no signal: queued

    for (const call of calls(proxy, controller.signal)) {
      const outcome = await onReturn(call());
      expect(outcome.state).toBe("rejected");
      expect(outcome.error).toMatchObject({ code: ABORTED, name: "AbortError" });
    }
    expect(queued.state).toBe("pending");

    transport.emitInbound(syncResponse(declaration));
    await flush();
    // Only the call made without the signal was replayed.
    expect(transport.outboundMessages().slice(1)).toEqual([
      expect.objectContaining({ type: "cmd", name: "run" }),
    ]);
  });

  it("vector 58: a reason passed to abort() is the cause, not the rejection, and its own `code` is not the rejection's", async () => {
    const { proxy, transport } = open(declaration);
    transport.emitInbound(syncResponse(declaration));
    await flush();
    const reason = Object.assign(new Error("user navigated away"), { code: "MYAPP_NAVIGATION" });
    const controller = new AbortController();
    controller.abort(reason);

    const outcome = await onReturn(proxy.invokeWithOptions("run", [], { signal: controller.signal }));

    expect(outcome.state).toBe("rejected");
    expect(outcome.error).not.toBe(reason);
    expect(outcome.error).toMatchObject({ code: ABORTED, name: "AbortError" });
    expect(outcome.error!.cause).toBe(reason);
  });
});

// ---------------------------------------------------------------------------

describe("vector 59: an unknown field on a wire envelope is ignored, and the envelope is processed (consumer side)", () => {
  const declaration = declare({ properties: ["v"], inputs: ["x"], commands: ["run"] });
  const fingerprint = { protocol: "wc-bindable", version: 1, properties: ["v"], inputs: ["x"], commands: ["run"] };

  for (const [harnessLabel, makeHarness] of [
    ["in-process transport", recordingTransport],
    ["bundled WebSocketClientTransport", webSocketTransport],
  ] as Array<[string, () => Harness]>) {
    it(`vector 59: sync, update, return and throw with unknown fields are processed as if the fields were absent (${harnessLabel})`, async () => {
      const harness = makeHarness();
      const log = recordingLogger();
      const proxy = createRemoteCoreProxy(declaration, harness.client, { logger: log.logger });
      const { calls } = observe(proxy);
      const acked = watch(proxy.setWithAck("x", 1));
      const invoked = watch(proxy.invoke("run"));

      // `sync`: an unknown top-level field, an unknown capability, an unknown fingerprint field.
      harness.emitInbound({
        type: "sync",
        values: { v: 1 },
        future: { any: "thing" },
        capabilities: { setAck: true, undefinedProperties: true, getterFailures: true, future: true },
        declarationFingerprint: { ...fingerprint, future: [] },
      });
      await flush();

      // Accepted: the value is delivered, the queued calls are sent, and the
      // unknown fingerprint field is not a mismatch.
      expect(calls).toEqual([["v", 1]]);
      expect(read(proxy, "v")).toBe(1);
      expect(harness.disposed).toBe(false);
      expect(log.warns).toEqual([]);
      expect(log.errors).toEqual([]);
      const [set] = sets(harness);
      const [cmd] = cmds(harness);
      expect(set).toMatchObject({ type: "set", name: "x", value: 1 });
      expect(cmd).toMatchObject({ type: "cmd", name: "run" });

      // `update`.
      harness.emitInbound({ type: "update", name: "v", value: 2, future: 1 });
      await flush();
      expect(calls.at(-1)).toEqual(["v", 2]);

      // `return`.
      harness.emitInbound({ type: "return", id: set.id, future: 1 });
      await flush();
      expect(acked).toMatchObject({ state: "resolved", value: undefined });

      // `throw`, with an unknown field on the envelope and one on `error`.
      harness.emitInbound({
        type: "throw",
        id: cmd.id,
        future: 1,
        error: { name: "RangeError", message: "boom", code: "WC_BINDABLE_REMOTE_THROW", severity: "high" },
      });
      await flush();
      expect(invoked.state).toBe("rejected");
      expect(invoked.error).toBeInstanceOf(Error);
      expect(invoked.error).toMatchObject({ name: "RangeError", message: "boom", code: "WC_BINDABLE_REMOTE_THROW" });

      // Nothing was sent in answer to an unknown field, and the channel is intact.
      expect(harness.outboundMessages()).toHaveLength(3); // sync request, set, cmd
      expect(harness.disposed).toBe(false);
      expect(log.warns).toEqual([]);
      expect(log.errors).toEqual([]);
    });
  }

  it("control: a key inside a payload is data, not an envelope field — it reaches bind() intact", async () => {
    const { proxy, transport } = open(declaration);
    const { calls } = observe(proxy);
    transport.emitInbound(syncResponse(declaration));
    await flush();

    transport.emitInbound({ type: "update", name: "v", value: { future: 1, type: "sync" } });
    await flush();

    expect(calls.at(-1)).toEqual(["v", { future: 1, type: "sync" }]);
  });
});

// ---------------------------------------------------------------------------

describe("vector 61: a later `version`, and keys this revision does not define, are accepted (consumer side)", () => {
  it.each(vector61Declarations())("vector 61: %s — the proxy is constructed, reports that declaration's `version`, and binds", async (_label, declaration) => {
    const transport = recordingTransport();
    const log = recordingLogger();
    let proxy: RemoteCoreProxy | undefined;

    expect(() => { proxy = createRemoteCoreProxy(declaration, transport.client, { logger: log.logger }); }).not.toThrow();
    expect(isWcBindable(proxy!)).toBe(true);
    expect(getWcBindableDeclaration(proxy!)?.version).toBe(declaration.version);

    // The producer's declaration is the same one, so is its fingerprint.
    transport.emitInbound(syncResponse(declaration, { value: "v0" }));
    await flush();
    const { calls } = observe(proxy!);

    expect(calls).toEqual([["value", "v0"]]);
    expect(log.warns).toEqual([]);
    expect(log.errors).toEqual([]);
  });
});

// ---------------------------------------------------------------------------

describe("vector 20: names on the wire (consumer side)", () => {
  const declaration = declare({ properties: ["v"], inputs: ["w"] });

  it("vector 20: a reserved key in `values` makes the `sync` response malformed, and nothing is written", async () => {
    const { proxy, transport } = open(declaration);
    const { calls } = observe(proxy);

    transport.emitInbound(syncResponse(declaration, JSON.parse('{"__proto__": {"polluted": 1}, "v": 1}') as Record<string, unknown>));
    await flush();

    expect(thrownBy(() => proxy.set("w", 1))).toMatchObject({ code: TERMINAL_FAILURE });
    expect(calls).toEqual([]);
    expect(read(proxy, "v")).toBeUndefined();
    expect("v" in proxy).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("vector 20: a key or a list entry the consumer does not declare fires no event and is written nowhere, inherited member names included", async () => {
    const { proxy, transport } = open(declaration);
    const { calls } = observe(proxy);

    transport.emitInbound(syncResponse(
      declaration,
      { v: 1, undeclared: 2, toString: 3 },
      { undefinedProperties: ["hasOwnProperty"], getterFailures: ["valueOf"] },
    ));
    await flush();

    expect(calls).toEqual([["v", 1]]);
    expect("undeclared" in proxy).toBe(false);
    const members = proxy as unknown as Record<string, unknown>;
    expect(typeof members.toString).toBe("function");
    expect(typeof members.hasOwnProperty).toBe("function");
    expect(typeof members.valueOf).toBe("function");
    void proxy.setWithAck("w", 1).catch(() => {});
    expect(ackSets(transport)).toEqual([expect.objectContaining({ name: "w", value: 1 })]);
  });
});
