import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/integration",
  timeout: 15000,
  // One application is installed and built per Angular version, in a
  // `beforeAll`. Keep them in one worker so two installs do not run at once.
  workers: 1,
  // One engine: what this suite checks is that the Angular compiler accepts
  // the package and links it, which does not depend on the browser.
  use: {
    browserName: "chromium",
  },
});
