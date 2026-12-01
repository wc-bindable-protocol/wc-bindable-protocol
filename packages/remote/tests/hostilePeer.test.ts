import { describe, expect, it, vi } from "vitest";
import { createRemoteCoreProxy, PENDING_LIMIT_ERROR_CODE, RemoteCoreProxy } from "../src/RemoteCoreProxy.js";
import { MAX_ID_LENGTH, RemoteShellProxy, SHELL_PENDING_LIMIT_ERROR_CODE } from "../src/RemoteShellProxy.js";
import { describePeerValue, PEER_WARNING_BUDGET } from "../src/logger.js";
import { describeFingerprintDifference } from "../src/declarationFingerprint.js";
import { describeNonJsonValue } from "../src/jsonValue.js";
import type { ClientMessage, ClientTransport, ServerMessage, ServerTransport } from "../src/types.js";
import { WebSocketClientTransport } from "../src/transport/WebSocketClientTransport.js";
import { WebSocketServerTransport } from "../src/transport/WebSocketServerTransport.js";
import { baselineSync, flush, MockBrowserWebSocket } from "./_helpers.js";

// What a peer can send that is valid JSON and still not a message this side
// expects. The threat model is SPEC-extensions.md § Threat model: a hostile
// consumer against the producer-side shell, a hostile producer against the
// consumer-side proxy. Each case here was reachable before the 1.0 security
// review (#65) and is pinned so that it stays closed.
//
// The transports in these tests hand the message over as it is. That is all
// the transport contract asks for; the bundled WebSocket transports filter
// more, which is why none of this was visible through them.

type Coded = Error & { code?: unknown; cause?: unknown };

const recordingLogger = () => ({ warn: vi.fn(), error: vi.fn() });
const lines = (mock: ReturnType<typeof vi.fn>) => mock.mock.calls.map((call) => String(call[0]));

/** Valid JSON, and `String()` of it throws: `toString` is not callable. */
const unprintable = () => JSON.parse('{"toString":1,"valueOf":1}') as unknown;

// ---------------------------------------------------------------------------
// The producer-side shell
// ---------------------------------------------------------------------------

class Core extends EventTarget {
  static wcBindable = {
    protocol: "wc-bindable" as const,
    version: 1 as const,
    properties: [{ name: "value", event: "core:value" }],
    inputs: [{ name: "x" }],
    commands: [{ name: "run" }, { name: "slow" }, { name: "date" }],
  };
  value = "initial";
  applied: unknown[] = [];
  ran = 0;
  release: Array<(value: unknown) => void> = [];
  secret() { this.ran += 1000; return "not a command"; }
  set x(value: unknown) { this.applied.push(value); }
  run() { this.ran += 1; return "ok"; }
  slow() { return new Promise((resolve) => { this.release.push(resolve); }); }
  date() { return { user: { createdAt: new Date(0) } }; }
}

function shell(options: Record<string, unknown> = {}) {
  let handler: ((message: ClientMessage) => void) | null = null;
  const sent: ServerMessage[] = [];
  const transport: ServerTransport = {
    send: (message) => { sent.push(message); },
    onMessage: (next) => { handler = next; },
  };
  const logger = recordingLogger();
  const core = new Core();
  const instance = new RemoteShellProxy(core, transport, { logger, ...options });
  return {
    core,
    sent,
    logger,
    instance,
    deliver: (message: unknown) => handler!(message as ClientMessage),
    replyTo: (id: string) => sent.find((message) => "id" in message && message.id === id) as
      | { type: string; id: string; value?: unknown; error?: { code?: string; message: string } }
      | undefined,
  };
}

describe("RemoteShellProxy: a message the handler must survive", () => {
  it("answers a cmd whose `name` cannot be converted to a string, instead of throwing", () => {
    const { deliver, replyTo, core } = shell();

    expect(() => deliver({ type: "cmd", id: "a", name: unprintable(), args: [] })).not.toThrow();

    expect(replyTo("a")).toMatchObject({ type: "throw", error: { code: "WC_BINDABLE_PROTOCOL_ERROR" } });
    expect(core.ran).toBe(0);
  });

  it("answers or drops a set whose `name` cannot be converted to a string", () => {
    const { deliver, replyTo, logger, core } = shell();

    expect(() => deliver({ type: "set", id: "b", name: unprintable(), value: 1 })).not.toThrow();
    expect(() => deliver({ type: "set", name: unprintable(), value: 1 })).not.toThrow();
    expect(() => deliver({ type: "set", id: 7, name: unprintable(), value: 1 })).not.toThrow();

    expect(replyTo("b")).toMatchObject({ type: "throw", error: { code: "WC_BINDABLE_PROTOCOL_ERROR" } });
    expect(lines(logger.warn).some((line) => line.includes("`name` is not a string"))).toBe(true);
    expect(core.applied).toEqual([]);
  });

  it("drops a message of an unknown type, and an array, with a warning", () => {
    const { deliver, logger, sent } = shell();

    deliver({ type: "subscribe", name: "x" });
    deliver([{ type: "set", name: "x", value: 1 }]);
    deliver({ type: unprintable() });

    expect(lines(logger.warn)).toEqual([
      'RemoteShellProxy: ignored an inbound message of unknown type "subscribe"',
      "RemoteShellProxy: ignored an inbound message of unknown type undefined",
      "RemoteShellProxy: ignored an inbound message of unknown type an object",
    ]);
    expect(sent).toEqual([]);
  });

  it("contains an exception raised while a message is read", () => {
    const { deliver, logger, core } = shell();
    const live = { type: "set", value: 1 } as Record<string, unknown>;
    Object.defineProperty(live, "name", { get() { throw new Error("trap"); }, enumerable: true });

    expect(() => deliver(live)).not.toThrow();

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(core.applied).toEqual([]);
    // The shell still works.
    deliver({ type: "cmd", id: "after", name: "run", args: [] });
    expect(core.ran).toBe(1);
  });

  it("reads each field once: a name that changes between two reads cannot reach an undeclared method", () => {
    const { deliver, replyTo, core } = shell();
    let reads = 0;
    const live = { type: "cmd", id: "c", args: [] } as Record<string, unknown>;
    Object.defineProperty(live, "name", { get() { reads += 1; return reads === 1 ? "run" : "secret"; }, enumerable: true });

    deliver(live);

    expect(reads).toBe(1);
    expect(core.ran).toBe(1);
    expect(replyTo("c")).toMatchObject({ type: "return", value: "ok" });
  });

  it("hands the Core a copy of what it validated", () => {
    const { deliver, core } = shell();
    const value = { list: [1, 2] };

    deliver({ type: "set", name: "x", value });

    expect(core.applied).toEqual([{ list: [1, 2] }]);
    expect(core.applied[0]).not.toBe(value);
  });
});

