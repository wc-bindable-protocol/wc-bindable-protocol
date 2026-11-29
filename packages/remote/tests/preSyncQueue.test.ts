import { describe, expect, it, vi } from "vitest";
import { createRemoteCoreProxy } from "../src/RemoteCoreProxy.js";
import type { RemoteCoreProxyOptions } from "../src/RemoteCoreProxy.js";
import type { ClientMessage, ClientTransport, ServerMessage } from "../src/types.js";
import { deliverSync, TestCore } from "./_helpers.js";

// SPEC-extensions.md § Pre-sync call state machine (CONFORMANCE.md vectors 16
// and 17): before the first `sync` response, `set` / `setWithAck` / `invoke`
// wait on one queue and reach the wire in caller order afterwards. This is
// the default; `preSyncBehavior: "eager"` keeps the legacy immediate send.

type Coded = Error & { code?: unknown };

const silent = () => ({ warn: vi.fn(), error: vi.fn() });

function setup(options: RemoteCoreProxyOptions = {}) {
  const sent: ClientMessage[] = [];
  let handler: ((msg: ServerMessage) => void) | null = null;
  const state: { failOn: ((msg: ClientMessage) => boolean) | null } = { failOn: null };
  const dispose = vi.fn();
  const transport: ClientTransport = {
    send: (msg) => {
      if (state.failOn?.(msg)) throw new Error("socket is closed");
      sent.push(msg);
    },
    onMessage: (h) => { handler = h; },
    dispose,
  };
  const logger = silent();
  const proxy = createRemoteCoreProxy(TestCore.wcBindable, transport, { logger, ...options });
  return {
    proxy,
    sent,
    state,
    dispose,
    logger,
    sync: (opts?: Parameters<typeof deliverSync>[1]) => deliverSync(handler, opts),
    /** Wire messages as `type name [id]` — compact enough to assert order. */
    wire: () => sent.map((m) => (m.type === "sync" ? "sync" : `${m.type} ${m.name}${"id" in m && m.id ? " +id" : ""}`)),
  };
}

const thrownBy = (fn: () => unknown): Coded | undefined => {
  try { fn(); } catch (error) { return error as Coded; }
  return undefined;
};

const caught = (promise: Promise<unknown>) => promise.then(
  () => { throw new Error("expected a rejection"); },
  (error: unknown) => error as Coded,
);

describe("pre-sync queue is the default", () => {
  it("holds setWithAck and invoke until the sync response without any option", async () => {
    const { proxy, wire, sync } = setup();
    void proxy.setWithAck("url", "/api").catch(() => {});
    void proxy.invoke("doFetch").catch(() => {});

    expect(wire()).toEqual(["sync"]);

    sync();
    expect(wire()).toEqual(["sync", "set url +id", "cmd doFetch +id"]);
  });

  it("falls back to the queue for an unrecognized preSyncBehavior value", () => {
    const { proxy, wire } = setup({ preSyncBehavior: "Eager" as never });
    void proxy.invoke("doFetch").catch(() => {});

    expect(wire()).toEqual(["sync"]);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])("rejects maxPreSyncQueue %s at construction", (maxPreSyncQueue) => {
    const transport: ClientTransport = { send: () => {}, onMessage: () => {} };

    expect(() => createRemoteCoreProxy(TestCore.wcBindable, transport, { maxPreSyncQueue }))
      .toThrow(/maxPreSyncQueue must be a positive integer/);
  });

  it("sends at once in eager mode", () => {
    const { proxy, wire } = setup({ preSyncBehavior: "eager" });
    proxy.set("url", "/a");
    void proxy.setWithAck("url", "/b").catch(() => {});
    void proxy.invoke("doFetch").catch(() => {});

    expect(wire()).toEqual(["sync", "set url", "set url +id", "cmd doFetch +id"]);
  });
});

