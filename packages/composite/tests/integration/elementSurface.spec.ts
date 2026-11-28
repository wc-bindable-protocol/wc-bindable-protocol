/**
 * What a composite element carries before it is connected, and when a
 * property becomes present, against a real browser.
 *
 * The tier claim and the command members are installed by the element's
 * constructor (CONFORMANCE.md C29 / C43). For an element created before its
 * tag is defined, that constructor runs during custom element upgrade, which
 * happy-dom does not implement (see `server.ts`). The unit suite covers an
 * element created after `define()`; the upgrade cases live here.
 *
 * The last test is the browser's half of C11: an element answers `in` from
 * its own properties, so the shell defines a property's getter only once the
 * value is known.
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

test("an element upgraded while detached carries the tier claim and its command members before it is ever connected", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const TIERS = Symbol.for("wc-bindable.composite.tiers");
    const calls: unknown[] = [];
    customElements.define(
      "claim-src-a",
      class extends HTMLElement {
        static wcBindable = {
          protocol: "wc-bindable",
          version: 1,
          properties: [{ name: "count", event: "claim-src-a:count" }],
          inputs: [{ name: "step" }],
          commands: [{ name: "reset" }],
        };
        count = 0;
        step = 1;
        reset(): string {
          calls.push("reset");
          return "done";
        }
      },
    );
    const el = document.createElement("claim-composite-a") as HTMLElement & Record<string | symbol, unknown>;
    const claimBeforeDefine = el[TIERS];

    await window.__wcb.defineComposite({
      tagName: "claim-composite-a",
      sources: [{ id: "s", tag: "claim-src-a" }],
      logger: window.__wcb.silentLogger,
    });
    const upgradedByDefine = el.constructor !== HTMLElement; // detached: not yet
    customElements.upgrade(el);
    const upgraded = el.constructor !== HTMLElement;

    const descriptor = Object.getOwnPropertyDescriptor(el, TIERS);
    const claimDetached = JSON.stringify(el[TIERS]);
    const claimObject = el[TIERS];
    const command = el["s.reset"] as () => unknown;
    let earlyCallError = "";
    try {
      command();
    } catch (err) {
      earlyCallError = (err as Error).message;
    }

    document.getElementById("root")!.appendChild(el);
    return {
      claimBeforeDefine,
      upgradedByDefine,
      upgraded,
      own: descriptor !== undefined,
      writable: descriptor?.writable,
      configurable: descriptor?.configurable,
      frozen: Object.isFrozen(claimObject),
      claimDetached,
      claimConnected: JSON.stringify(el[TIERS]),
      sameObject: el[TIERS] === claimObject,
      commandIsFunction: typeof command === "function",
      earlyCallError,
      // The reference taken before the connection delegates after it.
      lateCallResult: command(),
      calls,
    };
  });

  expect(result.claimBeforeDefine).toBeUndefined(); // not a shell yet
  expect(result.upgradedByDefine).toBe(false);
  expect(result.upgraded).toBe(true);
  expect(result.own).toBe(true);
  expect(result.writable).toBe(false);
  expect(result.configurable).toBe(false);
  expect(result.frozen).toBe(true);
  expect(JSON.parse(result.claimDetached)).toEqual({
    protocol: "wc-bindable.composite",
    version: 1,
    localFacade: true,
    extension1: false,
  });
  expect(result.claimConnected).toBe(result.claimDetached);
  expect(result.sameObject).toBe(true);
  expect(result.commandIsFunction).toBe(true);
  expect(result.earlyCallError).toContain("s.reset called before the element was first connected");
  expect(result.lateCallResult).toBe("done");
  expect(result.calls).toEqual(["reset"]);
});

test("a connected element upgraded in place by define() carries the same claim an instance created afterwards does", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const TIERS = Symbol.for("wc-bindable.composite.tiers");
    customElements.define(
      "claim-src-b",
      class extends HTMLElement {
        static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "v", event: "claim-src-b:v" }] };
        v = 1;
      },
    );
    const root = document.getElementById("root")!;
    root.innerHTML = "<claim-composite-b></claim-composite-b>";
    const inPlace = root.firstElementChild as HTMLElement & Record<symbol, unknown>;

    await window.__wcb.defineComposite({
      tagName: "claim-composite-b",
      sources: [{ id: "s", tag: "claim-src-b" }],
      logger: window.__wcb.silentLogger,
    });
    const fresh = document.createElement("claim-composite-b") as HTMLElement & Record<symbol, unknown>;

    return {
      sameNode: root.firstElementChild === inPlace,
      inPlace: JSON.stringify(inPlace[TIERS]),
      fresh: JSON.stringify(fresh[TIERS]),
      freshConnected: fresh.isConnected,
    };
  });

  expect(result.sameNode).toBe(true);
  expect(result.freshConnected).toBe(false);
  // A source with no inputs or commands: observation only, so no local facade.
  expect(JSON.parse(result.inPlace)).toEqual({
    protocol: "wc-bindable.composite",
    version: 1,
    localFacade: false,
    extension1: false,
  });
  expect(result.fresh).toBe(result.inPlace);
});

test("a property whose source member is not there yet is not `in` the element until its first value arrives", async ({ page }) => {
  const result = await page.evaluate(async () => {
    customElements.define(
      "late-src",
      class extends HTMLElement {
        static wcBindable = {
          protocol: "wc-bindable",
          version: 1,
          properties: [
            { name: "ready", event: "late-src:ready" },
            { name: "late", event: "late-src:late" },
          ],
        };
        ready = "from the start";
        arrive(value: unknown): void {
          (this as unknown as { late: unknown }).late = value;
          this.dispatchEvent(new CustomEvent("late-src:late", { detail: value }));
        }
      },
    );
    await window.__wcb.defineComposite({
      tagName: "late-composite",
      sources: [{ id: "s", tag: "late-src" }],
      logger: window.__wcb.silentLogger,
    });
    const el = document.createElement("late-composite") as HTMLElement & Record<string, unknown>;
    document.getElementById("root")!.appendChild(el);
    const source = el.shadowRoot!.querySelector("late-src") as HTMLElement & { arrive(value: unknown): void };

    const before = { ready: "s.ready" in el, late: "s.late" in el };
    const updates: [string, unknown][] = [];
    window.__wcb.bind(el, (name, value) => updates.push([name, value]));
    const atBind = updates.slice();

    source.arrive("arrived");
    return { before, atBind, after: "s.late" in el, read: el["s.late"], updates };
  });

  expect(result.before).toEqual({ ready: true, late: false });
  // No premature `undefined` for the property nobody knows yet.
  expect(result.atBind).toEqual([["s.ready", "from the start"]]);
  expect(result.after).toBe(true);
  expect(result.read).toBe("arrived");
  expect(result.updates).toEqual([
    ["s.ready", "from the start"],
    ["s.late", "arrived"],
  ]);
});