describe("RemoteShellProxy: a `name` or an `id` with an unpaired surrogate is malformed", () => {
  it("drops a cmd whose `id` has one, without running or answering it", () => {
    const { deliver, sent, logger, core } = shell();

    deliver({ type: "cmd", id: "a\uD800", name: "run", args: [] });

    expect(core.ran).toBe(0);
    expect(sent).toEqual([]);
    expect(lines(logger.warn).some((line) => line.includes("malformed id"))).toBe(true);
  });

  it("answers a cmd or an id-bearing set whose `name` has one with WC_BINDABLE_PROTOCOL_ERROR, and drops a fire-and-forget set", () => {
    const { deliver, replyTo, logger, core } = shell();

    deliver({ type: "cmd", id: "c", name: "run\uD800", args: [] });
    deliver({ type: "set", id: "s", name: "x\uDC00", value: 1 });
    deliver({ type: "set", name: "x\uDC00", value: 2 });

    expect(replyTo("c")).toMatchObject({ type: "throw", error: { code: "WC_BINDABLE_PROTOCOL_ERROR" } });
    expect(replyTo("s")).toMatchObject({ type: "throw", error: { code: "WC_BINDABLE_PROTOCOL_ERROR" } });
    expect(lines(logger.warn).some((line) => line.includes("unpaired surrogate"))).toBe(true);
    expect(core.ran).toBe(0);
    expect(core.applied).toEqual([]);
  });

  it("accepts a name and an id that hold a surrogate pair", () => {
    const { deliver, replyTo, core } = shell();

    deliver({ type: "cmd", id: "\u{1F600}", name: "run", args: [] });

    expect(core.ran).toBe(1);
    expect(replyTo("\u{1F600}")).toMatchObject({ type: "return", value: "ok" });
  });
});

describe("RemoteShellProxy: the order of producer-side checks (SPEC-extensions.md § Order of producer-side checks)", () => {
  it("sends no reply to a message whose `id` is pending, whatever else is wrong with it", () => {
    const { deliver, sent } = shell();
    deliver({ type: "cmd", id: "p", name: "slow", args: [] });

    deliver({ type: "cmd", id: "p", name: "undeclared", args: "not an array" });
    deliver({ type: "set", id: "p", name: "__proto__" });

    expect(sent.filter((message) => "id" in message && message.id === "p")).toEqual([]);
  });

  it("reports the name before the rest of the shape", () => {
    const { deliver, replyTo } = shell();

    deliver({ type: "cmd", id: "b", name: "undeclared", args: 5 });
    deliver({ type: "set", id: "c", name: "__proto__" });
    deliver({ type: "cmd", id: "d", name: "Constructor", args: [] });

    expect(replyTo("b")).toMatchObject({ type: "throw", error: { code: "WC_BINDABLE_UNDECLARED_COMMAND" } });
    expect(replyTo("c")).toMatchObject({ type: "throw", error: { code: "WC_BINDABLE_RESERVED_NAME" } });
    // Case-sensitive: an ordinary name, and an undeclared one.
    expect(replyTo("d")).toMatchObject({ type: "throw", error: { code: "WC_BINDABLE_UNDECLARED_COMMAND" } });
  });

  it("drops a message whose `id` is malformed, a reserved name notwithstanding", () => {
    const { deliver, sent, logger } = shell();

    deliver({ type: "cmd", id: "", name: "constructor", args: [] });

    expect(sent).toEqual([]);
    expect(logger.warn).toHaveBeenCalled();
  });

  it("validates the arguments before it applies the bound on pending calls", () => {
    const { deliver, replyTo } = shell({ maxPendingCalls: 1 });
    deliver({ type: "cmd", id: "held", name: "slow", args: [] });

    deliver({ type: "cmd", id: "invalid", name: "run", args: [Number.NaN] });
    deliver({ type: "cmd", id: "valid", name: "run", args: [] });

    expect(replyTo("invalid")).toMatchObject({ type: "throw", error: { code: "WC_BINDABLE_INVALID_JSON_VALUE" } });
    expect(replyTo("valid")).toMatchObject({ type: "throw", error: { code: SHELL_PENDING_LIMIT_ERROR_CODE } });
  });
});

