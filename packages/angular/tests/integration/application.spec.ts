/**
 * `WcBindableDirective` inside a real Angular application, in a real browser.
 *
 * The unit suite constructs the directive by hand and calls its lifecycle
 * methods. That pins the directive's own logic and nothing of Angular's:
 * whether the Angular compiler accepts the published package as a directive
 * at all, whether dependency injection can construct it, whether an output
 * emitted from a DOM event reaches the template. Up to 0.12 the package was
 * built with plain `tsc`, and an application that imported the directive did
 * not compile (NG2012) — which no test noticed.
 *
 * This suite builds the usage example of the README as an application (see
 * `app.ts`), at the lowest Angular the package's peer range admits, at the
 * version the workspace is installed with, and at the newer major that
 * `peer-minimums.json` names, and runs it in the browser:
 *
 *   - the application compiles, with the package's `.d.ts` type-checked;
 *   - the directive binds an element whose definition arrives after the
 *     application has started, which is the default `syncOn: "define"` path
 *     and depends on a real custom element upgrade;
 *   - an update reaches the template.
 *
 * It needs `npm run build` first, and the network: each version's Angular is
 * installed from the registry into a temporary directory.
 *
 * The command-line tools of the newer major can need a newer Node than the
 * packages do. With an older one its tests are skipped, except in CI.
 *
 * `ANGULAR_TARGETS` overrides the versions, as `angular@typescript` pairs
 * separated by commas, for trying one that is not in the list:
 * `ANGULAR_TARGETS=22.0.0@6.0.3 npm run test:integration`.
 */
import { test, expect, type Page } from "@playwright/test";
import { buildApp, newerTarget, nodeRuns, workspaceTarget, type AngularTarget, type BuiltApp } from "./app.js";
import { startServer, type IntegrationServer } from "./server.js";

/** The lowest version `peerDependencies["@angular/core"]` admits, with a TypeScript its compiler accepts. */
const MINIMUM: AngularTarget = { angular: "17.0.0", typescript: "5.2.2" };

function targets(): AngularTarget[] {
  const override = process.env.ANGULAR_TARGETS;
  if (override) {
    return override.split(",").map((pair) => {
      const [angular, typescript] = pair.trim().split("@");
      if (!angular || !typescript) throw new Error(`ANGULAR_TARGETS: expected angular@typescript, got "${pair}"`);
      return { angular, typescript };
    });
  }
  const newer = newerTarget();
  return [MINIMUM, workspaceTarget(), ...(newer ? [newer] : [])];
}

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

for (const target of targets()) {
  test.describe(`Angular ${target.angular}`, () => {
    // Never in CI: there it fails, with what the command-line tools say.
    test.skip(
      !process.env.CI && target.node !== undefined && !nodeRuns(target.node),
      `the command-line tools of Angular ${target.angular} need Node ${target.node}, and this is ${process.versions.node}`,
    );

    let app: BuiltApp;
    let server: IntegrationServer;

    test.beforeAll(async () => {
      // Installing Angular and building the application is the slow part.
      test.setTimeout(10 * 60 * 1000);
      app = buildApp(target);
      server = await startServer(app.browserDir, 0);
    });

    test.afterAll(async () => {
      await server?.close();
      app?.remove();
    });

    test("the application was built against the requested Angular", () => {
      expect(app.installed).toBe(target.angular);
    });

    test("the directive binds an element defined after the application started", async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      // Record the tags the page waits for, to know that the directive armed
      // its wait before the definition and did not simply bind afterwards.
      await page.addInitScript(() => {
        const waited: string[] = [];
        (window as unknown as { __waitedFor: string[] }).__waitedFor = waited;
        const original = customElements.whenDefined.bind(customElements);
        customElements.whenDefined = (name: string) => {
          waited.push(name);
          return original(name);
        };
      });

      await page.goto(`http://localhost:${server.port}/`);
      await expect(page.locator("#ready")).toHaveText("ready");
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { __waitedFor: string[] }).__waitedFor.includes("my-late")))
        .toBe(true);

      // Not bound yet: the tag is undefined, so there is nothing to listen for.
      await dispatchValue(page, "early");
      await expect(page.locator("#updates")).toHaveText("0");
      await expect(page.locator("#out")).toHaveText("");

      // `value` is a class field, so it exists only if the constructor ran —
      // that is, if the platform upgraded the element already in the tree.
      await page.evaluate(() => {
        customElements.define("my-late", class extends HTMLElement {
          static wcBindable = {
            protocol: "wc-bindable",
            version: 1,
            properties: [{ name: "value", event: "my-late:value-changed" }],
          };
          value = "constructed";
        });
      });
      await expect(page.locator("#out")).toHaveText("constructed");
      await expect(page.locator("#updates")).toHaveText("1");

      await dispatchValue(page, "after");
      await expect(page.locator("#out")).toHaveText("after");
      await expect(page.locator("#updates")).toHaveText("2");

      expect(errors).toEqual([]);
    });
  });
}
