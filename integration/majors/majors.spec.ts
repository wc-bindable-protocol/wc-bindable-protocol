/**
 * The adapters with a major version of their framework that is newer than the
 * one in the lockfile (`newer` in peer-minimums.json), in a real browser.
 *
 * A peer range without an upper bound admits a new major on the day it is
 * released. This suite is what stands behind that for the majors that are
 * already out; the unit tests run with them too
 * (`node scripts/test-peer-minimum.mjs --newer`).
 *
 * Every page mounts its adapter on `<my-late id="target">`, shows the bound
 * values in `#out`, and runs the scenario twice: on an element that is defined
 * before the page mounts, and on one that is defined afterwards. At the end
 * the page is unmounted, and no listener may be left.
 *
 * `@wc-bindable/angular` is not here: its own suite builds an application with
 * the newer Angular.
 *
 * Needs `npm run build` first, and the network: `npm run test:majors`.
 */
import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { installedVersion, startServer, suiteDir, type IntegrationServer } from "./server.js";

const repoRoot = path.resolve(suiteDir, "../..");

interface Newer {
  version: string;
  suite: string;
}
const matrix = JSON.parse(fs.readFileSync(path.join(repoRoot, "peer-minimums.json"), "utf8")) as Record<
  string,
  { peer: string; newer?: Newer }
>;

/** The adapters of this suite: what peer-minimums.json says runs here. */
const ADAPTERS = Object.entries(matrix)
  .filter(([, entry]) => entry.newer?.suite === "integration/majors")
  .map(([name, entry]) => ({ name, peer: entry.peer, version: entry.newer!.version }));

/** The pages that show `count` next to `value`. The Marko one is the README's example, which shows `value`. */
const SHOWN: Record<string, (value: string, count: number) => string> = {
  marko: (value) => value,
};
const shownBy = (name: string) => SHOWN[name] ?? ((value: string, count: number) => `${value} ${count}`);

let server: IntegrationServer;

test.beforeAll(async () => {
  // Installing the frameworks and the packages is the slow part.
  test.setTimeout(5 * 60 * 1000);
  server = await startServer();
});

test.afterAll(async () => {
  await server?.close();
});

/** Counts the listeners that are on elements for the events of the fixture, and collects what the page reports. */
async function open(page: Page, name: string, early: boolean): Promise<string[]> {
  const reported: string[] = [];
  page.on("pageerror", (error) => reported.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") reported.push(`${message.type()}: ${message.text()}`);
  });
  await page.addInitScript(() => {
    const live = new Map<EventTarget, Set<string>>();
    const ids = new WeakMap<object, number>();
    let next = 0;
    const key = (type: string, listener: object) => {
      if (!ids.has(listener)) ids.set(listener, next++);
      return `${type}#${ids.get(listener)}`;
    };
    const add = EventTarget.prototype.addEventListener;
    const remove = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.addEventListener = function (this: EventTarget, type: string, listener: never, options: never) {
      if (type.startsWith("my-late:")) {
        const keys = live.get(this) ?? new Set<string>();
        keys.add(key(type, listener));
        live.set(this, keys);
      }
      return add.call(this, type, listener, options);
    };
    EventTarget.prototype.removeEventListener = function (this: EventTarget, type: string, listener: never, options: never) {
      if (type.startsWith("my-late:")) live.get(this)?.delete(key(type, listener));
      return remove.call(this, type, listener, options);
    };
    Object.assign(window, {
      __listeners: () => [...live.values()].reduce((sum, keys) => sum + keys.size, 0),
      __emit: (id: string, property: string, detail: unknown) =>
        document.getElementById(id)!.dispatchEvent(new CustomEvent(`my-late:${property}-changed`, { detail })),
    });
  });
  await page.goto(`http://127.0.0.1:${server.port}/${name}/${early ? "?early" : ""}`);
  await expect(page.locator("#ready")).toHaveText("ready", { timeout: 30000 });
  await expect(page.locator("#target")).toBeAttached();
  return reported;
}

const listeners = (page: Page) => page.evaluate(() => (window as unknown as { __listeners: () => number }).__listeners());
const emit = (page: Page, id: string, property: string, detail: unknown) =>
  page.evaluate(
    ([i, p, d]) => { (window as unknown as { __emit: (i: string, p: string, d: unknown) => void }).__emit(i as string, p as string, d); },
    [id, property, detail],
  );
const call = (page: Page, name: string, ...args: unknown[]) =>
  page.evaluate(([n, a]) => { (window as unknown as Record<string, (...rest: unknown[]) => void>)[n as string](...(a as unknown[])); }, [name, args]);
