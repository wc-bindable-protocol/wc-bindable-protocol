import { describe, it, expect, vi } from "vitest";
import type { WcBindableDeclaration } from "@wc-bindable/core";
import { createRemoteCoreProxy, PENDING_LIMIT_ERROR_CODE } from "../src/RemoteCoreProxy.js";
import { RemoteShellProxy } from "../src/RemoteShellProxy.js";
import type { ClientMessage, ClientTransport, ServerMessage, ServerTransport } from "../src/types.js";
import type { RemoteCoreProxyOptions } from "../src/RemoteCoreProxy.js";
import { deliverSync, TestCore } from "./_helpers.js";

// SPEC-extensions.md § Error envelope → "Code-emission rule for locally-
// synthesized errors": every error the proxy or the shell builds from a known
// protocol condition MUST carry `code`. CONFORMANCE.md vector 30 (a), (b),
// (g) and vectors 15 / 20 pin the cases below; the rest are the same rule
// applied to the other paths that build an error locally.

type Coded = Error & { code?: unknown; cause?: unknown };

const silent = { warn: () => {}, error: () => {} };

/** A producer that answers nothing. `sync()` feeds the proxy a sync response. */
function unresponsive(options: RemoteCoreProxyOptions = {}) {
  const sent: ClientMessage[] = [];
  let handler: ((msg: ServerMessage) => void) | null = null;
  const client: ClientTransport = {
    send: (msg) => { sent.push(msg); },
    onMessage: (h) => { handler = h; },
  };
  const proxy = createRemoteCoreProxy(TestCore.wcBindable, client, { logger: silent, ...options });
  return { proxy, sent, sync: (opts?: Parameters<typeof deliverSync>[1]) => deliverSync(handler, opts) };
}

const caught = (promise: Promise<unknown>) => promise.then(
  () => { throw new Error("expected a rejection"); },
  (error: unknown) => error as Coded,
);

