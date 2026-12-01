/**
 * Conformance vectors for the producer side of `@wc-bindable/remote`: the
 * producer-side shell (`RemoteShellProxy`), the reference WebSocket transports
 * and the Extension 1 applier profile, for which the shell is a relaying
 * applier.
 *
 * Each `describe` implements one vector of CONFORMANCE.md — its Setup, Action
 * and Expected, in that order. Vectors: 9, 21, 22, 26, 49, 52, 53, 59 (the
 * producer half; the consumer half is in conformance.consumer.test.ts), AP1,
 * AP3. (AP2's
 * relay row needs an applier that can be handed `undefined`; the shell
 * cannot, so the row is tested on a composed shell in
 * packages/composite/tests/conformance.t2.test.ts.)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bind, type WcBindableDeclaration } from "@wc-bindable/core";
import { createRemoteCoreProxy } from "../src/RemoteCoreProxy.js";
import { RemoteShellProxy, type RemoteShellProxyOptions } from "../src/RemoteShellProxy.js";
import type { ClientMessage, ServerMessage, ServerTransport } from "../src/types.js";
import { WebSocketClientTransport } from "../src/transport/WebSocketClientTransport.js";
import { WebSocketServerTransport, type WebSocketLike } from "../src/transport/WebSocketServerTransport.js";
import { MockBrowserWebSocket, createSyncTransportPair, flush, vector61Declarations } from "./_helpers.js";

const silentLogger = () => ({ warn: vi.fn(), error: vi.fn() });

/** What `JSON.stringify` + `JSON.parse` leave of a message: its form on the wire. */
const onWire = <T>(message: T): T => JSON.parse(JSON.stringify(message)) as T;

/**
 * The `RecordingTransport` of the vectors' pseudocode: a `ServerTransport`
 * that hands inbound messages to the shell by reference and records what the
 * shell sends, in wire form.
 */
class RecordingTransport implements ServerTransport {
  sentMessages: ServerMessage[] = [];
  disposeCalls = 0;
  private _handler: ((message: ClientMessage) => void) | null = null;

  send(message: ServerMessage): void {
    this.sentMessages.push(onWire(message));
  }
  onMessage(handler: (message: ClientMessage) => void): void {
    this._handler = handler;
  }
  onClose(_handler: () => void): void {
    /* the tests never close the transport themselves */
  }
  dispose(): void {
    this.disposeCalls++;
  }
  /** Deliver one inbound message. Malformed shapes are allowed on purpose. */
  emitInbound(message: unknown): void {
    this._handler?.(message as ClientMessage);
  }
  /** Envelopes sent so far that carry `id`. */
  repliesTo(id: string): ServerMessage[] {
    return this.sentMessages.filter((m) => (m as { id?: unknown }).id === id);
  }
}

/** A shell over a `RecordingTransport`. */
function recordingShell(core: EventTarget, options: RemoteShellProxyOptions = {}) {
  const transport = new RecordingTransport();
  const logger = silentLogger();
  const shell = new RemoteShellProxy(core, transport, { logger, ...options });
  return { transport, logger, shell };
}

/**
 * A shell in Active state: it has answered a `sync` request. The recorded
 * `sync` response is cleared so the tests see only what follows.
 */
function activeShell(core: EventTarget, options: RemoteShellProxyOptions = {}) {
  const created = recordingShell(core, options);
  created.transport.emitInbound({ type: "sync" });
  expect(created.transport.sentMessages.map((m) => m.type)).toEqual(["sync"]);
  created.transport.sentMessages = [];
  return created;
}

/**
 * A shell behind the reference `WebSocketServerTransport` on a mock socket:
 * inbound traffic is text frames, and what the shell sends is read back from
 * the frames written to the socket.
 */
function wireShell(core: EventTarget, options: RemoteShellProxyOptions = {}) {
  const logger = silentLogger();
  const ws = new MockBrowserWebSocket(WebSocket.OPEN);
  const transport = new WebSocketServerTransport(ws as unknown as WebSocketLike, { logger });
  const shell = new RemoteShellProxy(core, transport, { logger, ...options });
  return {
    ws,
    logger,
    shell,
    /** Deliver one text frame carrying `message`, as the consumer's socket would. */
    frame: (message: unknown) => ws.emit("message", { data: JSON.stringify(message) }),
    /** Every envelope the shell has written to the socket. */
    wire: () => ws.sent.map((data) => JSON.parse(data) as ServerMessage),
  };
}

/**
 * The reference WebSocket transports over two mock sockets. A frame written to
 * one socket reaches the other exactly once, as on a WebSocket: in a microtask
 * after the write, or — with `auto: false` — when the test calls `deliverUp()`
 * (client → server) / `deliverDown()` (server → client).
 */
function socketPair(options: { auto?: boolean } = {}) {
  const logger = silentLogger();
  const clientWs = new MockBrowserWebSocket(WebSocket.OPEN);
  const serverWs = new MockBrowserWebSocket(WebSocket.OPEN);
  let up = 0;
  let down = 0;
  const deliverUp = () => {
    while (up < clientWs.sent.length) serverWs.emit("message", { data: clientWs.sent[up++] });
  };
  const deliverDown = () => {
    while (down < serverWs.sent.length) clientWs.emit("message", { data: serverWs.sent[down++] });
  };
  if (options.auto !== false) {
    const writeUp = clientWs.send.bind(clientWs);
    clientWs.send = (data: string) => { writeUp(data); queueMicrotask(deliverUp); };
    const writeDown = serverWs.send.bind(serverWs);
    serverWs.send = (data: string) => { writeDown(data); queueMicrotask(deliverDown); };
  }
  return {
    logger,
    clientWs,
    serverWs,
    deliverUp,
    deliverDown,
    clientTransport: new WebSocketClientTransport(clientWs as unknown as WebSocket, { logger }),
    serverTransport: new WebSocketServerTransport(serverWs as unknown as WebSocketLike, { logger }),
    /** Frames the consumer side has written, parsed. */
    upstream: () => clientWs.sent.map((data) => JSON.parse(data) as ClientMessage),
    /** Frames the producer side has written, parsed. */
    downstream: () => serverWs.sent.map((data) => JSON.parse(data) as ServerMessage),
  };
}

// ---------------------------------------------------------------------------