describe("RemoteShellProxy: bounds on what one peer can hold", () => {
  it("answers a call beyond maxPendingCalls at once and does not start it", async () => {
    const { deliver, replyTo, core } = shell({ maxPendingCalls: 2 });

    deliver({ type: "cmd", id: "p1", name: "slow", args: [] });
    deliver({ type: "cmd", id: "p2", name: "slow", args: [] });
    deliver({ type: "cmd", id: "p3", name: "slow", args: [] });

    expect(core.release).toHaveLength(2);
    expect(replyTo("p3")).toMatchObject({ type: "throw", error: { code: SHELL_PENDING_LIMIT_ERROR_CODE } });
    expect(replyTo("p1")).toBeUndefined();

    // A slot is free again once a call has been answered.
    core.release[0]("done");
    await flush();
    expect(replyTo("p1")).toMatchObject({ type: "return", value: "done" });
    deliver({ type: "cmd", id: "p4", name: "slow", args: [] });
    expect(core.release).toHaveLength(3);
  });

  it("holds 1 024 unanswered calls by default, and accepts Infinity", () => {
    const { deliver, core, replyTo } = shell();
    for (let i = 0; i < 1025; i++) deliver({ type: "cmd", id: `c${i}`, name: "slow", args: [] });
    expect(core.release).toHaveLength(1024);
    expect(replyTo("c1024")).toMatchObject({ type: "throw", error: { code: SHELL_PENDING_LIMIT_ERROR_CODE } });

    const unlimited = shell({ maxPendingCalls: Number.POSITIVE_INFINITY });
    for (let i = 0; i < 1100; i++) unlimited.deliver({ type: "cmd", id: `c${i}`, name: "slow", args: [] });
    expect(unlimited.core.release).toHaveLength(1100);
  });

  it.each([0, -1, 1.5, Number.NaN, "8"])("rejects maxPendingCalls %s at construction", (maxPendingCalls) => {
    expect(() => shell({ maxPendingCalls })).toThrow(/maxPendingCalls must be a positive integer/);
  });
});

describe("RemoteShellProxy: what a peer can write into the log, and read from a reply", () => {
  it("quotes and cuts a peer-supplied name: no raw newline, no escape sequence, no megabyte line", () => {
    const { deliver, logger, replyTo } = shell();
    const name = `x"\nFORGED LINE \u001b[2J${"A".repeat(1_000_000)}`;

    deliver({ type: "set", name, value: 1 });
    deliver({ type: "cmd", id: "n", name, args: [] });

    const line = lines(logger.warn)[0];
    expect(line.length).toBeLessThan(300);
    expect(line).not.toMatch(/[\n\u001b]/);
    expect(line).toContain('\\"\\u000aFORGED LINE \\u001b[2J');
    expect(line).toContain(`(${name.length} characters)`);
    // What goes back to the peer is cut the same way.
    expect(replyTo("n")!.error!.message.length).toBeLessThan(300);
  });

  it("writes the first warnings a peer causes and then says that it stops", () => {
    const { deliver, logger } = shell();

    for (let i = 0; i < PEER_WARNING_BUDGET + 20; i++) deliver({ type: "set", name: `undeclared${i}`, value: 1 });

    const written = lines(logger.warn);
    expect(written).toHaveLength(PEER_WARNING_BUDGET + 1);
    expect(written.at(-1)).toMatch(/more than 32 warnings.*further ones are not logged/);
  });

  it("tells the peer that a return value could not be sent, and keeps where it failed for the log", async () => {
    const { deliver, replyTo, logger } = shell();

    deliver({ type: "cmd", id: "d", name: "date", args: [] });
    await flush();

    const reply = replyTo("d")!;
    expect(reply).toMatchObject({ type: "throw", error: { code: "WC_BINDABLE_INVALID_RETURN_VALUE" } });
    expect(reply.error!.message).toBe('Command "date" returned a value that is not a JsonValue');
    expect(lines(logger.error)[0]).toMatch(/return\.user\.createdAt.*Date/);
  });
});

describe("describePeerValue", () => {
  it.each([
    ["url", '"url"'],
    ['a"b\\c', '"a\\"b\\\\c"'],
    ["line\nbreak\u2028sep\u0085nel\u007fdel", '"line\\u000abreak\\u2028sep\\u0085nel\\u007fdel"'],
    [null, "null"],
    [undefined, "undefined"],
    [7, "a number"],
    [{ toString: 1 }, "an object"],
    [[], "an object"],
  ] as Array<[unknown, string]>)("renders %j as %s", (value, expected) => {
    expect(describePeerValue(value)).toBe(expected);
  });

  it("does not need JSON.stringify", () => {
    const original = JSON.stringify;
    JSON.stringify = (() => { throw new Error("replaced"); }) as typeof JSON.stringify;
    try {
      expect(describePeerValue("name")).toBe('"name"');
    } finally {
      JSON.stringify = original;
    }
  });
});