describe("locally-synthesized errors carry a code (vector 30)", () => {
  describe("(a) timeout", () => {
    it("rejects setWithAckOptions with WC_BINDABLE_TIMEOUT against an unresponsive producer", async () => {
      const { proxy, sync } = unresponsive();
      sync();

      const error = await caught(proxy.setWithAckOptions("url", "/api", { timeoutMs: 1 }));

      expect(error).toBeInstanceOf(Error);
      expect(error).toMatchObject({ code: "WC_BINDABLE_TIMEOUT", name: "TimeoutError" });
    });

    it("rejects invoke with WC_BINDABLE_TIMEOUT when the default timeout elapses", async () => {
      vi.useFakeTimers();
      try {
        const { proxy, sync } = unresponsive();
        sync();
        const error = caught(proxy.invoke("doFetch"));

        await vi.advanceTimersByTimeAsync(30_000);

        expect(await error).toMatchObject({ code: "WC_BINDABLE_TIMEOUT", name: "TimeoutError" });
      } finally {
        vi.useRealTimers();
      }
    });

    it("rejects a call that times out while still queued before sync", async () => {
      const { proxy, sent } = unresponsive({ preSyncBehavior: "queue" });

      const error = await caught(proxy.invokeWithOptions("doFetch", [], { timeoutMs: 1 }));

      expect(error).toMatchObject({ code: "WC_BINDABLE_TIMEOUT", name: "TimeoutError" });
      expect(sent.map((m) => m.type)).toEqual(["sync"]);
    });
  });

  describe("(b) abort", () => {
    it("rejects with WC_BINDABLE_ABORTED when aborted after send, keeping the default reason as cause", async () => {
      const { proxy, sync } = unresponsive();
      sync();
      const controller = new AbortController();
      const pending = caught(proxy.invokeWithOptions("doFetch", [], { signal: controller.signal }));

      controller.abort();
      const error = await pending;

      expect(error).toBeInstanceOf(Error);
      expect(error).toMatchObject({ code: "WC_BINDABLE_ABORTED", name: "AbortError" });
      // The rejection is never the reason itself: the default reason is a
      // DOMException whose legacy numeric `code` is 20.
      expect(error).not.toBe(controller.signal.reason);
      expect(error.cause).toBe(controller.signal.reason);
    });

    it("keeps a caller-supplied reason as cause instead of rejecting with it", async () => {
      const { proxy, sync } = unresponsive();
      sync();
      const controller = new AbortController();
      const reason = Object.assign(new Error("user navigated away"), { code: "MYAPP_NAVIGATION" });
      const pending = caught(proxy.setWithAckOptions("url", "/api", { signal: controller.signal }));

      controller.abort(reason);
      const error = await pending;

      expect(error).toMatchObject({ code: "WC_BINDABLE_ABORTED", name: "AbortError" });
      expect(error.cause).toBe(reason);
    });

    it("keeps a non-Error reason as cause", async () => {
      const { proxy, sync } = unresponsive();
      sync();
      const controller = new AbortController();
      const pending = caught(proxy.invokeWithOptions("doFetch", [], { signal: controller.signal }));

      controller.abort("stale");

      expect(await pending).toMatchObject({ code: "WC_BINDABLE_ABORTED", cause: "stale" });
    });

    it("rejects a pre-aborted signal with the code and sends nothing", async () => {
      const { proxy, sent, sync } = unresponsive();
      sync();
      const controller = new AbortController();
      controller.abort();

      const set = await caught(proxy.setWithAckOptions("url", "/api", { signal: controller.signal }));
      const invoke = await caught(proxy.invokeWithOptions("doFetch", [], { signal: controller.signal }));

      expect(set).toMatchObject({ code: "WC_BINDABLE_ABORTED", name: "AbortError" });
      expect(invoke).toMatchObject({ code: "WC_BINDABLE_ABORTED", name: "AbortError" });
      expect(sent.map((m) => m.type)).toEqual(["sync"]);
    });

    it("rejects a call aborted while still queued before sync", async () => {
      const { proxy, sent } = unresponsive({ preSyncBehavior: "queue" });
      const controller = new AbortController();
      const pending = caught(proxy.setWithAckOptions("url", "/api", { signal: controller.signal }));

      controller.abort();

      expect(await pending).toMatchObject({ code: "WC_BINDABLE_ABORTED", name: "AbortError" });
      expect(sent.map((m) => m.type)).toEqual(["sync"]);
    });
  });

  describe("(g) invalid AckOptions", () => {
    it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, "5" as unknown as number])(
      "rejects timeoutMs %s with WC_BINDABLE_INVALID_ACK_OPTIONS and a RangeError shape",
      async (timeoutMs) => {
        const { proxy, sent, sync } = unresponsive();
        sync();

        const set = await caught(proxy.setWithAckOptions("url", "/api", { timeoutMs }));
        const invoke = await caught(proxy.invokeWithOptions("doFetch", [], { timeoutMs }));

        for (const error of [set, invoke]) {
          expect(error).toBeInstanceOf(RangeError);
          expect(error).toMatchObject({ code: "WC_BINDABLE_INVALID_ACK_OPTIONS", name: "RangeError" });
        }
        expect(sent.map((m) => m.type)).toEqual(["sync"]);
      },
    );

    it("rejects an invalid timeoutMs issued before sync, without queueing it", async () => {
      const { proxy, sent, sync } = unresponsive({ preSyncBehavior: "queue" });

      const error = await caught(proxy.invokeWithOptions("doFetch", [], { timeoutMs: -1 }));
      sync();

      expect(error).toMatchObject({ code: "WC_BINDABLE_INVALID_ACK_OPTIONS", name: "RangeError" });
      expect(sent.map((m) => m.type)).toEqual(["sync"]);
    });
  });

  describe("a sync response without the wire baseline", () => {
    it("rejects an eagerly-sent pre-sync setWithAck with WC_BINDABLE_PROTOCOL_ERROR once the response is refused", async () => {
      const { proxy, sync } = unresponsive({ preSyncBehavior: "eager" });
      const pending = caught(proxy.setWithAck("url", "/api"));

      sync({ capabilities: { setAck: false, undefinedProperties: true, getterFailures: true } });

      expect(await pending).toMatchObject({ code: "WC_BINDABLE_PROTOCOL_ERROR" });
    });

    it("rejects a queued one the same way, and later calls with WC_BINDABLE_TERMINAL_FAILURE", async () => {
      const { proxy, sent, sync } = unresponsive();
      const pending = caught(proxy.setWithAck("url", "/api"));

      sync({ capabilities: {} });

      expect(await pending).toMatchObject({ code: "WC_BINDABLE_PROTOCOL_ERROR" });
      expect(await caught(proxy.setWithAck("url", "/later"))).toMatchObject({ code: "WC_BINDABLE_TERMINAL_FAILURE" });
      expect(sent).toEqual([{ type: "sync" }]);
    });
  });

  describe("transport send failure", () => {
    function failing() {
      let handler: ((msg: ServerMessage) => void) | null = null;
      const state = { fail: false };
      const transportError = new Error("socket is closed");
      const client: ClientTransport = {
        send: () => { if (state.fail) throw transportError; },
        onMessage: (h) => { handler = h; },
      };
      const proxy = createRemoteCoreProxy(TestCore.wcBindable, client, { logger: silent });
      deliverSync(handler);
      return { proxy, state, transportError };
    }

    it("drains pending calls with WC_BINDABLE_TERMINAL_FAILURE, keeping the transport error as cause", async () => {
      const { proxy, state, transportError } = failing();
      const earlier = caught(proxy.invokeWithOptions("doFetch", [], { timeoutMs: 0 }));

      state.fail = true;
      const failed = await caught(proxy.invoke("doFetch"));

      for (const error of [failed, await earlier]) {
        expect(error).toMatchObject({ code: "WC_BINDABLE_TERMINAL_FAILURE" });
        expect(error.cause).toBe(transportError);
        expect(error.message).toContain("socket is closed");
      }
    });

    it("throws WC_BINDABLE_TERMINAL_FAILURE from the set() whose send failed, and from later calls", async () => {
      const { proxy, state } = failing();
      state.fail = true;

      const thrown: Coded[] = [];
      for (let i = 0; i < 2; i++) {
        try { proxy.set("url", "/api"); } catch (error) { thrown.push(error as Coded); }
      }

      expect(thrown).toHaveLength(2);
      for (const error of thrown) expect(error).toMatchObject({ code: "WC_BINDABLE_TERMINAL_FAILURE" });
      expect(await caught(proxy.invoke("doFetch"))).toMatchObject({ code: "WC_BINDABLE_TERMINAL_FAILURE" });
      expect(await caught(proxy.setWithAck("url", "/api"))).toMatchObject({ code: "WC_BINDABLE_TERMINAL_FAILURE" });
    });

    it("throws WC_BINDABLE_TERMINAL_FAILURE from construction when the sync request cannot be sent", () => {
      const transportError = new Error("initial sync failed");
      const client: ClientTransport = { send: () => { throw transportError; }, onMessage: () => {} };

      let thrown: Coded | undefined;
      try { createRemoteCoreProxy(TestCore.wcBindable, client); } catch (error) { thrown = error as Coded; }

      expect(thrown).toMatchObject({ code: "WC_BINDABLE_TERMINAL_FAILURE", cause: transportError });
    });

    it("stringifies a non-Error thrown by send() into the message", async () => {
      let handler: ((msg: ServerMessage) => void) | null = null;
      const state = { fail: false };
      const client: ClientTransport = {
        send: () => { if (state.fail) throw "ECONNRESET"; },
        onMessage: (h) => { handler = h; },
      };
      const proxy = createRemoteCoreProxy(TestCore.wcBindable, client, { logger: silent });
      deliverSync(handler);
      state.fail = true;

      const error = await caught(proxy.invoke("doFetch"));

      expect(error).toMatchObject({ code: "WC_BINDABLE_TERMINAL_FAILURE", cause: "ECONNRESET" });
      expect(error.message).toContain("ECONNRESET");
    });

    it("survives a thrown value that cannot be stringified", async () => {
      let handler: ((msg: ServerMessage) => void) | null = null;
      const state = { fail: false };
      const hostile = { toString() { throw new Error("no string for you"); } };
      const client: ClientTransport = {
        send: () => { if (state.fail) throw hostile; },
        onMessage: (h) => { handler = h; },
      };
      const proxy = createRemoteCoreProxy(TestCore.wcBindable, client, { logger: silent });
      deliverSync(handler);
      state.fail = true;

      const error = await caught(proxy.invoke("doFetch"));

      expect(error).toMatchObject({ code: "WC_BINDABLE_TERMINAL_FAILURE", cause: hostile });
      expect(error.message).toContain("unknown error");
    });
  });

  describe("implementation-defined limit", () => {
    it("rejects past maxPendingInvocations with an implementation-namespaced code", async () => {
      const { proxy, sync } = unresponsive({ maxPendingInvocations: 1 });
      sync();
      void caught(proxy.invokeWithOptions("doFetch", [], { timeoutMs: 0 }));

      const error = await caught(proxy.invoke("doFetch"));

      expect(error).toMatchObject({ code: PENDING_LIMIT_ERROR_CODE });
      // The registry prefix is reserved for protocol-defined codes.
      expect(PENDING_LIMIT_ERROR_CODE).not.toMatch(/^wc_bindable_/i);
    });
  });
});