describe("vector 9: setWithAck does not resolve before the assignment runs", () => {
  class Core extends EventTarget {
    static wcBindable = {
      protocol: "wc-bindable" as const,
      version: 1 as const,
      properties: [],
      inputs: [{ name: "x" }],
    };
    _x: unknown;
    _lastAssignment: number | undefined;
    events: string[] = [];
    set x(v: unknown) {
      this._x = v;
      this._lastAssignment = performance.now();
      this.events.push("assign");
    }
    get x(): unknown { return this._x; }
  }

  it("end to end: the assignment is not later than the resolution (tAssign <= tResolve)", async () => {
    const { clientTransport, serverTransport, logger } = socketPair();
    const core = new Core();
    new RemoteShellProxy(core, serverTransport, { logger });
    const proxy = createRemoteCoreProxy(Core.wcBindable, clientTransport, { logger });

    const t0 = performance.now();
    await proxy.setWithAck("x", 42);
    const tResolve = performance.now();
    core.events.push("resolve");
    const tAssign = core._lastAssignment;

    expect(core.x).toBe(42);
    expect(tAssign).toBeTypeOf("number");
    expect(tAssign!).toBeGreaterThanOrEqual(t0);
    expect(tAssign!).toBeLessThanOrEqual(tResolve);
    // The same order without a clock: two timestamps can be equal.
    expect(core.events).toEqual(["assign", "resolve"]);
    // Nothing was dropped or repaired on the way.
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("end to end: stays pending after send(), until the setter has run, and until the ack frame arrives", async () => {
    const { clientTransport, serverTransport, logger, deliverUp, deliverDown, upstream, downstream } = socketPair({ auto: false });
    const core = new Core();
    new RemoteShellProxy(core, serverTransport, { logger });
    const proxy = createRemoteCoreProxy(Core.wcBindable, clientTransport, { logger });
    deliverUp(); // sync request
    deliverDown(); // sync response: the proxy is Active

    let state = "pending";
    const settled = proxy.setWithAck("x", 42).then(
      () => { state = "resolved"; core.events.push("resolve"); },
      () => { state = "rejected"; },
    );

    // send() has completed — the frame is on the consumer's socket — but the
    // producer has not seen it: not resolved optimistically or on send().
    await flush();
    const sent = upstream().at(-1) as Extract<ClientMessage, { type: "set" }>;
    expect(sent).toMatchObject({ type: "set", name: "x", value: 42 });
    expect(core.events).toEqual([]);
    expect(state).toBe("pending");

    // The shell has run the setter and written its ack, which has not arrived.
    deliverUp();
    await flush();
    expect(core.events).toEqual(["assign"]);
    expect(downstream().at(-1)).toEqual({ type: "return", id: sent.id });
    expect(state).toBe("pending");

    deliverDown();
    await settled;
    expect(state).toBe("resolved");
    expect(core.events).toEqual(["assign", "resolve"]);
  });

  it("producer side: the return envelope is sent only after the assignment has executed", () => {
    const core = new Core();
    const assignedWhenSent: unknown[] = [];
    const sent: ServerMessage[] = [];
    let deliver: (message: ClientMessage) => void = () => {};
    const transport: ServerTransport = {
      send: (message) => { assignedWhenSent.push(core.x); sent.push(onWire(message)); },
      onMessage: (handler) => { deliver = handler; },
    };
    new RemoteShellProxy(core, transport, { logger: silentLogger() });

    deliver({ type: "set", name: "x", value: 42, id: "ack-1" });

    expect(sent).toEqual([{ type: "return", id: "ack-1" }]);
    expect(assignedWhenSent).toEqual([42]);
  });

  it("negative companion: a setter that throws rejects the promise, and the producer sends a throw with the same id", async () => {
    class Refusing extends EventTarget {
      static wcBindable = Core.wcBindable;
      set x(_v: unknown) { throw new RangeError("x refuses 42"); }
    }
    const { clientTransport, serverTransport, logger, upstream, downstream } = socketPair();
    new RemoteShellProxy(new Refusing(), serverTransport, { logger });
    const proxy = createRemoteCoreProxy(Refusing.wcBindable, clientTransport, { logger });

    await expect(proxy.setWithAck("x", 42)).rejects.toMatchObject({ name: "RangeError", message: "x refuses 42" });

    const sent = upstream().find((m) => m.type === "set") as Extract<ClientMessage, { type: "set" }>;
    expect(sent.id).toEqual(expect.any(String));
    expect(downstream().filter((m) => (m as { id?: unknown }).id === sent.id)).toEqual([
      { type: "throw", id: sent.id, error: expect.objectContaining({ name: "RangeError", message: "x refuses 42" }) },
    ]);
  });
});

// ---------------------------------------------------------------------------

describe("vector 21: duplicate pending id rejection (producer side)", () => {
  /*
   * The vector defines two conformant responses: (a) log and drop the later
   * message, (b) take the channel to TerminalFailure. `RemoteShellProxy`
   * takes path (a), the default the vector says an implementation SHOULD
   * prefer. The tests below are written against the "Both paths" expectations
   * and against path (a).
   */
  class SlowProducer extends EventTarget {
    static wcBindable = {
      protocol: "wc-bindable" as const,
      version: 1 as const,
      properties: [],
      inputs: [{ name: "x" }],
      commands: [{ name: "slow", async: true }],
    };
    invocations = 0;
    assigned: unknown[] = [];
    set x(v: unknown) { this.assigned.push(v); }
    async slow(): Promise<string> {
      this.invocations++;
      await new Promise((resolve) => setTimeout(resolve, 100));
      return "first-done";
    }
  }

  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  /** Two `cmd` envelopes with the same id, the second while the first is pending. */
  function sendDuplicates() {
    const core = new SlowProducer();
    const created = activeShell(core);
    created.transport.emitInbound({ type: "cmd", name: "slow", id: "dup-1", args: [] });
    created.transport.emitInbound({ type: "cmd", name: "slow", id: "dup-1", args: [] });
    return { core, ...created };
  }
  /** Long enough for `slow()` and for any duplicate handling to finish. */
  const settle = () => vi.advanceTimersByTimeAsync(1_000);

  it("vector 21, both paths: the later message is not executed — slow() runs once", async () => {
    const { core } = sendDuplicates();
    await settle();
    expect(core.invocations).toBe(1);
  });

  it("vector 21, both paths: no return or throw answers the later message — at most one envelope carries the id", async () => {
    const { transport } = sendDuplicates();
    await settle();
    expect(transport.repliesTo("dup-1").length).toBeLessThanOrEqual(1);
  });

  it("vector 21, path (a): exactly one return, the original's, is sent on the wire", async () => {
    const { transport } = sendDuplicates();
    await settle();
    expect(transport.sentMessages).toEqual([{ type: "return", id: "dup-1", value: "first-done" }]);
  });

  it("vector 21, path (a): a warning names the duplicate id", async () => {
    const { logger } = sendDuplicates();
    await settle();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("dup-1"));
  });

  it("path (a): the original entry is left to its natural settlement", async () => {
    const { transport } = sendDuplicates();
    // Nothing settles it while slow() is still running ...
    await vi.advanceTimersByTimeAsync(99);
    expect(transport.sentMessages).toEqual([]);
    // ... and it then completes with its own result, never with a throw.
    await settle();
    expect(transport.repliesTo("dup-1")[0]).toEqual({ type: "return", id: "dup-1", value: "first-done" });
    expect(transport.sentMessages.filter((m) => m.type === "throw")).toEqual([]);
  });

  it("the channel is not torn down: this is not the TerminalFailure path (b)", async () => {
    const { transport } = sendDuplicates();
    await settle();
    expect(transport.disposeCalls).toBe(0);
    transport.emitInbound({ type: "cmd", name: "slow", id: "later", args: [] });
    await settle();
    expect(transport.repliesTo("later")).toEqual([{ type: "return", id: "later", value: "first-done" }]);
  });

  // The rule covers an id-bearing `set` as well as a `cmd` (the vector's
  // summary row, and the id-constraints bullet of the spec).
  it("vector 21: an id-bearing set that reuses a pending id is not executed", async () => {
    const core = new SlowProducer();
    const { transport } = activeShell(core);
    transport.emitInbound({ type: "cmd", name: "slow", id: "dup-1", args: [] });
    transport.emitInbound({ type: "set", name: "x", value: 1, id: "dup-1" });
    await settle();
    expect(core.assigned).toEqual([]);
  });

  // An acknowledgement here would carry the id of the pending slow(), and a
  // consumer would take it as that call's reply.
  it("vector 21: an id-bearing set that reuses a pending id is not answered", async () => {
    const core = new SlowProducer();
    const { transport } = activeShell(core);
    transport.emitInbound({ type: "cmd", name: "slow", id: "dup-1", args: [] });
    transport.emitInbound({ type: "set", name: "x", value: 1, id: "dup-1" });
    // While slow() is pending, an envelope with its id would settle it.
    await vi.advanceTimersByTimeAsync(99);
    expect(transport.repliesTo("dup-1")).toEqual([]);
    await settle();
    expect(transport.repliesTo("dup-1")).toEqual([{ type: "return", id: "dup-1", value: "first-done" }]);
  });

  it("only the pending window is protected: an id reused after its reply is an ordinary new call", async () => {
    const core = new SlowProducer();
    const { transport } = activeShell(core);
    transport.emitInbound({ type: "cmd", name: "slow", id: "reused", args: [] });
    await settle();
    transport.emitInbound({ type: "cmd", name: "slow", id: "reused", args: [] });
    await settle();
    expect(core.invocations).toBe(2);
    expect(transport.repliesTo("reused")).toEqual([
      { type: "return", id: "reused", value: "first-done" },
      { type: "return", id: "reused", value: "first-done" },
    ]);
  });
});

// ---------------------------------------------------------------------------

describe("vector 22: empty-string id rejection (producer side)", () => {
  class Producer extends EventTarget {
    static wcBindable = {
      protocol: "wc-bindable" as const,
      version: 1 as const,
      properties: [],
      inputs: [{ name: "x" }],
      commands: [{ name: "doThing" }],
    };
    assigned: unknown[] = [];
    doThingReads = 0;
    doThingCalls = 0;
    set x(v: unknown) { this.assigned.push(v); }
    // An accessor, so that even looking the method up is visible.
    get doThing(): () => string {
      this.doThingReads++;
      return () => { this.doThingCalls++; return "done"; };
    }
  }

  function expectUntouched(core: Producer) {
    expect(core.doThingCalls).toBe(0);
    expect(core.doThingReads).toBe(0);
    expect(core.assigned).toEqual([]);
  }

  it("logs and drops each message, sends no reply, leaves the Core alone and keeps the transport open", () => {
    const core = new Producer();
    const { transport, logger } = activeShell(core);

    transport.emitInbound({ type: "cmd", name: "doThing", id: "", args: [] });
    transport.emitInbound({ type: "set", name: "x", value: 1, id: "" });
    transport.emitInbound({ type: "cmd", name: "doThing", id: 42, args: [] }); // non-string

    // Log + drop: one diagnostic per message, and no envelope at all — in
    // particular no `throw`.
    expect(logger.warn).toHaveBeenCalledTimes(3);
    expect(transport.sentMessages).toEqual([]);
    expectUntouched(core);

    // The transport stays open: nothing disposed it, and well-formed traffic
    // that follows is served.
    expect(transport.disposeCalls).toBe(0);
    transport.emitInbound({ type: "cmd", name: "doThing", id: "ok-1", args: [] });
    transport.emitInbound({ type: "set", name: "x", value: 2, id: "ok-2" });
    expect(transport.sentMessages).toEqual([
      { type: "return", id: "ok-1", value: "done" },
      { type: "return", id: "ok-2" },
    ]);
    expect(core.assigned).toEqual([2]);
  });

  it.each([
    ["cmd, id null", { type: "cmd", name: "doThing", id: null, args: [] }],
    ["cmd, id 0", { type: "cmd", name: "doThing", id: 0, args: [] }],
    ["cmd, id false", { type: "cmd", name: "doThing", id: false, args: [] }],
    ["cmd, id an object", { type: "cmd", name: "doThing", id: { toString: () => "x" }, args: [] }],
    ["cmd, no id key", { type: "cmd", name: "doThing", args: [] }],
    ["set, id a number", { type: "set", name: "x", value: 1, id: 42 }],
    ["set, id null", { type: "set", name: "x", value: 1, id: null }],
    ["set, id 0", { type: "set", name: "x", value: 1, id: 0 }],
    ["set, id false", { type: "set", name: "x", value: 1, id: false }],
    ["set, id an array", { type: "set", name: "x", value: 1, id: ["a"] }],
  ])("an id that is not a non-empty string is malformed too (%s)", (_label, message) => {
    const core = new Producer();
    const { transport, logger } = activeShell(core);

    transport.emitInbound(message);

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(transport.sentMessages).toEqual([]);
    expectUntouched(core);
    expect(transport.disposeCalls).toBe(0);
  });

  it("the same frames through the reference WebSocket server transport: dropped with a log, no reply, socket still served", () => {
    const core = new Producer();
    const { ws, logger, frame, wire } = wireShell(core);
    frame({ type: "sync" }); // Active state
    expect(wire().map((m) => m.type)).toEqual(["sync"]);
    const afterSync = () => wire().slice(1);

    frame({ type: "cmd", name: "doThing", id: "", args: [] });
    frame({ type: "set", name: "x", value: 1, id: "" });
    frame({ type: "cmd", name: "doThing", id: 42, args: [] });

    // The transport's frame validation and the shell share one logger here;
    // whichever layer drops a frame logs it.
    expect(logger.warn).toHaveBeenCalledTimes(3);
    expect(afterSync()).toEqual([]);
    expectUntouched(core);

    expect(ws.listenerCount("message")).toBe(1);
    frame({ type: "cmd", name: "doThing", id: "ok-1", args: [] });
    expect(afterSync()).toEqual([{ type: "return", id: "ok-1", value: "done" }]);
  });
});

// ---------------------------------------------------------------------------

describe("vector 26: transport at-most-once delivery (reference WebSocket adapters)", () => {
  /*
   * The vector has two satisfaction modes. The reference adapters use Mode B,
   * at-most-once by construction: their medium is a WebSocket, which delivers
   * each accepted frame exactly once, and the adapters are a pass-through —
   * one socket frame per accepted `send()`, one handler call per socket frame,
   * and no retry, replay or de-duplication layer. They put no sequence number
   * on the wire, so they could not tell a duplicated frame from an envelope
   * the peer sent twice; Mode A's duplicate injection therefore does not
   * apply. These tests are the runtime form of Mode B's inspection: the mock
   * socket behaves as a WebSocket does (it never duplicates), and each test
   * checks that no path of the adapter writes or delivers a frame twice.
   */
  const clientMessages: ClientMessage[] = [
    { type: "sync" },
    { type: "set", name: "count", value: 1 },
    { type: "set", name: "count", value: 1 }, // sent twice on purpose: two sends
    { type: "cmd", name: "f", id: "c-1", args: [{ k: 1 }, null] },
  ];
  const serverMessages: ServerMessage[] = [
    // What the adapter carries, not what a producer must send: the baseline is left out.
    { type: "sync", values: { value: 1 } } as unknown as ServerMessage,
    { type: "update", name: "value", value: 2 },
    { type: "update", name: "value", value: 2 }, // sent twice on purpose: two sends
    { type: "return", id: "c-1", value: "done" },
  ];
  const frames = (messages: unknown[]) => messages.map((m) => JSON.stringify(m));

  /** An EventEmitter-style socket (the `ws` library's `on`), with no DOM listener API. */
  function emitterSocket() {
    const listeners: Array<(data: unknown) => void> = [];
    return {
      send: (_data: string) => {},
      on: (type: "message" | "close" | "error", listener: (data: unknown) => void) => {
        if (type === "message") listeners.push(listener);
      },
      frame: (data: string) => { for (const listener of [...listeners]) listener(data); },
      listenerCount: () => listeners.length,
    };
  }

  /**
   * A socket that offers both listener APIs, as the `ws` library does. One
   * inbound frame reaches the listeners of both.
   */
  function dualApiSocket() {
    const eventListeners: Array<(event: { data: unknown }) => void> = [];
    const emitterListeners: Array<(data: unknown) => void> = [];
    return {
      send: (_data: string) => {},
      addEventListener: (type: string, listener: (event: { data: unknown }) => void) => {
        if (type === "message") eventListeners.push(listener);
      },
      on: (type: string, listener: (data: unknown) => void) => {
        if (type === "message") emitterListeners.push(listener);
      },
      frame: (data: string) => {
        for (const listener of [...eventListeners]) listener({ data });
        for (const listener of [...emitterListeners]) listener(data);
      },
    };
  }

  afterEach(() => { vi.useRealTimers(); });

  it("client send path: one socket frame per accepted send(), the envelope and nothing else, never replayed", () => {
    vi.useFakeTimers();
    const ws = new MockBrowserWebSocket(WebSocket.OPEN);
    const transport = new WebSocketClientTransport(ws as unknown as WebSocket, { logger: silentLogger() });

    for (const message of clientMessages) transport.send(message);

    // Frame N is exactly envelope N: no framing or de-duplication token added.
    expect(ws.sent).toEqual(frames(clientMessages));
    // No retry is scheduled, and neither time nor a socket event replays one.
    expect(vi.getTimerCount()).toBe(0);
    ws.emit("open");
    vi.advanceTimersByTime(60_000);
    expect(ws.sent).toEqual(frames(clientMessages));
  });

  it("client send path: frames buffered before the socket opens are flushed once", () => {
    vi.useFakeTimers();
    const ws = new MockBrowserWebSocket(WebSocket.CONNECTING);
    const transport = new WebSocketClientTransport(ws as unknown as WebSocket, { logger: silentLogger() });

    for (const message of clientMessages) transport.send(message);
    expect(ws.sent).toEqual([]);

    ws.readyState = WebSocket.OPEN;
    ws.emit("open");
    expect(ws.sent).toEqual(frames(clientMessages));

    ws.emit("open"); // a second open event must not flush again
    vi.advanceTimersByTime(60_000);
    expect(ws.sent).toEqual(frames(clientMessages));
    expect(vi.getTimerCount()).toBe(0);
  });

  it("client send path: a send() that was not accepted is never delivered later", () => {
    vi.useFakeTimers();
    // Refused by the socket: send() throws, so the message was not accepted.
    class RefusingOnce extends MockBrowserWebSocket {
      refuse = true;
      override send(data: string): void {
        if (this.refuse) { this.refuse = false; throw new Error("socket refused the frame"); }
        super.send(data);
      }
    }
    const refusing = new RefusingOnce(WebSocket.OPEN);
    const transport = new WebSocketClientTransport(refusing as unknown as WebSocket, { logger: silentLogger() });
    expect(() => transport.send({ type: "set", name: "count", value: 1 })).toThrow("socket refused the frame");
    transport.send({ type: "set", name: "count", value: 2 });
    vi.advanceTimersByTime(60_000);
    expect(refusing.sent).toEqual(frames([{ type: "set", name: "count", value: 2 }]));

    // Buffered, then the connection failed before it opened: the buffer is
    // discarded and a later open event does not resurrect it.
    const failing = new MockBrowserWebSocket(WebSocket.CONNECTING);
    const buffered = new WebSocketClientTransport(failing as unknown as WebSocket, { logger: silentLogger() });
    buffered.send({ type: "set", name: "count", value: 3 });
    failing.emit("close");
    failing.emit("open");
    vi.advanceTimersByTime(60_000);
    expect(failing.sent).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("client onMessage path: one handler call per socket frame, also after the handler is replaced", () => {
    const ws = new MockBrowserWebSocket(WebSocket.OPEN);
    const transport = new WebSocketClientTransport(ws as unknown as WebSocket, { logger: silentLogger() });
    const first = vi.fn();
    const second = vi.fn();

    transport.onMessage(first);
    for (const data of frames(serverMessages)) ws.emit("message", { data });
    expect(first.mock.calls.map(([message]) => message)).toEqual(serverMessages);

    transport.onMessage(second);
    expect(ws.listenerCount("message")).toBe(1);
    ws.emit("message", { data: JSON.stringify(serverMessages[1]) });
    expect(first).toHaveBeenCalledTimes(serverMessages.length);
    expect(second.mock.calls).toEqual([[serverMessages[1]]]);
  });

  it("server send path: one socket frame per accepted send(), the envelope and nothing else, never replayed", () => {
    vi.useFakeTimers();
    const ws = new MockBrowserWebSocket(WebSocket.OPEN);
    const transport = new WebSocketServerTransport(ws as unknown as WebSocketLike, { logger: silentLogger() });

    for (const message of serverMessages) transport.send(message);

    expect(ws.sent).toEqual(frames(serverMessages));
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(ws.sent).toEqual(frames(serverMessages));

    // Refused by the socket: not accepted, and not retried.
    const refused: string[] = [];
    let refuse = true;
    const refusing = new WebSocketServerTransport({
      send: (data: string) => {
        if (refuse) { refuse = false; throw new Error("socket refused the frame"); }
        refused.push(data);
      },
    }, { logger: silentLogger() });
    expect(() => refusing.send({ type: "update", name: "value", value: 1 })).toThrow("socket refused the frame");
    refusing.send({ type: "update", name: "value", value: 2 });
    vi.advanceTimersByTime(60_000);
    expect(refused).toEqual(frames([{ type: "update", name: "value", value: 2 }]));
  });

  it("server onMessage path: one handler call per socket frame on a DOM-style socket, also after the handler is replaced", () => {
    const ws = new MockBrowserWebSocket(WebSocket.OPEN);
    const transport = new WebSocketServerTransport(ws as unknown as WebSocketLike, { logger: silentLogger() });
    const first = vi.fn();
    const second = vi.fn();

    transport.onMessage(first);
    for (const data of frames(clientMessages)) ws.emit("message", { data });
    expect(first.mock.calls.map(([message]) => message)).toEqual(clientMessages);

    transport.onMessage(second);
    expect(ws.listenerCount("message")).toBe(1);
    ws.emit("message", { data: JSON.stringify(clientMessages[1]) });
    expect(first).toHaveBeenCalledTimes(clientMessages.length);
    expect(second.mock.calls).toEqual([[clientMessages[1]]]);
  });

  it("server onMessage path: one handler call per socket frame on an EventEmitter-style socket, also after the handler is replaced", () => {
    const ws = emitterSocket();
    const transport = new WebSocketServerTransport(ws, { logger: silentLogger() });
    const first = vi.fn();
    const second = vi.fn();

    transport.onMessage(first);
    for (const data of frames(clientMessages)) ws.frame(data);
    expect(first.mock.calls.map(([message]) => message)).toEqual(clientMessages);

    transport.onMessage(second);
    expect(ws.listenerCount()).toBe(1);
    ws.frame(JSON.stringify(clientMessages[1]));
    expect(first).toHaveBeenCalledTimes(clientMessages.length);
    expect(second.mock.calls).toEqual([[clientMessages[1]]]);
  });

  it("server onMessage path: a socket that offers both listener APIs is subscribed through one of them only", () => {
    const ws = dualApiSocket();
    const transport = new WebSocketServerTransport(ws as unknown as WebSocketLike, { logger: silentLogger() });
    const handler = vi.fn();

    transport.onMessage(handler);
    for (const data of frames(clientMessages)) ws.frame(data);

    expect(handler.mock.calls.map(([message]) => message)).toEqual(clientMessages);
  });

  it("both adapters wired together: each accepted send() reaches the peer's onMessage exactly once, in order and unchanged", () => {
    const { clientTransport, serverTransport, deliverUp, deliverDown } = socketPair({ auto: false });
    const atServer = vi.fn();
    const atClient = vi.fn();
    serverTransport.onMessage(atServer);
    clientTransport.onMessage(atClient);

    for (const message of clientMessages) clientTransport.send(message);
    for (const message of serverMessages) serverTransport.send(message);
    deliverUp();
    deliverDown();

    // Two identical envelopes are two accepted sends, so two deliveries: the
    // adapters neither duplicate nor coalesce.
    expect(atServer.mock.calls.map(([message]) => message)).toEqual(clientMessages);
    expect(atClient.mock.calls.map(([message]) => message)).toEqual(serverMessages);
  });
});

// ---------------------------------------------------------------------------

describe("AP1: inputs are applied through the property, never the hinted attribute", () => {
  /*
   * The applier is the producer-side shell: "apply v" is an inbound `set` for
   * the input, with or without an `id`.
   */
  const declaration = {
    protocol: "wc-bindable" as const,
    version: 1 as const,
    properties: [],
    inputs: [{ name: "open", attribute: "open" }],
  };

  // (a) A target that does not reflect the property to the attribute.
  class Plain extends HTMLElement {
    static wcBindable = declaration;
    received: unknown[] = [];
    set open(v: unknown) { this.received.push(v); }
    get open(): unknown { return this.received.at(-1); }
  }

  // (b) A target that reflects in its own encoding: "on" / "off".
  class OnOff extends HTMLElement {
    static wcBindable = declaration;
    #open = false;
    set open(v: unknown) {
      this.#open = Boolean(v);
      this.setAttribute("open", this.#open ? "on" : "off");
    }
    get open(): boolean { return this.#open; }
  }

  customElements.define("ap1-plain", Plain);
  customElements.define("ap1-on-off", OnOff);

  const steps: unknown[] = [false, true, { a: 1 }, null];

  /** Every write, rewrite or removal of an attribute of `element`, from now on. */
  function attributeMutations(element: Element): () => MutationRecord[] {
    const records: MutationRecord[] = [];
    const observer = new MutationObserver((batch) => { records.push(...batch); });
    observer.observe(element, { attributes: true, attributeOldValue: true });
    return () => { records.push(...observer.takeRecords()); return records; };
  }

  describe.each([
    ["set", false],
    ["set with an id", true],
  ])("applied by an inbound %s", (_label, acknowledged) => {
    function apply(transport: RecordingTransport, value: unknown, step: number) {
      transport.emitInbound(
        acknowledged
          ? { type: "set", name: "open", value, id: `step-${step}` }
          : { type: "set", name: "open", value },
      );
    }
    /** Each step was applied and none was refused. */
    function expectApplied(transport: RecordingTransport) {
      expect(transport.sentMessages).toEqual(
        acknowledged ? steps.map((_value, step) => ({ type: "return", id: `step-${step}` })) : [],
      );
    }

    it("(a) a target that does not reflect: the attribute never appears and the setter receives each value", () => {
      const target = new Plain();
      const { transport } = recordingShell(target);
      const mutations = attributeMutations(target);

      steps.forEach((value, step) => {
        apply(transport, value, step);
        expect(target.hasAttribute("open")).toBe(false);
      });

      expect(target.received).toEqual(steps);
      expect(mutations()).toEqual([]);
      expectApplied(transport);
    });

    it("(a′) an authored attribute is neither rewritten nor removed", () => {
      const host = document.createElement("div");
      host.innerHTML = '<ap1-plain open="authored"></ap1-plain>';
      const target = host.firstElementChild as Plain;
      expect(target).toBeInstanceOf(Plain);
      const { transport } = recordingShell(target);
      const mutations = attributeMutations(target);

      steps.forEach((value, step) => {
        apply(transport, value, step);
        expect(target.getAttribute("open")).toBe("authored");
      });

      expect(target.received).toEqual(steps);
      expect(mutations()).toEqual([]);
      expectApplied(transport);
    });

    it("(b) a target that reflects: the attribute only ever holds the target's own encoding", () => {
      const target = new OnOff();
      const { transport } = recordingShell(target);
      const setAttribute = vi.spyOn(target, "setAttribute");
      const mutations = attributeMutations(target);

      steps.forEach((value, step) => {
        apply(transport, value, step);
        const attribute = target.getAttribute("open");
        expect(["on", "off"]).toContain(attribute);
        expect(attribute).toBe(value ? "on" : "off");
      });

      // The only attribute writes are the target's own, one per assignment:
      // the applier added none before, between or after them.
      expect(setAttribute.mock.calls).toEqual([["open", "off"], ["open", "on"], ["open", "on"], ["open", "off"]]);
      expect(mutations().map((record) => [record.attributeName, record.oldValue])).toEqual([
        ["open", null],
        ["open", "off"],
        ["open", "on"],
        ["open", "on"],
      ]);
      expectApplied(transport);
    });
  });

  /*
   * Sub-case (c) — apply to an element that has not been upgraded, then let it
   * upgrade — needs a real custom element upgrade, which happy-dom does not
   * implement, and it cannot be mapped onto this applier as written: the shell
   * reads `core.constructor.wcBindable` when it is constructed, and an element
   * that has not been upgraded has none. What can be observed here is that the
   * shell refuses such a target and writes nothing to it.
   */
  it("sub-case (c), before the upgrade: a shell cannot be attached to an element that is not upgraded, and writes no attribute to it", () => {
    const target = document.createElement("ap1-not-defined");
    const transport = new RecordingTransport();
    const mutations = attributeMutations(target);

    expect(() => new RemoteShellProxy(target, transport, { logger: silentLogger() })).toThrow(/wcBindable/);
    // No shell is listening, so nothing is applied before the upgrade.
    transport.emitInbound({ type: "set", name: "open", value: "x" });

    expect(target.hasAttribute("open")).toBe(false);
    expect(mutations()).toEqual([]);
    expect(Object.hasOwn(target, "open")).toBe(false);
    expect(transport.sentMessages).toEqual([]);
  });
});

// ---------------------------------------------------------------------------

describe("the shell is never handed undefined for an input", () => {
  /*
   * `RemoteShellProxy` is a relaying applier (SPEC-extensions.md § Applier
   * profile): it applies the value an inbound `set` carries, unchanged. The
   * one value it cannot be handed is `undefined`. A `set` whose `value` is
   * absent (what JSON makes of it) or `undefined` (a transport that does not
   * serialize) is malformed, and the setter does not run. Consumers older
   * than 0.10 sent that for `set(name, undefined)`; a current consumer-side
   * proxy rejects the call at the call site (vector 40).
   */
  const declaration = {
    protocol: "wc-bindable" as const,
    version: 1 as const,
    properties: [],
    inputs: [{ name: "v" }],
  };
  class Rec extends EventTarget {
    static wcBindable = declaration;
    calls: unknown[] = [];
    set v(x: unknown) { this.calls.push(x); }
  }
  class RecElement extends HTMLElement {
    static wcBindable = declaration;
    calls: unknown[] = [];
    set v(x: unknown) { this.calls.push(x); }
  }
  customElements.define("shell-rec", RecElement);
  const protocolError = { type: "throw", id: "a", error: expect.objectContaining({ code: "WC_BINDABLE_PROTOCOL_ERROR" }) };

  describe.each([
    ["an EventTarget", () => new Rec()],
    ["an HTMLElement", () => new RecElement()],
  ])("target: %s", (_label, create) => {
    it.each([
      ["value: undefined", { type: "set", name: "v", value: undefined }, []],
      ["no value key", { type: "set", name: "v" }, []],
      ["value: undefined, with an id", { type: "set", name: "v", value: undefined, id: "a" }, [protocolError]],
      ["no value key, with an id", { type: "set", name: "v", id: "a" }, [protocolError]],
    ])("a set without a value (%s) does not reach the setter", (_form, message, replies) => {
      const target = create();
      const { transport, logger } = recordingShell(target);

      transport.emitInbound(message);

      expect(target.calls).toEqual([]);
      expect(transport.sentMessages).toEqual(replies);
      // An id-bearing one is answered; any other is logged, since nothing else reports it.
      expect(logger.warn).toHaveBeenCalledTimes(replies.length === 0 ? 1 : 0);
    });

    it("a set without a value in a text frame does not reach the setter either", () => {
      const target = create();
      const { frame, wire } = wireShell(target);

      frame({ type: "set", name: "v" });
      frame({ type: "set", name: "v", id: "a" });

      expect(target.calls).toEqual([]);
      expect(wire()).toEqual([protocolError]);
    });

    it("applies every value it is handed, unchanged and in order: no substitute, and none skipped", () => {
      const target = create();
      const { transport } = recordingShell(target);
      const handed = ["a", null, "", false, 0, "undefined", "a", "a"];

      for (const value of handed) transport.emitInbound({ type: "set", name: "v", value });

      expect(target.calls).toStrictEqual(handed);
    });
  });
});

// ---------------------------------------------------------------------------

describe("AP3: commands — arguments pass through unchanged; completion is propagated", () => {
  /*
   * The applier is the producer-side shell behind the reference WebSocket
   * server transport: "invoke f with a, b" is a `cmd` text frame, the
   * arguments are the values reconstructed from `cmd.args`, and the completion
   * is the `return` / `throw` envelope written to the socket.
   */
  class Cmd extends EventTarget {
    static wcBindable = {
      protocol: "wc-bindable" as const,
      version: 1 as const,
      properties: [],
      commands: [{ name: "f" }, { name: "g", async: true }],
    };
    last: { self: unknown; args: unknown[] } | undefined;
    result: (() => unknown) | undefined;
    f(_a?: unknown, _b?: unknown): unknown {
      // `arguments`, as in the vector: what was passed, whatever f declares.
      this.last = { self: this, args: [...arguments] };
      return this.result?.();
    }
    g(): unknown { return "plain"; } // declared async, returns a plain value
  }

  describe("arguments", () => {
    /*
     * The vector's fourth row — `passed, undefined`, with `args[0] === passed`
     * — does not apply across Extension 2: object identity does not survive
     * the wire and `cmd.args` cannot carry `undefined` (vectors 40 and 42).
     * Its wire counterpart is used instead: an object and a `null`, which must
     * arrive as an equal object and as `null`.
     */
    it.each([
      ["no arguments", []],
      ["one argument (the method declares two parameters)", [1]],
      ["three arguments", [1, 2, 3]],
      ["an object and null", [{ k: 1 }, null]],
      ["one of each JSON type", ["1", 1, true, null, [1, [2]], { a: { b: [] } }]],
    ])("invoked with %s, the method receives those arguments — same count, order and values — and this is the target", (_label, args) => {
      const target = new Cmd();
      expect(target.f.length).toBe(2);
      const { frame } = wireShell(target);

      frame({ type: "cmd", name: "f", id: "call", args });

      expect(target.last!.args.length).toBe(args.length);
      expect(target.last!.args).toStrictEqual(args);
      expect(target.last!.self).toBe(target);
    });
  });

  describe("completion", () => {
    const thrown = { name: "TypeError", message: "thrown by f" };
    const rejected = { name: "RangeError", message: "rejected by f" };

    it.each([
      ["a function that throws", () => { throw new TypeError(thrown.message); }, { type: "throw", id: "call", error: expect.objectContaining(thrown) }],
      ["a function that returns a rejected Promise", () => Promise.reject(new RangeError(rejected.message)), { type: "throw", id: "call", error: expect.objectContaining(rejected) }],
      ["a function that returns a non-Promise thenable resolving to 7", () => ({ then: (resolve: (value: unknown) => void) => { resolve(7); } }), { type: "return", id: "call", value: 7 }],
      ['a function that returns "v"', () => "v", { type: "return", id: "call", value: "v" }],
    ])("with target.result set to %s, the shell sends exactly one envelope carrying that completion", async (_label, result, envelope) => {
      const target = new Cmd();
      target.result = result;
      const { frame, wire } = wireShell(target);

      frame({ type: "cmd", name: "f", id: "call", args: [] });
      await flush();

      expect(wire()).toEqual([envelope]);
    });

    it('invoking g, declared async but returning a plain value, yields "plain"', async () => {
      const { frame, wire } = wireShell(new Cmd());

      frame({ type: "cmd", name: "g", id: "call", args: [] });
      await flush();

      expect(wire()).toEqual([{ type: "return", id: "call", value: "plain" }]);
    });

    it("end to end: invoke() rejects for the throw and the rejection, resolves with 7 for the thenable, with \"v\", and with \"plain\" for g", async () => {
      const target = new Cmd();
      const { clientTransport, serverTransport, logger } = socketPair();
      new RemoteShellProxy(target, serverTransport, { logger });
      const proxy = createRemoteCoreProxy(Cmd.wcBindable, clientTransport, { logger });

      target.result = () => { throw new TypeError(thrown.message); };
      await expect(proxy.invoke("f")).rejects.toMatchObject(thrown);

      target.result = () => Promise.reject(new RangeError(rejected.message));
      await expect(proxy.invoke("f")).rejects.toMatchObject(rejected);

      target.result = () => ({ then: (resolve: (value: unknown) => void) => { resolve(7); } });
      await expect(proxy.invoke("f")).resolves.toBe(7);

      target.result = () => "v";
      await expect(proxy.invoke("f", 1, 2, 3)).resolves.toBe("v");
      expect(target.last!.args).toStrictEqual([1, 2, 3]);
      expect(target.last!.self).toBe(target);

      await expect(proxy.invoke("g")).resolves.toBe("plain");
      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.error).not.toHaveBeenCalled();
    });
  });
});

// ---------------------------------------------------------------------------

describe("vector 49: the producer-side shell's lifecycle — Active, BuildingSyncSnapshot, Disposed", () => {
  /*
   * SPEC-extensions.md § Producer-side shell lifecycle. The Core below has a
   * getter with a side effect, which is how an `update` comes to be produced
   * while a snapshot is being built: reading `total` recomputes `count` and
   * announces it.
   */
  class Ledger extends EventTarget {
    static wcBindable = {
      protocol: "wc-bindable" as const,
      version: 1 as const,
      properties: [
        { name: "total", event: "ledger:total" },
        { name: "count", event: "ledger:count" },
      ],
      inputs: [{ name: "rate" }],
      commands: [{ name: "bump" }, { name: "slow", async: true }],
    };
    count = 0;
    reads = 0;
    /** Every value the `rate` setter received. */
    applied: unknown[] = [];
    get rate(): unknown { return this.applied.at(-1) ?? 1; }
    set rate(value: unknown) { this.applied.push(value); }
    /** Runs during every read of `total`. */
    onRead: (() => void) | null = null;
    get total(): number {
      this.reads++;
      this.count++;
      this.dispatchEvent(new CustomEvent("ledger:count", { detail: this.count }));
      this.onRead?.();
      return 100;
    }
    bump(): number {
      this.count += 10;
      this.dispatchEvent(new CustomEvent("ledger:count", { detail: this.count }));
      return this.count;
    }
    release: ((value: unknown) => void) | null = null;
    slow(): Promise<unknown> {
      return new Promise((resolve) => { this.release = resolve; });
    }
  }
  const types = (transport: RecordingTransport) => transport.sentMessages.map((m) => m.type);

  describe("Active", () => {
    it("vector 49: handles `set` and `cmd`, and forwards changes, before any `sync` request — there is no PreSync on this side", () => {
      const core = new Ledger();
      const { transport } = recordingShell(core);

      transport.emitInbound({ type: "set", name: "rate", value: 2 });
      transport.emitInbound({ type: "cmd", name: "bump", id: "c1", args: [] });

      expect(core.applied).toEqual([2]);
      expect(transport.sentMessages).toEqual([
        { type: "update", name: "count", value: 10 },
        { type: "return", id: "c1", value: 10 },
      ]);
    });

    it("vector 49: answers every `sync` request with one `sync` response, each a fresh snapshot", () => {
      const core = new Ledger();
      const { transport } = recordingShell(core);

      transport.emitInbound({ type: "sync" });
      transport.emitInbound({ type: "sync" });

      const responses = transport.sentMessages.filter((m) => m.type === "sync") as Array<Extract<ServerMessage, { type: "sync" }>>;
      expect(responses).toHaveLength(2);
      expect(responses[0].values).toEqual({ total: 100, count: 1 });
      expect(responses[1].values).toEqual({ total: 100, count: 2 });
    });
  });

  describe("BuildingSyncSnapshot", () => {
    it("vector 49: an `update` produced while the snapshot is built is sent after the `sync` response, not before it and not lost", () => {
      const core = new Ledger();
      const { transport } = recordingShell(core);

      transport.emitInbound({ type: "sync" });

      // Reading `total` announced `count`. The response comes first; the
      // snapshot already holds the value the buffered update repeats.
      expect(types(transport)).toEqual(["sync", "update"]);
      expect((transport.sentMessages[0] as Extract<ServerMessage, { type: "sync" }>).values).toEqual({ total: 100, count: 1 });
      expect(transport.sentMessages[1]).toEqual({ type: "update", name: "count", value: 1 });
    });

    it("vector 49: updates buffered during the build keep their order", () => {
      const core = new Ledger();
      core.onRead = () => {
        core.count = 7;
        core.dispatchEvent(new CustomEvent("ledger:count", { detail: 7 }));
        core.count = 8;
        core.dispatchEvent(new CustomEvent("ledger:count", { detail: 8 }));
      };
      const { transport } = recordingShell(core);

      transport.emitInbound({ type: "sync" });

      expect(transport.sentMessages.slice(1)).toEqual([
        { type: "update", name: "count", value: 1 },
        { type: "update", name: "count", value: 7 },
        { type: "update", name: "count", value: 8 },
      ]);
    });

    it("vector 49: a `sync` request that arrives during the build is answered by the response being built", () => {
      const core = new Ledger();
      const { transport } = recordingShell(core);
      let nested = 0;
      core.onRead = () => {
        if (nested++ === 0) transport.emitInbound({ type: "sync" });
      };

      transport.emitInbound({ type: "sync" });

      expect(types(transport).filter((type) => type === "sync")).toHaveLength(1);
      expect(core.reads).toBe(1);
      // The build was not cut short: the buffered update still follows the response.
      expect(types(transport)).toEqual(["sync", "update"]);
    });

    it("vector 49: a `set` or `cmd` that arrives during the build is handled; what it changes is in the buffer or in the snapshot", () => {
      const core = new Ledger();
      const { transport } = recordingShell(core);
      let nested = 0;
      core.onRead = () => {
        if (nested++ > 0) return;
        transport.emitInbound({ type: "set", name: "rate", value: 5 });
        transport.emitInbound({ type: "cmd", name: "bump", id: "c1", args: [] });
      };

      transport.emitInbound({ type: "sync" });

      expect(core.applied).toEqual([5]);
      // The reply to the command is not an `update`: it is not held back.
      expect(types(transport)).toEqual(["return", "sync", "update", "update"]);
      expect(transport.sentMessages[0]).toEqual({ type: "return", id: "c1", value: 11 });
      expect((transport.sentMessages[1] as Extract<ServerMessage, { type: "sync" }>).values).toEqual({ total: 100, count: 11 });
      expect(transport.sentMessages.slice(2)).toEqual([
        { type: "update", name: "count", value: 1 },
        { type: "update", name: "count", value: 11 },
      ]);
    });

    it("vector 49: when the response cannot be sent, the buffered updates are not sent either", () => {
      const core = new Ledger();
      const logger = silentLogger();
      const sent: ServerMessage[] = [];
      let failSync = true;
      const transport: ServerTransport & { emit(message: unknown): void } = {
        send(message) {
          if (message.type === "sync" && failSync) throw new Error("socket is closing");
          sent.push(onWire(message));
        },
        onMessage(handler) { this.emit = handler as (message: unknown) => void; },
        emit() {},
      };
      new RemoteShellProxy(core, transport, { logger });

      transport.emit({ type: "sync" });

      // An update without the snapshot it follows would reach a consumer that
      // has no baseline for it.
      expect(sent).toEqual([]);
      expect(logger.error).toHaveBeenCalledTimes(1);

      // The shell is still Active: the next request is answered in full.
      failSync = false;
      transport.emit({ type: "sync" });
      expect(sent.map((m) => m.type)).toEqual(["sync", "update"]);
    });
  });

  describe("Disposed", () => {
    it("vector 49: after dispose() an inbound message does nothing, a change is not forwarded, and nothing is sent", () => {
      const core = new Ledger();
      const { transport, shell, logger } = recordingShell(core);
      transport.emitInbound({ type: "sync" });
      const sentBefore = transport.sentMessages.length;
      const readsBefore = core.reads;

      shell.dispose();
      transport.emitInbound({ type: "sync" });
      transport.emitInbound({ type: "set", name: "rate", value: 9 });
      transport.emitInbound({ type: "set", name: "rate", value: 9, id: "s1" });
      transport.emitInbound({ type: "cmd", name: "bump", id: "c1", args: [] });
      core.dispatchEvent(new CustomEvent("ledger:count", { detail: 99 }));

      expect(transport.sentMessages).toHaveLength(sentBefore);
      expect(core.applied).toEqual([]);
      expect(core.count).toBe(1); // `bump` did not run
      expect(core.reads).toBe(readsBefore);
      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.error).not.toHaveBeenCalled();
    });

    it("vector 49: a command still running when the shell is disposed sends no reply when it settles", async () => {
      const core = new Ledger();
      const { transport, shell } = recordingShell(core);
      transport.emitInbound({ type: "cmd", name: "slow", id: "c1", args: [] });
      expect(transport.repliesTo("c1")).toEqual([]);

      shell.dispose();
      core.release!("late result");
      await flush();

      expect(transport.repliesTo("c1")).toEqual([]);
    });

    it("vector 49: dispose() is idempotent and releases the transport once", () => {
      const { transport, shell } = recordingShell(new Ledger());

      shell.dispose();
      shell.dispose();

      expect(transport.disposeCalls).toBe(1);
    });

    it("vector 49: a transport that closes puts the shell in Disposed, also when the close is reported from inside the transport's dispose()", () => {
      const core = new Ledger();
      const sent: ServerMessage[] = [];
      let handler: ((message: ClientMessage) => void) | null = null;
      let closeHandler: (() => void) | null = null;
      let disposeCalls = 0;
      const transport: ServerTransport = {
        send(message) { sent.push(onWire(message)); },
        onMessage(h) { handler = h; },
        onClose(h) { closeHandler = h; },
        dispose() {
          disposeCalls++;
          closeHandler?.(); // a socket wrapper may report its own close here
        },
      };
      new RemoteShellProxy(core, transport, { logger: silentLogger() });

      closeHandler!();
      handler!({ type: "cmd", name: "bump", id: "c1", args: [] });
      core.dispatchEvent(new CustomEvent("ledger:count", { detail: 5 }));

      expect(sent).toEqual([]);
      expect(core.count).toBe(0);
      expect(disposeCalls).toBe(1);
    });

    it("vector 49: the table of unanswered ids does not outlive the shell — nothing of it is observable afterwards", async () => {
      const core = new Ledger();
      const { transport, shell, logger } = recordingShell(core);
      transport.emitInbound({ type: "cmd", name: "slow", id: "dup", args: [] });

      shell.dispose();
      // A reuse of the unanswered id would be logged and dropped by an Active
      // shell (vector 21). A Disposed one does not look at the message at all.
      transport.emitInbound({ type: "cmd", name: "bump", id: "dup", args: [] });
      core.release!("late");
      await flush();

      expect(logger.warn).not.toHaveBeenCalled();
      expect(transport.repliesTo("dup")).toEqual([]);
    });
  });
});

// ---------------------------------------------------------------------------

describe("vector 52: a declared property the Core does not have is in none of the snapshot's lists", () => {
  /** `present` holds a value, `unset` holds `undefined`, and there is no member named `absent`. */
  class PartialCore extends EventTarget {
    static wcBindable: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [
        { name: "present", event: "present-changed" },
        { name: "unset", event: "unset-changed" },
        { name: "absent", event: "absent-changed" },
      ],
    };
    present = 1;
    unset: unknown = undefined;
  }

  type Sync = Extract<ServerMessage, { type: "sync" }>;

  it("vector 52: `name in core` is false — the name is in neither `values` nor `undefinedProperties` nor `getterFailures`", () => {
    const core = new PartialCore();
    expect("unset" in core).toBe(true);
    expect("absent" in core).toBe(false);
    const { transport, logger } = recordingShell(core);

    transport.emitInbound({ type: "sync" });

    const sync = transport.sentMessages[0] as Sync;
    expect(sync.values).toEqual({ present: 1 });
    expect(sync.undefinedProperties).toEqual(["unset"]);
    expect(sync.getterFailures ?? []).toEqual([]);
    // Not a failure either: nothing is logged for it.
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("vector 52: a later change event for that property is forwarded as an `update`", () => {
    const core = new PartialCore();
    const { transport } = activeShell(core);

    core.dispatchEvent(new CustomEvent("absent-changed", { detail: 5 }));

    expect(transport.sentMessages).toEqual([{ type: "update", name: "absent", value: 5 }]);
  });

  it("vector 52: a consumer sees what a local bind() on the same Core sees", () => {
    const core = new PartialCore();
    const local: Array<[string, unknown]> = [];
    bind(core, (name, value) => { local.push([name, value]); });

    const { client, server } = createSyncTransportPair();
    new RemoteShellProxy(core, server, { logger: silentLogger() });
    const proxy = createRemoteCoreProxy(PartialCore.wcBindable, client, { logger: silentLogger() });
    const remote: Array<[string, unknown]> = [];
    bind(proxy, (name, value) => { remote.push([name, value]); });

    // The handshake has completed: the pair delivers synchronously.
    expect("absent" in proxy).toBe(false);
    expect(remote).toEqual([["present", 1], ["unset", undefined]]);
    expect(remote).toEqual(local);

    core.dispatchEvent(new CustomEvent("absent-changed", { detail: 5 }));
    expect("absent" in proxy).toBe(true);
    expect(remote.at(-1)).toEqual(["absent", 5]);
    expect(local.at(-1)).toEqual(["absent", 5]);
  });

  it("vector 52: a `has` trap that throws is a read failure, not an absence", () => {
    const target = new PartialCore();
    // EventTarget methods need the real instance as their receiver.
    const core = new Proxy(target, {
      has(inner, key) {
        if (key === "absent") throw new Error("has trap");
        return Reflect.has(inner, key);
      },
      get(inner, key) {
        const value = Reflect.get(inner, key) as unknown;
        const isListenerMethod = key === "addEventListener" || key === "removeEventListener";
        return isListenerMethod ? (value as (...args: unknown[]) => unknown).bind(inner) : value;
      },
    });
    const { transport, logger } = recordingShell(core);

    expect(() => transport.emitInbound({ type: "sync" })).not.toThrow();

    const sync = transport.sentMessages[0] as Sync;
    expect(sync.values).toEqual({ present: 1 });
    expect(sync.undefinedProperties).toEqual(["unset"]);
    expect(sync.getterFailures).toEqual(["absent"]);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------

describe("vector 53: nothing is lost on the way to the consumer — a transport delivers, or reports its close", () => {
  /*
   * The reference adapters satisfy the rule by having nothing to mask an
   * outage with. One transport wraps one socket: while the socket is open
   * every frame written to it is delivered, and when it is gone the adapter
   * reports the close instead of carrying on over another connection. These
   * tests check both halves, and what the rule is for: the consumer that was
   * told about the close ends up holding what the producer holds.
   */
  class Counter extends EventTarget {
    static wcBindable: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "count", event: "count-changed" }],
      inputs: [{ name: "step" }],
    };
    count = 0;
    step = 1;
    bump(): void {
      this.count += this.step;
      this.dispatchEvent(new CustomEvent("count-changed", { detail: this.count }));
    }
  }

  const TERMINAL_FAILURE = "WC_BINDABLE_TERMINAL_FAILURE";
  const countOf = (proxy: unknown): unknown => (proxy as { count: unknown }).count;
  const codeThrownBy = (action: () => void): unknown => {
    try {
      action();
    } catch (error) {
      return (error as { code?: unknown }).code;
    }
    return undefined;
  };

  /** A shell for the Core on one end of a socket pair. */
  function serve(core: Counter, options: { auto?: boolean } = {}) {
    const pair = socketPair(options);
    new RemoteShellProxy(core, pair.serverTransport, { logger: silentLogger() });
    return pair;
  }

  it("vector 53: every update handed to the transport while it is up reaches the consumer, once and in order", async () => {
    const core = new Counter();
    const pair = serve(core);
    const proxy = createRemoteCoreProxy(Counter.wcBindable, pair.clientTransport, { logger: silentLogger() });
    const seen: unknown[] = [];
    bind(proxy, (_name, value) => { seen.push(value); });
    await flush();

    for (let i = 0; i < 25; i++) core.bump();
    await flush();

    expect(seen).toEqual(Array.from({ length: 26 }, (_, n) => n));
    expect(countOf(proxy)).toBe(core.count);
    proxy.dispose();
  });

  it("vector 53: a connection that goes away with an update undelivered is reported as a close, not masked", () => {
    const core = new Counter();
    const pair = serve(core, { auto: false });
    const proxy = createRemoteCoreProxy(Counter.wcBindable, pair.clientTransport, { logger: silentLogger() });
    pair.deliverUp();
    pair.deliverDown();
    expect(countOf(proxy)).toBe(0);

    // The update is written to the producer's socket, and the connection is
    // gone before it arrives.
    core.bump();
    expect(pair.downstream().at(-1)).toEqual({ type: "update", name: "count", value: 1 });
    pair.clientWs.emit("close");

    // The consumer holds the value it last saw, and has been told that its
    // transport is gone: it is in TerminalFailure, not in a state that looks
    // up to date.
    expect(countOf(proxy)).toBe(0);
    expect(codeThrownBy(() => proxy.set("step", 2))).toBe(TERMINAL_FAILURE);
    proxy.dispose();
  });

  it("vector 53: the sync response on the next transport brings the consumer up to date with what it missed", async () => {
    const core = new Counter();
    const first = serve(core, { auto: false });
    const proxy = createRemoteCoreProxy(Counter.wcBindable, first.clientTransport, { logger: silentLogger() });
    const seen: unknown[] = [];
    bind(proxy, (_name, value) => { seen.push(value); });
    first.deliverUp();
    first.deliverDown();
    core.bump();
    first.clientWs.emit("close");
    expect(seen).toEqual([0]);

    const second = serve(core);
    proxy.reconnect(second.clientTransport);
    await flush();

    expect(countOf(proxy)).toBe(1);
    expect(seen).toEqual([0, 1]);
    // And the stream is whole again from here on.
    core.bump();
    await flush();
    expect(seen).toEqual([0, 1, 2]);
    proxy.dispose();
  });
});

// ---------------------------------------------------------------------------

describe("vector 59: an unknown field on a wire envelope is ignored, and the envelope is processed (producer side)", () => {
  class Core extends EventTarget {
    static wcBindable = {
      protocol: "wc-bindable" as const,
      version: 1 as const,
      properties: [{ name: "v", event: "v-changed" }],
      inputs: [{ name: "x" }],
      commands: [{ name: "run" }],
    };
    v = 0;
    assigned: unknown[] = [];
    runs: unknown[][] = [];
    set x(value: unknown) { this.assigned.push(value); }
    run(...args: unknown[]) { this.runs.push(args); return "done"; }
  }

  const carriesFuture = (message: unknown) => JSON.stringify(message).includes("future");

  it("vector 59: sync, set and cmd with an unknown field are served as if the field were absent, and it is not echoed (in-process transport)", () => {
    const core = new Core();
    const { transport, logger } = recordingShell(core);

    transport.emitInbound({ type: "sync", future: 1 });
    transport.emitInbound({ type: "set", name: "x", value: 1, future: 1 });
    transport.emitInbound({ type: "set", name: "x", value: 2, id: "s1", future: 1 });
    transport.emitInbound({ type: "cmd", name: "run", id: "c1", args: [7], future: 1 });

    expect(core.assigned).toEqual([1, 2]);
    expect(core.runs).toEqual([[7]]);
    expect(transport.sentMessages.map((m) => m.type)).toEqual(["sync", "return", "return"]);
    expect(transport.sentMessages[0]).toMatchObject({ type: "sync", values: { v: 0 } });
    expect(transport.sentMessages[1]).toEqual({ type: "return", id: "s1" });
    expect(transport.sentMessages[2]).toEqual({ type: "return", id: "c1", value: "done" });
    expect(transport.sentMessages.some(carriesFuture)).toBe(false);
    expect(transport.disposeCalls).toBe(0);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("vector 59: the same frames through the reference WebSocket server transport", () => {
    const core = new Core();
    const { frame, wire, logger } = wireShell(core);

    frame({ type: "sync", future: 1 });
    frame({ type: "set", name: "x", value: 1, future: 1 });
    frame({ type: "set", name: "x", value: 2, id: "s1", future: 1 });
    frame({ type: "cmd", name: "run", id: "c1", args: [7], future: 1 });

    expect(core.assigned).toEqual([1, 2]);
    expect(core.runs).toEqual([[7]]);
    expect(wire().map((m) => m.type)).toEqual(["sync", "return", "return"]);
    expect(wire().some(carriesFuture)).toBe(false);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("control: a key inside a payload is data — the setter and the command receive it intact", () => {
    const core = new Core();
    const { transport } = recordingShell(core);

    transport.emitInbound({ type: "set", name: "x", value: { future: 1, id: "not-an-id" } });
    transport.emitInbound({ type: "cmd", name: "run", id: "c2", args: [{ future: 1 }] });

    expect(core.assigned).toEqual([{ future: 1, id: "not-an-id" }]);
    expect(core.runs).toEqual([[{ future: 1 }]]);
    expect(transport.repliesTo("c2")).toEqual([{ type: "return", id: "c2", value: "done" }]);
  });
});

// ---------------------------------------------------------------------------

describe("vector 61: a later `version`, and keys this revision does not define, are accepted (producer side)", () => {
  it.each(vector61Declarations())("vector 61: %s — the shell is constructed, and the fingerprint it sends carries that declaration's `version`", (_label, declaration) => {
    class Core extends EventTarget {
      static wcBindable = declaration;
      value = "v0";
      url = "/a";
      fetch() {}
    }
    let created: ReturnType<typeof recordingShell> | undefined;

    expect(() => { created = recordingShell(new Core()); }).not.toThrow();
    created!.transport.emitInbound({ type: "sync" });

    expect(created!.transport.sentMessages).toEqual([
      expect.objectContaining({
        type: "sync",
        values: { value: "v0" },
        declarationFingerprint: expect.objectContaining({ version: declaration.version }),
      }),
    ]);
    expect(created!.logger.warn).not.toHaveBeenCalled();
    expect(created!.logger.error).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------

describe("vector 20: names on the wire (producer side)", () => {
  it("vector 20: a `set` or a `cmd` whose `name` is an inherited member is answered as undeclared, and the Core is not touched", () => {
    class Core extends EventTarget {
      static wcBindable = {
        protocol: "wc-bindable" as const,
        version: 1 as const,
        properties: [{ name: "v", event: "v-changed" }],
        inputs: [{ name: "w" }],
        commands: [{ name: "run" }],
      };
      v = 0;
      w: unknown = undefined;
      run() { return "ran"; }
    }
    const core = new Core();
    const { transport } = recordingShell(core);

    transport.emitInbound({ type: "set", name: "toString", value: 1, id: "t1" });
    transport.emitInbound({ type: "cmd", name: "hasOwnProperty", id: "t2", args: [] });

    expect(transport.repliesTo("t1")).toEqual([expect.objectContaining({ type: "throw", error: expect.objectContaining({ code: "WC_BINDABLE_UNDECLARED_INPUT" }) })]);
    expect(transport.repliesTo("t2")).toEqual([expect.objectContaining({ type: "throw", error: expect.objectContaining({ code: "WC_BINDABLE_UNDECLARED_COMMAND" }) })]);
    expect(Object.prototype.hasOwnProperty.call(core, "toString")).toBe(false);
    expect(transport.sentMessages).toHaveLength(2);
  });
});
