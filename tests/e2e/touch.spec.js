import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import path from "node:path";
import { playedUntil } from "../helpers/late-feed.mjs";

const FEED = readFileSync(path.join(__dirname, "../fixtures/results-2026-12-12.json"), "utf8");
const feedRoute = route => route.fulfill({ contentType: "application/json", body: FEED });

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-12T21:40:00+01:00"));
  await page.route("**/data/results.json", feedRoute);
});

test("starts with the last loaded results while new ones are on their way", async ({ page }) => {
  await page.goto("/#spielplan");
  await expect(page.locator("#dataStatus")).toContainText("zuletzt geprüft");
  let answer;
  const held = new Promise(resolve => { answer = resolve; });
  await page.route("**/data/results.json", async route => { await held; await feedRoute(route); });
  await page.reload();
  await expect(page.locator("#dataStatus")).toContainText("Neue Ergebnisse werden geladen.");
  await expect(page.locator("#planList .side.is-winner").first()).toBeVisible();
  // Same results again: the list keeps its elements, so nothing flickers or jumps under the finger.
  const first = await page.locator("#planList .match").first().elementHandle();
  answer();
  await expect(page.locator("#dataStatus")).toContainText("zuletzt geprüft");
  expect(await first.evaluate(el => el.isConnected)).toBe(true);
});

test("the first visit waits for the results instead of showing planned pairings", async ({ page }) => {
  await page.route("**/data/results.json", async route => { await new Promise(r => setTimeout(r, 400)); await feedRoute(route); });
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.body && !document.body.classList.contains("is-loading") && window.firstStatus === undefined) {
        window.firstStatus = document.querySelector("#dataStatus").textContent;
      }
    }).observe(document, { subtree: true, childList: true, attributes: true });
  });
  await page.goto("/");
  await expect(page.locator("#todayList .match").first()).toBeVisible();
  expect(await page.evaluate(() => window.firstStatus)).toContain("zuletzt geprüft");
});

test("undecided opponents are readable in the dark spotlight", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-24T12:00:00+01:00"));
  await page.goto("/");
  await expect(page.locator(".spotlight .side-open")).toHaveCount(2);
  const result = await new AxeBuilder({ page }).include(".spotlight").analyze();
  expect(result.violations.map(v => v.id)).toEqual([]);
});

test("touch targets are at least 44 px high", async ({ page }) => {
  // Counts the pixels above and below the middle that still hit the control, invisible tap areas included.
  const height = locator => locator.evaluate(el => {
    el.scrollIntoView({ block: "center" });
    const box = el.getBoundingClientRect();
    const x = box.left + Math.min(box.width / 2, 20);
    const hits = y => el.contains(document.elementFromPoint(x, y));
    let top = box.top + box.height / 2;
    let bottom = top;
    while (hits(top - 1)) top -= 1;
    while (hits(bottom + 1)) bottom += 1;
    return bottom - top + 1;
  });
  await page.goto("/#spielplan");
  const row = page.locator("#planList .match").first();
  await expect(row).toBeVisible(); // drawn, but hidden until the results are in
  for (const [name, locator] of [
    ["first player", row.locator(".player-link").first()],
    ["second player", row.locator(".player-link").last()],
    ["seen", row.locator(".seen-toggle")],
    ["my players", page.locator("#planMine")],
    ["day", page.locator("#dayStrip [aria-pressed='true']")],
  ]) expect(await height(locator), name).toBeGreaterThanOrEqual(43.5);
  await page.route("**/data/results.json", route => route.fulfill({ contentType: "application/json", body: JSON.stringify(playedUntil(JSON.parse(FEED), 2)) }));
  await page.reload();
  await page.goto("/#turnier");
  await expect(page.locator('[data-slot="3-0"]')).toBeVisible();
  for (const [name, selector] of [["quarter", "#treeTabs button"], ["first name", '[data-slot="3-0"]'], ["second name", '[data-slot="3-1"]'], ["profile", ".way-profile"], ["favorite", "#treeFavorites button"]]) {
    if (name === "quarter" && !(await page.locator("#treeTabs").isVisible())) continue; // a laptop shows all quarters
    expect(await height(page.locator(selector).first()), name).toBeGreaterThanOrEqual(43.5);
  }
  await page.goto("/#meine");
  expect(await height(page.locator("#favoriteChips .chip").first()), "chip").toBeGreaterThanOrEqual(43.5);
});