// ---------------------------------------------------------------------------
// The consumer-side proxy
// ---------------------------------------------------------------------------

const declaration = {
  protocol: "wc-bindable" as const,
  version: 1 as const,
  properties: [{ name: "value", event: "core:value" }, { name: "other", event: "core:other" }],
  inputs: [{ name: "x" }],
  commands: [{ name: "run" }],
};

function consumer(options: Record<string, unknown> = {}) {
  let handler: ((message: ServerMessage) => void) | null = null;
  let closeHandler: (() => void) | null = null;
  const sent: ClientMessage[] = [];
  const dispose = vi.fn();
  const transport: ClientTransport = {
    send: (message) => { sent.push(message); },
    onMessage: (next) => { handler = next; },
    onClose: (next) => { closeHandler = next; },
    dispose,
  };
  const logger = recordingLogger();
  const proxy = createRemoteCoreProxy(declaration, transport, { logger, ...options });
  const deliver = (message: unknown) => handler!(message as ServerMessage);
  return {
    proxy,
    sent,
    logger,
    dispose,
    deliver,
    close: () => closeHandler!(),
    sync: (values: Record<string, unknown> = { value: "v", other: 1 }) => deliver(baselineSync(declaration, values)),
    lastId: () => (sent.at(-1) as { id: string }).id,
  };
}

const caught = (promise: Promise<unknown>) => promise.then(
  () => { throw new Error("expected a rejection"); },
  (error: unknown) => error as Coded,
);

/** An array nested `levels` deep. */
function nested(levels: number): unknown {
  let value: unknown = 0;
  for (let i = 0; i < levels; i++) value = [value];
  return value;
}

describe("RemoteCoreProxy: a message the handler must survive", () => {
  it("drops a return or a throw whose `id` cannot be converted to a string, instead of throwing", async () => {
    const { proxy, deliver, sync, logger, lastId } = consumer();
    sync();
    const pending = proxy.invoke("run");

    expect(() => deliver({ type: "return", id: unprintable() })).not.toThrow();
    expect(() => deliver({ type: "throw", id: unprintable(), error: { name: "E", message: "m" } })).not.toThrow();
    expect(lines(logger.warn)).toEqual([
      "RemoteCoreProxy: received return for unknown request id an object",
      "RemoteCoreProxy: received throw for unknown request id an object",
    ]);

    // The call they did not name is still pending and still settles.
    deliver({ type: "return", id: lastId(), value: "ok" });
    await expect(pending).resolves.toBe("ok");
  });

  it("drops a message of an unknown type with a warning and keeps the channel", () => {
    const { proxy, deliver, sync, logger, dispose } = consumer();
    sync();

    deliver({ type: "ping" });
    deliver([]);

    expect(lines(logger.warn)).toEqual([
      'RemoteCoreProxy: ignored an inbound message of unknown type "ping"',
      "RemoteCoreProxy: ignored an inbound message of unknown type undefined",
    ]);
    expect(dispose).not.toHaveBeenCalled();
    expect((proxy as unknown as { value: unknown }).value).toBe("v");
  });

  it("ends the channel when the sync response cannot be processed, so that queued calls settle", async () => {
    const { proxy, deliver, logger, dispose } = consumer();
    const queued = caught(proxy.invoke("run"));
    const response = baselineSync(declaration, { value: "v" }) as Record<string, unknown>;
    // Passes every shape check and then fails when it is enumerated.
    response.values = new Proxy({}, {
      ownKeys() { throw new Error("trap"); },
    });

    expect(() => deliver(response)).not.toThrow();

    expect(await queued).toMatchObject({ code: "WC_BINDABLE_PROTOCOL_ERROR" });
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalled();
    await expect(proxy.invoke("run")).rejects.toMatchObject({ code: "WC_BINDABLE_TERMINAL_FAILURE" });
  });
});

