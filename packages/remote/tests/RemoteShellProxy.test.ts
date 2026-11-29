import { describe, it, expect, vi } from "vitest";
import type { WcBindableDeclaration } from "@wc-bindable/core";
import { RemoteShellProxy } from "../src/RemoteShellProxy.js";
import type {
  ServerTransport,
  ServerMessage,
  ClientMessage,
} from "../src/types.js";
import { createSyncTransportPair, flush, TestCore } from "./_helpers.js";

describe("RemoteShellProxy", () => {
  it("throws if Core lacks wcBindable declaration", () => {
    const { server } = createSyncTransportPair();
    expect(() => new RemoteShellProxy(new EventTarget(), server)).toThrow(
      "RemoteShellProxy: target must have static wcBindable declaration",
    );
  });

  it("rejects declarations whose input names are reserved for object mutation", () => {
    class ReservedInputCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [{ name: "value", event: "reserved:value" }],
        inputs: [{ name: "__proto__" }],
      };

      get value(): string {
        return "ok";
      }
    }

    const { server } = createSyncTransportPair();
    expect(() => new RemoteShellProxy(new ReservedInputCore(), server)).toThrow(
      'RemoteShellProxy: input name "__proto__" is reserved and cannot be assigned remotely',
    );
  });

  it("rejects declarations whose property names are reserved on the wire", () => {
    class ReservedPropCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [{ name: "prototype", event: "reserved:prototype" }],
      };

      get prototype(): string {
        return "ok";
      }
    }

    const { server } = createSyncTransportPair();
    expect(() => new RemoteShellProxy(new ReservedPropCore(), server)).toThrow(
      /property name "prototype" is reserved on the wire protocol/,
    );
  });

  it("rejects declarations whose command names are reserved on the wire", () => {
    class ReservedCmdCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [{ name: "value", event: "reserved:value" }],
        commands: [{ name: "constructor" }],
      };

      get value(): string {
        return "ok";
      }
    }

    const { server } = createSyncTransportPair();
    expect(() => new RemoteShellProxy(new ReservedCmdCore(), server)).toThrow(
      /command name "constructor" is reserved on the wire protocol/,
    );
  });

  it("does not send initial values on construction", () => {
    const core = new TestCore();
    (core as unknown as Record<string, unknown>)._value = "initial";
    const send = vi.fn();
    const server: ServerTransport = {
      send,
      onMessage: () => {},
    };
    new RemoteShellProxy(core, server);
    // No messages should be sent during construction.
    expect(send).not.toHaveBeenCalled();
  });

  it("responds to sync request with current values", () => {
    const core = new TestCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);
    handler!({ type: "sync" });

    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      type: "sync",
      values: { value: null, loading: false },
      capabilities: expect.objectContaining({ setAck: true }),
    }));
  });

  it("logs and swallows sync send failures", () => {
    const core = new TestCore();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send: () => {
        throw new TypeError("Converting circular structure to JSON");
      },
      onMessage: (h) => { handler = h; },
    };

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    new RemoteShellProxy(core, server);

    expect(() => handler!({ type: "sync" })).not.toThrow();
    expect(errorSpy).toHaveBeenCalledWith(
      "RemoteShellProxy: failed to send sync response:",
      expect.any(TypeError),
    );

    errorSpy.mockRestore();
  });

  it("handles declarations without inputs or commands and omits undefined current values", () => {
    class MinimalCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [{ name: "missing", event: "minimal:changed" }],
      };

      get missing(): undefined {
        return undefined;
      }
    }

    const core = new MinimalCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);
    handler!({ type: "sync" });

    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      type: "sync",
      values: {},
      capabilities: expect.objectContaining({ setAck: true }),
      undefinedProperties: ["missing"],
    }));
  });

  it("omits a thrown cause that is not a JsonValue", () => {
    class UndefinedJsonCauseCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        commands: [{ name: "boom" }],
      };

      boom(): never {
        throw new Error("top", { cause: { toJSON: () => undefined } });
      }
    }

    const core = new UndefinedJsonCauseCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server, { includeCause: true });
    handler!({ type: "cmd", name: "boom", id: "undefined-json-cause", args: [] });

    expect(send).toHaveBeenCalledWith({
      type: "throw",
      id: "undefined-json-cause",
      error: expect.objectContaining({ name: "Error", message: "top" }),
    });
    expect(send.mock.calls[0][0].error).not.toHaveProperty("cause");
  });

  it("treats non-string JSON.stringify results as non-serializable throw payloads", () => {
    class UndefinedThrownValueCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        commands: [{ name: "boom" }],
      };

      boom(): never {
        throw { toJSON: () => undefined };
      }
    }

    const core = new UndefinedThrownValueCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);
    handler!({ type: "cmd", name: "boom", id: "undefined-json-throw", args: [] });

    expect(send).toHaveBeenCalledWith({
      type: "throw",
      id: "undefined-json-throw",
      error: {
        name: "NonErrorThrow",
        message: "[object Object]",
      },
    });
  });

  it("treats a throw payload that JSON.stringify refuses as non-serializable", () => {
    class ThrowCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        commands: [{ name: "boom" }],
      };
      boom(): never {
        throw new Error("fine on its own");
      }
    }

    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = { send, onMessage: (h) => { handler = h; } };
    new RemoteShellProxy(new ThrowCore(), server);

    const stringifySpy = vi.spyOn(JSON, "stringify").mockImplementationOnce(() => {
      throw new RangeError("Maximum call stack size exceeded");
    });
    try {
      handler!({ type: "cmd", name: "boom", id: "stringify-throws", args: [] });
    } finally {
      stringifySpy.mockRestore();
    }

    expect(send).toHaveBeenCalledWith({
      type: "throw",
      id: "stringify-throws",
      error: {
        name: "RemoteShellProxyError",
        message: "Thrown value is not JSON-serializable",
        code: "WC_BINDABLE_REMOTE_THROW",
      },
    });
  });

  it("treats monkey-patched non-string JSON.stringify results as non-serializable", () => {
    class BoomCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        commands: [{ name: "boom" }],
      };

      boom(): never {
        throw new Error("boom");
      }
    }

    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };
    const stringifySpy = vi.spyOn(JSON, "stringify").mockReturnValueOnce(undefined as unknown as string);

    try {
      new RemoteShellProxy(new BoomCore(), server);
      handler!({ type: "cmd", name: "boom", id: "monkey-json", args: [] });

      expect(send).toHaveBeenCalledWith({
        type: "throw",
        id: "monkey-json",
        error: {
          name: "RemoteShellProxyError",
          message: "Thrown value is not JSON-serializable",
          code: "WC_BINDABLE_REMOTE_THROW",
        },
      });
    } finally {
      stringifySpy.mockRestore();
    }
  });

  it("logs and skips properties whose getters throw during sync", () => {
    class ThrowingGetterCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
          { name: "ok", event: "throwing:ok" },
          { name: "bad", event: "throwing:bad" },
        ],
      };

      get ok(): string {
        return "value";
      }

      get bad(): never {
        throw new Error("broken getter");
      }
    }

    const core = new ThrowingGetterCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    new RemoteShellProxy(core, server);

    expect(() => handler!({ type: "sync" })).not.toThrow();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      type: "sync",
      values: { ok: "value" },
      capabilities: expect.objectContaining({ setAck: true }),
      getterFailures: ["bad"],
    }));
    expect(errorSpy).toHaveBeenCalledWith(
      'RemoteShellProxy: getter for "bad" threw during sync:',
      expect.any(Error),
    );

    errorSpy.mockRestore();
  });

  it("queues updates emitted while building a sync snapshot until after sync", () => {
    class SyncSideEffectCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
          { name: "value", event: "sync-side-effect:value" },
          { name: "status", event: "sync-side-effect:status" },
        ],
      };

      get value(): string {
        this.dispatchEvent(new CustomEvent("sync-side-effect:status", { detail: "queued" }));
        return "snapshot";
      }

      get status(): string {
        return "current";
      }
    }

    const core = new SyncSideEffectCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);
    handler!({ type: "sync" });

    expect(send).toHaveBeenNthCalledWith(1, expect.objectContaining({
      type: "sync",
      values: { value: "snapshot", status: "current" },
      capabilities: expect.objectContaining({ setAck: true }),
    }));
    expect(send).toHaveBeenNthCalledWith(2, {
      type: "update",
      name: "status",
      value: "queued",
    });
  });

  it("does not drop events emitted while flushing queued sync updates", () => {
    class FlushSideEffectCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
          { name: "value", event: "flush-side-effect:value" },
          { name: "status", event: "flush-side-effect:status" },
        ],
      };

      get value(): string {
        this.dispatchEvent(new CustomEvent("flush-side-effect:status", { detail: "queued" }));
        return "snapshot";
      }

      get status(): string {
        return "current";
      }
    }

    const core = new FlushSideEffectCore();
    const sent: ServerMessage[] = [];
    let handler: ((msg: ClientMessage) => void) | null = null;
    let emittedDuringFlush = false;
    const server: ServerTransport = {
      send: (message) => {
        sent.push(message);
        if (
          !emittedDuringFlush &&
          message.type === "update" &&
          message.name === "status" &&
          message.value === "queued"
        ) {
          emittedDuringFlush = true;
          core.dispatchEvent(new CustomEvent("flush-side-effect:status", { detail: "after-flush" }));
        }
      },
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);
    handler!({ type: "sync" });

    expect(sent).toEqual([
      expect.objectContaining({ type: "sync", values: { value: "snapshot", status: "current" }, capabilities: expect.objectContaining({ setAck: true }) }),
      { type: "update", name: "status", value: "queued" },
      { type: "update", name: "status", value: "after-flush" },
    ]);
  });

  it("forwards Core events to transport as property updates", () => {
    const core = new TestCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);
    core.dispatchEvent(new CustomEvent("test:value-changed", { detail: "hello" }));

    expect(send).toHaveBeenCalledWith({
      type: "update",
      name: "value",
      value: "hello",
    });
  });

  it("omits the value key when a property transitions to undefined (post-sync undefined transition)", () => {
    // SPEC-extensions § Update envelope value field: producer MUST omit
    // the `value` key when emitting an update for a property that has
    // transitioned to undefined. The consumer treats absent value as
    // undefined on receipt.
    //
    // Note: CustomEvent coerces `detail: undefined` to `null` per the DOM
    // spec, so to actually drive the getter return value to undefined we
    // need a custom getter on the declaration.
    class UndefinedTransitionCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
          { name: "value", event: "ut:value-changed", getter: () => undefined },
        ],
      };
      get value(): undefined { return undefined; }
    }
    const core = new UndefinedTransitionCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);
    core.dispatchEvent(new CustomEvent("ut:value-changed", { detail: "anything" }));

    expect(send).toHaveBeenCalledWith({
      type: "update",
      name: "value",
      // intentionally no `value` key
    });
    // Inspect the raw call: the `value` key must NOT exist on the sent
    // object — vitest's matcher cannot distinguish missing key from
    // key-with-undefined, but Object.hasOwn discriminates honestly. The
    // wire serializer (JSON.stringify) would drop both forms identically,
    // so this assertion is mostly belt-and-braces, but it pins the
    // producer-side construction shape that SPEC-extensions mandates.
    const sent = send.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(sent, "value")).toBe(false);
  });

  it("logs and swallows update send failures", () => {
    const core = new TestCore();
    const server: ServerTransport = {
      send: () => {
        throw new TypeError("Do not know how to serialize a BigInt");
      },
      onMessage: () => {},
    };

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => {
      new RemoteShellProxy(core, server);
      core.dispatchEvent(new CustomEvent("test:value-changed", { detail: 1 }));
    }).not.toThrow();

    expect(errorSpy).toHaveBeenCalledWith(
      'RemoteShellProxy: failed to send update for "value":',
      expect.any(TypeError),
    );

    errorSpy.mockRestore();
  });

  it("logs and swallows getter failures during update handling", () => {
    class ThrowingUpdateGetterCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [{
          name: "value",
          event: "throwing-update:value",
          getter: () => {
            throw new Error("broken update getter");
          },
        }],
      };
    }

    const core = new ThrowingUpdateGetterCore();
    const send = vi.fn();
    const server: ServerTransport = {
      send,
      onMessage: () => {},
    };
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    new RemoteShellProxy(core, server);
    expect(() => {
      core.dispatchEvent(new CustomEvent("throwing-update:value"));
    }).not.toThrow();

    expect(send).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith(
      'RemoteShellProxy: getter for "value" threw during update:',
      expect.any(Error),
    );

    errorSpy.mockRestore();
  });

  it("forwards shared-event properties as separate updates with getter-applied values", () => {
    class SharedEventCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
          { name: "value", event: "shared:response", getter: (e) => (e as CustomEvent).detail.value },
          { name: "status", event: "shared:response", getter: (e) => (e as CustomEvent).detail.status },
        ],
      };
    }

    const core = new SharedEventCore();
    const send = vi.fn();
    const server: ServerTransport = {
      send,
      onMessage: () => {},
    };

    new RemoteShellProxy(core, server);
    core.dispatchEvent(
      new CustomEvent("shared:response", { detail: { value: { ok: true }, status: 200 } }),
    );

    // Two distinct updates — one per property — with getter-applied values.
    expect(send).toHaveBeenCalledWith({ type: "update", name: "value", value: { ok: true } });
    expect(send).toHaveBeenCalledWith({ type: "update", name: "status", value: 200 });
  });

  it("applies set messages to Core properties", () => {
    const core = new TestCore();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send: () => {},
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);
    handler!({ type: "set", name: "url", value: "/api/users" });

    expect(core.url).toBe("/api/users");
  });

  it("acknowledges setWithAck messages after applying the input", () => {
    const core = new TestCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);
    handler!({ type: "set", name: "url", value: "/api/ack", id: "set-1" });

    expect(core.url).toBe("/api/ack");
    expect(send).toHaveBeenCalledWith({ type: "return", id: "set-1", value: undefined });
  });

  it("handles sync cmd and returns result", async () => {
    const core = new TestCore();
    core.url = "/api/data";
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);
    handler!({ type: "cmd", name: "abort", id: "1", args: [] });

    expect(send).toHaveBeenCalledWith({ type: "return", id: "1", value: undefined });
  });

  it("handles async cmd and returns resolved value", async () => {
    const core = new TestCore();
    core.url = "/test";
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);
    handler!({ type: "cmd", name: "doFetch", id: "2", args: [] });

    await flush();

    expect(send).toHaveBeenCalledWith({
      type: "return",
      id: "2",
      value: { data: "fetched:/test" },
    });
  });

  it("awaits thenable return values (not just native Promise instances)", async () => {
    class ThenableCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        commands: [{ name: "thenable", async: true }],
      };
      thenable(): PromiseLike<string> {
        return {
          then(onFulfilled) {
            return Promise.resolve(onFulfilled ? onFulfilled("resolved-via-thenable") : "resolved-via-thenable");
          },
        } as PromiseLike<string>;
      }
    }

    const core = new ThenableCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);
    handler!({ type: "cmd", name: "thenable", id: "thenable-1", args: [] });

    await flush();
    await flush();

    expect(send).toHaveBeenCalledWith({
      type: "return",
      id: "thenable-1",
      value: "resolved-via-thenable",
    });
  });

  it("propagates rejections from thenable return values as throw messages", async () => {
    class RejectingThenableCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        commands: [{ name: "fail", async: true }],
      };
      fail(): PromiseLike<never> {
        return {
          then(_onFulfilled, onRejected) {
            return Promise.resolve(onRejected ? onRejected(new Error("thenable boom")) : undefined);
          },
        } as PromiseLike<never>;
      }
    }

    const core = new RejectingThenableCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);
    handler!({ type: "cmd", name: "fail", id: "thenable-fail", args: [] });

    await flush();
    await flush();

    expect(send).toHaveBeenCalledWith({
      type: "throw",
      id: "thenable-fail",
      error: expect.objectContaining({
        name: "Error",
        message: "thenable boom",
      }),
    });
  });

  it("rejects cmd not declared in commands", () => {
    const core = new TestCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);
    handler!({ type: "cmd", name: "nonExistent", id: "3", args: [] });

    expect(send).toHaveBeenCalledWith({
      type: "throw",
      id: "3",
      error: {
        name: "RemoteShellProxyError",
        message: 'Command "nonExistent" is not declared in wcBindable.commands',
        code: "WC_BINDABLE_UNDECLARED_COMMAND",
      },
    });
  });

  it("rejects declared commands that are not functions on the core", () => {
    class InvalidCommandCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        commands: [{ name: "boom" }],
      };
      boom = "not-a-function";
    }

    const core = new InvalidCommandCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);
    handler!({ type: "cmd", name: "boom", id: "invalid", args: [] });

    expect(send).toHaveBeenCalledWith({
      type: "throw",
      id: "invalid",
      error: {
        name: "RemoteShellProxyError",
        message: 'Method "boom" not found on Core',
        code: "WC_BINDABLE_REMOTE_THROW",
      },
    });
  });

  it("ignores set for properties not declared in inputs", () => {
    const core = new TestCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    // _value is a private field, not declared in inputs
    handler!({ type: "set", name: "_value", value: "hacked" });
    expect((core as unknown as Record<string, unknown>)._value).not.toBe("hacked");
    expect(warnSpy).toHaveBeenCalledWith(
      'RemoteShellProxy: ignored set for undeclared input "_value"',
    );

    // url IS declared in inputs — should work
    handler!({ type: "set", name: "url", value: "/allowed" });
    expect(core.url).toBe("/allowed");

    warnSpy.mockRestore();
  });

  it("rejects acknowledged sets for undeclared inputs", () => {
    const core = new TestCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);
    handler!({ type: "set", name: "missing", value: 1, id: "bad-set" });

    expect(send).toHaveBeenCalledWith({
      type: "throw",
      id: "bad-set",
      error: {
        name: "RemoteShellProxyError",
        message: 'Input "missing" is not declared in wcBindable.inputs',
        code: "WC_BINDABLE_UNDECLARED_INPUT",
      },
    });
  });

  it("rejects reserved input names at set time even if allowed inputs are corrupted", () => {
    const core = new TestCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    const shell = new RemoteShellProxy(core, server) as unknown as { _allowedInputs: Set<string> };
    shell._allowedInputs.add("__proto__");

    handler!({ type: "set", name: "__proto__", value: { polluted: true }, id: "pollute" });

    expect(send).toHaveBeenCalledWith({
      type: "throw",
      id: "pollute",
      error: {
        name: "RemoteShellProxyError",
        message: 'Input "__proto__" is reserved and cannot be assigned remotely',
        code: "WC_BINDABLE_RESERVED_NAME",
      },
    });
    expect(Object.prototype).not.toHaveProperty("polluted");
  });

  it("warns and ignores reserved input names without an ack id even if allowed inputs are corrupted", () => {
    const core = new TestCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    const shell = new RemoteShellProxy(core, server) as unknown as { _allowedInputs: Set<string> };
    shell._allowedInputs.add("__proto__");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    handler!({ type: "set", name: "__proto__", value: { polluted: true } });

    expect(send).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      'RemoteShellProxy: ignored set for reserved input "__proto__"',
    );
    expect(Object.prototype).not.toHaveProperty("polluted");

    warnSpy.mockRestore();
  });

  it("logs and drops a set with an empty-string id without touching the Core", () => {
    const core = new TestCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    const warn = vi.fn();
    new RemoteShellProxy(core, server, { logger: { warn, error: vi.fn() } });
    handler!({ type: "set", name: "url", value: "/empty-id", id: "" });

    expect(send).not.toHaveBeenCalled();
    expect(core.url).not.toBe("/empty-id");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("malformed id"));
  });

  it("isolates setter exceptions so the message handler survives", () => {
    class ThrowingSetterCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        inputs: [{ name: "value" }],
      };
      set value(_v: unknown) {
        throw new Error("invalid");
      }
      get value(): unknown {
        return undefined;
      }
    }

    const core = new ThrowingSetterCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    // Must not throw — the exception should be caught inside the handler.
    expect(() => handler!({ type: "set", name: "value", value: "bad" })).not.toThrow();

    // Developer-visible log captures the failure.
    expect(errorSpy).toHaveBeenCalled();
    const call = errorSpy.mock.calls[0];
    expect(String(call[0])).toContain("value");
    expect((call[1] as Error).message).toBe("invalid");

    // Handler still alive — subsequent sync request is processed.
    handler!({ type: "sync" });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "sync", values: {}, capabilities: expect.objectContaining({ setAck: true }) }));

    errorSpy.mockRestore();
  });

  it("returns throw for acknowledged sets whose setters throw", () => {
    class ThrowingSetterCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        inputs: [{ name: "value" }],
      };
      set value(_v: unknown) {
        throw new TypeError("invalid");
      }
      get value(): unknown {
        return undefined;
      }
    }

    const core = new ThrowingSetterCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);
    handler!({ type: "set", name: "value", value: "bad", id: "set-throw" });

    expect(send).toHaveBeenCalledWith({
      type: "throw",
      id: "set-throw",
      error: expect.objectContaining({
        name: "TypeError",
        message: "invalid",
      }),
    });
  });

  it("falls back to a serializable throw payload for non-serializable setter failures", () => {
    class ThrowingSetterCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        inputs: [{ name: "value" }],
      };
      set value(_v: unknown) {
        throw 1n;
      }
      get value(): unknown {
        return undefined;
      }
    }

    const core = new ThrowingSetterCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);
    handler!({ type: "set", name: "value", value: "bad", id: "set-bigint" });

    expect(send).toHaveBeenCalledWith({
      type: "throw",
      id: "set-bigint",
      error: {
        name: "NonErrorThrow",
        message: "1",
      },
    });
  });

  it("sends throw message when async cmd rejects", async () => {
    class FailCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        commands: [{ name: "fail", async: true }],
      };
      async fail(): Promise<never> {
        throw new Error("something went wrong");
      }
    }

    const core = new FailCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);
    handler!({ type: "cmd", name: "fail", id: "4", args: [] });

    await flush();

    expect(send).toHaveBeenCalledWith({
      type: "throw",
      id: "4",
      error: expect.objectContaining({
        name: "Error",
        message: "something went wrong",
      }),
    });
  });

  it("canonicalizes non-Error async rejections", async () => {
    class StringRejectCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        commands: [{ name: "fail" }],
      };

      async fail(): Promise<never> {
        throw "plain failure";
      }
    }

    const core = new StringRejectCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server, { includeCause: true });
    handler!({ type: "cmd", name: "fail", id: "string-async", args: [] });

    await flush();

    expect(send).toHaveBeenCalledWith({
      type: "throw",
      id: "string-async",
      error: { name: "NonErrorThrow", message: "plain failure", cause: "plain failure" },
    });
  });

  it("falls back to a serializable throw payload for non-serializable async rejections", async () => {
    const circular: { self?: unknown } = {};
    circular.self = circular;

    class CircularRejectCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        commands: [{ name: "fail" }],
      };

      async fail(): Promise<never> {
        throw circular;
      }
    }

    const core = new CircularRejectCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);
    handler!({ type: "cmd", name: "fail", id: "circular-async", args: [] });

    await flush();

    expect(send).toHaveBeenCalledWith({
      type: "throw",
      id: "circular-async",
      error: {
        name: "NonErrorThrow",
        message: "[object Object]",
      },
    });
  });

  it("sends throw message when sync cmd throws", () => {
    class ThrowCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        commands: [{ name: "boom" }],
      };
      boom(): never {
        throw new Error("sync error");
      }
    }

    const core = new ThrowCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server);
    handler!({ type: "cmd", name: "boom", id: "5", args: [] });

    expect(send).toHaveBeenCalledWith({
      type: "throw",
      id: "5",
      error: expect.objectContaining({
        name: "Error",
        message: "sync error",
      }),
    });
  });

  it("serializes thrown Error objects with name, message, and stack", () => {
    class CustomRemoteError extends Error {
      constructor(message: string) {
        super(message);
        this.name = "CustomRemoteError";
      }
    }

    class ThrowCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        commands: [{ name: "boom" }],
      };
      boom(): never {
        throw new CustomRemoteError("structured failure");
      }
    }

    const core = new ThrowCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server, { includeStack: true });
    handler!({ type: "cmd", name: "boom", id: "structured", args: [] });

    expect(send).toHaveBeenCalledWith({
      type: "throw",
      id: "structured",
      error: expect.objectContaining({
        name: "CustomRemoteError",
        message: "structured failure",
        stack: expect.any(String),
      }),
    });
  });

  it("serializes a JSON-safe Error cause", () => {
    class ThrowCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        commands: [{ name: "boom" }],
      };
      boom(): never {
        throw new Error("sync error", { cause: { status: 503, retryable: true } });
      }
    }

    const core = new ThrowCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server, { includeCause: true });
    handler!({ type: "cmd", name: "boom", id: "structured-cause", args: [] });

    expect(send).toHaveBeenCalledWith({
      type: "throw",
      id: "structured-cause",
      error: expect.objectContaining({
        name: "Error",
        message: "sync error",
        cause: { status: 503, retryable: true },
      }),
    });
  });

  it("serializes nested Error cause chains recursively", () => {
    class ThrowCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        commands: [{ name: "boom" }],
      };
      boom(): never {
        const root = new Error("root cause", { cause: { status: 503 } });
        const middle = new Error("middle cause", { cause: root });
        throw new Error("top level", { cause: middle });
      }
    }

    const core = new ThrowCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server, { includeCause: true });
    handler!({ type: "cmd", name: "boom", id: "nested-cause", args: [] });

    expect(send).toHaveBeenCalledWith({
      type: "throw",
      id: "nested-cause",
      error: expect.objectContaining({
        name: "Error",
        message: "top level",
        cause: expect.objectContaining({
          name: "Error",
          message: "middle cause",
          cause: expect.objectContaining({
            name: "Error",
            message: "root cause",
            cause: { status: 503 },
          }),
        }),
      }),
    });
  });

  it("omits a cause that cycles back to an Error being serialized", () => {
    class CyclicCauseCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        commands: [{ name: "boom" }],
      };

      boom(): never {
        const error = new Error("cycle root") as Error & { cause?: unknown };
        error.cause = error;
        throw error;
      }
    }

    const core = new CyclicCauseCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server, { includeCause: true });
    handler!({ type: "cmd", name: "boom", id: "cyclic-cause", args: [] });

    expect(send).toHaveBeenCalledWith({
      type: "throw",
      id: "cyclic-cause",
      error: expect.objectContaining({ name: "Error", message: "cycle root" }),
    });
    expect(send.mock.calls[0][0].error).not.toHaveProperty("cause");
  });

  it("serializes errors even when stack is missing", () => {
    class NoStackCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        commands: [{ name: "boom" }],
      };

      boom(): never {
        const error = new Error("no stack");
        (error as Error & { stack?: string }).stack = undefined;
        throw error;
      }
    }

    const core = new NoStackCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server, { includeStack: true });
    handler!({ type: "cmd", name: "boom", id: "no-stack", args: [] });

    expect(send).toHaveBeenCalledWith({
      type: "throw",
      id: "no-stack",
      error: {
        name: "Error",
        message: "no stack",
      },
    });
  });

  it("returns false from internal safeSend after dispose", () => {
    const core = new TestCore();
    const server: ServerTransport = {
      send: vi.fn(),
      onMessage: () => {},
    };

    const shell = new RemoteShellProxy(core, server) as unknown as {
      dispose(): void;
      _safeSend(message: ClientMessage, context: string): boolean;
    };

    shell.dispose();

    expect(shell._safeSend({ type: "sync" }, "after dispose")).toBe(false);
  });

  it("omits a nested Error's cause that is not a JsonValue", () => {
    class ThrowCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        commands: [{ name: "boom" }],
      };
      boom(): never {
        const nested = new Error("nested", { cause: { toJSON: () => { throw new Error("bad json"); } } });
        throw new Error("top", { cause: nested });
      }
    }

    const core = new ThrowCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server, { includeCause: true });
    handler!({ type: "cmd", name: "boom", id: "non-json-cause", args: [] });

    expect(send).toHaveBeenCalledWith({
      type: "throw",
      id: "non-json-cause",
      error: expect.objectContaining({
        name: "Error",
        message: "top",
        cause: expect.objectContaining({ name: "Error", message: "nested" }),
      }),
    });
    expect(send.mock.calls[0][0].error.cause).not.toHaveProperty("cause");
  });

  it("canonicalizes non-Error sync throws", () => {
    class StringThrowCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        commands: [{ name: "boom" }],
      };

      boom(): never {
        throw "plain sync failure";
      }
    }

    const core = new StringThrowCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    new RemoteShellProxy(core, server, { includeCause: true });
    handler!({ type: "cmd", name: "boom", id: "string-sync", args: [] });

    expect(send).toHaveBeenCalledWith({
      type: "throw",
      id: "string-sync",
      error: { name: "NonErrorThrow", message: "plain sync failure", cause: "plain sync failure" },
    });
  });

  it("stops forwarding events after dispose()", () => {
    const core = new TestCore();
    const send = vi.fn();
    const server: ServerTransport = {
      send,
      onMessage: () => {},
    };

    const shell = new RemoteShellProxy(core, server);
    shell.dispose();

    core.dispatchEvent(new CustomEvent("test:value-changed", { detail: "ignored" }));
    expect(send).not.toHaveBeenCalled();
  });

  it("drops inbound client messages after dispose()", () => {
    const core = new TestCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    const shell = new RemoteShellProxy(core, server);
    shell.dispose();

    // set: Core must not be mutated via a post-dispose message.
    handler!({ type: "set", name: "url", value: "/should-not-apply" });
    expect(core.url).toBe("");

    // cmd: no response must be sent, and the method must not be invoked.
    const spy = vi.spyOn(core, "abort");
    handler!({ type: "cmd", name: "abort", id: "late", args: [] });
    expect(spy).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();

    // sync: no response must be sent either.
    handler!({ type: "sync" });
    expect(send).not.toHaveBeenCalled();
  });

  it("disposes the transport when shell is disposed", () => {
    const core = new TestCore();
    const dispose = vi.fn();
    const server: ServerTransport = {
      send: () => {},
      onMessage: () => {},
      dispose,
    };

    const shell = new RemoteShellProxy(core, server);
    shell.dispose();

    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("swallows async cmd resolution arriving after dispose()", async () => {
    let resolveFetch: ((value: unknown) => void) | null = null;
    class SlowCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        commands: [{ name: "slow", async: true }],
      };
      slow(): Promise<unknown> {
        return new Promise((resolve) => { resolveFetch = resolve; });
      }
    }

    const core = new SlowCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    const shell = new RemoteShellProxy(core, server);

    // Kick off an in-flight command.
    handler!({ type: "cmd", name: "slow", id: "99", args: [] });
    // Dispose before the command resolves.
    shell.dispose();
    // Now resolve the Promise — the `.then` must not send anything.
    resolveFetch!("too-late");
    await flush();
    await flush();

    expect(send).not.toHaveBeenCalled();
  });

  it("does not log when an async cmd rejects after dispose()", async () => {
    let rejectFetch: ((reason?: unknown) => void) | null = null;
    class SlowCore extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        commands: [{ name: "slow", async: true }],
      };
      slow(): Promise<unknown> {
        return new Promise((_resolve, reject) => { rejectFetch = reject; });
      }
    }

    const core = new SlowCore();
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const shell = new RemoteShellProxy(core, server);
    handler!({ type: "cmd", name: "slow", id: "reject-after-dispose", args: [] });

    shell.dispose();
    rejectFetch!(new Error("too-late"));
    await flush();
    await flush();

    expect(send).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();

    errorSpy.mockRestore();
  });

  it("dispose() is idempotent", () => {
    const core = new TestCore();
    const server: ServerTransport = {
      send: () => {},
      onMessage: () => {},
    };
    const shell = new RemoteShellProxy(core, server);
    expect(() => {
      shell.dispose();
      shell.dispose();
    }).not.toThrow();
  });

  it("auto-disposes when the server transport closes", () => {
    const core = new TestCore();
    const send = vi.fn();
    let closeHandler: (() => void) | null = null;
    const server: ServerTransport = {
      send,
      onMessage: () => {},
      onClose: (handler) => { closeHandler = handler; },
    };

    new RemoteShellProxy(core, server);
    closeHandler!();

    core.dispatchEvent(new CustomEvent("test:value-changed", { detail: "ignored" }));

    expect(send).not.toHaveBeenCalled();
  });

  describe("undefinedProperties on sync", () => {
    it("lists declared properties whose getter returned undefined", () => {
      class MixedUndefinedCore extends EventTarget {
        static wcBindable: WcBindableDeclaration = {
          protocol: "wc-bindable",
          version: 1,
          properties: [
            { name: "ready", event: "mixed:ready" },
            { name: "value", event: "mixed:value" },
            { name: "status", event: "mixed:status" },
          ],
        };
        get ready(): boolean { return true; }
        get value(): undefined { return undefined; }
        get status(): undefined { return undefined; }
      }

      const core = new MixedUndefinedCore();
      const send = vi.fn();
      let handler: ((msg: ClientMessage) => void) | null = null;
      new RemoteShellProxy(core, { send, onMessage: (h) => { handler = h; } });
      handler!({ type: "sync" });

      expect(send).toHaveBeenCalledWith(expect.objectContaining({
        type: "sync",
        values: { ready: true },
        capabilities: expect.objectContaining({ setAck: true }),
        undefinedProperties: ["value", "status"],
      }));
    });

    it("omits the field when every declared property has a concrete value", () => {
      class AllDefinedCore extends EventTarget {
        static wcBindable: WcBindableDeclaration = {
          protocol: "wc-bindable",
          version: 1,
          properties: [{ name: "value", event: "all:value" }],
        };
        get value(): number { return 42; }
      }

      const core = new AllDefinedCore();
      const send = vi.fn();
      let handler: ((msg: ClientMessage) => void) | null = null;
      new RemoteShellProxy(core, { send, onMessage: (h) => { handler = h; } });
      handler!({ type: "sync" });

      const payload = send.mock.calls[0]?.[0];
      expect(payload).toEqual(expect.objectContaining({
        type: "sync",
        values: { value: 42 },
        capabilities: expect.objectContaining({ setAck: true }),
      }));
      expect(payload).not.toHaveProperty("undefinedProperties");
    });

    it("does not include a property in both undefinedProperties and getterFailures", () => {
      class MixedFailureCore extends EventTarget {
        static wcBindable: WcBindableDeclaration = {
          protocol: "wc-bindable",
          version: 1,
          properties: [
            { name: "ok", event: "mixed:ok" },
            { name: "undef", event: "mixed:undef" },
            { name: "bad", event: "mixed:bad" },
          ],
        };
        get ok(): string { return "hello"; }
        get undef(): undefined { return undefined; }
        get bad(): never { throw new Error("boom"); }
      }

      const core = new MixedFailureCore();
      const send = vi.fn();
      let handler: ((msg: ClientMessage) => void) | null = null;
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        new RemoteShellProxy(core, { send, onMessage: (h) => { handler = h; } });
        handler!({ type: "sync" });
      } finally {
        errorSpy.mockRestore();
      }

      expect(send).toHaveBeenCalledWith(expect.objectContaining({
        type: "sync",
        values: { ok: "hello" },
        capabilities: expect.objectContaining({ setAck: true }),
        getterFailures: ["bad"],
        undefinedProperties: ["undef"],
      }));
    });
  });

  describe("maxSyncUpdateBuffer", () => {
    it("logs a warning once when the sync update buffer exceeds the limit", () => {
      // A getter that fires several same-name update events while sync is
      // building its snapshot, so the queue fills beyond the cap.
      class ChattyGetterCore extends EventTarget {
        static wcBindable: WcBindableDeclaration = {
          protocol: "wc-bindable",
          version: 1,
          properties: [
            { name: "value", event: "chatty:value" },
            { name: "status", event: "chatty:status" },
          ],
        };

        get value(): string {
          for (let i = 0; i < 5; i++) {
            this.dispatchEvent(new CustomEvent("chatty:status", { detail: `n${i}` }));
          }
          return "ok";
        }

        get status(): string {
          return "current";
        }
      }

      const core = new ChattyGetterCore();
      let handler: ((msg: ClientMessage) => void) | null = null;
      const server: ServerTransport = {
        send: () => {},
        onMessage: (h) => { handler = h; },
      };

      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        new RemoteShellProxy(core, server, { maxSyncUpdateBuffer: 2 });
        handler!({ type: "sync" });

        // Fires once per sync cycle, even though the buffer crossed the limit
        // multiple times within a single snapshot build.
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0]?.[0]).toMatch(/maxSyncUpdateBuffer=2/);
      } finally {
        warn.mockRestore();
      }
    });

    it("does not warn when the buffer stays within the limit", () => {
      const core = new TestCore();
      const { server } = createSyncTransportPair();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        new RemoteShellProxy(core, server, { maxSyncUpdateBuffer: 100 });
        // No sync request → no buffering activity.
        expect(warn).not.toHaveBeenCalled();
      } finally {
        warn.mockRestore();
      }
    });

    it("rejects invalid limit values at construction", () => {
      const { server } = createSyncTransportPair();
      for (const bad of [0, -1, 1.5, NaN]) {
        expect(() => new RemoteShellProxy(new TestCore(), server, {
          maxSyncUpdateBuffer: bad,
        })).toThrow(/maxSyncUpdateBuffer must be a positive integer/);
      }
    });
  });

  describe("logger injection", () => {
    it("routes dropped set warnings through a custom logger instead of console", () => {
      class StrictInputCore extends EventTarget {
        static wcBindable: WcBindableDeclaration = {
          protocol: "wc-bindable",
          version: 1,
          properties: [],
          inputs: [{ name: "allowed" }],
        };
      }
      const core = new StrictInputCore();
      let handler: ((msg: ClientMessage) => void) | null = null;
      const server: ServerTransport = {
        send: () => {},
        onMessage: (h) => { handler = h; },
      };
      const warnCalls: unknown[][] = [];
      const errorCalls: unknown[][] = [];
      const logger = {
        warn: (...args: unknown[]) => warnCalls.push(args),
        error: (...args: unknown[]) => errorCalls.push(args),
      };

      const originalWarn = console.warn;
      console.warn = () => {
        throw new Error("console.warn must not be touched when a logger is injected");
      };
      try {
        new RemoteShellProxy(core, server, { logger });
        handler!({ type: "set", name: "undeclared", value: 1 });

        expect(warnCalls.length).toBe(1);
        expect(warnCalls[0]?.[0]).toMatch(/ignored set for undeclared input "undeclared"/);
        expect(errorCalls).toEqual([]);
      } finally {
        console.warn = originalWarn;
      }
    });

    it("routes getter-failure errors through a custom logger instead of console", () => {
      class BadGetterCore extends EventTarget {
        static wcBindable: WcBindableDeclaration = {
          protocol: "wc-bindable",
          version: 1,
          properties: [{ name: "bad", event: "bad:changed" }],
        };
        get bad(): never { throw new Error("boom"); }
      }
      const core = new BadGetterCore();
      let handler: ((msg: ClientMessage) => void) | null = null;
      const server: ServerTransport = {
        send: () => {},
        onMessage: (h) => { handler = h; },
      };
      const warnCalls: unknown[][] = [];
      const errorCalls: unknown[][] = [];
      const logger = {
        warn: (...args: unknown[]) => warnCalls.push(args),
        error: (...args: unknown[]) => errorCalls.push(args),
      };

      const originalError = console.error;
      console.error = () => {
        throw new Error("console.error must not be touched when a logger is injected");
      };
      try {
        new RemoteShellProxy(core, server, { logger });
        handler!({ type: "sync" });

        expect(errorCalls.length).toBe(1);
        expect(errorCalls[0]?.[0]).toMatch(/getter for "bad" threw during sync/);
      } finally {
        console.error = originalError;
      }
    });
  });
});

