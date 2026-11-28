import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bind } from "@wc-bindable/core";
import { createRemoteCoreProxy } from "../src/RemoteCoreProxy.js";
import type { RemoteCoreProxyOptions } from "../src/RemoteCoreProxy.js";
import type { ClientMessage, ClientTransport, ServerMessage } from "../src/types.js";
import { deliverSync, TestCore } from "./_helpers.js";

// SPEC-extensions.md § Message types — client → server → "Consumer-side
// `sync` response timeout" (CONFORMANCE.md vector 44): the proxy MUST bound
// how long it waits for the `sync` response. On expiry every pending entry
// rejects in caller order with WC_BINDABLE_PROTOCOL_ERROR, the proxy enters
// TerminalFailure, and the transport is disposed.

type Coded = Error & { code?: unknown };

const silent = { warn: () => {}, error: () => {} };

/** A transport whose peer never answers unless the test feeds a message in. */
function silentTransport() {
  const sent: ClientMessage[] = [];
  let handler: ((msg: ServerMessage) => void) | null = null;
  const dispose = vi.fn();
  const transport: ClientTransport = {
    send: (msg) => { sent.push(msg); },
    onMessage: (h) => { handler = h; },
    dispose,
  };
  return {
    transport,
    sent,
    dispose,
    sync: (opts?: Parameters<typeof deliverSync>[1]) => deliverSync(handler, opts),
    deliver: (msg: ServerMessage) => handler!(msg),
  };
}

function setup(options: RemoteCoreProxyOptions = {}) {
  const peer = silentTransport();
  const proxy = createRemoteCoreProxy(TestCore.wcBindable, peer.transport, { logger: silent, ...options });
  return { proxy, ...peer };
}

/** Record settlement order without leaving a rejection unhandled. */
function track(order: string[], label: string, promise: Promise<unknown>): Promise<Coded | undefined> {
  return promise.then(
    () => { order.push(`${label}:resolved`); return undefined; },
    (error: unknown) => { order.push(`${label}:rejected`); return error as Coded; },
  );
}

const thrownBy = (fn: () => unknown): Coded | undefined => {
  try { fn(); } catch (error) { return error as Coded; }
  return undefined;
};

