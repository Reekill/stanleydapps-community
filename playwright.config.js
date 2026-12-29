import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "test",
  testMatch: /.*\.spec\.js/,
  timeout: 45000,
  use: {
    browserName: process.env.QA_ENGINE || "chromium",
    channel: process.env.BROWSER_CHANNEL || undefined,
    viewport: { width: 1440, height: 960 },
  },
  workers: 1,
});
