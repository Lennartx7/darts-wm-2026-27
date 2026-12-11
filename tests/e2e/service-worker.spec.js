import { test, expect } from "@playwright/test";

test.use({ serviceWorkers: "allow" });

test("reopens from the service-worker cache when the network is unavailable", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium", "Runs once against the real service worker.");

  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("Service worker did not control the page")), 10_000);
        navigator.serviceWorker.addEventListener("controllerchange", () => {
          clearTimeout(timeout);
          resolve();
        }, { once: true });
      });
    }
  });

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
