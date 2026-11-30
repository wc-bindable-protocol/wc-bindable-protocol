/**
 * `syncOn: "connect"` against a real browser.
 *
 * The unit suite covers vectors 13 and 33 under happy-dom
 * (`packages/core/tests/conformance.test.ts`). What it cannot show is the
 * platform's half: that a real `MutationObserver` delivers the connection in
 * a microtask after the events dispatched before it, and that an exception
 * thrown inside that microtask surfaces on the page as an uncaught **error**
 * — `window.onerror` — and not as an unhandled rejection. SPEC.md § Teardown
 * Contract keeps the two channels distinct, and `harness.html` records them
 * separately.
 *
 * Runs against built `dist/`, so `npm run build` must precede it.
 */
import { test, expect } from "@playwright/test";
import { startServer, type IntegrationServer } from "./server.js";

let server: IntegrationServer;

test.beforeAll(async () => {
  server = await startServer(0);
});

test.afterAll(async () => {
  await server.close();
});

test.beforeEach(async ({ page }) => {
  await page.goto(`http://localhost:${server.port}/harness.html`);
  await expect(page.locator("#root")).toHaveText("ready");
});

test("vector 13: a pre-connection event is delivered first, then the read made at connection time", async ({ page }) => {
  const result = await page.evaluate(async () => {
    class T extends HTMLElement {
      static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [{ name: "value", event: "t:value-changed" }],
      };
      _value: unknown;
      set value(v: unknown) {
        this._value = v;
        this.dispatchEvent(new CustomEvent("t:value-changed", { detail: v }));
      }
      get value(): unknown { return this._value; }
    }
    const tag = `t-deferred-sync-${crypto.randomUUID()}`;
    customElements.define(tag, T);
    const target = document.createElement(tag) as T;
    target.value = "initial"; // the setter records _value, but no listener is attached yet

    // `connected` tells the two deliveries apart: they carry the same value.
    const calls: Array<{ name: string; value: unknown; connected: boolean }> = [];
    const unbind = window.__wcb.bind(target, (name, value) => {
      calls.push({ name, value, connected: target.isConnected });
    }, { syncOn: "connect" });
    const afterBind = calls.length;

    target.value = "between-bind-and-connect";
    const afterEvent = calls.length;
    document.body.appendChild(target);
    const rightAfterAppend = calls.length;
    await new Promise((resolve) => setTimeout(resolve, 0));

    unbind();
    target.remove();
    return { calls, afterBind, afterEvent, rightAfterAppend, errors: window.__errors };
  });

  // Nothing is read at bind time: the element is not connected.
  expect(result.afterBind).toBe(0);
  // The event dispatched before connection is delivered when it happens.
  expect(result.afterEvent).toBe(1);
  // The deferred read does not run inside appendChild; it runs in the observer's microtask.
  expect(result.rightAfterAppend).toBe(1);
  expect(result.calls).toEqual([
    { name: "value", value: "between-bind-and-connect", connected: false },
    { name: "value", value: "between-bind-and-connect", connected: true },
  ]);
  expect(result.errors).toEqual({ uncaught: [], rejections: [] });
});

test("vector 33: a throw in the deferred initial sync is an uncaught error, after the teardown, and unbind() is a no-op", async ({ page }) => {
  const result = await page.evaluate(async () => {
    class T extends HTMLElement {
      static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [{ name: "value", event: "t:value-changed" }],
      };
      get value(): unknown { throw new Error("getter-throws-on-read"); }
    }
    const tag = `t-deferred-throw-${crypto.randomUUID()}`;
    customElements.define(tag, T);
    const target = document.createElement(tag);

    // Track listener removals on the target and observer disconnects, to
    // know what had been torn down at the moment the error surfaced.
    const removed: string[] = [];
    const realRemove = target.removeEventListener.bind(target);
    target.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) => {
      removed.push(type);
      // HTMLElement narrows EventTarget's signature and does not take null.
      realRemove(type, listener as EventListenerOrEventListenerObject, options);
    }) as typeof target.removeEventListener;
    let disconnects = 0;
    const realDisconnect = MutationObserver.prototype.disconnect;
    MutationObserver.prototype.disconnect = function disconnect(this: MutationObserver) {
      disconnects += 1;
      return realDisconnect.call(this);
    };
    const whenSurfaced: Array<{ removed: string[]; disconnects: number }> = [];
    const onError = () => { whenSurfaced.push({ removed: [...removed], disconnects }); };
    window.addEventListener("error", onError);

    let updates = 0;
    let bindThrew = false;
    let unbind: () => void = () => {};
    try {
      unbind = window.__wcb.bind(target, () => { updates += 1; }, { syncOn: "connect" });
    } catch {
      bindThrew = true;
    }
    const removedAfterBind = removed.length;

    let appendThrew = false;
    try {
      document.body.appendChild(target);
    } catch {
      appendThrew = true;
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    const surfaced = { uncaught: [...window.__errors.uncaught], rejections: [...window.__errors.rejections] };

    const removedBeforeUnbind = removed.length;
    const disconnectsBeforeUnbind = disconnects;
    let unbindThrew = false;
    try { unbind(); unbind(); } catch { unbindThrew = true; }
    await new Promise((resolve) => setTimeout(resolve, 0));
    target.dispatchEvent(new CustomEvent("t:value-changed", { detail: "after" }));

    window.removeEventListener("error", onError);
    MutationObserver.prototype.disconnect = realDisconnect;
    target.remove();
    return {
      bindThrew,
      appendThrew,
      removedAfterBind,
      surfaced,
      whenSurfaced,
      unbindThrew,
      removedByUnbind: removed.length - removedBeforeUnbind,
      disconnectsByUnbind: disconnects - disconnectsBeforeUnbind,
      updates,
      final: window.__errors,
    };
  });

  // bind() returns, and so does appendChild(): the throw lands in the observer's microtask.
  expect(result.bindThrew).toBe(false);
  expect(result.appendThrew).toBe(false);
  expect(result.removedAfterBind).toBe(0);

  // It surfaces as an uncaught error — on `window.onerror` — and not as a rejection.
  expect(result.surfaced.uncaught).toHaveLength(1);
  expect(result.surfaced.uncaught[0]).toContain("getter-throws-on-read");
  expect(result.surfaced.rejections).toEqual([]);

  // The listener and the observer were already gone when it surfaced.
  expect(result.whenSurfaced).toHaveLength(1);
  expect(result.whenSurfaced[0].removed).toEqual(["t:value-changed"]);
  expect(result.whenSurfaced[0].disconnects).toBeGreaterThanOrEqual(1);

  // unbind() afterwards is a literal no-op: nothing is removed or disconnected again, and nothing is reported.
  expect(result.unbindThrew).toBe(false);
  expect(result.removedByUnbind).toBe(0);
  expect(result.disconnectsByUnbind).toBe(0);
  expect(result.final).toEqual({ uncaught: [result.surfaced.uncaught[0]], rejections: [] });

  // Nothing was delivered, and nothing is listening any more.
  expect(result.updates).toBe(0);
});
