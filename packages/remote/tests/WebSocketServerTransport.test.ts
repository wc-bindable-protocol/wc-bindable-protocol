import { describe, it, expect, vi } from "vitest";
import { WebSocketServerTransport } from "../src/index.js";
import type { ServerMessage } from "../src/index.js";
import { MockBrowserWebSocket } from "./_helpers.js";

describe("WebSocketServerTransport", () => {
  it("uses addEventListener when available", () => {
    const ws = new MockBrowserWebSocket(WebSocket.OPEN);
    const transport = new WebSocketServerTransport(ws as unknown as ConstructorParameters<typeof WebSocketServerTransport>[0]);
    const onMessage = vi.fn();

    transport.onMessage(onMessage);
    transport.send({ type: "sync", values: { ok: true } } as never);
    ws.emit("message", { data: JSON.stringify({ type: "sync" }) });

    expect(ws.sent).toEqual([JSON.stringify({ type: "sync", values: { ok: true } })]);
    expect(onMessage).toHaveBeenCalledWith({ type: "sync" });
  });

  it("drops an addEventListener payload that is neither text nor bytes", () => {
    const ws = new MockBrowserWebSocket(WebSocket.OPEN);
    const transport = new WebSocketServerTransport(ws as unknown as ConstructorParameters<typeof WebSocketServerTransport>[0]);
    const onMessage = vi.fn();

    transport.onMessage(onMessage);
    ws.emit("message", {
      data: {
        toString: () => JSON.stringify({ type: "sync" }),
      },
    });

    // Not converted with String(): that would have no size `maxFrameBytes` could check.
    expect(onMessage).not.toHaveBeenCalled();
  });

  it("falls back to EventEmitter style on(message)", () => {
    const listeners: Array<(data: unknown) => void> = [];
    const ws = {
      send: vi.fn(),
      on: (type: "message" | "close" | "error", listener: (data: unknown) => void) => {
        if (type !== "message") return;
        listeners.push(listener);
      },
    };
    const transport = new WebSocketServerTransport(ws);
    const onMessage = vi.fn();

    transport.onMessage(onMessage);
    transport.send({ type: "sync", values: { ok: true } } as never);
    listeners[0](JSON.stringify({ type: "set", name: "url", value: "/api" }));

    expect(ws.send).toHaveBeenCalledWith(JSON.stringify({ type: "sync", values: { ok: true } }));
    expect(onMessage).toHaveBeenCalledWith({ type: "set", name: "url", value: "/api" });
  });

  it("drops an EventEmitter payload that is neither text nor bytes", () => {
    const listeners: Array<(data: unknown) => void> = [];
    const ws = {
      send: vi.fn(),
      on: (type: "message" | "close" | "error", listener: (data: unknown) => void) => {
        if (type !== "message") return;
        listeners.push(listener);
      },
    };
    const transport = new WebSocketServerTransport(ws);
    const onMessage = vi.fn();

    transport.onMessage(onMessage);
    listeners[0]({
      toString: () => JSON.stringify({ type: "sync" }),
    });

    // Not converted with String(): that would have no size `maxFrameBytes` could check.
    expect(onMessage).not.toHaveBeenCalled();
  });

  it("parses Buffer payloads from EventEmitter-style sockets", () => {
    const listeners: Array<(data: unknown) => void> = [];
    const ws = {
      send: vi.fn(),
      on: (type: "message" | "close" | "error", listener: (data: unknown) => void) => {
        if (type !== "message") return;
        listeners.push(listener);
      },
    };
    const transport = new WebSocketServerTransport(ws);
    const onMessage = vi.fn();

    transport.onMessage(onMessage);
    listeners[0](Buffer.from(JSON.stringify({ type: "set", name: "url", value: "/buffer" }), "utf8"));

    expect(onMessage).toHaveBeenCalledWith({ type: "set", name: "url", value: "/buffer" });
  });

  it("parses ArrayBuffer payloads from EventEmitter-style sockets", () => {
    const listeners: Array<(data: unknown) => void> = [];
    const ws = {
      send: vi.fn(),
      on: (type: "message" | "close" | "error", listener: (data: unknown) => void) => {
        if (type !== "message") return;
        listeners.push(listener);
      },
    };
    const transport = new WebSocketServerTransport(ws);
    const onMessage = vi.fn();

    transport.onMessage(onMessage);
    const bytes = new TextEncoder().encode(JSON.stringify({ type: "set", name: "url", value: "/array-buffer" }));
    listeners[0](bytes.buffer);

    expect(onMessage).toHaveBeenCalledWith({ type: "set", name: "url", value: "/array-buffer" });
  });

  it("parses Uint8Array payloads from standard sockets", () => {
    const ws = new MockBrowserWebSocket(WebSocket.OPEN);
    const transport = new WebSocketServerTransport(ws as unknown as ConstructorParameters<typeof WebSocketServerTransport>[0]);
    const onMessage = vi.fn();

    transport.onMessage(onMessage);
    const bytes = new TextEncoder().encode(JSON.stringify({ type: "sync" }));
    ws.emit("message", { data: bytes });

    expect(onMessage).toHaveBeenCalledWith({ type: "sync" });
  });

  it("falls back to Buffer decoding when TextDecoder is unavailable", () => {
    const ws = new MockBrowserWebSocket(WebSocket.OPEN);
    const transport = new WebSocketServerTransport(ws as unknown as ConstructorParameters<typeof WebSocketServerTransport>[0]);
    const onMessage = vi.fn();
    const originalTextDecoder = globalThis.TextDecoder;

    (globalThis as { TextDecoder?: typeof TextDecoder }).TextDecoder = undefined;
    try {
      transport.onMessage(onMessage);
      const bytes = new TextEncoder().encode(JSON.stringify({ type: "sync" }));
      ws.emit("message", { data: bytes });
    } finally {
      (globalThis as { TextDecoder?: typeof TextDecoder }).TextDecoder = originalTextDecoder;
    }

    expect(onMessage).toHaveBeenCalledWith({ type: "sync" });
  });

  it("falls back to String(bytes) decoding when neither TextDecoder nor Buffer is available", () => {
    const ws = new MockBrowserWebSocket(WebSocket.OPEN);
    const transport = new WebSocketServerTransport(ws as unknown as ConstructorParameters<typeof WebSocketServerTransport>[0]);
    const onMessage = vi.fn();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const originalTextDecoder = globalThis.TextDecoder;
    const originalBuffer = globalThis.Buffer;

    (globalThis as { TextDecoder?: typeof TextDecoder }).TextDecoder = undefined;
    (globalThis as { Buffer?: typeof Buffer }).Buffer = undefined;
    try {
      transport.onMessage(onMessage);
      ws.emit("message", { data: new Uint8Array([123, 125]) });
    } finally {
      (globalThis as { TextDecoder?: typeof TextDecoder }).TextDecoder = originalTextDecoder;
      (globalThis as { Buffer?: typeof Buffer }).Buffer = originalBuffer;
    }

    expect(onMessage).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      "WebSocketServerTransport: ignoring invalid client message",
      expect.any(Error),
    );

    warnSpy.mockRestore();
  });

  it("drops a payload that is neither text nor bytes when ArrayBuffer is unavailable", () => {
    const ws = new MockBrowserWebSocket(WebSocket.OPEN);
    const transport = new WebSocketServerTransport(ws as unknown as ConstructorParameters<typeof WebSocketServerTransport>[0]);
    const onMessage = vi.fn();
    const originalArrayBuffer = globalThis.ArrayBuffer;

    (globalThis as { ArrayBuffer?: typeof ArrayBuffer }).ArrayBuffer = undefined;
    try {
      transport.onMessage(onMessage);
      ws.emit("message", {
        data: {
          toString: () => JSON.stringify({ type: "sync" }),
        },
      });
    } finally {
      (globalThis as { ArrayBuffer?: typeof ArrayBuffer }).ArrayBuffer = originalArrayBuffer;
    }

    // Not converted with String(): that would have no size `maxFrameBytes` could check.
    expect(onMessage).not.toHaveBeenCalled();
  });

  it("ignores parsed client messages with invalid shape", () => {
    const listeners: Array<(data: unknown) => void> = [];
    const ws = {
      send: vi.fn(),
      on: (type: "message" | "close" | "error", listener: (data: unknown) => void) => {
        if (type !== "message") return;
        listeners.push(listener);
      },
    };
    const transport = new WebSocketServerTransport(ws);
    const onMessage = vi.fn();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    transport.onMessage(onMessage);
    listeners[0](JSON.stringify({ type: "cmd", name: "doFetch", args: [] }));

    expect(onMessage).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      "WebSocketServerTransport: ignoring invalid client message",
      expect.any(Error),
    );

    warnSpy.mockRestore();
  });

  it("rejects cmd messages whose id is an empty string", () => {
    const listeners: Array<(data: unknown) => void> = [];
    const ws = {
      send: vi.fn(),
      on: (type: "message" | "close" | "error", listener: (data: unknown) => void) => {
        if (type !== "message") return;
        listeners.push(listener);
      },
    };
    const transport = new WebSocketServerTransport(ws);
    const onMessage = vi.fn();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    transport.onMessage(onMessage);
    listeners[0](JSON.stringify({ type: "cmd", name: "doFetch", id: "", args: [] }));

    expect(onMessage).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      "WebSocketServerTransport: ignoring invalid client message",
      expect.any(Error),
    );

    warnSpy.mockRestore();
  });

  it("accepts set messages without a value field as an undefined assignment", () => {
    // JSON.stringify drops `value: undefined`, so a client that calls
    // `set(name, undefined)` emits a `set` message with no `value` key.
    // The server must treat that as an undefined assignment rather than
    // discarding the message.
    const listeners: Array<(data: unknown) => void> = [];
    const ws = {
      send: vi.fn(),
      on: (type: "message" | "close" | "error", listener: (data: unknown) => void) => {
        if (type !== "message") return;
        listeners.push(listener);
      },
    };
    const transport = new WebSocketServerTransport(ws);
    const onMessage = vi.fn();

    transport.onMessage(onMessage);
    listeners[0](JSON.stringify({ type: "set", name: "url" }));

    expect(onMessage).toHaveBeenCalledWith({ type: "set", name: "url" });
  });

  it("does nothing when no message subscription API is available", () => {
    const ws = { send: vi.fn() };
    const transport = new WebSocketServerTransport(ws);

    expect(() => transport.onMessage(() => {})).not.toThrow();
  });

  it("drops messages when the internal handler has been cleared after listener attachment", () => {
    const ws = new MockBrowserWebSocket(WebSocket.OPEN);
    const transport = new WebSocketServerTransport(ws as unknown as ConstructorParameters<typeof WebSocketServerTransport>[0]) as unknown as {
      onMessage(handler: (message: { type: string }) => void): void;
      _messageHandler: ((message: { type: string }) => void) | null;
    };
    const onMessage = vi.fn();

    transport.onMessage(onMessage);
    transport._messageHandler = null;
    ws.emit("message", { data: JSON.stringify({ type: "sync" }) });

    expect(onMessage).not.toHaveBeenCalled();
  });

  it("notifies close handlers when using addEventListener", () => {
    const ws = new MockBrowserWebSocket(WebSocket.OPEN);
    const transport = new WebSocketServerTransport(ws as unknown as ConstructorParameters<typeof WebSocketServerTransport>[0]);
    const onClose = vi.fn();

    transport.onClose(onClose);
    ws.emit("error");
    ws.emit("close");
    ws.emit("close");

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("delivers close notification even when the socket closes before onClose registration", () => {
    const ws = new MockBrowserWebSocket(WebSocket.OPEN);
    const transport = new WebSocketServerTransport(ws as unknown as ConstructorParameters<typeof WebSocketServerTransport>[0]);
    const onClose = vi.fn();

    ws.emit("close");
    transport.onClose(onClose);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("tracks early close events for EventEmitter-style sockets", () => {
    const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
    const ws = {
      send: vi.fn(),
      on: (type: "message" | "close" | "error", listener: (...args: unknown[]) => void) => {
        const entries = listeners.get(type) ?? [];
        entries.push(listener);
        listeners.set(type, entries);
      },
    };
    const transport = new WebSocketServerTransport(ws);
    const onClose = vi.fn();

    for (const listener of listeners.get("close") ?? []) {
      listener();
    }
    transport.onClose(onClose);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("replaces a previously registered message handler on re-registration (addEventListener)", () => {
    const ws = new MockBrowserWebSocket(WebSocket.OPEN);
    const transport = new WebSocketServerTransport(ws as unknown as ConstructorParameters<typeof WebSocketServerTransport>[0]);
    const first = vi.fn();
    const second = vi.fn();

    transport.onMessage(first);
    transport.onMessage(second);
    ws.emit("message", { data: JSON.stringify({ type: "sync" }) });

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("replaces a previously registered message handler on re-registration (EventEmitter)", () => {
    const listeners = new Map<string, Array<(data: unknown) => void>>();
    const ws = {
      send: vi.fn(),
      on: (type: "message" | "close" | "error", listener: (data: unknown) => void) => {
        const entries = listeners.get(type) ?? [];
        entries.push(listener);
        listeners.set(type, entries);
      },
    };
    const transport = new WebSocketServerTransport(ws);
    const first = vi.fn();
    const second = vi.fn();

    transport.onMessage(first);
    transport.onMessage(second);

    // Underlying socket should have been subscribed only once — the
    // implementation must not attach a second listener on re-registration.
    expect(listeners.get("message") ?? []).toHaveLength(1);
    expect(listeners.get("close") ?? []).toHaveLength(1);
    expect(listeners.get("error") ?? []).toHaveLength(1);
    listeners.get("message")?.[0](JSON.stringify({ type: "sync" }));

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("replaces a previously registered close handler on re-registration", () => {
    const ws = new MockBrowserWebSocket(WebSocket.OPEN);
    const transport = new WebSocketServerTransport(ws as unknown as ConstructorParameters<typeof WebSocketServerTransport>[0]);
    const first = vi.fn();
    const second = vi.fn();

    transport.onClose(first);
    transport.onClose(second);
    ws.emit("close");

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("calls a re-registered close handler immediately after close already fired", () => {
    const ws = new MockBrowserWebSocket(WebSocket.OPEN);
    const transport = new WebSocketServerTransport(ws as unknown as ConstructorParameters<typeof WebSocketServerTransport>[0]);
    const first = vi.fn();
    const second = vi.fn();

    transport.onClose(first);
    ws.emit("close");
    transport.onClose(second);

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("dispose() removes WebSocket listeners for standard sockets", () => {
    const ws = new MockBrowserWebSocket(WebSocket.OPEN);
    const transport = new WebSocketServerTransport(ws as unknown as ConstructorParameters<typeof WebSocketServerTransport>[0]);

    transport.onMessage(vi.fn());

    expect(ws.listenerCount("message")).toBe(1);
    expect(ws.listenerCount("close")).toBe(1);
    expect(ws.listenerCount("error")).toBe(1);

    transport.dispose();

    expect(ws.listenerCount("message")).toBe(0);
    expect(ws.listenerCount("close")).toBe(0);
    expect(ws.listenerCount("error")).toBe(0);
  });

  it("dispose() removes EventEmitter listeners", () => {
    const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
    const ws = {
      send: vi.fn(),
      on: (type: "message" | "close" | "error", listener: (...args: unknown[]) => void) => {
        const entries = listeners.get(type) ?? [];
        entries.push(listener);
        listeners.set(type, entries);
      },
      off: (type: "message" | "close" | "error", listener: (...args: unknown[]) => void) => {
        const entries = listeners.get(type) ?? [];
        const kept = entries.filter((entry) => entry !== listener);
        if (kept.length > 0) listeners.set(type, kept);
        else listeners.delete(type);
      },
    };
    const transport = new WebSocketServerTransport(ws);

    transport.onMessage(vi.fn());

    expect(listeners.get("message") ?? []).toHaveLength(1);
    expect(listeners.get("close") ?? []).toHaveLength(1);
    expect(listeners.get("error") ?? []).toHaveLength(1);

    const ours = listeners.get("error")![0];
    transport.dispose();

    expect(listeners.get("message") ?? []).toHaveLength(0);
    expect(listeners.get("close") ?? []).toHaveLength(0);
    // The transport's own listener is gone. One that does nothing stays: an
    // EventEmitter raises an `error` with no listener as an uncaught
    // exception, and `dispose()` does not close the socket.
    const left = listeners.get("error") ?? [];
    expect(left).toHaveLength(1);
    expect(left[0]).not.toBe(ours);
    expect(() => left[0](new Error("frame error after dispose"))).not.toThrow();

    // Disposing again does not add another.
    transport.dispose();
    expect(listeners.get("error") ?? []).toHaveLength(1);
  });

  it("notifies close handlers when falling back to EventEmitter style", () => {
    const closeListeners: Array<() => void> = [];
    const ws = {
      send: vi.fn(),
      on: (type: "message" | "close" | "error", listener: ((data: unknown) => void) | (() => void)) => {
        if (type === "close" || type === "error") {
          closeListeners.push(listener as () => void);
        }
      },
    };
    const transport = new WebSocketServerTransport(ws);
    const onClose = vi.fn();

    transport.onClose(onClose);
    closeListeners[0]();
    closeListeners[1]();

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  describe("an outbound frame over the default frame limit (#121)", () => {
    const DEFAULT_LIMIT = 1_048_576;

    function open(options: { maxFrameBytes?: number } = {}) {
      const ws = new MockBrowserWebSocket(WebSocket.OPEN);
      const warns: string[] = [];
      const closed = vi.fn();
      const transport = new WebSocketServerTransport(
        ws as unknown as ConstructorParameters<typeof WebSocketServerTransport>[0],
        { ...options, logger: { warn: (message) => { warns.push(message); }, error: () => {} } },
      );
      transport.onClose(closed);
      return { ws, transport, warns, closed };
    }

    /** An `update` whose frame is exactly `bytes` long, built from `character`. */
    function update(name: string, bytes: number, character = "x"): ServerMessage {
      const empty = JSON.stringify({ type: "update", name, value: "" }).length;
      const width = new TextEncoder().encode(character).byteLength;
      const count = Math.floor((bytes - empty) / width);
      return { type: "update", name, value: character.repeat(count) + "x".repeat(bytes - empty - count * width) };
    }

    it("sends it, says which message a peer may drop and what that leaves behind, and keeps the connection", () => {
      const { ws, transport, warns, closed } = open();

      transport.send(update("items", DEFAULT_LIMIT + 1));

      expect(ws.sent).toHaveLength(1);
      expect(closed).not.toHaveBeenCalled();
      expect(warns).toHaveLength(1);
      expect(warns[0]).toContain('the update for "items"');
      expect(warns[0]).toContain("1048577 bytes");
      expect(warns[0]).toContain("maxFrameBytes");
      expect(warns[0]).toContain("previous value");
    });

    it("says nothing about a frame at the limit, and counts bytes and not characters", () => {
      const { transport, warns } = open();

      transport.send(update("ascii", DEFAULT_LIMIT));
      transport.send(update("wide", DEFAULT_LIMIT, "あ"));
      expect(warns).toEqual([]);

      transport.send(update("wide", DEFAULT_LIMIT + 1, "あ"));
      expect(warns).toHaveLength(1);
    });

    it("warns once per connection for each property and each other kind of message", () => {
      const { ws, transport, warns } = open();
      const big = "x".repeat(DEFAULT_LIMIT);

      transport.send(update("a", DEFAULT_LIMIT + 1));
      transport.send(update("a", DEFAULT_LIMIT + 2));
      transport.send(update("b", DEFAULT_LIMIT + 1));
      transport.send({ type: "return", id: "1", value: big });
      transport.send({ type: "return", id: "2", value: big });
      transport.send({ type: "throw", id: "3", error: { name: "Error", message: big } });
      transport.send({ type: "sync", values: { a: big } } as never);

      expect(ws.sent).toHaveLength(7);
      expect(warns).toHaveLength(5);
      expect(warns[2]).toContain("a return");
      expect(warns[2]).toContain("deadline");
      expect(warns[3]).toContain("a throw");
      expect(warns[4]).toContain("the sync response");
      expect(warns[4]).toContain("WC_BINDABLE_SYNC_TIMEOUT");
    });

    it("compares with the default limit, whatever this side accepts itself", () => {
      const lowered = open({ maxFrameBytes: 64 });
      lowered.transport.send(update("a", 1_000));
      expect(lowered.warns).toEqual([]);

      const raised = open({ maxFrameBytes: 4 * DEFAULT_LIMIT });
      raised.transport.send(update("a", DEFAULT_LIMIT + 1));
      expect(raised.warns).toHaveLength(1);
    });
  });

  describe("maxFrameBytes (SPEC-extensions.md § Wire framing and encoding rule 3 MUST)", () => {
    it("drops inbound frames exceeding the configured limit before JSON.parse", () => {
      const ws = new MockBrowserWebSocket(WebSocket.OPEN);
      const warnCalls: unknown[][] = [];
      const transport = new WebSocketServerTransport(
        ws as unknown as ConstructorParameters<typeof WebSocketServerTransport>[0],
        {
          maxFrameBytes: 64,
          logger: {
            warn: (...args: unknown[]) => warnCalls.push(args),
            error: () => {},
          },
        },
      );
      const onMessage = vi.fn();
      transport.onMessage(onMessage);

      // 128-byte payload exceeds the 64-byte limit; must drop + warn-log,
      // never reach onMessage.
      const oversizedPayload = JSON.stringify({ type: "set", name: "url", value: "x".repeat(120) });
      expect(oversizedPayload.length).toBeGreaterThan(64);
      ws.emit("message", { data: oversizedPayload });

      expect(onMessage).not.toHaveBeenCalled();
      expect(warnCalls.length).toBe(1);
      expect(warnCalls[0]?.[0]).toMatch(/exceeds maxFrameBytes=64/);
    });

    it("accepts frames at or below the configured limit and stays open after drops", () => {
      const ws = new MockBrowserWebSocket(WebSocket.OPEN);
      const transport = new WebSocketServerTransport(
        ws as unknown as ConstructorParameters<typeof WebSocketServerTransport>[0],
        {
          maxFrameBytes: 256,
          logger: { warn: () => {}, error: () => {} },
        },
      );
      const onMessage = vi.fn();
      transport.onMessage(onMessage);

      // Oversized: dropped.
      ws.emit("message", {
        data: JSON.stringify({ type: "set", name: "url", value: "x".repeat(500) }),
      });
      // Well within limit: processed normally.
      const okMsg = { type: "sync" };
      ws.emit("message", { data: JSON.stringify(okMsg) });

      expect(onMessage).toHaveBeenCalledTimes(1);
      expect(onMessage).toHaveBeenCalledWith(okMsg);
    });

    it("defaults to 1 MiB when maxFrameBytes is omitted (spec-pinned baseline)", () => {
      const ws = new MockBrowserWebSocket(WebSocket.OPEN);
      const transport = new WebSocketServerTransport(
        ws as unknown as ConstructorParameters<typeof WebSocketServerTransport>[0],
        { logger: { warn: () => {}, error: () => {} } },
      );
      const onMessage = vi.fn();
      transport.onMessage(onMessage);

      // 2 MiB payload exceeds the 1 MiB spec default; must be dropped even
      // with no explicit maxFrameBytes option set.
      ws.emit("message", {
        data: JSON.stringify({ type: "set", name: "url", value: "x".repeat(2 * 1024 * 1024) }),
      });
      expect(onMessage).not.toHaveBeenCalled();
    });

    it("rejects construction when maxFrameBytes is invalid", () => {
      const ws = new MockBrowserWebSocket(WebSocket.OPEN);
      expect(
        () => new WebSocketServerTransport(
          ws as unknown as ConstructorParameters<typeof WebSocketServerTransport>[0],
          { maxFrameBytes: -1 },
        ),
      ).toThrow(/maxFrameBytes must be a positive integer/);
      expect(
        () => new WebSocketServerTransport(
          ws as unknown as ConstructorParameters<typeof WebSocketServerTransport>[0],
          { maxFrameBytes: 1.5 },
        ),
      ).toThrow(/maxFrameBytes must be a positive integer/);
    });
  });
});

describe("vector 60: a transport refuses a frame over its limit before parsing it (WebSocketServerTransport)", () => {
  /** A well-formed envelope whose UTF-8 encoding is exactly `bytes` long. */
  function frame(bytes: number): string {
    const empty = JSON.stringify({ type: "set", name: "x", value: "" }); // 36 bytes
    return JSON.stringify({ type: "set", name: "x", value: "x".repeat(bytes - empty.length) });
  }
  // 51 UTF-16 code units, 66 bytes of UTF-8.
  const wide = JSON.stringify({ type: "set", name: "x", value: "é".repeat(15) });
  const bytesOf = (text: string) => new TextEncoder().encode(text);

  /** A browser-style socket (`addEventListener`, `event.data`) or a `ws`-style one (`on`, the data itself). */
  function open(style: "browser" | "ws", maxFrameBytes?: number) {
    const listeners = new Map<string, ((value: unknown) => void)[]>();
    const emitterSocket = {
      readyState: 1,
      send: vi.fn(),
      on(type: string, listener: (value: unknown) => void) {
        listeners.set(type, [...(listeners.get(type) ?? []), listener]);
      },
    };
    const browserSocket = new MockBrowserWebSocket(WebSocket.OPEN);
    const warns: unknown[][] = [];
    const transport = new WebSocketServerTransport(
      (style === "browser" ? browserSocket : emitterSocket) as unknown as ConstructorParameters<typeof WebSocketServerTransport>[0],
      {
        ...(maxFrameBytes === undefined ? {} : { maxFrameBytes }),
        logger: { warn: (...args: unknown[]) => { warns.push(args); }, error: () => {} },
      },
    );
    const received: unknown[] = [];
    const closed = vi.fn();
    transport.onMessage((message) => { received.push(message); });
    transport.onClose(closed);
    const deliver = style === "browser"
      ? (data: unknown) => browserSocket.emit("message", { data })
      : (data: unknown) => { for (const listener of listeners.get("message") ?? []) listener(data); };
    return { deliver, received, warns, closed };
  }

  for (const style of ["browser", "ws"] as const) {
    it(`vector 60: a frame at the limit is delivered; one byte over, or over when counted in bytes, is dropped with a warning and settles nothing — ${style}-style socket`, () => {
      expect(bytesOf(frame(64)).byteLength).toBe(64);
      expect(wide.length).toBe(51);
      expect(bytesOf(wide).byteLength).toBe(66);
      const { deliver, received, warns, closed } = open(style, 64);

      deliver(frame(64));
      expect(received).toEqual([JSON.parse(frame(64))]);

      deliver(frame(65));
      expect(received).toHaveLength(1);
      expect(warns).toHaveLength(1);
      expect(closed).not.toHaveBeenCalled();

      deliver(wide);
      expect(received).toHaveLength(1);
      expect(warns).toHaveLength(2);

      deliver(frame(64));
      expect(received).toHaveLength(2);
      expect(closed).not.toHaveBeenCalled();
    });
  }

  it("vector 60: the default limit is 1 MiB", () => {
    const { deliver, received } = open("browser");

    deliver(frame(1_048_576));
    deliver(frame(1_048_577));

    expect(received).toHaveLength(1);
  });

  it.each([
    ["Buffer", (text: string) => Buffer.from(text, "utf8")],
    ["Uint8Array", (text: string) => bytesOf(text)],
    ["ArrayBuffer", (text: string) => bytesOf(text).buffer],
  ] as Array<[string, (text: string) => unknown]>)("vector 60: a binary message is counted by its bytes — %s", (_label, encode) => {
    const { deliver, received, closed } = open("ws", 64);

    deliver(encode(frame(64)));
    deliver(encode(frame(65)));

    expect(received).toEqual([JSON.parse(frame(64))]);
    expect(closed).not.toHaveBeenCalled();
  });
});
