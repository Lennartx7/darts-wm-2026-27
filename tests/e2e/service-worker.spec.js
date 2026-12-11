import { test, expect } from "@playwright/test";

test.use({ serviceWorkers: "allow" });

test("reopens the maintenance-mode app from the service-worker cache offline", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium", "Runs once against the real service worker.");

  let loadCount = 0;
  page.on("load", () => { loadCount += 1; });
  await page.goto("/");

  // Wait for the service worker to take control and trigger its activation reload.
  await expect.poll(() => loadCount, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  const controlled = await page.evaluate(() =>
    Boolean(navigator.serviceWorker && navigator.serviceWorker.controller)
  );
  expect(controlled).toBeTruthy();

  await expect(page.locator("#updateStatus")).toContainText(
    "Live-Ergebnisse sind derzeit in Wartung"
  );
  await expect(page.locator("#matches .card")).toHaveCount(64);

  await context.setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded" });

  await expect(page).toHaveTitle(/Darts WM 2026\/27/);
  await expect(page.locator("#matches .card")).toHaveCount(64);
  await expect(page.locator("#updateStatus")).toContainText(
    "Live-Ergebnisse sind derzeit in Wartung"
  );
});