describe("fire-and-forget set() before the sync response (vector 17, default profile)", () => {
  it("is not sent until the sync response has been processed", () => {
    const { proxy, sent, sync } = setup();
    proxy.set("url", "/api/data");

    expect(sent).toEqual([{ type: "sync" }]);

    sync();
    expect(sent).toEqual([{ type: "sync" }, { type: "set", name: "url", value: "/api/data" }]);
  });

  it("keeps caller order across set / setWithAck / invoke", () => {
    const { proxy, sent, sync } = setup();
    void proxy.setWithAck("url", "/first").catch(() => {});
    proxy.set("url", "/second");
    void proxy.invoke("doFetch").catch(() => {});
    proxy.set("url", "/fourth");

    sync();

    expect(sent.slice(1).map((m) => (m.type === "cmd" ? "cmd" : (m as { value: unknown }).value))).toEqual([
      "/first", "/second", "cmd", "/fourth",
    ]);
    // Only the acknowledged set carries an id.
    expect(sent.slice(1).map((m) => "id" in m && typeof m.id === "string")).toEqual([true, false, true, false]);
  });

  it("queues an assignment through the proxy the same way", () => {
    const { proxy, sent, sync } = setup();
    (proxy as unknown as { url: string }).url = "/assigned";

    expect(sent).toEqual([{ type: "sync" }]);
    sync();
    expect(sent.at(-1)).toEqual({ type: "set", name: "url", value: "/assigned" });
  });

  it("queues the validated copy, so a later mutation of the caller's value does not reach the wire", () => {
    const { proxy, sent, sync } = setup();
    const value = { path: "/before" };
    proxy.set("url", value);
    value.path = "/after";

    sync();

    expect(sent.at(-1)).toEqual({ type: "set", name: "url", value: { path: "/before" } });
  });

  it("still validates at the call site: an undeclared name or a non-JsonValue throws and is not queued", () => {
    const { proxy, sent, sync } = setup();

    expect(thrownBy(() => proxy.set("nope", 1))).toMatchObject({ code: "WC_BINDABLE_UNDECLARED_INPUT" });
    expect(thrownBy(() => proxy.set("url", new Date(0)))).toMatchObject({ code: "WC_BINDABLE_INVALID_JSON_VALUE" });
    expect(thrownBy(() => proxy.set("url", undefined))).toMatchObject({ code: "WC_BINDABLE_INVALID_JSON_VALUE" });

    sync();
    expect(sent).toEqual([{ type: "sync" }]);
  });

  it("throws WC_BINDABLE_PRE_SYNC_QUEUE_FULL synchronously at the bound and keeps the queued entries", () => {
    const { proxy, sent, sync } = setup({ maxPreSyncQueue: 2 });
    proxy.set("url", "/1");
    void proxy.invoke("doFetch").catch(() => {});

    expect(thrownBy(() => proxy.set("url", "/3"))).toMatchObject({ code: "WC_BINDABLE_PRE_SYNC_QUEUE_FULL" });

    sync();
    expect(sent.slice(1).map((m) => m.type)).toEqual(["set", "cmd"]);
    // After the drain the bound no longer applies.
    expect(thrownBy(() => proxy.set("url", "/4"))).toBeUndefined();
  });

  it("counts toward the bound for the id-bearing calls behind it", async () => {
    const { proxy } = setup({ maxPreSyncQueue: 1 });
    proxy.set("url", "/1");

    expect((await caught(proxy.invoke("doFetch"))).code).toBe("WC_BINDABLE_PRE_SYNC_QUEUE_FULL");
  });

  it("is dropped, without throwing, when the transport dies before the sync response", () => {
    let close: (() => void) | null = null;
    const sent: ClientMessage[] = [];
    const transport: ClientTransport = {
      send: (msg) => { sent.push(msg); },
      onMessage: () => {},
      onClose: (h) => { close = h; },
    };
    const proxy = createRemoteCoreProxy(TestCore.wcBindable, transport, { logger: silent() });
    proxy.set("url", "/lost");

    expect(() => close!()).not.toThrow();

    // No replay on the next transport: at-most-once, as set() always was.
    const second: ClientMessage[] = [];
    let secondHandler: ((msg: ServerMessage) => void) | null = null;
    proxy.reconnect({ send: (msg) => { second.push(msg); }, onMessage: (h) => { secondHandler = h; } });
    deliverSync(secondHandler);
    expect(second).toEqual([{ type: "sync" }]);
  });

  it("is dropped when the sync deadline passes", async () => {
    vi.useFakeTimers();
    try {
      const { proxy, sent } = setup();
      proxy.set("url", "/lost");

      await vi.advanceTimersByTimeAsync(30_000);

      expect(sent).toEqual([{ type: "sync" }]);
      expect(thrownBy(() => proxy.set("url", "/x"))).toMatchObject({ code: "WC_BINDABLE_TERMINAL_FAILURE" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("is queued when issued from an onUpdate callback during the initial sync, behind earlier calls", () => {
    const { proxy, sent, sync } = setup();
    void proxy.invoke("doFetch").catch(() => {});
    proxy.addEventListener("@wc-bindable/remote:value", () => { proxy.set("url", "/from-callback"); });

    sync({ values: { value: 1 } });

    expect(sent.slice(1).map((m) => m.type)).toEqual(["cmd", "set"]);
  });
});

describe("draining the queue when a send fails", () => {
  it("takes the transport down on a failed queued set, drops later sets and rejects later calls", async () => {
    const { proxy, sent, state, dispose, sync } = setup();
    proxy.set("url", "/1");
    proxy.set("url", "/2");
    const later = caught(proxy.invoke("doFetch"));
    proxy.set("url", "/4");
    state.failOn = (msg) => msg.type === "set" && msg.value === "/2";

    expect(() => sync()).not.toThrow();

    expect(sent).toEqual([{ type: "sync" }, { type: "set", name: "url", value: "/1" }]);
    expect((await later).code).toBe("WC_BINDABLE_TERMINAL_FAILURE");
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("drops only the one queued set whose value cannot be serialized, and warns", () => {
    const { proxy, sent, state, dispose, logger, sync } = setup();
    proxy.set("url", "/1");
    proxy.set("url", "/2");
    state.failOn = (msg) => msg.type === "set" && msg.value === "/1";
    // The transport's failure is a serialization failure of that message
    // (e.g. JSON.stringify ran out of stack), not a dead transport.
    const stringify = vi.spyOn(JSON, "stringify").mockImplementationOnce(() => {
      throw new RangeError("Maximum call stack size exceeded");
    });
    try {
      sync();
    } finally {
      stringify.mockRestore();
    }

    expect(sent).toEqual([{ type: "sync" }, { type: "set", name: "url", value: "/2" }]);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('dropped queued set("url")'));
    expect(dispose).not.toHaveBeenCalled();
  });
});

describe("a call made while the queue is being replayed", () => {
  it("goes out after the entries still waiting, not ahead of them", () => {
    const sent: ClientMessage[] = [];
    let handler: ((msg: ServerMessage) => void) | null = null;
    let reentered = false;
    const transport: ClientTransport = {
      send: (msg) => {
        sent.push(msg);
        // A transport that runs caller code from inside send(): the first
        // replayed message triggers one more call.
        if (msg.type === "set" && !reentered) {
          reentered = true;
          proxy.set("url", "/late");
        }
      },
      onMessage: (h) => { handler = h; },
    };
    const proxy = createRemoteCoreProxy(TestCore.wcBindable, transport, { logger: silent() });
    proxy.set("url", "/first");
    void proxy.invoke("doFetch").catch(() => {});

    deliverSync(handler);

    const wire = sent.map((m) => (m.type === "set" ? `set ${String(m.value)}` : m.type === "cmd" ? `cmd ${m.name}` : m.type));
    expect(wire).toEqual(["sync", "set /first", "cmd doFetch", "set /late"]);
    // The queue is empty again and the proxy has left PreSync: the next call goes straight out.
    proxy.set("url", "/after");
    expect(sent.at(-1)).toEqual({ type: "set", name: "url", value: "/after" });
  });

  it("applies the pending limit where a replayed call enters the pending table", async () => {
    const { proxy, sync, wire } = setup({ maxPendingInvocations: 1 });
    const first = proxy.setWithAckOptions("url", "/a", { timeoutMs: 0 });
    void first.catch(() => {});
    const second = caught(proxy.invoke("doFetch"));

    sync();

    expect((await second).code).toBe("WCB_REMOTE_PENDING_LIMIT");
    expect(wire()).toEqual(["sync", "set url +id"]);
    proxy.dispose();
  });
});
