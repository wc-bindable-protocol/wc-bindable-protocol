import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/integration",
  timeout: 15000,
  // One application is installed and built per Angular version, in a
  // `beforeAll`. Keep them in one worker so two installs do not run at once.
  workers: 1,
  use: {
    browserName: "chromium",
  },
});
