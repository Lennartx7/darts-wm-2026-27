import { test, expect } from "@playwright/test";

test.use({ serviceWorkers: "allow" });

test("reopens offline from the service-worker cache", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium", "Runs once against the real service worker.");

  await page.goto("/#spielplan");
  await expect(page.locator("#planList .match")).toHaveCount(127);
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return registration.active?.state;
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await expect(page.locator("#planList .match")).toHaveCount(127);

  await context.setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("#planList .match")).toHaveCount(127);
  await page.goto("/#heute");
  await expect(page.locator("#dataStatus")).toContainText("Offline. Angezeigt wird der gespeicherte Stand");
});
