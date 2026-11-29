import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bind } from "@wc-bindable/core";
import type { WcBindableDeclaration } from "@wc-bindable/core";
import { createRemoteCoreProxy } from "../src/RemoteCoreProxy.js";
import type { RemoteCoreProxy, RemoteCoreProxyOptions } from "../src/RemoteCoreProxy.js";
import { WebSocketClientTransport } from "../src/transport/WebSocketClientTransport.js";
import type { ClientMessage, ClientTransport, ServerMessage } from "../src/types.js";
import { BASELINE_CAPABILITIES, MockBrowserWebSocket, baselineSync } from "./_helpers.js";

// CONFORMANCE.md vectors for the consumer-side proxy of @wc-bindable/remote:
// 5, 6, 10, 16, 18, 23, 24, 25, 27, 28, 29, 31, 32, 34, 35, 36, 37.
// (Vector 44 lives in syncTimeout.test.ts.)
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
  const notJsonValues: Array<[string, () => unknown]> = [
    ["an object holding a Date", () => ({ d: new Date() })],
    ["NaN", () => Number.NaN],
    ["a Map", () => new Map([["k", 1]])],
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

    it("on a terminal transport: an undeclared name throws its validation code, and a non-JsonValue still throws synchronously", async () => {
      const { proxy, transport } = await active();
      transport.setTerminal();

      expect(thrownBy(() => proxy.set("not-a-declared-input", 1))).toMatchObject({ code: "WC_BINDABLE_UNDECLARED_INPUT" });

      // Two checks fail at once here. The vector reads "before the
      // terminal-vs-transient gate runs"; the `undefined`-input vector records
      // the order as informational (reference order: terminal before value).
      // What both agree on is a synchronous throw carrying a registered code.
      const thrown = thrownBy(() => proxy.set("x", { d: new Date() }));
      expect(thrown).toBeInstanceOf(Error);
      expect(["WC_BINDABLE_INVALID_JSON_VALUE", TERMINAL_FAILURE]).toContain(thrown!.code);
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

describe("vector 36: a `sync` response without a fingerprint that carries `protocol` is refused", () => {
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
