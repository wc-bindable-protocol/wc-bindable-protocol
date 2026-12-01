/**
 * The examples' own Vite development server, started for the adapter suite.
 *
 * The `late` page of every framework lives in `examples/`
 * (`examples/<framework>/late/`) and is compiled by that framework's
 * compiler, which `examples/vite.config.ts` already configures for all of
 * them. The development server is how the examples are meant to be run
 * (`npm run examples`), so it is how the suite runs them.
 *
 * Not `vite build`: two frameworks' pages, Svelte's and Marko's, do not work
 * in a production build of the examples, with or without the `late` pages.
 * That is a matter of the examples' build configuration, not of the adapters.
 */
import fs from "node:fs";
import path from "node:path";
import { createServer, type ViteDevServer } from "vite";

const repoRoot = path.resolve(import.meta.dirname, "../..");

export interface IntegrationServer {
  port: number;
  close: () => Promise<void>;
}

export async function startServer(): Promise<IntegrationServer> {
  // The Stencil page imports the built example components, which import the
  // built `@wc-bindable/stencil`. Fail here with something actionable.
  const stencilComponent = path.join(repoRoot, "examples/stencil/components/dist/components/stencil-late-app.js");
  if (!fs.existsSync(stencilComponent)) {
    throw new Error(
      `The adapter suite needs ${stencilComponent}, which is missing.\n` +
      "Run `npm install --legacy-peer-deps` and `npm run build` from the repository root first.",
    );
  }

  const vite: ViteDevServer = await createServer({
    configFile: path.join(repoRoot, "examples/vite.config.ts"),
    logLevel: "error",
    server: {
      // The examples' configuration opens a browser; a test run must not.
      open: false,
      port: 5199,
      strictPort: false,
      // Transform every page's entry at start-up. The server reloads all
      // open pages when it discovers a dependency it has not pre-bundled,
      // and a reload in the middle of a test fails it for no reason of the
      // adapter's. With the entries crawled first, there is nothing left to
      // discover when a test opens its page.
      warmup: { clientFiles: ["./*/late/main.ts", "./*/late/main.tsx"] },
    },
  });
  await vite.listen();
  await vite.waitForRequestsIdle();
  const address = vite.httpServer?.address();
  if (typeof address !== "object" || address === null) {
    await vite.close();
    throw new Error("The Vite development server did not report its port.");
  }
  return { port: address.port, close: () => vite.close() };
}