describe("reserved names are rejected at construction with WC_BINDABLE_RESERVED_NAME (vectors 15, 20)", () => {
  const client: ClientTransport = { send: () => {}, onMessage: () => {} };
  const server: ServerTransport = { send: () => {}, onMessage: () => {} };
  const names = ["@wc-bindable/x", "@WC-Bindable/x", "__proto__", "constructor", "prototype"];
  const declarations = (name: string): Array<[string, WcBindableDeclaration]> => [
    ["property", { protocol: "wc-bindable", version: 1, properties: [{ name, event: "e" }] }],
    ["input", { protocol: "wc-bindable", version: 1, properties: [], inputs: [{ name }] }],
    ["command", { protocol: "wc-bindable", version: 1, properties: [], commands: [{ name }] }],
  ];
  const thrownBy = (fn: () => unknown): Coded | undefined => {
    try { fn(); } catch (error) { return error as Coded; }
    return undefined;
  };

  it.each(names)("consumer-side proxy rejects %s", (name) => {
    for (const [kind, declaration] of declarations(name)) {
      const error = thrownBy(() => createRemoteCoreProxy(declaration, client));
      expect(error, kind).toBeInstanceOf(Error);
      expect(error, kind).toMatchObject({ code: "WC_BINDABLE_RESERVED_NAME" });
    }
  });

  it.each(names)("producer-side shell rejects %s", (name) => {
    for (const [kind, declaration] of declarations(name)) {
      class Core extends EventTarget { static wcBindable = declaration; }
      const error = thrownBy(() => new RemoteShellProxy(new Core(), server));
      expect(error, kind).toBeInstanceOf(Error);
      expect(error, kind).toMatchObject({ code: "WC_BINDABLE_RESERVED_NAME" });
    }
  });

  it("uses the same code for a name the proxy reserves for its own members", () => {
    const declaration: WcBindableDeclaration = { protocol: "wc-bindable", version: 1, properties: [], commands: [{ name: "dispose" }] };

    expect(thrownBy(() => createRemoteCoreProxy(declaration, client))).toMatchObject({ code: "WC_BINDABLE_RESERVED_NAME" });
  });
});