const updates = (page: Page) => page.evaluate(() => (window as unknown as { __updates: string[] }).__updates);

test("the suite covers every adapter that peer-minimums.json sends here, at the version it names", () => {
  expect(ADAPTERS.map(({ name }) => name).sort()).toEqual(["marko", "mobx", "preact", "solid"]);
  for (const { peer, version } of ADAPTERS) expect(`${peer} ${installedVersion(peer)}`).toBe(`${peer} ${version}`);
  // Two packages released with Solid: the renderer has to be the same release.
  expect(installedVersion("@solidjs/web")).toBe(installedVersion("solid-js"));
});

for (const { name, peer, version } of ADAPTERS) {
  const shown = shownBy(name);

  for (const early of [false, true]) {
    test(`@wc-bindable/${name} with ${peer} ${version}: an element defined ${early ? "before" : "after"} the page mounts`, async ({ page }) => {
      const reported = await open(page, name, early);
      const out = page.locator("#out");

      if (!early) {
        expect(await page.evaluate(() => customElements.get("my-late"))).toBeUndefined();
        await emit(page, "target", "value", "before the definition");
        await page.waitForTimeout(50);
        await expect(out).toHaveText("");
        await call(page, "__define");
      }
      await expect(out).toHaveText(shown("constructed", 1));
      expect(await listeners(page)).toBeGreaterThan(0);

      // Two properties in one turn: neither may be lost.
      await page.evaluate(() => {
        const { __emit } = window as unknown as { __emit: (id: string, property: string, detail: unknown) => void };
        __emit("target", "value", "after");
        __emit("target", "count", 2);
      });
      await expect(out).toHaveText(shown("after", 2));

      await call(page, "__unmount");
      await expect.poll(() => listeners(page)).toBe(0);
      expect(reported).toEqual([]);
    });
  }
}

test("@wc-bindable/preact: onUpdate sees every update", async ({ page }) => {
  await open(page, "preact", true);
  await expect(page.locator("#out")).toHaveText("constructed 1");
  await emit(page, "target", "value", "a");
  await emit(page, "target", "value", "a");
  expect(await updates(page)).toEqual(["value=constructed", "count=1", "value=a", "value=a"]);
});

test("@wc-bindable/mobx: wcBindable sees every update", async ({ page }) => {
  await open(page, "mobx", true);
  await emit(page, "target", "value", "a");
  await emit(page, "target", "value", "a");
  expect(await updates(page)).toEqual(["value=constructed", "count=1", "value=a", "value=a"]);
});

test("@wc-bindable/solid: wcBindableRef sees every update, and its binding goes with the branch", async ({ page }) => {
  const reported = await open(page, "solid", true);
  await expect(page.locator("#out")).toHaveText("constructed 1");
  expect(await updates(page)).toEqual(["value=constructed", "count=1"]);
  await emit(page, "called", "value", "a");
  await emit(page, "called", "value", "a");
  expect((await updates(page)).slice(2)).toEqual(["value=a", "value=a"]);

  // Two elements with two properties each.
  expect(await listeners(page)).toBe(4);
  await call(page, "__setVisible", false);
  await expect(page.locator("#called")).not.toBeAttached();
  // Solid 2: the binding of createWcBindable() ends with the component, the one of wcBindableRef() with the branch.
  await expect.poll(() => listeners(page)).toBe(2);

  // Shown again: new elements. The directive of createWcBindable() lets go of the old one.
  await call(page, "__setVisible", true);
  await expect(page.locator("#called")).toBeAttached();
  await expect.poll(() => listeners(page)).toBe(4);
  await emit(page, "target", "value", "shown again");
  await expect(page.locator("#out")).toHaveText("shown again 1");

  await call(page, "__unmount");
  await expect.poll(() => listeners(page)).toBe(0);
  expect(reported).toEqual([]);
});

test("@wc-bindable/marko: the page is the README's example for Marko 6", () => {
  const readme = fs.readFileSync(path.join(repoRoot, "packages/marko/README.md"), "utf8").replace(/\r\n/g, "\n");
  const example = /## Marko 6[\s\S]*?```marko\n([\s\S]*?)```/.exec(readme)?.[1];
  const page = fs.readFileSync(path.join(suiteDir, "marko/App.marko"), "utf8").replace(/\r\n/g, "\n");
  // The page differs in the tag, and in the ids by which the spec finds the elements.
  expect(page.replace("my-late", "my-input").replace(' id="target"', "").replace(' id="out"', "")).toBe(example);
});
