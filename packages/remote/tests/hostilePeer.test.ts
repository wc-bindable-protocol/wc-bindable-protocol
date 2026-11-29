import { describe, expect, it, vi } from "vitest";
import { createRemoteCoreProxy, PENDING_LIMIT_ERROR_CODE } from "../src/RemoteCoreProxy.js";
import { MAX_ID_LENGTH, RemoteShellProxy, SHELL_PENDING_LIMIT_ERROR_CODE } from "../src/RemoteShellProxy.js";
import { describePeerValue, PEER_WARNING_BUDGET } from "../src/logger.js";
import type { ClientMessage, ClientTransport, ServerMessage, ServerTransport } from "../src/types.js";
import { baselineSync, flush } from "./_helpers.js";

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

  it("treats an id longer than the limit as malformed: logged and dropped, never held", () => {
    const { deliver, core, logger, sent } = shell();

    deliver({ type: "cmd", id: "i".repeat(MAX_ID_LENGTH), name: "run", args: [] });
    expect(core.ran).toBe(1);

    deliver({ type: "cmd", id: "i".repeat(MAX_ID_LENGTH + 1), name: "run", args: [] });
    deliver({ type: "set", id: "i".repeat(100_000), name: "x", value: 1 });

    expect(core.ran).toBe(1);
    expect(core.applied).toEqual([]);
    expect(sent).toHaveLength(1);
    expect(lines(logger.warn).filter((line) => line.includes("malformed id"))).toHaveLength(2);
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
    ["line\nbreak sep\u0085nel\u007fdel", '"line\\u000abreak\\u2028sep\\u0085nel\\u007fdel"'],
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
    handler!(baselineSync(declaration, { value: "v" }, { getterFailures: ["value"] }) as ServerMessage);
    expect(lines(logger.warn)).toHaveLength(PEER_WARNING_BUDGET + 2);
  });

  it("cuts the remote fingerprint in the mismatch warning", () => {
    const { deliver, logger } = consumer();
    const response = baselineSync(declaration, { value: "v" }) as { declarationFingerprint: { properties: string[] } };
    response.declarationFingerprint.properties = Array.from({ length: 50_000 }, (_, index) => `p${index}`);

    deliver(response);

    const line = lines(logger.warn).find((entry) => entry.includes("fingerprint mismatch"))!;
    expect(line.length).toBeLessThan(2000);
  });
});
