import { defineConfig, devices } from "@playwright/test";

const isCI = Boolean(process.env.CI);
// Optional local override for a preinstalled Chromium, e.g. PW_CHROMIUM=/opt/pw-browsers/chromium.
const chromiumLaunch = process.env.PW_CHROMIUM ? { launchOptions: { executablePath: process.env.PW_CHROMIUM } } : {};

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  workers: isCI ? 2 : undefined,
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report", open: "never" }]
  ],
  timeout: 30_000,
  expect: { timeout: 8_000 },
  use: {
    baseURL: "http://127.0.0.1:4173",
    serviceWorkers: "block",
    trace: "retain-on-failure",
    timezoneId: "Europe/Berlin",
    locale: "de-DE",
    screenshot: "only-on-failure"
  },
  projects: [
    {
      name: "desktop-chromium",
      use: { ...devices["Desktop Chrome"], ...chromiumLaunch }
    },
    {
      name: "mobile-chromium",
      use: { ...devices["Pixel 7"], browserName: "chromium", ...chromiumLaunch }
    },
    {
      name: "mobile-webkit",
      use: { ...devices["iPhone 15"], browserName: "webkit" }
    }
  ],
  webServer: {
    command: "python3 -m http.server 4173 --bind 127.0.0.1 --directory site",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: !isCI,
    timeout: 30_000,
    stdout: "pipe",
    stderr: "pipe"
  }
});