describe("vector 44: consumer-side sync response timeout", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  describe.each(["queue", "eager"] as const)("preSyncBehavior: %s", (preSyncBehavior) => {
    it("rejects every call made before the sync response, in caller order, with WC_BINDABLE_PROTOCOL_ERROR", async () => {
      const { proxy, dispose } = setup({ preSyncBehavior });
      const order: string[] = [];
      // The first call's own 30 s timeout would fire at the same instant as
      // the sync deadline; the other two have no timeout of their own.
      const calls = [
        track(order, "invoke-default", proxy.invoke("doFetch")),
        track(order, "invoke-no-timeout", proxy.invokeWithOptions("doFetch", [], { timeoutMs: 0 })),
        track(order, "set-no-timeout", proxy.setWithAckOptions("url", "/api", { timeoutMs: 0 })),
      ];

      await vi.advanceTimersByTimeAsync(29_999);
      expect(order).toEqual([]);
      expect(dispose).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      const errors = await Promise.all(calls);

      expect(order).toEqual(["invoke-default:rejected", "invoke-no-timeout:rejected", "set-no-timeout:rejected"]);
      for (const error of errors) {
        expect(error).toBeInstanceOf(Error);
        expect(error).toMatchObject({ code: "WC_BINDABLE_PROTOCOL_ERROR" });
        expect(error!.message).toContain("syncTimeoutMs=30000ms");
      }
      expect(dispose).toHaveBeenCalledTimes(1);
    });

    it("leaves the proxy in TerminalFailure: later calls fail with WC_BINDABLE_TERMINAL_FAILURE and send nothing", async () => {
      const { proxy, sent } = setup({ preSyncBehavior });
      await vi.advanceTimersByTimeAsync(30_000);
      const sentBefore = sent.length;

      expect(thrownBy(() => proxy.set("url", "/api"))).toMatchObject({ code: "WC_BINDABLE_TERMINAL_FAILURE" });
      await expect(proxy.setWithAck("url", "/api")).rejects.toMatchObject({ code: "WC_BINDABLE_TERMINAL_FAILURE" });
      await expect(proxy.invoke("doFetch")).rejects.toMatchObject({ code: "WC_BINDABLE_TERMINAL_FAILURE" });
      // "Already-rejected": each rejection is observable one microtask after
      // the call returned.
      const settled: string[] = [];
      proxy.setWithAck("url", "/api").catch(() => { settled.push("setWithAck"); });
      proxy.invoke("doFetch").catch(() => { settled.push("invoke"); });
      await Promise.resolve();
      expect(settled).toEqual(["setWithAck", "invoke"]);
      expect(sent.length).toBe(sentBefore);
    });
  });

  it("does nothing once the sync response has arrived", async () => {
    const { proxy, sent, dispose, sync, deliver } = setup();
    sync();
    const pending = proxy.invokeWithOptions("doFetch", [], { timeoutMs: 0 });

    await vi.advanceTimersByTimeAsync(120_000);

    expect(dispose).not.toHaveBeenCalled();
    const id = (sent.at(-1) as { id: string }).id;
    deliver({ type: "return", id, value: "late but fine" });
    await expect(pending).resolves.toBe("late but fine");
  });

  it("is cleared by a sync response delivered from inside send()", async () => {
    let handler: ((msg: ServerMessage) => void) | null = null;
    const dispose = vi.fn();
    const transport: ClientTransport = {
      send: (msg) => {
        if (msg.type === "sync") deliverSync(handler);
      },
      onMessage: (h) => { handler = h; },
      dispose,
    };
    const proxy = createRemoteCoreProxy(TestCore.wcBindable, transport, { logger: silent });

    await vi.advanceTimersByTimeAsync(120_000);

    expect(dispose).not.toHaveBeenCalled();
    expect(thrownBy(() => proxy.set("url", "/api"))).toBeUndefined();
  });

  it("honors a custom syncTimeoutMs", async () => {
    const { proxy, dispose } = setup({ syncTimeoutMs: 250 });
    const order: string[] = [];
    const call = track(order, "invoke", proxy.invokeWithOptions("doFetch", [], { timeoutMs: 0 }));

    await vi.advanceTimersByTimeAsync(249);
    expect(order).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);

    expect(await call).toMatchObject({ code: "WC_BINDABLE_PROTOCOL_ERROR" });
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("lets a call's own shorter timeout win, without tearing the proxy down", async () => {
    const { proxy, dispose } = setup({ preSyncBehavior: "queue" });
    const order: string[] = [];
    const call = track(order, "invoke", proxy.invokeWithOptions("doFetch", [], { timeoutMs: 100 }));

    await vi.advanceTimersByTimeAsync(100);

    expect(await call).toMatchObject({ code: "WC_BINDABLE_TIMEOUT" });
    expect(dispose).not.toHaveBeenCalled();
  });

  it("ignores a sync response that arrives after the deadline", async () => {
    const { proxy, sync } = setup();
    const onUpdate = vi.fn();
    bind(proxy, onUpdate);
    await vi.advanceTimersByTimeAsync(30_000);

    sync({ values: { value: "too late" } });

    // No property event is dispatched for the late snapshot.
    expect(onUpdate).not.toHaveBeenCalled();
    expect((proxy as unknown as { value?: unknown }).value).toBeUndefined();
    await expect(proxy.invoke("doFetch")).rejects.toMatchObject({ code: "WC_BINDABLE_TERMINAL_FAILURE" });
  });

  it("is cancelled by dispose()", async () => {
    const { proxy, dispose } = setup();
    const order: string[] = [];
    const call = track(order, "invoke", proxy.invokeWithOptions("doFetch", [], { timeoutMs: 0 }));

    proxy.dispose();
    expect(await call).toMatchObject({ code: "WC_BINDABLE_DISPOSED" });
    await vi.advanceTimersByTimeAsync(120_000);

    expect(dispose).toHaveBeenCalledTimes(1);
    await expect(proxy.invoke("doFetch")).rejects.toMatchObject({ code: "WC_BINDABLE_DISPOSED" });
  });

  it("is cancelled when the transport closes first", async () => {
    let close: (() => void) | null = null;
    const dispose = vi.fn();
    const transport: ClientTransport = {
      send: () => {},
      onMessage: () => {},
      onClose: (h) => { close = h; },
      dispose,
    };
    const proxy = createRemoteCoreProxy(TestCore.wcBindable, transport, { logger: silent });
    const order: string[] = [];
    const call = track(order, "invoke", proxy.invokeWithOptions("doFetch", [], { timeoutMs: 0 }));

    close!();
    expect(await call).toMatchObject({ code: "WC_BINDABLE_TERMINAL_FAILURE" });
    await vi.advanceTimersByTimeAsync(120_000);

    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("is cancelled when the sync request itself cannot be sent", async () => {
    const dispose = vi.fn();
    const transport: ClientTransport = {
      send: () => { throw new Error("not connected"); },
      onMessage: () => {},
      dispose,
    };

    expect(thrownBy(() => createRemoteCoreProxy(TestCore.wcBindable, transport, { logger: silent })))
      .toMatchObject({ code: "WC_BINDABLE_TERMINAL_FAILURE" });
    await vi.advanceTimersByTimeAsync(120_000);

    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("starts a new deadline on reconnect()", async () => {
    const first = setup();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(first.dispose).toHaveBeenCalledTimes(1);

    // Second transport never answers either: the deadline applies again.
    const second = silentTransport();
    first.proxy.reconnect(second.transport);
    expect(second.sent).toEqual([{ type: "sync" }]);
    const order: string[] = [];
    const call = track(order, "invoke", first.proxy.invokeWithOptions("doFetch", [], { timeoutMs: 0 }));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await call).toMatchObject({ code: "WC_BINDABLE_PROTOCOL_ERROR" });
    expect(second.dispose).toHaveBeenCalledTimes(1);

    // Third transport answers: the proxy is usable and stays up.
    const third = silentTransport();
    first.proxy.reconnect(third.transport);
    third.sync();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(third.dispose).not.toHaveBeenCalled();
    expect(thrownBy(() => first.proxy.set("url", "/api"))).toBeUndefined();
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, "30000" as unknown as number])(
    "rejects syncTimeoutMs %s at construction",
    (syncTimeoutMs) => {
      const { transport, sent } = silentTransport();

      expect(() => createRemoteCoreProxy(TestCore.wcBindable, transport, { syncTimeoutMs }))
        .toThrow(/syncTimeoutMs must be a positive finite number/);
      expect(sent).toEqual([]);
    },
  );

  it("clamps a delay beyond the 32-bit timer limit instead of firing immediately", async () => {
    const { dispose } = setup({ syncTimeoutMs: 2 ** 40 });

    await vi.advanceTimersByTimeAsync(60_000);

    expect(dispose).not.toHaveBeenCalled();
  });
});