// SPEC-extensions.md § Error envelope, "Security note on `stack` and `cause`":
// both fields are omitted unless the shell opts in.
describe("throw envelope disclosure (includeStack / includeCause)", () => {
  const declaration: WcBindableDeclaration = {
    protocol: "wc-bindable",
    version: 1,
    properties: [],
    inputs: [{ name: "strict" }],
    commands: [{ name: "boom" }, { name: "boomAsync", async: true }, { name: "plain" }, { name: "watched" }],
  };

  function setup(options?: ConstructorParameters<typeof RemoteShellProxy>[2]) {
    const reads: string[] = [];
    class Core extends EventTarget {
      static wcBindable = declaration;
      set strict(_value: unknown) {
        throw new Error("rejected", { cause: { tenant: 42 } });
      }
      boom(): never {
        const root = new Error("downstream", { cause: { dsn: "postgres://app:secret@db/prod" } });
        throw new Error("top", { cause: root });
      }
      async boomAsync(): Promise<never> {
        throw new Error("async top", { cause: { token: "abc" } });
      }
      plain(): never {
        throw { status: 503, body: "internal" };
      }
      watched(): never {
        const error = new Error("watched");
        Object.defineProperty(error, "stack", { get() { reads.push("stack"); return "at secret (/srv/app.js:1:1)"; } });
        Object.defineProperty(error, "cause", { get() { reads.push("cause"); return { secret: true }; } });
        throw error;
      }
    }
    const send = vi.fn();
    let handler: ((msg: ClientMessage) => void) | null = null;
    const server: ServerTransport = { send, onMessage: (h) => { handler = h; } };
    new RemoteShellProxy(new Core(), server, options);
    const errorOf = (id: string) =>
      (send.mock.calls.find(([msg]) => msg.type === "throw" && msg.id === id)?.[0] as { error: Record<string, unknown> }).error;
    return { deliver: (msg: ClientMessage) => handler!(msg), errorOf, reads };
  }

  it("omits stack and cause by default, for sync throws, async rejections and setter throws", async () => {
    const { deliver, errorOf } = setup();
    deliver({ type: "cmd", name: "boom", id: "sync", args: [] });
    deliver({ type: "cmd", name: "boomAsync", id: "async", args: [] });
    deliver({ type: "set", name: "strict", value: 1, id: "set" });
    await flush();

    expect(errorOf("sync")).toEqual({ name: "Error", message: "top" });
    expect(errorOf("async")).toEqual({ name: "Error", message: "async top" });
    expect(errorOf("set")).toEqual({ name: "Error", message: "rejected" });
  });

  it("omits the thrown value of a non-Error throw by default", () => {
    const { deliver, errorOf } = setup();
    deliver({ type: "cmd", name: "plain", id: "plain", args: [] });

    expect(errorOf("plain")).toEqual({ name: "NonErrorThrow", message: "[object Object]" });
  });

  it("does not read stack or cause when it will not send them", () => {
    const { deliver, errorOf, reads } = setup();
    deliver({ type: "cmd", name: "watched", id: "watched", args: [] });

    expect(errorOf("watched")).toEqual({ name: "Error", message: "watched" });
    expect(reads).toEqual([]);
  });

  it("sends stack only with includeStack, at the top level only", () => {
    const { deliver, errorOf } = setup({ includeStack: true });
    deliver({ type: "cmd", name: "boom", id: "sync", args: [] });

    const error = errorOf("sync");
    expect(error.stack).toEqual(expect.any(String));
    expect(error).not.toHaveProperty("cause");
  });

  it("sends cause only with includeCause, and keeps nested stacks out of it", () => {
    const { deliver, errorOf } = setup({ includeCause: true });
    deliver({ type: "cmd", name: "boom", id: "sync", args: [] });
    deliver({ type: "cmd", name: "plain", id: "plain", args: [] });

    expect(errorOf("sync")).toEqual({
      name: "Error",
      message: "top",
      cause: { name: "Error", message: "downstream", cause: { dsn: "postgres://app:secret@db/prod" } },
    });
    expect(errorOf("plain")).toEqual({
      name: "NonErrorThrow",
      message: "[object Object]",
      cause: { status: 503, body: "internal" },
    });
  });

  it("sends nested stacks when both options are set", () => {
    const { deliver, errorOf } = setup({ includeStack: true, includeCause: true });
    deliver({ type: "cmd", name: "boom", id: "sync", args: [] });

    const error = errorOf("sync") as { stack?: unknown; cause: { stack?: unknown } };
    expect(error.stack).toEqual(expect.any(String));
    expect(error.cause.stack).toEqual(expect.any(String));
  });

  it("treats only a literal true as the opt-in", () => {
    const { deliver, errorOf } = setup({ includeStack: 1, includeCause: "yes" } as never);
    deliver({ type: "cmd", name: "boom", id: "sync", args: [] });

    expect(errorOf("sync")).toEqual({ name: "Error", message: "top" });
  });
});

