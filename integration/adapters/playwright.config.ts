import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  // The development server compiles a page on its first request.
  timeout: 60000,
  // One worker: the server is started once, in `beforeAll`.
  workers: 1,
  // The three engines the packages are tested in. `npx playwright install`
  // fetches them; `--project=chromium` runs one.
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "firefox", use: { browserName: "firefox" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
});
