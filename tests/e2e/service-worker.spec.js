import { test, expect } from "@playwright/test";

test.use({ serviceWorkers: "allow" });

test("reopens from the service-worker cache when the network is unavailable", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium", "Runs once against the real service worker.");

  let loadCount = 0;
  page.on("load", () => { loadCount += 1; });
  await page.goto("/");

  // The production app intentionally reloads when the new service worker takes control.
  // Wait for that activation reload before querying the final page context.
  await expect.poll(() => loadCount, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  const controlled = await page.evaluate(() =>
    Boolean(navigator.serviceWorker && navigator.serviceWorker.controller)
  );
  expect(controlled).toBeTruthy();

  await expect(page.locator("#updateStatus")).toContainText(
    "Quelle zuletzt erfolgreich geprüft:"
  );
  await expect(page.locator("#matches .card")).toHaveCount(64);

  await context.setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded" });

  await expect(page).toHaveTitle(/Darts WM 2026\/27/);
  await expect(page.locator("#matches .card")).toHaveCount(64);
  await expect(page.locator("#updateStatus")).toContainText(
    "Gespeicherte Ergebnisse · kein aktueller Netzwerkabruf"
  );
  await expect(page.locator("#updateStatus")).toContainText(
    "letzter erfolgreicher Online-Abruf:"
  );
});
