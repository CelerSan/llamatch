import { defineConfig, devices } from "@playwright/test";

/** One worker, scenarios in order: they share one fresh installation (a database in memory,
 * see compose.e2e.yml), like a real first use. On failure: screenshot and trace in results/. */
export default defineConfig({
  testDir: "tests",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  globalSetup: "./global-setup.ts",
  outputDir: "results/artifacts",
  reporter: [["list"], ["html", { outputFolder: "results/report", open: "never" }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "https://localhost:3100",
    // Llamatch runs as installed: HTTPS with a self-signed certificate created at start.
    ignoreHTTPSErrors: true,
    locale: "fr-FR",
    timezoneId: "Europe/Paris",
    acceptDownloads: true,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    video: "off",
    // Dictation (step 65): a fake microphone (beeps), allowed without asking.
    launchOptions: {
      args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
    },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