test("hover styles only apply to devices that can hover", async ({ page }) => {
  await page.goto("/");
  const loose = await page.evaluate(() => [...document.styleSheets].flatMap(sheet => [...sheet.cssRules])
    .filter(rule => rule.selectorText?.includes(":hover")).map(rule => rule.selectorText));
  expect(loose).toEqual([]);
});

test("every view remembers its scroll position", async ({ page }) => {
  await page.goto("/#spielplan");
  await expect(page.locator("#planList .match")).toHaveCount(127);
  await page.evaluate(() => window.scrollTo(0, 3000));
  const nav = view => page.locator(`[data-nav='${view}']`).locator("visible=true");
  await page.evaluate(() => { location.hash = "#turnier"; });
  await expect(page.locator("#view-turnier")).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.goBack();
  await expect(page.locator("#view-spielplan")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(3000);
  await expect(page.locator("#dayStrip [aria-pressed='true']")).toBeInViewport();
  // A refresh leaves a strip alone that someone is swiping.
  await page.evaluate(() => { document.querySelector("#dayStrip").scrollLeft = 0; document.querySelector("#refreshResults").click(); });
  await expect(page.locator("#toast")).toContainText("Ergebnisse sind aktuell.");
  expect(await page.evaluate(() => document.querySelector("#dayStrip").scrollLeft)).toBe(0);
  // Tapping the current tab goes back to where the view opens: here to today.
  await page.evaluate(() => document.querySelector(".bottombar [data-nav='spielplan'], .tabs [data-nav='spielplan']").click());
  await expect(page.locator("#dayStrip [aria-pressed='true']")).toHaveAccessibleName("Samstag, 12. Dezember");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(2000);
  // The next day the schedule opens at that day instead of the old place.
  await page.clock.setFixedTime(new Date("2026-12-13T10:00:00+01:00"));
  await page.evaluate(() => { location.hash = "#heute"; });
  await expect(page.locator("#view-heute")).toBeVisible();
  await page.evaluate(() => { location.hash = "#spielplan"; });
  await expect(page.locator("#dayStrip [aria-pressed='true']")).toHaveAccessibleName("Sonntag, 13. Dezember");
  await expect(nav("spielplan")).toHaveAttribute("aria-current", "page");
});

test.describe("player sheet on a phone", () => {
  test.use({ viewport: { width: 390, height: 760 } });

  const swipe = (page, points) => page.evaluate(async steps => {
    const sheet = document.querySelector("#player");
    const fire = (type, y) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      event.touches = type === "touchend" ? [] : [{ clientX: 180, clientY: y }];
      document.querySelector("#playerName").dispatchEvent(event);
      return event.defaultPrevented;
    };
    fire("touchstart", steps[0][0]);
    for (const [y, wait] of steps) {
      await new Promise(resolve => setTimeout(resolve, wait));
      fire("touchmove", y);
    }
    const moved = new DOMMatrix(getComputedStyle(sheet).transform).m42;
    fire("touchend");
    return moved;
  }, points);

  test.beforeEach(async ({ page }) => {
    await page.goto("/#spielplan");
    await page.locator('#planList [data-player="Luke Littler"]').first().click();
    await expect(page.locator("#player")).toBeVisible();
    await page.evaluate(() => Promise.all(document.querySelector("#player").getAnimations().map(a => a.finished)));
  });

  test("follows the finger and closes after a long swipe down", async ({ page }) => {
    const moved = await swipe(page, [[300, 0], [301, 20], [400, 60], [550, 120], [560, 150]]);
    expect(Math.round(moved)).toBe(259); // from the first real move on, one to one
    await expect(page.locator("#player")).toBeHidden();
    await expect(page.locator('#planList [data-player="Luke Littler"]').first()).toBeFocused();
    // Opens in its normal place again.
    await page.locator('#planList [data-player="Luke Littler"]').first().click();
    await expect.poll(() => page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector("#player")).transform).m42)).toBe(0);
  });

  test("closes after a quick flick", async ({ page }) => {
    await swipe(page, [[300, 0], [305, 10], [340, 20], [380, 20]]);
    await expect(page.locator("#player")).toBeHidden();
  });

  test("snaps back after a short slow swipe", async ({ page }) => {
    await swipe(page, [[300, 0], [301, 60], [320, 150], [330, 200], [331, 150]]);
    await page.waitForTimeout(500);
    await expect(page.locator("#player")).toBeVisible();
    expect(await page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector("#player")).transform).m42)).toBe(0);
  });
});