describe("RemoteCoreProxy: what it accepts from a producer", () => {
  it("applies maxDepth to what it receives: update, return and sync values", async () => {
    const { proxy, deliver, sync, lastId, logger } = consumer({ maxDepth: 3 });
    const read = () => (proxy as unknown as { value: unknown }).value;
    sync({ value: nested(4), other: nested(3) });

    // The entry past the limit was not cached; the other one was.
    expect("value" in proxy).toBe(false);
    expect((proxy as unknown as { other: unknown }).other).toEqual(nested(3));

    deliver({ type: "update", name: "value", value: nested(3) });
    expect(read()).toEqual(nested(3));
    deliver({ type: "update", name: "value", value: nested(4) });
    expect(read()).toEqual(nested(3));

    const pending = caught(proxy.invoke("run"));
    deliver({ type: "return", id: lastId(), value: nested(4) });
    expect(await pending).toMatchObject({ code: "WC_BINDABLE_PROTOCOL_ERROR" });

    expect(lines(logger.warn).filter((line) => line.includes("resource limit"))).toHaveLength(3);
  });

  it("refuses a received value nested deeper than 256 levels by default", () => {
    const { proxy, deliver, sync } = consumer();
    sync();

    deliver({ type: "update", name: "value", value: nested(256) });
    expect((proxy as unknown as { value: unknown }).value).toEqual(nested(256));
    deliver({ type: "update", name: "value", value: nested(257) });
    expect((proxy as unknown as { value: unknown }).value).toEqual(nested(256));
  });

  it("does not cache a sync value that is not a JsonValue", () => {
    const { proxy, sync, logger } = consumer();

    sync({ value: new Date(0), other: 1 });

    expect("value" in proxy).toBe(false);
    expect((proxy as unknown as { other: unknown }).other).toBe(1);
    expect(lines(logger.warn)[0]).toMatch(/ignored sync value for "value".*keeping the last known value/);
  });

  it("drops a `cause` that is not a JsonValue and surfaces the rest of the error", async () => {
    const { proxy, deliver, sync, lastId, logger } = consumer();
    sync();
    const pending = caught(proxy.invoke("run"));

    deliver({ type: "throw", id: lastId(), error: { name: "RangeError", message: "out of range", code: "E_RANGE", cause: () => "code" } });

    const error = await pending;
    expect(error).toMatchObject({ name: "RangeError", message: "out of range", code: "E_RANGE" });
    expect(error.cause).toEqual({ name: "RangeError", message: "out of range", code: "E_RANGE" });
    expect(lines(logger.warn)[0]).toMatch(/dropped the `cause` of the throw/);
  });

  it("does not let a producer send the consumer's own pending-limit code", async () => {
    const { proxy, deliver, sync, lastId } = consumer();
    sync();
    const pending = caught(proxy.invoke("run"));

    deliver({ type: "throw", id: lastId(), error: { name: "Error", message: "m", code: PENDING_LIMIT_ERROR_CODE } });

    expect(await pending).toMatchObject({ code: "WC_BINDABLE_REMOTE_THROW" });
  });
});

describe("peer text is escaped wherever it is quoted (SPEC-extensions.md § Peer-supplied text)", () => {
  // A line separator, a C1 control, DEL and a newline: JSON.stringify leaves
  // the first three as they are.
  const nasty = "a\u2028b\u0085c\u007fd\ne";
  const escaped = "a\\u2028b\\u0085c\\u007fd\\u000ae";
  const raw = /[\u2028\u0085\u007f\n]/;

  it("in a fingerprint difference", () => {
    const text = describeFingerprintDifference(
      { protocol: "wc-bindable", version: 1, properties: [], inputs: [], commands: [] },
      { protocol: "wc-bindable", version: 1, properties: [nasty], inputs: [], commands: [] },
    );

    expect(text).toContain(`"${escaped}"`);
    expect(text).not.toMatch(raw);
  });

  it("in the path of a value that is not a JsonValue, and in the key of an array", () => {
    const reason = describeNonJsonValue({ [nasty]: Number.NaN })!;
    const arrayReason = describeNonJsonValue(Object.assign([1], { [nasty]: 1 }))!;

    expect(reason).toContain(`["${escaped}"]`);
    expect(reason).not.toMatch(raw);
    expect(arrayReason).toContain(`"${escaped}"`);
    expect(arrayReason).not.toMatch(raw);
  });

  it("in the error for a `protocol` mismatch", async () => {
    const { proxy, deliver } = consumer();
    const call = caught(proxy.invoke("run"));

    deliver(baselineSync(declaration, {}, {
      declarationFingerprint: { protocol: nasty, version: 1, properties: ["other", "value"], inputs: ["x"], commands: ["run"] },
    }));

    const error = await call;
    expect(error.code).toBe("WC_BINDABLE_PROTOCOL_ERROR");
    expect(error.message).toContain(`remote="${escaped}"`);
    expect(error.message).not.toMatch(raw);
  });

  it("in the error for a malformed `throw`", async () => {
    const { proxy, sync, deliver, lastId } = consumer();
    sync();
    await flush();
    const call = caught(proxy.invoke("run"));

    deliver({ type: "throw", id: lastId(), error: { name: nasty, message: 7 } });

    const error = await call;
    expect(error.code).toBe("WC_BINDABLE_PROTOCOL_ERROR");
    expect(error.message).toContain(`"${escaped}"`);
    expect(error.message).not.toMatch(raw);
  });
});

describe("RemoteCoreProxy: what a producer can write into the log", () => {
  it("quotes and cuts a peer-supplied id and name", () => {
    const { deliver, sync, logger } = consumer();
    sync();
    const text = `id"\n\u001b[2J${"B".repeat(1_000_000)}`;

    deliver({ type: "return", id: text });
    deliver({ type: "update", name: text, value: 1 });

    for (const line of lines(logger.warn)) {
      expect(line.length).toBeLessThan(300);
      expect(line).not.toMatch(/[\n\u001b]/);
    }
  });

  it("bounds what one sync response can write, and starts a new budget on a new transport", () => {
    const { proxy, deliver, logger, close } = consumer();
    const many = Array.from({ length: 5000 }, (_, index) => `ghost${index}`);

    deliver(baselineSync(declaration, { value: "v" }, { getterFailures: many }));
    expect(lines(logger.warn)).toHaveLength(PEER_WARNING_BUDGET + 1);

    close();
    let handler: ((message: ServerMessage) => void) | null = null;
    proxy.reconnect({ send: () => {}, onMessage: (next) => { handler = next; } });
    handler!(baselineSync(declaration, {}, { getterFailures: ["value"] }) as ServerMessage);
    expect(lines(logger.warn)).toHaveLength(PEER_WARNING_BUDGET + 2);
  });

  it("bounds the mismatch warning, and it still names what differs", () => {
    const { deliver, logger } = consumer();
    const response = baselineSync(declaration, { value: "v" }) as { declarationFingerprint: { properties: string[] } };
    response.declarationFingerprint.properties = Array.from({ length: 50_000 }, (_, index) => `p${index}`);

    deliver(response);

    const line = lines(logger.warn).find((entry) => entry.includes("fingerprint mismatch"))!;
    expect(line.length).toBeLessThan(2000);
    // The warning used to print both fingerprints, each cut at 512
    // characters, and what differed could lie past the cut.
    expect(line).toContain('properties: ["p0", "p1"');
    expect(line).toContain("and 49990 more] only on the server");
    expect(line).toContain('["other", "value"] only here');
    expect(line).not.toContain("inputs");
    expect(line).not.toContain("commands");
  });
});

