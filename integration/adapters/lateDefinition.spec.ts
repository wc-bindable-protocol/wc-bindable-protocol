/**
 * Every framework adapter, in a real browser, on an element that is defined
 * after the adapter has mounted.
 *
 * Each adapter binds with a `syncOn` that includes `"define"` by default, and
 * that path depends on custom element upgrade — which happy-dom, the
 * environment of the unit tests, does not implement. The unit tests simulate
 * the upgrade: they pin the adapter's logic, not the platform's half of the
 * contract, and not what the framework does with an element whose class
 * changes under it.
 *
 * The fixtures are the `late` pages of `examples/` (`examples/<framework>/late/`),
 * compiled with the framework's own compiler by the examples' Vite development
 * server, which this suite starts (see `server.ts`).
 * Each mounts its adapter on `<my-late id="target">`, a tag that is not
 * defined, and shows the bound `value` in `#out`. The same scenario runs
 * against each:
 *
 *   1. the adapter has armed its wait for the definition (the page's calls
 *      to `customElements.whenDefined` are recorded), so what follows is the
 *      deferred path and not a bind that happened to come late;
 *   2. an event dispatched before the definition reaches nothing;
 *   3. the element is defined, with a class field that exists only if its
 *      constructor ran — the initial value has to arrive in what the
 *      framework renders;
 *   4. an event after that updates it.
 *
 * Two adapters are covered elsewhere, each for a reason of its own:
 * `@wc-bindable/alpine` by its own suite (its scenario needs Alpine's scope
 * tree), `@wc-bindable/angular` by its own (it needs an application built
 * with the Angular CLI). The Qwik 2.x entry point (`/v2`, experimental)
 * shares the code of the Qwik 1.x one and is not run here.
 *
 * Needs `npm run build` first (the Stencil page uses built components):
 * `npm run test:adapters`.
 */
import { test, expect, type Page } from "@playwright/test";
import { startServer, type IntegrationServer } from "./server.js";

/** The directory of each framework's page under `examples/`, and the package it exercises. */
const FRAMEWORKS: ReadonlyArray<readonly [directory: string, adapter: string]> = [
  ["react", "@wc-bindable/react"],
  ["preact", "@wc-bindable/preact"],
  ["vue", "@wc-bindable/vue"],
  ["svelte", "@wc-bindable/svelte"],
  ["solid", "@wc-bindable/solid"],
  ["lit", "@wc-bindable/lit"],
  ["stencil", "@wc-bindable/stencil"],
  ["qwik", "@wc-bindable/qwik"],
  ["marko", "@wc-bindable/marko"],
  ["mithril", "@wc-bindable/mithril"],
  ["riot", "@wc-bindable/riot"],
  ["mobx", "@wc-bindable/mobx"],
  ["rxjs", "@wc-bindable/rxjs"],
  ["signals", "@wc-bindable/signals"],
  ["vanjs", "@wc-bindable/vanjs"],
];

let server: IntegrationServer;

test.beforeAll(async () => {
  // Starting the server pre-bundles every framework on a cold cache.
  test.setTimeout(180000);
  server = await startServer();
});

test.afterAll(async () => {
  await server.close();
});

/**
 * Dispatch a real `CustomEvent` from inside the page. Not
 * `locator.dispatchEvent()`, which does not reliably carry `detail` for a
 * custom event type.
 */
async function dispatchValue(page: Page, detail: string) {
  await page.evaluate((value) => {
    document.getElementById("target")!.dispatchEvent(new CustomEvent("my-late:value-changed", { detail: value }));
  }, detail);
}

for (const [directory, adapter] of FRAMEWORKS) {
  test(`${adapter} binds an element defined after it has mounted`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    // Record the tags the page waits for.
    await page.addInitScript(() => {
      const waited: string[] = [];
      (window as unknown as { __waitedFor: string[] }).__waitedFor = waited;
      const original = customElements.whenDefined.bind(customElements);
      customElements.whenDefined = (name: string) => {
        waited.push(name);
        return original(name);
      };
    });

    await page.goto(`http://localhost:${server.port}/${directory}/late/`);
    // Generous: the first request compiles the page, and the server may
    // reload it once while it discovers dependencies.
    await expect(page.locator("#ready")).toHaveText("ready", { timeout: 30000 });
    await expect(page.locator("#target")).toBeAttached();
    expect(await page.evaluate(() => customElements.get("my-late"))).toBeUndefined();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __waitedFor: string[] }).__waitedFor.includes("my-late")))
      .toBe(true);

    // Not bound yet: the tag is undefined, so there is nothing to listen for.
    await dispatchValue(page, "early");
    await page.waitForTimeout(50);
    await expect(page.locator("#out")).toHaveText("");

    // `value` is a class field, so it exists only if the constructor ran —
    // that is, if the platform upgraded the element already in the tree.
    const sameNode = await page.evaluate(() => {
      const before = document.getElementById("target");
      customElements.define("my-late", class extends HTMLElement {
        static wcBindable = {
          protocol: "wc-bindable",
          version: 1,
          properties: [{ name: "value", event: "my-late:value-changed" }],
        };
        value = "constructed";
      });
      return before === document.getElementById("target");
    });
    expect(sameNode).toBe(true);
    await expect(page.locator("#out")).toHaveText("constructed");

    await dispatchValue(page, "after");
    await expect(page.locator("#out")).toHaveText("after");

    expect(errors).toEqual([]);
  });
}
