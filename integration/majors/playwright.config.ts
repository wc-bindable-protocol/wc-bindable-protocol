import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  timeout: 60000,
  // One worker: the packages are installed and the server is started once, in `beforeAll`.
  workers: 1,
  // One engine: what this suite checks is that the adapters fit the newer
  // majors. That they work in the three engines is integration/adapters.
  use: {
    browserName: "chromium",
  },
});