describe("RemoteCoreProxy: a reserved name is rejected however the proxy is made", () => {
  const transport = (): ClientTransport => ({ send: () => {}, onMessage: () => {} });
  const withProperty = (name: string) => ({
    protocol: "wc-bindable" as const,
    version: 1 as const,
    properties: [{ name, event: "e" }],
  });

  it.each(["__proto__", "constructor", "prototype", "set", "addEventListener"])("%s, through the factory and through the class", (name) => {
    expect(() => createRemoteCoreProxy(withProperty(name), transport())).toThrow(expect.objectContaining({ code: "WC_BINDABLE_RESERVED_NAME" }));
    // The class is exported; constructing it directly used to skip the check.
    expect(() => new RemoteCoreProxy(withProperty(name), transport())).toThrow(expect.objectContaining({ code: "WC_BINDABLE_RESERVED_NAME" }));
  });

  it("sends nothing for a declaration it rejects", () => {
    const send = vi.fn();
    expect(() => new RemoteCoreProxy(withProperty("__proto__"), { send, onMessage: () => {} })).toThrow();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("vector 54: an `id` is at most 256 UTF-16 code units", () => {
  it("the consumer never puts a longer id on the wire, before or after a reconnect", () => {
    const { proxy, sync, sent, close } = consumer();
    sync();
    void proxy.setWithAck("x", 1).catch(() => {});
    void proxy.invoke("run").catch(() => {});

    close();
    const afterReconnect: ClientMessage[] = [];
    let handler: ((message: ServerMessage) => void) | null = null;
    proxy.reconnect({ send: (message) => { afterReconnect.push(message); }, onMessage: (next) => { handler = next; } });
    handler!(baselineSync(declaration, { value: "v" }) as ServerMessage);
    void proxy.setWithAck("x", 2).catch(() => {});
    void proxy.invoke("run").catch(() => {});

    const ids = [...sent, ...afterReconnect].filter((message) => "id" in message).map((message) => (message as { id: unknown }).id);
    expect(ids).toHaveLength(4);
    for (const id of ids) {
      expect(typeof id).toBe("string");
      expect((id as string).length).toBeGreaterThan(0);
      expect((id as string).length).toBeLessThanOrEqual(MAX_ID_LENGTH);
    }
  });

  it("the producer handles an id at the limit as any other", () => {
    const { deliver, core, sent } = shell();

    deliver({ type: "cmd", id: "i".repeat(256), name: "run", args: [] });

    expect(core.ran).toBe(1);
    expect(sent).toEqual([{ type: "return", id: "i".repeat(256), value: "ok" }]);
  });

  it("a producer treats a longer id as malformed: the message is logged and dropped, and the Core is not touched", () => {
    const { deliver, core, logger, sent } = shell();

    deliver({ type: "cmd", id: "i".repeat(257), name: "run", args: [] });
    deliver({ type: "set", id: "i".repeat(257), name: "x", value: 1 });

    expect(core.ran).toBe(0);
    expect(core.applied).toEqual([]);
    expect(sent).toEqual([]);
    expect(lines(logger.warn)).toEqual([
      'RemoteShellProxy: ignored cmd "run" with a malformed id',
      'RemoteShellProxy: ignored set for input "x" with a malformed id',
    ]);
  });
});

// ---------------------------------------------------------------------------
// The bundled WebSocket transports
// ---------------------------------------------------------------------------

/** A socket in the style of the `ws` library: an EventEmitter that reports `bufferedAmount`. */
function emitterSocket() {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const socket = {
    bufferedAmount: 0,
    sent: [] as string[],
    terminate: vi.fn(),
    send(data: string) { socket.sent.push(data); },
    on(type: string, listener: (...args: unknown[]) => void) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    off(type: string, listener: (...args: unknown[]) => void) {
      listeners.set(type, (listeners.get(type) ?? []).filter((entry) => entry !== listener));
    },
    emit(type: string, ...args: unknown[]) {
      const registered = listeners.get(type) ?? [];
      // What an EventEmitter does with an `error` nobody listens for.
      if (type === "error" && registered.length === 0) throw args[0];
      for (const listener of registered) listener(...args);
    },
  };
  return socket;
}

describe("WebSocketServerTransport: a peer that breaks the framing or does not read", () => {
  it("leaves the socket with an error listener after dispose, so a later frame error is not an uncaught exception", () => {
    const socket = emitterSocket();
    const logger = recordingLogger();
    const instance = new RemoteShellProxy(new Core(), new WebSocketServerTransport(socket, { logger }), { logger });

    instance.dispose();

    expect(() => socket.emit("error", new Error("Invalid WebSocket frame: MASK must be set"))).not.toThrow();
  });

  it("closes the connection when the send buffer passes maxBufferedBytes, and reports the close", () => {
    const socket = emitterSocket();
    const logger = recordingLogger();
    const transport = new WebSocketServerTransport(socket, { logger, maxBufferedBytes: 1000 });
    const closed = vi.fn();
    transport.onClose(closed);

    socket.bufferedAmount = 1000;
    transport.send({ type: "update", name: "value", value: 1 });
    expect(closed).not.toHaveBeenCalled();

    socket.bufferedAmount = 1001;
    transport.send({ type: "update", name: "value", value: 2 });

    expect(closed).toHaveBeenCalledTimes(1);
    expect(socket.terminate).toHaveBeenCalledTimes(1);
    expect(lines(logger.error)[0]).toMatch(/1001 bytes are waiting to be sent.*maxBufferedBytes=1000/);
    // Nothing more is handed to a connection that has been given up.
    transport.send({ type: "update", name: "value", value: 3 });
    expect(socket.sent).toHaveLength(2);
  });

  it("falls back to close() on a socket without terminate(), and ignores a socket without bufferedAmount", () => {
    const close = vi.fn();
    const withClose = { bufferedAmount: 10, send: vi.fn(), on: vi.fn(), close };
    new WebSocketServerTransport(withClose, { logger: recordingLogger(), maxBufferedBytes: 5 }).send({ type: "update", name: "v", value: 1 });
    expect(close).toHaveBeenCalledWith(1013, "send buffer limit exceeded");

    const plain = { send: vi.fn(), on: vi.fn() };
    const transport = new WebSocketServerTransport(plain, { logger: recordingLogger(), maxBufferedBytes: 5 });
    for (let i = 0; i < 3; i++) transport.send({ type: "update", name: "v", value: i });
    expect(plain.send).toHaveBeenCalledTimes(3);
  });

  it.each([0, -1, 1.5, Number.NaN])("rejects maxBufferedBytes %s, and accepts Infinity", (maxBufferedBytes) => {
    expect(() => new WebSocketServerTransport(emitterSocket(), { maxBufferedBytes })).toThrow(/maxBufferedBytes must be a positive integer/);
    expect(() => new WebSocketServerTransport(emitterSocket(), { maxBufferedBytes: Number.POSITIVE_INFINITY })).not.toThrow();
  });

  it("drops a frame it cannot size: an array of fragments is not converted with String()", () => {
    const socket = emitterSocket();
    const logger = recordingLogger();
    const transport = new WebSocketServerTransport(socket, { logger, maxFrameBytes: 64 });
    const received = vi.fn();
    transport.onMessage(received);
    const frame = JSON.stringify({ type: "set", name: "x", value: "A".repeat(1000) });

    socket.emit("message", [Buffer.from(frame)]);

    expect(received).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it("rejects a byte order mark whichever type the bytes arrive as", () => {
    const socket = emitterSocket();
    const transport = new WebSocketServerTransport(socket, { logger: recordingLogger() });
    const received = vi.fn();
    transport.onMessage(received);
    const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify({ type: "sync" }))]);

    socket.emit("message", bytes);
    socket.emit("message", new Uint8Array(bytes));
    socket.emit("message", bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    expect(received).not.toHaveBeenCalled();

    // The same frame without the mark is a message.
    socket.emit("message", new Uint8Array(bytes.subarray(3)));
    expect(received).toHaveBeenCalledWith({ type: "sync" });
  });

  it("writes the first warnings a peer causes with bad frames and then says that it stops", () => {
    const socket = emitterSocket();
    const logger = recordingLogger();
    const transport = new WebSocketServerTransport(socket, { logger });
    transport.onMessage(vi.fn());

    for (let i = 0; i < PEER_WARNING_BUDGET + 30; i++) socket.emit("message", "{}");

    expect(logger.warn).toHaveBeenCalledTimes(PEER_WARNING_BUDGET + 1);
  });
});

describe("WebSocketServerTransport with a shell: a malformed call that carries an id is answered", () => {
  function connected() {
    const socket = emitterSocket();
    const logger = recordingLogger();
    const core = new Core();
    new RemoteShellProxy(core, new WebSocketServerTransport(socket, { logger }), { logger });
    const replies = () => socket.sent.map((frame) => JSON.parse(frame) as { type: string; id?: string; error?: { code: string } });
    return { socket, core, replies };
  }

  it.each([
    ["a cmd whose name is not a string", { type: "cmd", id: "m1", name: 7, args: [] }, "WC_BINDABLE_PROTOCOL_ERROR"],
    ["a cmd whose args are not an array", { type: "cmd", id: "m2", name: "run", args: "nope" }, "WC_BINDABLE_PROTOCOL_ERROR"],
    ["a cmd without args", { type: "cmd", id: "m3", name: "run" }, "WC_BINDABLE_PROTOCOL_ERROR"],
    ["a set whose name is not a string", { type: "set", id: "m4", name: null, value: 1 }, "WC_BINDABLE_PROTOCOL_ERROR"],
    ["a set without a value", { type: "set", id: "m5", name: "x" }, "WC_BINDABLE_PROTOCOL_ERROR"],
    ["a cmd with a reserved name", { type: "cmd", id: "m6", name: "constructor", args: [] }, "WC_BINDABLE_RESERVED_NAME"],
    ["a set with a reserved name", { type: "set", id: "m7", name: "__proto__", value: 1 }, "WC_BINDABLE_RESERVED_NAME"],
    ["a cmd with an undeclared name", { type: "cmd", id: "m8", name: "nope", args: [] }, "WC_BINDABLE_UNDECLARED_COMMAND"],
  ] as Array<[string, Record<string, unknown>, string]>)("%s gets a throw instead of a timeout", (_label, message, code) => {
    const { socket, core, replies } = connected();

    socket.emit("message", JSON.stringify(message));

    expect(replies()).toEqual([expect.objectContaining({ type: "throw", id: message.id, error: expect.objectContaining({ code }) })]);
    expect(core.ran).toBe(0);
    expect(core.applied).toEqual([]);
  });

  it("the same messages without an id are dropped: there is nobody to answer", () => {
    const { socket, core, replies } = connected();

    socket.emit("message", JSON.stringify({ type: "set", name: null, value: 1 }));
    socket.emit("message", JSON.stringify({ type: "set", name: "__proto__", value: 1 }));
    socket.emit("message", JSON.stringify({ type: "cmd", name: "run", args: [] }));

    expect(replies()).toEqual([]);
    expect(core.ran).toBe(0);
    expect(core.applied).toEqual([]);
  });
});

describe("WebSocketServerTransport: a listener that cannot be removed is not added twice", () => {
  it("re-registering after dispose() on a socket without off() keeps one listener", () => {
    const listeners: Array<(data: unknown) => void> = [];
    const socket = {
      send: vi.fn(),
      on(type: string, listener: (data: unknown) => void) {
        if (type === "message") listeners.push(listener);
      },
    };
    const transport = new WebSocketServerTransport(socket, { logger: recordingLogger() });
    transport.onMessage(vi.fn());
    transport.dispose();
    const received = vi.fn();
    transport.onMessage(received);

    expect(listeners).toHaveLength(1);
    listeners[0](JSON.stringify({ type: "sync" }));
    expect(received).toHaveBeenCalledTimes(1);
  });
});

describe("RemoteCoreProxy: a message after dispose()", () => {
  it("is dropped and logged, and settles nothing", async () => {
    const { proxy, deliver, sync, logger, lastId } = consumer();
    sync();
    const pending = caught(proxy.invoke("run"));
    const id = lastId();
    proxy.dispose();
    expect(await pending).toMatchObject({ code: "WC_BINDABLE_DISPOSED" });

    deliver({ type: "return", id, value: "late" });
    deliver({ type: "update", name: "value", value: "late" });

    expect(lines(logger.warn)).toEqual([
      "RemoteCoreProxy: dropped a message that arrived after dispose()",
      "RemoteCoreProxy: dropped a message that arrived after dispose()",
    ]);
  });
});

describe("WebSocketClientTransport: bounds", () => {
  it("holds 1 024 messages before the socket opens by default, and accepts Infinity", () => {
    const connecting = () => new MockBrowserWebSocket(WebSocket.CONNECTING) as unknown as WebSocket;
    const transport = new WebSocketClientTransport(connecting());
    for (let i = 0; i < 1024; i++) transport.send({ type: "set", name: "x", value: i });
    expect(() => transport.send({ type: "set", name: "x", value: 1024 })).toThrow(/maxPreOpenQueue=1024/);

    const unlimited = new WebSocketClientTransport(connecting(), { maxPreOpenQueue: Number.POSITIVE_INFINITY });
    expect(() => { for (let i = 0; i < 2000; i++) unlimited.send({ type: "set", name: "x", value: i }); }).not.toThrow();
  });

  it("closes the connection when the send buffer passes maxBufferedBytes, and reports the close", () => {
    const close = vi.fn();
    const ws = Object.assign(new MockBrowserWebSocket(WebSocket.OPEN), { close, bufferedAmount: 0 }) as unknown as WebSocket & { bufferedAmount: number };
    const logger = recordingLogger();
    const transport = new WebSocketClientTransport(ws, { logger, maxBufferedBytes: 100 });
    const closed = vi.fn();
    transport.onClose(closed);

    ws.bufferedAmount = 100;
    transport.send({ type: "set", name: "x", value: 1 });
    expect(closed).not.toHaveBeenCalled();

    ws.bufferedAmount = 101;
    transport.send({ type: "set", name: "x", value: 2 });

    expect(closed).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledWith(1013, "send buffer limit exceeded");
    expect(() => transport.send({ type: "set", name: "x", value: 3 })).toThrow(/connection is closed/);
    expect(lines(logger.error)[0]).toMatch(/101 bytes are waiting to be sent/);
  });

  it("leaves an EventEmitter-style socket with an error listener after dispose", () => {
    const on = vi.fn();
    const ws = Object.assign(new MockBrowserWebSocket(WebSocket.OPEN), { on }) as unknown as WebSocket;

    new WebSocketClientTransport(ws).dispose();

    expect(on).toHaveBeenCalledWith("error", expect.any(Function));
  });
});
