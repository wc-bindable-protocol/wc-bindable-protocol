import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  // The development server compiles a page on its first request.
  timeout: 60000,
  // One worker: the server is started once, in `beforeAll`.
  workers: 1,
  use: {
    browserName: "chromium",
  },
});
