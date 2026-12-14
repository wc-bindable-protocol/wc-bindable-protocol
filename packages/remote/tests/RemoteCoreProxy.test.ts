import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { bind, isWcBindable } from "@wc-bindable/core";
import type { WcBindableDeclaration } from "@wc-bindable/core";
import { createRemoteCoreProxy, RemoteCoreProxy } from "../src/RemoteCoreProxy.js";
import { RemoteShellProxy } from "../src/RemoteShellProxy.js";
import {
  RemoteCoreProxy as RemoteCoreProxyFromIndex,
  RemoteShellProxy as RemoteShellProxyFromIndex,
  WebSocketClientTransport,
  WebSocketServerTransport,
} from "../src/index.js";
import * as transportIndex from "../src/transport/index.js";
import type {
  ClientTransport,
  ServerMessage,
  ClientMessage,
  RemoteSerializedError,
} from "../src/types.js";
import { BASELINE_CAPABILITIES, baselineSync, createSyncTransportPair, deliverSync, manualClientTransport, TestCore } from "./_helpers.js";

describe("RemoteCoreProxy", () => {
  it("exports the public API from the package barrels", () => {
    expect(RemoteCoreProxyFromIndex).toBe(RemoteCoreProxy);
    expect(RemoteShellProxyFromIndex).toBe(RemoteShellProxy);
    expect(transportIndex.WebSocketClientTransport).toBe(WebSocketClientTransport);
    expect(transportIndex.WebSocketServerTransport).toBe(WebSocketServerTransport);
  });

  it("is recognized by isWcBindable", () => {
    const { client } = createSyncTransportPair();
    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    expect(isWcBindable(proxy)).toBe(true);
  });

  it("does not carry the Core's getters into the proxy declaration", () => {
    const coreGetter = (e: Event) => (e as CustomEvent).detail.v;
    const declWithGetter: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [
        { name: "value", event: "t:v", getter: coreGetter },
        { name: "other", event: "t:o" },
      ],
    };
    const { client } = createSyncTransportPair();
    const proxy = createRemoteCoreProxy(declWithGetter, client);
    const proxyDecl = (proxy.constructor as unknown as { wcBindable: WcBindableDeclaration }).wcBindable;

    // The producer applies the Core's getter; the wire value is already
    // extracted. The proxy's own getter only restores an `undefined` that an
    // event's `detail` cannot hold, and it is the same for every property.
    expect(proxyDecl.properties[0].getter).not.toBe(coreGetter);
    expect(proxyDecl.properties[0].getter).toBe(proxyDecl.properties[1].getter);
    const getter = proxyDecl.properties[0].getter!;
    expect(getter(new CustomEvent("x", { detail: { v: 1 } }))).toEqual({ v: 1 });
    expect(getter(new CustomEvent("x", { detail: null }))).toBe(null);
  });

  it("isolates wcBindable per proxy — multiple proxies with different declarations coexist", () => {
    const declA: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "alpha", event: "a:changed" }],
    };
    const declB: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "beta", event: "b:changed" }],
    };

    // Wire up transports that deliver event messages to the proxies.
    let handlerA: ((msg: ServerMessage) => void) | null = null;
    let handlerB: ((msg: ServerMessage) => void) | null = null;
    const clientA: ClientTransport = {
      send: () => {},
      onMessage: (h) => { handlerA = h; },
    };
    const clientB: ClientTransport = {
      send: () => {},
      onMessage: (h) => { handlerB = h; },
    };

    const proxyA = createRemoteCoreProxy(declA, clientA);
    const proxyB = createRemoteCoreProxy(declB, clientB);
    handlerA!(baselineSync(declA));
    handlerB!(baselineSync(declB));

    const declOfA = (proxyA.constructor as unknown as { wcBindable: WcBindableDeclaration }).wcBindable;
    const declOfB = (proxyB.constructor as unknown as { wcBindable: WcBindableDeclaration }).wcBindable;

    // Each proxy has its own declaration — not overwritten by the other.
    expect(declOfA.properties[0].name).toBe("alpha");
    expect(declOfB.properties[0].name).toBe("beta");

    // bind() subscribes to the correct events for each proxy.
    const onUpdateA = vi.fn();
    const onUpdateB = vi.fn();
    bind(proxyA, onUpdateA);
    bind(proxyB, onUpdateB);

    // Deliver events via transport (simulating server-side events).
    handlerA!({ type: "update", name: "alpha", value: 1 });
    handlerB!({ type: "update", name: "beta", value: 2 });

    expect(onUpdateA).toHaveBeenCalledWith("alpha", 1);
    expect(onUpdateB).toHaveBeenCalledWith("beta", 2);
    expect(onUpdateA).not.toHaveBeenCalledWith("beta", expect.anything());
    expect(onUpdateB).not.toHaveBeenCalledWith("alpha", expect.anything());
  });

  it("sends sync request on construction", () => {
    const send = vi.fn();
    const client: ClientTransport = {
      send,
      onMessage: () => {},
    };
    createRemoteCoreProxy(TestCore.wcBindable, client);
    expect(send).toHaveBeenCalledWith({ type: "sync" });
  });

  it("routes initial sync send failures through the shared transport failure path", () => {
    const dispose = vi.fn();
    const client: ClientTransport = {
      send: () => {
        throw new Error("initial sync failed");
      },
      onMessage: () => {},
      dispose,
    };

    expect(() => createRemoteCoreProxy(TestCore.wcBindable, client)).toThrow("initial sync failed");
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("populates cache and dispatches events on sync response", () => {
    const { client } = createSyncTransportPair();
    // Manually wire: server responds to sync with values.
    const serverSend = vi.fn();
    let serverHandler: ((msg: ClientMessage) => void) | null = null;
    const clientTransport: ClientTransport = {
      send: (msg) => { if (serverHandler) serverHandler(msg); },
      onMessage: (handler) => {
        // Wrap: when server sends, deliver to handler.
        serverSend.mockImplementation((m: ServerMessage) => handler(m));
      },
    };
    // Set up: server responds to sync.
    serverHandler = (msg) => {
      if (msg.type === "sync") {
        serverSend(baselineSync(TestCore.wcBindable, { value: "hello", loading: false }));
      }
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, clientTransport);
    const onUpdate = vi.fn();
    bind(proxy, onUpdate);

    // Initial sync values should have been delivered.
    expect(onUpdate).toHaveBeenCalledWith("value", "hello");
    expect(onUpdate).toHaveBeenCalledWith("loading", false);
  });

  it("forwards set() as a set message", () => {
    const send = vi.fn();
    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };
    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    deliverSync(handler);
    proxy.set("url", "/api/data");
    expect(send).toHaveBeenCalledWith({ type: "set", name: "url", value: "/api/data" });
  });

  it("setWithAck() sends a set message with an id and resolves on return", async () => {
    const send = vi.fn();
    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    // Drive the proxy out of PreSync so `setWithAck` takes the steady-state
    // path (immediate wire send) rather than queueing for the first sync.
    deliverSync(handler);
    const pending = proxy.setWithAck("url", "/api/ack");

    expect(send).toHaveBeenLastCalledWith({
      type: "set",
      name: "url",
      value: "/api/ack",
      id: expect.any(String),
    });

    const requestId = (send.mock.calls.at(-1)?.[0] as { id?: string } | undefined)?.id as string;
    handler!({ type: "return", id: requestId, value: undefined });

    await expect(pending).resolves.toBeUndefined();
  });

  it("setWithAck() rejects on throw response", async () => {
    const send = vi.fn();
    let handler: ((msg: ServerMessage) => void) | null = null;
    const remoteError: RemoteSerializedError = { name: "TypeError", message: "invalid url" };
    const client: ClientTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    deliverSync(handler);
    const pending = proxy.setWithAck("url", 123);
    const requestId = (send.mock.calls.at(-1)?.[0] as { id?: string } | undefined)?.id as string;

    handler!({
      type: "throw",
      id: requestId,
      error: remoteError,
    });

    const error = await pending.catch((err) => err);

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("TypeError");
    expect(error.message).toBe("invalid url");
    expect((error as Error & { cause?: unknown }).cause).toBe(remoteError);
  });

  it("rejects setWithAckOptions() immediately when the signal is already aborted", async () => {
    const send = vi.fn();
    const client: ClientTransport = {
      send,
      onMessage: () => {},
    };
    const controller = new AbortController();
    controller.abort();

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);

    await expect(proxy.setWithAckOptions("url", "/api/ack", { signal: controller.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("rejects setWithAckOptions() when aborted in flight and clears pending state", async () => {
    const send = vi.fn();
    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };
    const controller = new AbortController();

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    deliverSync(handler);
    const pendingSet = proxy.setWithAckOptions("url", "/api/ack", { signal: controller.signal });

    controller.abort();

    await expect(pendingSet).rejects.toMatchObject({ name: "AbortError" });

    const pending = Reflect.getOwnPropertyDescriptor(proxy, "_pending")?.value as Map<string, unknown>;
    expect(pending.size).toBe(0);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "set", name: "url", value: "/api/ack" }));
  });

  it("times out pending setWithAck() requests by default and clears pending state", async () => {
    vi.useFakeTimers();
    try {
      const send = vi.fn();
      let handler: ((msg: ServerMessage) => void) | null = null;
      const client: ClientTransport = {
        send,
        onMessage: (h) => { handler = h; },
      };

      const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
      deliverSync(handler);
      const pendingSet = expect(proxy.setWithAck("url", "/api/ack")).rejects.toMatchObject({
        name: "TimeoutError",
        message: 'RemoteCoreProxy: setWithAck("url") timed out after 30000ms',
      });

      await vi.advanceTimersByTimeAsync(30_000);

      await pendingSet;

      const pending = Reflect.getOwnPropertyDescriptor(proxy, "_pending")?.value as Map<string, unknown>;
      expect(pending.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("throws on set() for undeclared inputs without sending", () => {
    const send = vi.fn();
    const client: ClientTransport = {
      send,
      onMessage: () => {},
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);

    expect(() => proxy.set("value", "nope")).toThrow(
      'RemoteCoreProxy: input "value" is not declared in wcBindable.inputs',
    );
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("rejects setWithAckOptions() for undeclared inputs without sending", async () => {
    const send = vi.fn();
    const client: ClientTransport = {
      send,
      onMessage: () => {},
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    const pending = proxy.setWithAckOptions("value", "nope", {});

    expect(pending).toBeInstanceOf(Promise);
    await expect(pending).rejects.toThrow(
      'RemoteCoreProxy: input "value" is not declared in wcBindable.inputs',
    );
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("validates input name on set() even after transport close or dispose", () => {
    let closeHandler: (() => void) | null = null;
    const client: ClientTransport = {
      send: () => {},
      onMessage: () => {},
      onClose: (h) => { closeHandler = h; },
    };

    const closedProxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    closeHandler!();
    expect(() => closedProxy.set("typo", "nope")).toThrow(
      'RemoteCoreProxy: input "typo" is not declared in wcBindable.inputs',
    );

    const disposedProxy = createRemoteCoreProxy(TestCore.wcBindable, {
      send: () => {},
      onMessage: () => {},
    });
    disposedProxy.dispose();
    expect(() => disposedProxy.set("typo", "nope")).toThrow(
      'RemoteCoreProxy: input "typo" is not declared in wcBindable.inputs',
    );
  });

  it("validates command name on invoke() and rejects without sending", async () => {
    const send = vi.fn();
    const client: ClientTransport = {
      send,
      onMessage: () => {},
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);

    await expect(proxy.invoke("missingCommand")).rejects.toThrow(
      'RemoteCoreProxy: command "missingCommand" is not declared in wcBindable.commands',
    );
    // the only send() that happened is the initial "sync"
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toEqual({ type: "sync" });
  });

  it("validates command name on invoke() even after transport close or dispose", async () => {
    let closeHandler: (() => void) | null = null;
    const client: ClientTransport = {
      send: () => {},
      onMessage: () => {},
      onClose: (h) => { closeHandler = h; },
    };

    const closedProxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    closeHandler!();
    await expect(closedProxy.invoke("typo")).rejects.toThrow(
      'RemoteCoreProxy: command "typo" is not declared in wcBindable.commands',
    );

    const disposedProxy = createRemoteCoreProxy(TestCore.wcBindable, {
      send: () => {},
      onMessage: () => {},
    });
    disposedProxy.dispose();
    await expect(disposedProxy.invoke("typo")).rejects.toThrow(
      'RemoteCoreProxy: command "typo" is not declared in wcBindable.commands',
    );
  });

  it("forwards direct assignment for declared inputs as a set message", () => {
    const send = vi.fn();
    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client) as RemoteCoreProxy & { url: string };
    deliverSync(handler);
    proxy.url = "/api/direct";

    expect(send).toHaveBeenCalledWith({ type: "set", name: "url", value: "/api/direct" });
  });

  it("throws on direct assignment to declared non-input properties", () => {
    const client: ClientTransport = {
      send: () => {},
      onMessage: () => {},
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client) as RemoteCoreProxy & { value: unknown };

    expect(() => {
      proxy.value = "local";
    }).toThrow('RemoteCoreProxy: declared property "value" is read-only; only wcBindable.inputs are assignable');
  });

  it("rejects assignment to declared properties that collide with inherited members", () => {
    const declWithCollision: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "toString", event: "test:to-string" }],
    };

    const client: ClientTransport = {
      send: () => {},
      onMessage: () => {},
    };

    const proxy = createRemoteCoreProxy(declWithCollision, client) as RemoteCoreProxy & { toString: unknown };

    expect(() => {
      proxy.toString = "local";
    }).toThrow('RemoteCoreProxy: declared property "toString" is read-only; only wcBindable.inputs are assignable');
  });

  it("forwards invoke() as a cmd message and resolves on return", async () => {
    let handler: ((msg: ServerMessage) => void) | null = null;
    const send = vi.fn();
    const client: ClientTransport = {
      send: (msg) => {
        send(msg);
        // Simulate server returning result.
        if (msg.type === "cmd") {
          handler!({ type: "return", id: msg.id, value: "result" });
        }
      },
      onMessage: (h) => { handler = h; },
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    deliverSync(handler);
    const result = await proxy.invoke("doFetch");
    expect(result).toBe("result");
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ type: "cmd", name: "doFetch", args: [] }),
    );
  });

  it("uses crypto.randomUUID() for command ids when available", async () => {
    let handler: ((msg: ServerMessage) => void) | null = null;
    const send = vi.fn();
    const client: ClientTransport = {
      send: (msg) => {
        send(msg);
        if (msg.type === "cmd") {
          handler!({ type: "return", id: msg.id, value: "uuid-result" });
        }
      },
      onMessage: (h) => { handler = h; },
    };

    const randomUuidSpy = vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue("cmd-uuid" as ReturnType<typeof crypto.randomUUID>);

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    deliverSync(handler);

    await expect(proxy.invoke("doFetch")).resolves.toBe("uuid-result");
    expect(send).toHaveBeenCalledWith({ type: "cmd", name: "doFetch", id: "cmd-uuid", args: [] });

    randomUuidSpy.mockRestore();
  });

  it("falls back to incrementing command ids when crypto.randomUUID is unavailable", async () => {
    let handler: ((msg: ServerMessage) => void) | null = null;
    const send = vi.fn();
    const client: ClientTransport = {
      send: (msg) => {
        send(msg);
        if (msg.type === "cmd") {
          handler!({ type: "return", id: msg.id, value: "fallback-id" });
        }
      },
      onMessage: (h) => { handler = h; },
    };
    const originalCrypto = globalThis.crypto;

    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      value: { ...originalCrypto, randomUUID: undefined },
    });

    try {
      const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
      deliverSync(handler);
      await expect(proxy.invoke("doFetch")).resolves.toBe("fallback-id");
      expect(send).toHaveBeenCalledWith({ type: "cmd", name: "doFetch", id: "1", args: [] });
    } finally {
      Object.defineProperty(globalThis, "crypto", {
        configurable: true,
        value: originalCrypto,
      });
    }
  });

  it("rejects invoke() with a protocol error when a throw envelope carries a raw value instead of an error object", async () => {
    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send: (msg) => {
        if (msg.type === "cmd") {
          handler!({ type: "throw", id: msg.id, error: "boom" });
        }
      },
      onMessage: (h) => { handler = h; },
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    deliverSync(handler);
    // A producer older than 0.10 forwarded a thrown non-Error as it was.
    // That is a malformed `throw` (SPEC-extensions.md § Consumer-side
    // malformed message handling): the proxy rejects with an Error it builds
    // itself, coded as a protocol error, and names what arrived.
    const error = await proxy.invoke("doFetch").catch((e: unknown) => e) as Error & { code?: string; cause?: unknown };
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe("WC_BINDABLE_PROTOCOL_ERROR");
    expect(error.name).toBe("Error");
    expect(error.message).toContain("malformed throw");
    expect(error.message).toContain('received "boom"');
    expect(error.cause).toBeUndefined();
  });

  it("revives serialized remote errors into Error instances", async () => {
    let handler: ((msg: ServerMessage) => void) | null = null;
    const remoteError: RemoteSerializedError = {
      name: "CustomRemoteError",
      message: "structured failure",
      stack: "CustomRemoteError: structured failure\n    at remote:1:1",
      cause: { status: 422, field: "url" },
    };
    const client: ClientTransport = {
      send: (msg) => {
        if (msg.type === "cmd") {
          handler!({ type: "throw", id: msg.id, error: remoteError });
        }
      },
      onMessage: (h) => { handler = h; },
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    deliverSync(handler);
    const error = await proxy.invoke("doFetch").catch((err) => err);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).toBe("CustomRemoteError");
    expect((error as Error).message).toBe("structured failure");
    expect((error as Error).stack).toBe(remoteError.stack);
    expect((error as Error & { cause?: unknown }).cause).toBe(remoteError);
  });

  it("falls back to direct cause assignment when Object.defineProperty throws during error revival", async () => {
    let handler: ((msg: ServerMessage) => void) | null = null;
    const remoteError: RemoteSerializedError = { name: "BrokenDefine", message: "fallback cause" };
    const client: ClientTransport = {
      send: (msg) => {
        if (msg.type === "cmd") {
          handler!({ type: "throw", id: msg.id, error: remoteError });
        }
      },
      onMessage: (h) => { handler = h; },
    };
    const definePropertySpy = vi.spyOn(Object, "defineProperty").mockImplementation(() => {
      throw new Error("defineProperty blocked");
    });

    try {
      const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
      deliverSync(handler);
      const error = await proxy.invoke("doFetch").catch((err) => err);

      expect(error).toBeInstanceOf(Error);
      expect((error as Error & { cause?: unknown }).cause).toBe(remoteError);
    } finally {
      definePropertySpy.mockRestore();
    }
  });

  it("dispatches update messages through bind()", () => {
    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send: () => {},
      onMessage: (h) => { handler = h; },
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    deliverSync(handler);
    const onUpdate = vi.fn();
    bind(proxy, onUpdate);

    handler!({ type: "update", name: "value", value: 42 });
    expect(onUpdate).toHaveBeenCalledWith("value", 42);
  });

  it("preserves per-property updates when Core properties share an event name", () => {
    // Mirrors MyFetchCore: `value` and `status` are driven by the same
    // server-side event but distinguished by getters. The wire protocol
    // must carry each property independently.
    const sharedDecl: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [
        { name: "value", event: "my-fetch:response", getter: (e) => (e as CustomEvent).detail.value },
        { name: "status", event: "my-fetch:response", getter: (e) => (e as CustomEvent).detail.status },
      ],
    };

    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send: () => {},
      onMessage: (h) => { handler = h; },
    };

    const proxy = createRemoteCoreProxy(sharedDecl, client);
    deliverSync(handler, { declaration: sharedDecl });
    const onUpdate = vi.fn();
    bind(proxy, onUpdate);

    handler!({ type: "update", name: "value", value: { hello: "world" } });
    handler!({ type: "update", name: "status", value: 200 });

    expect(onUpdate).toHaveBeenCalledWith("value", { hello: "world" });
    expect(onUpdate).toHaveBeenCalledWith("status", 200);
    expect((proxy as unknown as Record<string, unknown>).value).toEqual({ hello: "world" });
    expect((proxy as unknown as Record<string, unknown>).status).toBe(200);
  });

  it("ignores sync values for undeclared properties", () => {
    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send: () => {},
      onMessage: (h) => { handler = h; },
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    const onUpdate = vi.fn();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    bind(proxy, onUpdate);

    handler!(baselineSync(TestCore.wcBindable, { unknown: 123 }));

    expect(onUpdate).not.toHaveBeenCalled();
    expect((proxy as unknown as Record<string, unknown>).unknown).toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(
      'RemoteCoreProxy: ignored sync value for undeclared property "unknown"',
    );

    warnSpy.mockRestore();
  });

  it("ignores update messages for undeclared properties", () => {
    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send: () => {},
      onMessage: (h) => { handler = h; },
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    deliverSync(handler);
    const onUpdate = vi.fn();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    bind(proxy, onUpdate);

    handler!({ type: "update", name: "unknown", value: 123 });

    expect(onUpdate).not.toHaveBeenCalled();
    expect((proxy as unknown as Record<string, unknown>).unknown).toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(
      'RemoteCoreProxy: ignored update for undeclared property "unknown"',
    );

    warnSpy.mockRestore();
  });

  it("updates cache on update messages so property access works", () => {
    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send: () => {},
      onMessage: (h) => { handler = h; },
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    deliverSync(handler);
    handler!({ type: "update", name: "value", value: "cached" });

    // Property access via Proxy should return cached value.
    expect((proxy as unknown as Record<string, unknown>).value).toBe("cached");
  });

  it("prefers declared property values over inherited prototype members", () => {
    const declWithCollision: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "toString", event: "test:to-string" }],
    };

    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send: () => {},
      onMessage: (h) => { handler = h; },
    };

    const proxy = createRemoteCoreProxy(declWithCollision, client) as RemoteCoreProxy & { toString: unknown };
    deliverSync(handler, { declaration: declWithCollision });
    handler!({ type: "update", name: "toString", value: "remote-value" });

    expect(proxy.toString).toBe("remote-value");
  });

  it("does not expose internal cache fields through the proxy", () => {
    const { client } = createSyncTransportPair();
    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client) as unknown as { _values?: unknown };

    expect(proxy._values).toBeUndefined();
    expect(() => {
      proxy._values = {};
    }).toThrow('RemoteCoreProxy: cannot assign to internal property "_values"');
  });

  it("allows symbol-keyed local assignments through the proxy target", () => {
    const { client } = createSyncTransportPair();
    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client) as RemoteCoreProxy & Record<symbol, unknown>;
    const key = Symbol("local");

    proxy[key] = 123;

    expect(proxy[key]).toBe(123);
  });

  it("rejects undeclared string property assignments", () => {
    const { client } = createSyncTransportPair();
    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client) as RemoteCoreProxy & { localOnly?: unknown };

    expect(() => {
      proxy.localOnly = 123;
    }).toThrow('RemoteCoreProxy: cannot assign to undeclared property "localOnly"');
  });

  it("passes invoke arguments to the server", async () => {
    let handler: ((msg: ServerMessage) => void) | null = null;
    const send = vi.fn();
    const client: ClientTransport = {
      send: (msg) => {
        send(msg);
        if (msg.type === "cmd") {
          handler!({ type: "return", id: msg.id, value: null });
        }
      },
      onMessage: (h) => { handler = h; },
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    deliverSync(handler);
    await proxy.invoke("doFetch", "arg1", 2);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ type: "cmd", name: "doFetch", args: ["arg1", 2] }),
    );
  });

  it("rejects invokeWithOptions() immediately when the signal is already aborted", async () => {
    const send = vi.fn();
    const client: ClientTransport = {
      send,
      onMessage: () => {},
    };
    const controller = new AbortController();
    controller.abort();

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);

    await expect(proxy.invokeWithOptions("doFetch", [], { signal: controller.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("rejects the removed invokeWithOptions(name, options, ...args) form: the second argument is the argument array", async () => {
    const send = vi.fn();
    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };
    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    deliverSync(handler);
    send.mockClear();

    const legacy = proxy.invokeWithOptions as unknown as (name: string, options: object, ...args: unknown[]) => Promise<unknown>;
    await expect(legacy.call(proxy, "doFetch", { timeoutMs: 25 }, "arg1")).rejects.toMatchObject({
      code: "WC_BINDABLE_INVALID_JSON_VALUE",
      message: expect.stringContaining("args is not an array"),
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("supports invokeWithOptions(name, args, options) to avoid options/args ambiguity", async () => {
    const send = vi.fn();
    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send,
      onMessage: (next) => { handler = next; },
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    deliverSync(handler);
    const pending = proxy.invokeWithOptions("doFetch", ["arg1", 2], { timeoutMs: 25 });

    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "cmd", name: "doFetch", args: ["arg1", 2] }),
    );

    const requestId = (send.mock.calls.at(-1)?.[0] as { id?: string } | undefined)?.id as string;
    handler!({ type: "return", id: requestId, value: { ok: true } });

    await expect(pending).resolves.toEqual({ ok: true });
  });

  it("rejects invokeWithOptions() when aborted in flight and clears pending state", async () => {
    const send = vi.fn();
    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send,
      onMessage: (h) => { handler = h; },
    };
    const controller = new AbortController();

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    deliverSync(handler);
    const pendingInvoke = proxy.invokeWithOptions("doFetch", [], { signal: controller.signal });

    controller.abort();

    await expect(pendingInvoke).rejects.toMatchObject({ name: "AbortError" });

    const pending = Reflect.getOwnPropertyDescriptor(proxy, "_pending")?.value as Map<string, unknown>;
    expect(pending.size).toBe(0);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "cmd", name: "doFetch" }));
  });

  it("uses timeoutMs from invokeWithOptions() and clears pending state on timeout", async () => {
    vi.useFakeTimers();
    try {
      const send = vi.fn();
      let handler: ((msg: ServerMessage) => void) | null = null;
      const client: ClientTransport = {
        send,
        onMessage: (h) => { handler = h; },
      };

      const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
      deliverSync(handler);
      const pendingInvoke = expect(proxy.invokeWithOptions("doFetch", [], { timeoutMs: 25 })).rejects.toMatchObject({
        name: "TimeoutError",
        message: 'RemoteCoreProxy: invoke("doFetch") timed out after 25ms',
      });

      await vi.advanceTimersByTimeAsync(25);

      await pendingInvoke;

      const pending = Reflect.getOwnPropertyDescriptor(proxy, "_pending")?.value as Map<string, unknown>;
      expect(pending.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  describe("a timeoutMs that setTimeout cannot hold (#122)", () => {
    // setTimeout keeps its delay in a signed 32-bit integer and turns a
    // larger one into 1 ms, so the call would reject almost at once.
    const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;

    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    function connected() {
      const sent: { type: string; id?: string }[] = [];
      let handler: ((msg: ServerMessage) => void) | null = null;
      const proxy = createRemoteCoreProxy(TestCore.wcBindable, {
        send: (msg) => { sent.push(msg as { type: string; id?: string }); },
        onMessage: (h) => { handler = h; },
      });
      const sync = () => deliverSync(handler);
      return { proxy, sent, sync, deliver: (msg: ServerMessage) => handler!(msg) };
    }

    function watch(promise: Promise<unknown>) {
      const outcome: { settled: boolean; code?: unknown; value?: unknown } = { settled: false };
      promise.then(
        (value) => { outcome.settled = true; outcome.value = value; },
        (error: { code?: unknown }) => { outcome.settled = true; outcome.code = error.code; },
      );
      return outcome;
    }

    it.each([
      ["one past the timer's range", 2 ** 31],
      ["more than two timers long", 2 * MAX_TIMER_DELAY_MS + 5_000],
    ])("rejects at the deadline and not before it: %s", async (_label, timeoutMs) => {
      const { proxy, sync } = connected();
      sync();
      const invoked = watch(proxy.invokeWithOptions("doFetch", [], { timeoutMs }));
      const assigned = watch(proxy.setWithAckOptions("url", "/api", { timeoutMs }));

      await vi.advanceTimersByTimeAsync(timeoutMs - 1);
      expect(invoked.settled).toBe(false);
      expect(assigned.settled).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      expect(invoked.code).toBe("WC_BINDABLE_TIMEOUT");
      expect(assigned.code).toBe("WC_BINDABLE_TIMEOUT");
      expect(vi.getTimerCount()).toBe(0);
    });

    it.each([Number.MAX_SAFE_INTEGER, Number.MAX_VALUE])("waits for the reply with timeoutMs: %d, and leaves no timer behind", async (timeoutMs) => {
      const { proxy, sent, sync, deliver } = connected();
      sync();
      const outcome = watch(proxy.invokeWithOptions("doFetch", [], { timeoutMs }));

      // Into the second timer, so that it is the re-armed one that is cleared.
      await vi.advanceTimersByTimeAsync(MAX_TIMER_DELAY_MS + 1_000);
      expect(outcome.settled).toBe(false);

      deliver({ type: "return", id: sent.at(-1)!.id!, value: "done" });
      await vi.advanceTimersByTimeAsync(0);
      expect(outcome).toEqual({ settled: true, value: "done" });
      expect(vi.getTimerCount()).toBe(0);
    });

    it("is cancelled by an abort after the timer has been re-armed", async () => {
      const { proxy, sync } = connected();
      sync();
      const controller = new AbortController();
      const outcome = watch(proxy.invokeWithOptions("doFetch", [], { timeoutMs: 2 ** 32, signal: controller.signal }));

      await vi.advanceTimersByTimeAsync(MAX_TIMER_DELAY_MS + 1_000);
      controller.abort();
      await vi.advanceTimersByTimeAsync(0);

      expect(outcome.code).toBe("WC_BINDABLE_ABORTED");
      expect(vi.getTimerCount()).toBe(0);
    });

    it("does not reject a call that is still queued before the sync response", async () => {
      const { proxy, sent, sync, deliver } = connected();
      const outcome = watch(proxy.invokeWithOptions("doFetch", [], { timeoutMs: 2 ** 31 }));

      await vi.advanceTimersByTimeAsync(1_000);
      expect(outcome.settled).toBe(false);

      sync();
      deliver({ type: "return", id: sent.at(-1)!.id!, value: "done" });
      await vi.advanceTimersByTimeAsync(0);
      expect(outcome).toEqual({ settled: true, value: "done" });
    });
  });

  it("rejects (not throws) when timeoutMs is invalid", async () => {
    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send: vi.fn(),
      onMessage: (h) => { handler = h; },
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    deliverSync(handler);

    // invokeWithOptions and setWithAckOptions must surface invalid timeoutMs
    // as an async rejection — callers chain .catch() on the returned Promise
    // and would miss a synchronous throw.
    const invokePromise = proxy.invokeWithOptions("doFetch", [], { timeoutMs: -1 });
    expect(invokePromise).toBeInstanceOf(Promise);
    await expect(invokePromise).rejects.toBeInstanceOf(RangeError);

    const setPromise = proxy.setWithAckOptions("url", "x", { timeoutMs: Number.NaN });
    expect(setPromise).toBeInstanceOf(Promise);
    await expect(setPromise).rejects.toBeInstanceOf(RangeError);
  });

  it("rejects a non-JsonValue setWithAck() locally without sending or tearing down", async () => {
    const send = vi.fn((msg: ClientMessage) => {
      JSON.stringify(msg);
    });
    const dispose = vi.fn();
    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send,
      onMessage: (next) => { handler = next; },
      dispose,
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    deliverSync(handler);

    const sentBefore = send.mock.calls.length;
    const badPending = proxy.setWithAck("url", 1n);
    await expect(badPending).rejects.toMatchObject({ code: "WC_BINDABLE_INVALID_JSON_VALUE" });
    expect(send.mock.calls.length).toBe(sentBefore);

    const pending = Reflect.getOwnPropertyDescriptor(proxy, "_pending")?.value as Map<string, unknown>;
    expect(pending.size).toBe(0);
    expect(dispose).not.toHaveBeenCalled();

    const goodPending = proxy.setWithAck("url", "/ok");
    const requestId = (send.mock.calls.at(-1)?.[0] as { id?: string } | undefined)?.id as string;
    handler!({ type: "return", id: requestId, value: undefined });

    await expect(goodPending).resolves.toBeUndefined();
  });

  it("rejects pending setWithAck() with a default transport-closed error when the transport disappears without a connection error", async () => {
    const { client, server } = createSyncTransportPair();
    let handler: ((msg: ServerMessage) => void) | null = null;
    server.onMessage(() => {});
    const origOnMessage = client.onMessage.bind(client);
    client.onMessage = (h) => { handler = h; origOnMessage(h); };
    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client) as RemoteCoreProxy;
    deliverSync(handler);

    Object.defineProperty(proxy, "_transport", { value: null, writable: true });
    Object.defineProperty(proxy, "_connectionError", { value: null, writable: true });
    Object.defineProperty(proxy, "_isPreSync", { value: false, writable: true });

    await expect(proxy.setWithAck("url", "/api")).rejects.toThrow("Transport closed");
  });

  it("rejects invoke() with a default transport-closed error when the transport disappears without a connection error", async () => {
    const { client, server } = createSyncTransportPair();
    let handler: ((msg: ServerMessage) => void) | null = null;
    server.onMessage(() => {});
    const origOnMessage = client.onMessage.bind(client);
    client.onMessage = (h) => { handler = h; origOnMessage(h); };
    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client) as RemoteCoreProxy;
    deliverSync(handler);

    Object.defineProperty(proxy, "_transport", { value: null, writable: true });
    Object.defineProperty(proxy, "_connectionError", { value: null, writable: true });
    Object.defineProperty(proxy, "_isPreSync", { value: false, writable: true });

    await expect(proxy.invoke("doFetch")).rejects.toThrow("Transport closed");
  });

  it("disconnects and rejects setWithAck() when sending a serializable payload throws", async () => {
    const dispose = vi.fn();
    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send: (msg) => {
        if (msg.type === "sync") return;
        throw new Error("socket blew up");
      },
      onMessage: (h) => { handler = h; },
      dispose,
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    deliverSync(handler);

    await expect(proxy.setWithAck("url", "/api")).rejects.toThrow("socket blew up");
    expect(dispose).toHaveBeenCalledTimes(1);
    await expect(proxy.invoke("doFetch")).rejects.toThrow("socket blew up");
  });

  it("throws from set() when sending a serializable payload fails", () => {
    const dispose = vi.fn();
    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send: (msg) => {
        if (msg.type === "sync") return;
        throw new Error("set send failed");
      },
      onMessage: (h) => { handler = h; },
      dispose,
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    deliverSync(handler);

    expect(() => proxy.set("url", "/api")).toThrow("set send failed");
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("rejects setWithAck() after dispose with the disposed error", async () => {
    const { client } = createSyncTransportPair();
    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);

    proxy.dispose();

    await expect(proxy.setWithAck("url", "/api")).rejects.toThrow("RemoteCoreProxy disposed");
  });

  it("ignores late close callbacks after dispose", () => {
    let closeHandler: (() => void) | null = null;
    const client: ClientTransport = {
      send: () => {},
      onMessage: () => {},
      onClose: (handler) => { closeHandler = handler; },
    };
    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);

    proxy.dispose();

    expect(() => closeHandler!()).not.toThrow();
  });

  it("ignores stale onClose callbacks from a previous transport after reconnect", async () => {
    let firstCloseHandler: (() => void) | null = null;
    let secondHandler: ((msg: ServerMessage) => void) | null = null;
    const secondSend = vi.fn();
    const firstClient: ClientTransport = {
      send: () => {},
      onMessage: () => {},
      onClose: (handler) => { firstCloseHandler = handler; },
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, firstClient);
    firstCloseHandler!();
    proxy.reconnect({
      send: secondSend,
      onMessage: (handler) => { secondHandler = handler; },
    });

    expect(() => firstCloseHandler!()).not.toThrow();

    deliverSync(secondHandler);
    const pending = proxy.invoke("doFetch");
    const requestId = secondSend.mock.calls.at(-1)?.[0]?.id as string;
    secondHandler!({ type: "return", id: requestId, value: "fresh" });
    await expect(pending).resolves.toBe("fresh");
  });

  it("ignores late transport messages after dispose", () => {
    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send: () => {},
      onMessage: (next) => { handler = next; },
    };
    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);

    proxy.dispose();

    expect(() => handler!(baselineSync(TestCore.wcBindable, { value: "ignored" }))).not.toThrow();
    expect((proxy as unknown as Record<string, unknown>).value).toBeUndefined();
  });

  it("direct raw proxy tolerates missing pending ids", () => {
    const raw = new RemoteCoreProxy(TestCore.wcBindable, {
      send: () => {},
      onMessage: () => {},
    }) as unknown as { _rejectPendingRequest(id: string, error: unknown): void };

    expect(() => raw._rejectPendingRequest("missing", new Error("boom"))).not.toThrow();
  });

  it("direct raw proxy falls back to Transport closed in set() when no connection error is recorded", () => {
    const raw = new RemoteCoreProxy(TestCore.wcBindable, {
      send: () => {},
      onMessage: () => {},
    }) as unknown as { _transport: ClientTransport | null; _connectionError: Error | null; set(name: string, value: unknown): void };

    raw._transport = null;
    raw._connectionError = null;

    expect(() => raw.set("url", "/api")).toThrow("Transport closed");
  });

  it("direct raw proxy skips optional transport disposal when dispose() is absent", () => {
    const raw = new RemoteCoreProxy(TestCore.wcBindable, {
      send: () => {},
      onMessage: () => {},
    }) as unknown as { _disposeTransport(transport: ClientTransport | null): void };

    expect(() => raw._disposeTransport({ send: () => {}, onMessage: () => {} })).not.toThrow();
  });

  it("direct raw proxy ignores late messages after disposal", () => {
    let handler: ((msg: ServerMessage) => void) | null = null;
    const raw = new RemoteCoreProxy(TestCore.wcBindable, {
      send: () => {},
      onMessage: (next) => { handler = next; },
    }) as RemoteCoreProxy;

    raw.dispose();

    expect(() => handler!(baselineSync(TestCore.wcBindable, { value: "ignored" }))).not.toThrow();
  });

  it("direct raw proxy tolerates redundant abort callbacks after pending cleanup", async () => {
    let abortHandler: (() => void) | null = null;
    const signal = {
      aborted: false,
      reason: undefined,
      addEventListener: (_type: string, handler: () => void) => { abortHandler = handler; },
      removeEventListener: () => {},
    } as unknown as AbortSignal;
    const raw = new RemoteCoreProxy(TestCore.wcBindable, {
      send: () => {},
      onMessage: () => {},
    });

    const pending = raw.setWithAckOptions("url", "/api", { signal });

    abortHandler!();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(() => abortHandler!()).not.toThrow();
  });

  it("direct raw proxy tolerates late timeout callbacks after pending cleanup", async () => {
    vi.useFakeTimers();
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout").mockImplementation(() => {});
    try {
      let handler: ((msg: ServerMessage) => void) | null = null;
      const send = vi.fn();
      const raw = new RemoteCoreProxy(TestCore.wcBindable, {
        send,
        onMessage: (next) => { handler = next; },
      });

      deliverSync(handler);
      const pending = raw.setWithAckOptions("url", "/api", { timeoutMs: 10 });
      const requestId = (send.mock.calls.at(-1)?.[0] as { id?: string } | undefined)?.id as string;

      handler!({ type: "return", id: requestId, value: undefined });
      await expect(pending).resolves.toBeUndefined();

      await vi.advanceTimersByTimeAsync(10);
    } finally {
      clearTimeoutSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("direct raw proxy ignores handleClose after disposal", () => {
    const raw = new RemoteCoreProxy(TestCore.wcBindable, {
      send: () => {},
      onMessage: () => {},
    }) as unknown as { _handleClose(): void; dispose(): void };

    raw.dispose();

    expect(() => raw._handleClose()).not.toThrow();
  });

  it("direct raw proxy ignores handleMessage after disposal", () => {
    const raw = new RemoteCoreProxy(TestCore.wcBindable, {
      send: () => {},
      onMessage: () => {},
    }) as unknown as { _handleMessage(msg: ServerMessage): void; dispose(): void };

    raw.dispose();

    expect(() => raw._handleMessage(baselineSync(TestCore.wcBindable, { value: "ignored" }))).not.toThrow();
  });

  it("rejects with a coded AbortError and no cause when an already-aborted signal has no reason", async () => {
    const client: ClientTransport = {
      send: vi.fn(),
      onMessage: () => {},
    };
    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    const signal = {
      aborted: true,
      reason: undefined,
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as AbortSignal;

    const error = await proxy.setWithAckOptions("url", "/api", { signal }).catch((e: unknown) => e) as Error;
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ name: "AbortError", code: "WC_BINDABLE_ABORTED" });
    expect(error).not.toHaveProperty("cause");
  });

  it("builds the abort rejection without DOMException", async () => {
    const client: ClientTransport = {
      send: vi.fn(),
      onMessage: () => {},
    };
    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    const signal = {
      aborted: true,
      reason: undefined,
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as AbortSignal;
    const originalDomException = globalThis.DOMException;

    (globalThis as { DOMException?: typeof DOMException }).DOMException = undefined;
    try {
      await expect(proxy.invokeWithOptions("doFetch", [], { signal })).rejects.toMatchObject({
        name: "AbortError",
        code: "WC_BINDABLE_ABORTED",
        message: 'RemoteCoreProxy: invoke("doFetch") was aborted',
      });
    } finally {
      (globalThis as { DOMException?: typeof DOMException }).DOMException = originalDomException;
    }
  });

  it("disables pending timeouts when timeoutMs is zero", async () => {
    vi.useFakeTimers();
    try {
      const send = vi.fn();
      let handler: ((msg: ServerMessage) => void) | null = null;
      const client: ClientTransport = {
        send,
        onMessage: (h) => { handler = h; },
      };
      const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
      // Past the sync response, so only the call's own timeout is in play
      // (before it, the sync deadline bounds the wait — see syncTimeout.test.ts).
      deliverSync(handler);
      const pending = proxy.invokeWithOptions("doFetch", [], { timeoutMs: 0 });
      const requestId = (send.mock.calls.at(-1)?.[0] as { id?: string } | undefined)?.id as string;

      await vi.advanceTimersByTimeAsync(60_000);
      handler!({ type: "return", id: requestId, value: "no-timeout" });

      await expect(pending).resolves.toBe("no-timeout");
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects a non-JsonValue invoke() locally without sending or tearing down", async () => {
    const send = vi.fn((msg: ClientMessage) => {
      JSON.stringify(msg);
    });
    const dispose = vi.fn();
    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send,
      onMessage: (next) => { handler = next; },
      dispose,
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    deliverSync(handler);

    const sentBefore = send.mock.calls.length;
    const badPending = proxy.invoke("doFetch", 1n);
    await expect(badPending).rejects.toMatchObject({ code: "WC_BINDABLE_INVALID_JSON_VALUE" });
    expect(send.mock.calls.length).toBe(sentBefore);

    const pending = Reflect.getOwnPropertyDescriptor(proxy, "_pending")?.value as Map<string, unknown>;
    expect(pending.size).toBe(0);
    expect(dispose).not.toHaveBeenCalled();

    const goodPending = proxy.invoke("doFetch", "/ok");
    const requestId = (send.mock.calls.at(-1)?.[0] as { id?: string } | undefined)?.id as string;
    handler!({ type: "return", id: requestId, value: { ok: true } });

    await expect(goodPending).resolves.toEqual({ ok: true });
  });

  it("rejects all pending invocations when transport closes", async () => {
    let closeHandler: (() => void) | null = null;
    const client: ClientTransport = {
      send: () => {},
      onMessage: () => {},
      onClose: (h) => { closeHandler = h; },
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    const p1 = proxy.invoke("doFetch");
    const p2 = proxy.invoke("abort");

    // Simulate transport closure.
    closeHandler!();

    await expect(p1).rejects.toThrow("Transport closed");
    await expect(p2).rejects.toThrow("Transport closed");
  });

  it("rejects all pending invocations when transport errors", async () => {
    let closeHandler: (() => void) | null = null;
    const client: ClientTransport = {
      send: () => {},
      onMessage: () => {},
      onClose: (h) => { closeHandler = h; },
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    const p = proxy.invoke("doFetch");

    // Simulate transport error (onClose fires for both close and error).
    closeHandler!();

    await expect(p).rejects.toThrow("Transport closed");
  });

  it("can reconnect after transport close without losing subscribers", async () => {
    let firstHandler: ((msg: ServerMessage) => void) | null = null;
    let firstCloseHandler: (() => void) | null = null;
    const firstSend = vi.fn();
    const firstClient: ClientTransport = {
      send: firstSend,
      onMessage: (handler) => { firstHandler = handler; },
      onClose: (handler) => { firstCloseHandler = handler; },
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, firstClient);
    const onUpdate = vi.fn();
    bind(proxy, onUpdate);

    firstCloseHandler!();

    expect(() => proxy.set("url", "/disconnected")).toThrow("Transport closed");

    let secondHandler: ((msg: ServerMessage) => void) | null = null;
    let secondCloseHandler: (() => void) | null = null;
    const secondSend = vi.fn();
    const secondClient: ClientTransport = {
      send: secondSend,
      onMessage: (handler) => { secondHandler = handler; },
      onClose: (handler) => { secondCloseHandler = handler; },
    };

    proxy.reconnect(secondClient);
    expect(secondSend).toHaveBeenCalledWith({ type: "sync" });

    firstHandler!({ type: "update", name: "value", value: "stale" });
    expect((proxy as unknown as Record<string, unknown>).value).not.toBe("stale");

    secondHandler!(baselineSync(TestCore.wcBindable, { value: "fresh", loading: false }));
    expect((proxy as unknown as Record<string, unknown>).value).toBe("fresh");
    expect(onUpdate).toHaveBeenCalledWith("value", "fresh");

    secondCloseHandler!();
    await expect(proxy.invoke("doFetch")).rejects.toThrow("Transport closed");
  });

  it("keeps a late return from a closed transport from reviving a pre-reconnect invoke", async () => {
    let firstHandler: ((msg: ServerMessage) => void) | null = null;
    let firstCloseHandler: (() => void) | null = null;
    const firstSend = vi.fn();
    const firstClient: ClientTransport = {
      send: firstSend,
      onMessage: (handler) => { firstHandler = handler; },
      onClose: (handler) => { firstCloseHandler = handler; },
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, firstClient);
    deliverSync(firstHandler);
    const staleInvoke = proxy.invoke("doFetch");
    const staleRequestId = firstSend.mock.calls.at(-1)?.[0]?.id as string;

    firstCloseHandler!();
    await expect(staleInvoke).rejects.toThrow("Transport closed");

    let secondHandler: ((msg: ServerMessage) => void) | null = null;
    const secondSend = vi.fn();
    const secondClient: ClientTransport = {
      send: secondSend,
      onMessage: (handler) => { secondHandler = handler; },
    };

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    proxy.reconnect(secondClient);
    deliverSync(secondHandler);

    // Late return from the first transport must be ignored after reconnect.
    firstHandler!({ type: "return", id: staleRequestId, value: "stale" });

    const freshInvoke = proxy.invoke("doFetch");
    const requestId = secondSend.mock.calls.at(-1)?.[0]?.id as string;
    secondHandler!({ type: "return", id: requestId, value: "fresh" });

    await expect(freshInvoke).resolves.toBe("fresh");
    // The late return is dropped and logged; nothing else is.
    expect(warnSpy.mock.calls).toEqual([["RemoteCoreProxy: dropped a message from a transport that is no longer in use"]]);

    warnSpy.mockRestore();
  });

  it("ignores stale sync capabilities from a previous transport after reconnect", async () => {
    let firstHandler: ((msg: ServerMessage) => void) | null = null;
    let firstCloseHandler: (() => void) | null = null;
    const firstClient: ClientTransport = {
      send: () => {},
      onMessage: (handler) => { firstHandler = handler; },
      onClose: (handler) => { firstCloseHandler = handler; },
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, firstClient);
    firstCloseHandler!();

    let secondHandler: ((msg: ServerMessage) => void) | null = null;
    const secondSend = vi.fn();
    const secondClient: ClientTransport = {
      send: secondSend,
      onMessage: (handler) => { secondHandler = handler; },
    };

    proxy.reconnect(secondClient);

    // Late sync from the previous transport must be ignored completely.
    firstHandler!({ type: "sync", values: {}, capabilities: {} } as unknown as ServerMessage);

    // Still pre-sync on the second transport, so the call waits in the queue.
    // Had the stale sync been processed, it would have ended the channel
    // (the stale response lacks the wire baseline).
    const pending = proxy.setWithAck("url", "/after-reconnect");
    expect(secondSend.mock.calls.map(([msg]) => msg.type)).toEqual(["sync"]);

    secondHandler!(baselineSync(TestCore.wcBindable, { value: null, loading: false }));
    const requestId = secondSend.mock.calls.at(-1)?.[0]?.id as string;
    secondHandler!({ type: "return", id: requestId, value: undefined });

    await expect(pending).resolves.toBeUndefined();
  });

  it("clears a cached property that the sync after a reconnect lists as undefined", () => {
    const first = manualClientTransport();
    const proxy = createRemoteCoreProxy(TestCore.wcBindable, first.client);
    const onUpdate = vi.fn();
    bind(proxy, onUpdate);

    // Server initially has a value cached on the client.
    first.deliver(baselineSync(TestCore.wcBindable, { value: "hello", loading: true }));
    expect((proxy as unknown as Record<string, unknown>).value).toBe("hello");
    expect((proxy as unknown as Record<string, unknown>).loading).toBe(true);

    onUpdate.mockClear();

    // The connection is lost and re-established. Meanwhile the server's
    // `value` became undefined: the new sync omits it from `values` and lists
    // it in `undefinedProperties`. The cached value is cleared and
    // subscribers are notified with `undefined`, the value the cache reads
    // back.
    first.close();
    const second = manualClientTransport();
    proxy.reconnect(second.client);
    second.deliver(baselineSync(TestCore.wcBindable, { loading: false }, { undefinedProperties: ["value"] }));
    expect((proxy as unknown as Record<string, unknown>).value).toBeUndefined();
    expect((proxy as unknown as Record<string, unknown>).loading).toBe(false);
    expect(onUpdate).toHaveBeenCalledWith("value", undefined);
    expect(onUpdate).toHaveBeenCalledWith("loading", false);
  });

  it("preserves cached properties omitted from the sync after a reconnect because the server getter failed", () => {
    const first = manualClientTransport();
    const proxy = createRemoteCoreProxy(TestCore.wcBindable, first.client);
    const onUpdate = vi.fn();
    bind(proxy, onUpdate);

    first.deliver(baselineSync(TestCore.wcBindable, { value: "hello", loading: true }));
    expect((proxy as unknown as Record<string, unknown>).value).toBe("hello");
    expect((proxy as unknown as Record<string, unknown>).loading).toBe(true);

    onUpdate.mockClear();

    first.close();
    const second = manualClientTransport();
    proxy.reconnect(second.client);
    second.deliver(baselineSync(TestCore.wcBindable, { loading: false }, { getterFailures: ["value"] }));

    expect((proxy as unknown as Record<string, unknown>).value).toBe("hello");
    expect((proxy as unknown as Record<string, unknown>).loading).toBe(false);
    expect(onUpdate.mock.calls.map(([name]) => name)).not.toContain("value");
    expect(onUpdate).toHaveBeenCalledWith("loading", false);
  });

  it("rejects reconnect() while connected or after dispose()", () => {
    const activeClient: ClientTransport = {
      send: () => {},
      onMessage: () => {},
      onClose: () => {},
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, activeClient);

    expect(() => proxy.reconnect(activeClient)).toThrow("RemoteCoreProxy: transport is already connected");

    proxy.dispose();

    expect(() => proxy.reconnect(activeClient)).toThrow("RemoteCoreProxy disposed");
  });

  it("dispose() rejects all pending invocations and is idempotent", async () => {
    const dispose = vi.fn();
    const client: ClientTransport = {
      send: () => {},
      onMessage: () => {},
      dispose,
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    const p1 = proxy.invoke("doFetch");
    const p2 = proxy.invoke("abort");

    proxy.dispose();
    proxy.dispose();

    await expect(p1).rejects.toThrow("RemoteCoreProxy disposed");
    await expect(p2).rejects.toThrow("RemoteCoreProxy disposed");
    expect(dispose).toHaveBeenCalledTimes(1);

    const pending = Reflect.getOwnPropertyDescriptor(proxy, "_pending")?.value as Map<string, unknown>;
    expect(pending.size).toBe(0);
  });

  it("disposes the owned transport when the transport closes", async () => {
    let closeHandler: (() => void) | null = null;
    const dispose = vi.fn();
    const client: ClientTransport = {
      send: () => {},
      onMessage: () => {},
      onClose: (handler) => { closeHandler = handler; },
      dispose,
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    const pendingInvoke = proxy.invoke("doFetch");

    closeHandler!();

    await expect(pendingInvoke).rejects.toThrow("Transport closed");
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("rejects further set() and invoke() calls after dispose()", async () => {
    const send = vi.fn();
    const client: ClientTransport = {
      send,
      onMessage: () => {},
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    proxy.dispose();

    expect(() => proxy.set("url", "/after-dispose")).toThrow("RemoteCoreProxy disposed");
    await expect(proxy.invoke("doFetch")).rejects.toThrow("RemoteCoreProxy disposed");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("invoke() on a closed transport rejects without leaking pending entries", async () => {
    let closed = false;
    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send: (msg) => {
        if (closed) throw new Error("connection is closed");
      },
      onMessage: (h) => { handler = h; },
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    deliverSync(handler);

    // Simulate transport closing after the handshake.
    closed = true;
    const p = proxy.invoke("doFetch");

    await expect(p).rejects.toThrow("connection is closed");

    // Verify no pending entries leaked.
    const pending = Reflect.getOwnPropertyDescriptor(proxy, "_pending")?.value as Map<string, unknown>;
    expect(pending.size).toBe(0);
  });

  it("allows reconnect() after a send failure on a transport without onClose", async () => {
    // Simulates a custom transport that signals closure only by throwing
    // from send(). Without onClose support the proxy must still clear its
    // internal transport on a send failure so reconnect() can attach a
    // replacement — otherwise the proxy would be permanently stuck.
    let failing = false;
    let failingHandler: ((msg: ServerMessage) => void) | null = null;
    const failingClient: ClientTransport = {
      send: () => {
        if (failing) throw new Error("connection is closed");
      },
      onMessage: (h) => { failingHandler = h; },
      // Note: no onClose — this is the exact scenario the bug cares about.
    };

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, failingClient);
    deliverSync(failingHandler);

    // Flip to failing after the initial sync; the next user-triggered send
    // should fail and clear the internal transport.
    failing = true;
    await expect(proxy.invoke("doFetch")).rejects.toThrow("connection is closed");

    // Subsequent calls keep rejecting while the proxy is disconnected.
    await expect(proxy.invoke("doFetch")).rejects.toThrow("connection is closed");

    // reconnect() must succeed — this was the bug: the proxy used to treat
    // itself as still connected and reject reconnect() outright.
    const sent: ClientMessage[] = [];
    let recoveredHandler: ((msg: ServerMessage) => void) | null = null;
    const recoveredClient: ClientTransport = {
      send: (msg) => { sent.push(msg); },
      onMessage: (h) => { recoveredHandler = h; },
    };

    expect(() => (proxy as RemoteCoreProxy).reconnect(recoveredClient)).not.toThrow();
    deliverSync(recoveredHandler);

    // The freshly attached transport is used for later sends. invoke() on
    // the recovered transport stays pending (no response) — just confirm
    // the message was actually forwarded through the new transport.
    void proxy.invoke("doFetch");
    expect(sent.some((m) => m.type === "cmd" && m.name === "doFetch")).toBe(true);
  });

  it("ignores return and throw messages for unknown request ids", () => {
    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send: () => {},
      onMessage: (h) => { handler = h; },
    };

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    createRemoteCoreProxy(TestCore.wcBindable, client);

    expect(() => {
      handler!({ type: "return", id: "missing", value: 1 });
      handler!({ type: "throw", id: "missing", error: "boom" });
    }).not.toThrow();

    // Not by position: a proxy of an earlier test may still log a message
    // that reaches it late.
    expect(warnSpy).toHaveBeenCalledWith('RemoteCoreProxy: received return for unknown request id "missing"');
    expect(warnSpy).toHaveBeenCalledWith('RemoteCoreProxy: received throw for unknown request id "missing"');

    warnSpy.mockRestore();
  });

  it("warns when a setWithAck() reply unexpectedly includes a return payload", async () => {
    const send = vi.fn();
    let handler: ((msg: ServerMessage) => void) | null = null;
    const client: ClientTransport = {
      send,
      onMessage: (next) => { handler = next; },
    };

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    deliverSync(handler);
    const pending = proxy.setWithAck("url", "/api/ack");
    const requestId = (send.mock.calls.at(-1)?.[0] as { id?: string } | undefined)?.id as string;

    handler!({ type: "return", id: requestId, value: { unexpected: true } });

    await expect(pending).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(
      `RemoteCoreProxy: received return payload for setWithAck request id "${requestId}"; ignoring unexpected value`,
    );

    warnSpy.mockRestore();
  });

  it("rejects declarations whose property names collide with EventTarget/proxy members", () => {
    const { client } = createSyncTransportPair();
    const makeDecl = (name: string): WcBindableDeclaration => ({
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name, event: "t:x" }],
    });

    for (const reserved of ["addEventListener", "removeEventListener", "dispatchEvent", "constructor"]) {
      expect(() => createRemoteCoreProxy(makeDecl(reserved), client)).toThrow(
        /collides with a reserved/,
      );
    }
  });

  it("rejects declarations whose input names collide with EventTarget/proxy members", () => {
    const { client } = createSyncTransportPair();
    const makeDecl = (name: string): WcBindableDeclaration => ({
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "value", event: "t:x" }],
      inputs: [{ name }],
    });

    for (const reserved of ["set", "reconnect", "dispose", "constructor"]) {
      expect(() => createRemoteCoreProxy(makeDecl(reserved), client)).toThrow(
        /collides with a reserved/,
      );
    }
  });

  it("rejects declarations whose command names collide with EventTarget/proxy members", () => {
    const { client } = createSyncTransportPair();
    const makeDecl = (name: string): WcBindableDeclaration => ({
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "value", event: "t:x" }],
      commands: [{ name }],
    });

    for (const reserved of ["invoke", "set", "reconnect", "dispose"]) {
      expect(() => createRemoteCoreProxy(makeDecl(reserved), client)).toThrow(
        /collides with a reserved/,
      );
    }
  });

  it("rejects declarations whose names are reserved on the wire protocol", () => {
    const { client } = createSyncTransportPair();

    const propDecl = (name: string): WcBindableDeclaration => ({
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name, event: "t:x" }],
    });
    const inputDecl = (name: string): WcBindableDeclaration => ({
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "value", event: "t:x" }],
      inputs: [{ name }],
    });
    const cmdDecl = (name: string): WcBindableDeclaration => ({
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "value", event: "t:x" }],
      commands: [{ name }],
    });

    // Wire-reserved names ("__proto__", "prototype") aren't caught by the
    // EventTarget/proxy-member check but are dropped by messageValidation,
    // so they must fail fast at declaration time instead.
    for (const reserved of ["__proto__", "prototype"]) {
      expect(() => createRemoteCoreProxy(propDecl(reserved), client)).toThrow(
        /reserved on the wire protocol/,
      );
      expect(() => createRemoteCoreProxy(inputDecl(reserved), client)).toThrow(
        /reserved on the wire protocol/,
      );
      expect(() => createRemoteCoreProxy(cmdDecl(reserved), client)).toThrow(
        /reserved on the wire protocol/,
      );
    }
  });

  it("binds native EventTarget methods to the real target", () => {
    const { client } = createSyncTransportPair();
    const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
    const onEvent = vi.fn();

    const addEventListenerFn = proxy.addEventListener;
    const dispatchEventFn = proxy.dispatchEvent;

    addEventListenerFn("manual", onEvent);
    dispatchEventFn(new Event("manual"));

    expect(onEvent).toHaveBeenCalledTimes(1);
  });

  describe("undefinedProperties on sync", () => {
    it("dispatches an explicit undefined event on the initial sync", () => {
      let handler: ((msg: ServerMessage) => void) | null = null;
      const client: ClientTransport = {
        send: () => {},
        onMessage: (h) => { handler = h; },
      };
      const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);

      const events: Array<{ name: string; value: unknown }> = [];
      bind(proxy, (name, value) => events.push({ name, value }));

      handler!(baselineSync(TestCore.wcBindable, { value: "hello" }, { undefinedProperties: ["loading"] }));

      // value initialized normally; loading surfaces via bind() as
      // `undefined` even though no concrete value was on the wire.
      expect(events).toContainEqual({ name: "value", value: "hello" });
      expect(events.find((event) => event.name === "loading")).toStrictEqual({ name: "loading", value: undefined });
      expect((proxy as unknown as Record<string, unknown>).loading).toBeUndefined();
    });

    // SPEC-extensions.md § Cache validity across transport lifecycle →
    // "Re-sync re-notification": a sync delivers the current state, not a
    // delta, so every reported name is notified again. The proxy does not
    // suppress an unchanged value on the consumer's behalf.
    it("re-notifies a property that is still undefined when the sync after a reconnect lists it again", () => {
      const first = manualClientTransport();
      const proxy = createRemoteCoreProxy(TestCore.wcBindable, first.client);

      // First sync populates the cache with loading=undefined explicitly
      first.deliver(baselineSync(TestCore.wcBindable, {}, { undefinedProperties: ["value", "loading"] }));

      // Start observing only after initial sync
      const events: Array<{ name: string; value: unknown }> = [];
      bind(proxy, (name, value) => events.push({ name, value }));
      const initialEventCount = events.length;

      // Re-sync on a new transport with the same undefined state: one
      // notification per name.
      first.close();
      const second = manualClientTransport();
      proxy.reconnect(second.client);
      second.deliver(baselineSync(TestCore.wcBindable, {}, { undefinedProperties: ["value", "loading"] }));

      expect(events.slice(initialEventCount)).toStrictEqual([
        { name: "value", value: undefined },
        { name: "loading", value: undefined },
      ]);
    });

    // A second response on the same transport answers no request: the proxy
    // sent one `sync` request when the transport was attached. It is dropped
    // whole (SPEC-extensions.md § Consumer-side malformed message handling).
    it("drops a second sync response on the same transport: no event, no cache write, one warning", () => {
      const transport = manualClientTransport();
      const warn = vi.fn();
      const proxy = createRemoteCoreProxy(TestCore.wcBindable, transport.client, { logger: { warn, error: vi.fn() } });
      transport.deliver(baselineSync(TestCore.wcBindable, { value: "first", loading: false }));
      const events: Array<{ name: string; value: unknown }> = [];
      bind(proxy, (name, value) => events.push({ name, value }));
      events.length = 0;

      transport.deliver(baselineSync(TestCore.wcBindable, { value: "second" }, { undefinedProperties: ["loading"] }));

      expect(events).toEqual([]);
      expect((proxy as unknown as Record<string, unknown>).value).toBe("first");
      expect((proxy as unknown as Record<string, unknown>).loading).toBe(false);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("dropped a sync response"));
      // The channel is untouched: updates still arrive.
      transport.deliver({ type: "update", name: "value", value: "updated" });
      expect(events).toEqual([{ name: "value", value: "updated" }]);
    });

    it("ignores undefinedProperties entries for undeclared names with a warning", () => {
      const originalWarn = console.warn;
      const warnCalls: unknown[][] = [];
      console.warn = (...args: unknown[]) => { warnCalls.push(args); };
      try {
        let handler: ((msg: ServerMessage) => void) | null = null;
        const client: ClientTransport = {
          send: () => {},
          onMessage: (h) => { handler = h; },
        };
        const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
        const events: Array<{ name: string; value: unknown }> = [];
        bind(proxy, (name, value) => events.push({ name, value }));

        handler!(baselineSync(TestCore.wcBindable, {}, { undefinedProperties: ["bogus"] }));

        expect(events.find((e) => e.name === "bogus")).toBeUndefined();
        const warnedAbout = warnCalls.some((call) =>
          typeof call[0] === "string" &&
          /undefinedProperties entry for undeclared property "bogus"/.test(call[0]),
        );
        expect(warnedAbout).toBe(true);
      } finally {
        console.warn = originalWarn;
      }
    });
  });

  describe("maxPendingInvocations", () => {
    it("rejects new invoke once pending reaches the limit", async () => {
      // Hanging transport: after the handshake, messages go out but no
      // response ever comes back.
      let handler: ((msg: ServerMessage) => void) | null = null;
      const client: ClientTransport = {
        send: () => {},
        onMessage: (h) => { handler = h; },
      };
      const proxy = createRemoteCoreProxy(TestCore.wcBindable, client, {
        maxPendingInvocations: 2,
      });
      deliverSync(handler);

      const first = proxy.invoke("doFetch");
      const second = proxy.invoke("doFetch");
      // Third exceeds the limit — rejects synchronously via Promise executor.
      await expect(proxy.invoke("doFetch"))
        .rejects.toThrow(/pending invocations exceeded maxPendingInvocations=2/);

      // The first two remain pending (they will eventually time out, but the
      // important invariant here is that the limit blocked the third).
      expect(first).toBeInstanceOf(Promise);
      expect(second).toBeInstanceOf(Promise);
    });

    it("releases capacity when a pending invoke settles", async () => {
      // Transport that captures cmd ids so the test can echo returns.
      let clientHandler: ((msg: ServerMessage) => void) | null = null;
      const pending: string[] = [];
      const client: ClientTransport = {
        send: (msg) => {
          if (msg.type === "cmd") pending.push(msg.id);
        },
        onMessage: (h) => { clientHandler = h; },
      };
      const proxy = createRemoteCoreProxy(TestCore.wcBindable, client, {
        maxPendingInvocations: 1,
      });
      deliverSync(clientHandler);

      const first = proxy.invoke("doFetch");
      await expect(proxy.invoke("doFetch"))
        .rejects.toThrow(/maxPendingInvocations=1/);

      clientHandler!({ type: "return", id: pending[0]!, value: "ok" } as ServerMessage);
      await expect(first).resolves.toBe("ok");

      // Capacity is available again.
      expect(proxy.invoke("doFetch")).toBeInstanceOf(Promise);
    });

    it("rejects invalid limit values at construction", () => {
      const { client } = createSyncTransportPair();
      for (const bad of [0, -1, 1.5, NaN]) {
        expect(() => createRemoteCoreProxy(TestCore.wcBindable, client, {
          maxPendingInvocations: bad,
        })).toThrow(/maxPendingInvocations must be a positive integer/);
      }
    });
  });

  describe("logger injection", () => {
    it("routes diagnostic warnings through a custom logger instead of console", () => {
      let handler: ((msg: ServerMessage) => void) | null = null;
      const client: ClientTransport = {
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
        const proxy = createRemoteCoreProxy(TestCore.wcBindable, client, { logger });
        // Force a warning path: return message for an unknown pending id.
        handler!({ type: "return", id: "nope", value: 1 } as ServerMessage);
        // Also: ignored sync for an undeclared name.
        handler!(baselineSync(TestCore.wcBindable, { bogus: 1 }));

        expect(warnCalls.length).toBeGreaterThanOrEqual(2);
        expect(warnCalls.some((c) => typeof c[0] === "string" && /unknown request id "nope"/.test(c[0] as string))).toBe(true);
        expect(warnCalls.some((c) => typeof c[0] === "string" && /undeclared property "bogus"/.test(c[0] as string))).toBe(true);
        expect(errorCalls).toEqual([]);
        void proxy;
      } finally {
        console.warn = originalWarn;
      }
    });
  });

  describe("declaration fingerprint protocol mismatch", () => {
    // High #2: SPEC-extensions.md § Declaration fingerprint ("protocol differs")
    // + CONFORMANCE.md vector 35: a producer-side `declarationFingerprint`
    // whose `protocol` field disagrees with the consumer's local one MUST
    // drive the proxy into TerminalFailure regardless of strict-mode opt-in.
    it("terminates the proxy when the producer's sync advertises a different protocol identifier", async () => {
      const send = vi.fn();
      let handler: ((msg: ServerMessage) => void) | null = null;
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const client: ClientTransport = {
        send,
        onMessage: (h) => { handler = h; },
      };

      try {
        const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
        const pending = proxy.setWithAck("url", "/api");

        // Server advertises a different `protocol` identifier — breaking
        // compatibility per SPEC.md § Versioning. Vector 35 requires this
        // to drive TerminalFailure regardless of strict-mode opt-in.
        handler!({
          type: "sync",
          values: {},
          capabilities: BASELINE_CAPABILITIES,
          declarationFingerprint: {
            protocol: "wc-bindable-2",
            version: 1,
            properties: ["value", "loading"],
            inputs: ["url"],
            commands: ["abort", "doFetch"],
          },
        });

        // Pending entry rejects with the TRIGGER code (WC_BINDABLE_PROTOCOL_ERROR).
        const triggerError = await pending.catch((e) => e);
        expect(triggerError).toBeInstanceOf(Error);
        expect((triggerError as { code?: string }).code).toBe("WC_BINDABLE_PROTOCOL_ERROR");
        expect((triggerError as Error).message).toMatch(/protocol identifier mismatch/);
      } finally {
        warnSpy.mockRestore();
      }
    });

    it("post-mismatch calls reject with WC_BINDABLE_TERMINAL_FAILURE (distinct from the trigger code)", async () => {
      let handler: ((msg: ServerMessage) => void) | null = null;
      const dispose = vi.fn();
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const client: ClientTransport = {
        send: () => {},
        onMessage: (h) => { handler = h; },
        dispose,
      };

      try {
        const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
        handler!({
          type: "sync",
          values: {},
          capabilities: BASELINE_CAPABILITIES,
          declarationFingerprint: {
            protocol: "wc-bindable-99",
            version: 1,
            properties: ["value", "loading"],
            inputs: ["url"],
            commands: ["abort", "doFetch"],
          },
        });

        // Transport disposed as part of TerminalFailure.
        expect(dispose).toHaveBeenCalledTimes(1);

        // Subsequent set() throws synchronously with the POST-TERMINAL code,
        // distinct from the TRIGGER code that drained pending entries.
        let setError: unknown;
        try {
          proxy.set("url", "/api");
        } catch (err) {
          setError = err;
        }
        expect(setError).toBeInstanceOf(Error);
        expect((setError as { code?: string }).code).toBe("WC_BINDABLE_TERMINAL_FAILURE");

        // setWithAck / invoke return already-rejected with the same terminal code.
        const setAckErr = await proxy.setWithAck("url", "/api").catch((e) => e);
        expect((setAckErr as { code?: string }).code).toBe("WC_BINDABLE_TERMINAL_FAILURE");
        const invokeErr = await proxy.invoke("doFetch").catch((e) => e);
        expect((invokeErr as { code?: string }).code).toBe("WC_BINDABLE_TERMINAL_FAILURE");
      } finally {
        warnSpy.mockRestore();
      }
    });

    it("matching protocol with non-protocol drift only warns (default mode)", async () => {
      let handler: ((msg: ServerMessage) => void) | null = null;
      const warnCalls: unknown[][] = [];
      const logger = {
        warn: (...args: unknown[]) => warnCalls.push(args),
        error: () => {},
      };
      const client: ClientTransport = {
        send: () => {},
        onMessage: (h) => { handler = h; },
      };

      const proxy = createRemoteCoreProxy(TestCore.wcBindable, client, { logger });

      handler!({
        type: "sync",
        values: {},
        capabilities: BASELINE_CAPABILITIES,
        declarationFingerprint: {
          protocol: "wc-bindable",
          version: 2, // version differs — non-protocol axis
          properties: ["value", "loading"],
          inputs: ["url"],
          commands: ["abort", "doFetch"],
        },
      });

      // Warn-log fires; proxy does NOT terminate. set() still works.
      expect(warnCalls.length).toBeGreaterThanOrEqual(1);
      expect(() => proxy.set("url", "/non-terminal")).not.toThrow();
    });
  });

  describe("pre-sync queue", () => {
    // High #1: SPEC-extensions.md § Pre-sync call state machine + CONFORMANCE.md
    // vector 16. Pre-sync setWithAck / invoke MUST queue and replay in caller
    // order after the first sync response.
    it("queues setWithAck before sync arrives and dispatches after drain (setAck supported)", async () => {
      const send = vi.fn();
      let handler: ((msg: ServerMessage) => void) | null = null;
      const client: ClientTransport = {
        send,
        onMessage: (h) => { handler = h; },
      };

      const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
      const pending = proxy.setWithAck("url", "/queued");

      // Only the initial sync should have been sent — the setWithAck is queued.
      expect(send).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenLastCalledWith({ type: "sync" });

      // Deliver the sync response; queue drains and the setWithAck is dispatched.
      handler!(baselineSync(TestCore.wcBindable));
      expect(send).toHaveBeenCalledTimes(2);
      const second = send.mock.calls[1]?.[0];
      expect(second).toMatchObject({ type: "set", name: "url", value: "/queued" });
      const requestId = (second as { id: string }).id;

      handler!({ type: "return", id: requestId, value: undefined });
      await expect(pending).resolves.toBeUndefined();
    });

    it("a queued setWithAck rejects with WC_BINDABLE_PROTOCOL_ERROR when the producer's sync response lacks the baseline", async () => {
      let handler: ((msg: ServerMessage) => void) | null = null;
      const send = vi.fn();
      const client: ClientTransport = {
        send,
        onMessage: (h) => { handler = h; },
      };

      const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
      const pending = proxy.setWithAck("url", "/queued");

      handler!(baselineSync(TestCore.wcBindable, {}, { capabilities: {} }));

      const err = await pending.catch((e) => e);
      expect((err as { code?: string }).code).toBe("WC_BINDABLE_PROTOCOL_ERROR");
      expect((err as Error).message).toContain("`capabilities.setAck` is not `true`");
      // No wire `set` was sent — only the initial sync.
      expect(send).toHaveBeenCalledTimes(1);
    });

    it("queues invoke alongside setWithAck and preserves caller-order FIFO on drain", async () => {
      const sentMessages: ClientMessage[] = [];
      let handler: ((msg: ServerMessage) => void) | null = null;
      const client: ClientTransport = {
        send: (msg) => { sentMessages.push(msg); },
        onMessage: (h) => { handler = h; },
      };

      const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
      const setPending = proxy.setWithAck("url", "/first");
      const invokePending = proxy.invoke("doFetch");

      // Only sync was sent.
      expect(sentMessages).toEqual([{ type: "sync" }]);

      handler!(baselineSync(TestCore.wcBindable));

      // Drain order matches caller order: setWithAck before invoke.
      const post = sentMessages.slice(1);
      expect(post[0]).toMatchObject({ type: "set", name: "url", value: "/first" });
      expect(post[1]).toMatchObject({ type: "cmd", name: "doFetch", args: [] });

      const setId = (post[0] as { id: string }).id;
      const cmdId = (post[1] as { id: string }).id;
      handler!({ type: "return", id: setId, value: undefined });
      handler!({ type: "return", id: cmdId, value: "ok" });

      await expect(setPending).resolves.toBeUndefined();
      await expect(invokePending).resolves.toBe("ok");
    });

    it("rejects with WC_BINDABLE_PRE_SYNC_QUEUE_FULL when the bound is exceeded", async () => {
      const send = vi.fn();
      const client: ClientTransport = {
        send,
        onMessage: () => {},
      };

      const proxy = createRemoteCoreProxy(TestCore.wcBindable, client, {
        maxPreSyncQueue: 2,
      });
      const p1 = proxy.setWithAck("url", "a");
      const p2 = proxy.setWithAck("url", "b");
      const p3 = proxy.setWithAck("url", "c"); // exceeds maxPreSyncQueue=2

      const err = await p3.catch((e) => e);
      expect((err as { code?: string }).code).toBe("WC_BINDABLE_PRE_SYNC_QUEUE_FULL");
      // The in-queue entries (p1, p2) are NOT evicted — they continue to wait.
      // Clean up to avoid leaking pending promises into other tests.
      proxy.dispose();
      await expect(p1).rejects.toBeDefined();
      await expect(p2).rejects.toBeDefined();
    });

    it("drains the queue with terminal-failure error on transport close before sync", async () => {
      let closeHandler: (() => void) | null = null;
      const client: ClientTransport = {
        send: () => {},
        onMessage: () => {},
        onClose: (h) => { closeHandler = h; },
      };

      const proxy = createRemoteCoreProxy(TestCore.wcBindable, client);
      const p1 = proxy.setWithAck("url", "/queued");
      const p2 = proxy.invoke("doFetch");

      closeHandler!();

      const e1 = await p1.catch((e) => e);
      const e2 = await p2.catch((e) => e);
      expect((e1 as { code?: string }).code).toBe("WC_BINDABLE_TERMINAL_FAILURE");
      expect((e2 as { code?: string }).code).toBe("WC_BINDABLE_TERMINAL_FAILURE");
    });
  });

  describe("inbound messages a transport should not have handed over", () => {
    function setup() {
      let deliver: ((msg: ServerMessage) => void) | null = null;
      const client: ClientTransport = {
        send: () => {},
        onMessage: (h) => { deliver = h; },
      };
      const warn = vi.fn();
      const error = vi.fn();
      const proxy = createRemoteCoreProxy(TestCore.wcBindable, client, { logger: { warn, error } });
      return { proxy, warn, error, deliver: (msg: unknown) => deliver!(msg as ServerMessage) };
    }

    it("ignores a message that is not an object, with a warning, and stays usable", () => {
      const { proxy, warn, error, deliver } = setup();

      for (const junk of [null, undefined, "sync", 42]) {
        expect(() => deliver(junk)).not.toThrow();
      }
      expect(warn).toHaveBeenCalledTimes(4);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("not an object"));
      expect(error).not.toHaveBeenCalled();

      // Still waiting for its sync: a well-formed one is accepted as usual.
      deliver(baselineSync(TestCore.wcBindable, { value: "ready" }));
      expect((proxy as unknown as { value: unknown }).value).toBe("ready");
    });

    it("ends the channel on a sync whose fingerprint has a field of the wrong type", async () => {
      const { proxy, error, deliver } = setup();
      const queued = proxy.invoke("doFetch");

      deliver(baselineSync(TestCore.wcBindable, {}, {
        declarationFingerprint: { protocol: "wc-bindable", version: 1, properties: ["value"], inputs: "url", commands: [] },
      }));

      await expect(queued).rejects.toMatchObject({ code: "WC_BINDABLE_PROTOCOL_ERROR" });
      expect(error).toHaveBeenCalledWith(expect.stringContaining("`declarationFingerprint.inputs`"));
      expect(() => proxy.set("url", "/x")).toThrow(expect.objectContaining({ code: "WC_BINDABLE_TERMINAL_FAILURE" }));
    });
  });
});