describe("RemoteShellProxy: a message without a string name, and something that is not a message", () => {
  class NamedCore extends EventTarget {
    static wcBindable: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [],
      inputs: [{ name: "x" }],
      commands: [{ name: "run" }],
    };
    assigned: unknown[] = [];
    calls = 0;
    set x(value: unknown) { this.assigned.push(value); }
    get x(): unknown { return undefined; }
    run(): void { this.calls++; }
  }

  function shellOver(core = new NamedCore()) {
    const sent: ServerMessage[] = [];
    let handler: ((message: ClientMessage) => void) | null = null;
    const transport: ServerTransport = {
      send: (message) => { sent.push(JSON.parse(JSON.stringify(message)) as ServerMessage); },
      onMessage: (h) => { handler = h; },
    };
    const logger = { warn: vi.fn(), error: vi.fn() };
    new RemoteShellProxy(core, transport, { logger });
    return { core, sent, logger, deliver: (message: unknown) => handler!(message as ClientMessage) };
  }

  it.each([
    ["missing", {}],
    ["a number", { name: 7 }],
    ["null", { name: null }],
  ])("answers an id-bearing set whose name is %s as malformed, not as undeclared", (_label, name) => {
    const { core, sent, deliver } = shellOver();

    deliver({ type: "set", ...name, value: 1, id: "s1" });

    expect(sent).toEqual([
      { type: "throw", id: "s1", error: expect.objectContaining({ code: "WC_BINDABLE_PROTOCOL_ERROR" }) },
    ]);
    expect(core.assigned).toEqual([]);
  });

  it("drops a fire-and-forget set without a string name, with a warning", () => {
    const { core, sent, logger, deliver } = shellOver();

    deliver({ type: "set", name: 7, value: 1 });

    expect(sent).toEqual([]);
    expect(core.assigned).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("`name` is not a string"));
  });

  it("answers a cmd without a string name as malformed and calls nothing", () => {
    const { core, sent, deliver } = shellOver();

    deliver({ type: "cmd", id: "c1", args: [] });
    deliver({ type: "cmd", name: ["run"], id: "c2", args: [] });

    expect(sent).toEqual([
      { type: "throw", id: "c1", error: expect.objectContaining({ code: "WC_BINDABLE_PROTOCOL_ERROR" }) },
      { type: "throw", id: "c2", error: expect.objectContaining({ code: "WC_BINDABLE_PROTOCOL_ERROR" }) },
    ]);
    expect(core.calls).toBe(0);
  });

  it("still answers an undeclared string name as undeclared", () => {
    const { sent, deliver } = shellOver();

    deliver({ type: "set", name: "nope", value: 1, id: "s1" });
    deliver({ type: "cmd", name: "nope", id: "c1", args: [] });

    expect(sent.map((message) => (message as { error: { code: string } }).error.code)).toEqual([
      "WC_BINDABLE_UNDECLARED_INPUT",
      "WC_BINDABLE_UNDECLARED_COMMAND",
    ]);
  });

  it.each([[null], [undefined], ["sync"], [42]])("ignores an inbound %s without throwing", (message) => {
    const { core, sent, logger, deliver } = shellOver();

    expect(() => deliver(message)).not.toThrow();

    expect(sent).toEqual([]);
    expect(core.assigned).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("not an object"));
  });

  it("keeps serving after it", () => {
    const { core, sent, deliver } = shellOver();

    deliver(null);
    deliver({ type: "set", name: "x", value: 2, id: "s1" });

    expect(core.assigned).toEqual([2]);
    expect(sent).toEqual([{ type: "return", id: "s1" }]);
  });
});
