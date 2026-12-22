import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import path from "node:path";
import { playedUntil } from "../helpers/late-feed.mjs";

// Frozen feed: the live site/data/results.json changes with every refresh and would break the expected counts.
const FEED = readFileSync(path.join(__dirname, "../fixtures/results-2026-12-12.json"), "utf8");

// Saturday evening of the second tournament day: Clemens (a default favorite) plays at 23:15.
const NOW = new Date("2026-12-12T21:40:00+01:00");
const errors = new WeakMap();

test.beforeEach(async ({ page }) => {
  const list = [];
  errors.set(page, list);
  page.on("pageerror", error => list.push(error.message));
  page.on("console", message => {
    // A failed fetch is logged by the browser itself; the tests that provoke one check the UI instead.
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) list.push(message.text());
  });
  await page.clock.setFixedTime(NOW);
  // Tests that need another feed register their own route, which takes precedence.
  await page.route("**/data/results.json", route => route.fulfill({ contentType: "application/json", body: FEED }));
});

test.afterEach(async ({ page }) => {
  expect(errors.get(page)).toEqual([]);
});

const match = (page, name) => page.locator("#planList .match").filter({ hasText: name });

test("opens on today with the next favorite match and the results status", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/Darts-WM 2026\/27/);
  await expect(page.locator("#todayTitle")).toHaveText("Samstag, 12. Dezember");
  await expect(page.locator("#todayLead")).toHaveText("Spieltag 2 von 20");
  await expect(page.locator(".spotlight")).toContainText("Gabriel Clemens");
  await expect(page.locator(".spotlight-when")).toHaveText("In 1 Std. 35 Min.");
  await expect(page.locator("#todayList .match")).toHaveCount(8);
  await expect(page.locator("#dataStatus")).toContainText("Ergebnisse von Darts1, zuletzt geprüft");
});

test("shows all 127 matches with finished results", async ({ page }) => {
  await page.goto("/#spielplan");
  await expect(page.locator("#planList .match")).toHaveCount(127);
  await expect(page.locator("#planCount")).toHaveText("127 Spiele");
  const opener = match(page, "Joe Cullen").first();
  await expect(opener.locator(".side-sets").first()).toContainText("3");
  await expect(opener.locator(".side.is-winner")).toContainText("Joe Cullen");
  await expect(opener.locator(".side.is-loser")).toContainText("Tommy Morris");
});

test("searches, filters by round and resets an empty result", async ({ page }) => {
  await page.goto("/#spielplan");
  const toggle = page.getByRole("button", { name: "Suche und Rundenwahl" });
  await expect(page.locator("#search")).toBeHidden();
  await toggle.click();
  await expect(page.locator("#search")).toBeFocused();
  await page.getByLabel("Spieler suchen").fill("sedlacek");
  await expect(page.locator("#planList .match")).toHaveCount(7); // first round plus every later round he can still reach
  await page.locator("#roundFilter").selectOption("1");
  await expect(page.locator("#planList .match")).toHaveCount(1);
  await expect(page.locator("#planList")).toContainText("Karel Sedláček");

  await page.getByLabel("Spieler suchen").fill("niemand");
  await expect(page.locator(".empty")).toContainText("Keine Spiele passen");
  await page.getByRole("button", { name: "Filter zurücksetzen" }).click();
  await expect(page.locator("#planList .match")).toHaveCount(127);
  await expect(page.locator("#roundFilter")).toHaveValue("all");

  // Closing the search clears it, so no hidden filter shortens the list.
  await toggle.click();
  await page.getByLabel("Spieler suchen").fill("sedlacek");
  await toggle.click();
  await expect(page.locator("#search")).toBeHidden();
  await expect(page.locator("#planList .match")).toHaveCount(127);
});

test("the schedule opens at today and jumps to a tapped day", async ({ page }) => {
  await page.goto("/#spielplan");
  const pressed = page.locator("#dayStrip [aria-pressed='true']");
  // Distance between the bottom of the fixed bar and the heading of the day.
  const gap = title => page.locator("#planList .day-title", { hasText: title }).evaluate(el => el.getBoundingClientRect().top - document.querySelector("#planBar").getBoundingClientRect().bottom);
  await expect(pressed).toHaveAccessibleName("Samstag, 12. Dezember");
  expect(Math.abs(await gap("Heute, 12. Dezember"))).toBeLessThan(2);
  await expect(page.locator("#dayStrip button")).toHaveCount(20);
  // Opening the search makes the bar taller; the day stays right below it.
  await page.getByRole("button", { name: "Suche und Rundenwahl" }).click();
  await page.waitForTimeout(300); // a browser may still scroll to the focused field
  expect(Math.abs(await gap("Heute, 12. Dezember"))).toBeLessThan(2);
  await expect(pressed).toHaveAccessibleName("Samstag, 12. Dezember");

  await page.getByRole("button", { name: "Donnerstag, 17. Dezember" }).click();
  await expect(pressed).toHaveAccessibleName("Donnerstag, 17. Dezember");
  expect(Math.abs(await gap("Donnerstag, 17. Dezember"))).toBeLessThan(2);

  // Matches of round three have no fixed day yet; each of its days leads to them and stays marked.
  await page.getByRole("button", { name: "Montag, 28. Dezember" }).click();
  await expect(pressed).toHaveAccessibleName("Montag, 28. Dezember");
  expect(Math.abs(await gap("27. bis 29. Dezember"))).toBeLessThan(2);

  await page.getByRole("button", { name: "Sonntag, 3. Januar" }).click();
  await expect(page.locator("#planList .day").last()).toBeInViewport();
  await page.waitForTimeout(100);
  await expect(pressed).toHaveAccessibleName("Sonntag, 3. Januar");

  // Scrolling by hand moves the mark along and keeps it in sight.
  await page.locator("#planList .day-title", { hasText: "Dienstag, 15. Dezember" }).evaluate(el => window.scrollTo(0, el.parentElement.offsetTop + 200));
  await expect(pressed).toHaveAccessibleName("Dienstag, 15. Dezember");
  await expect(pressed).toBeInViewport();
});

test("only my players leaves days without them out", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("darts-wm-2027-favorites-v1", JSON.stringify(["Luke Littler"])));
  await page.goto("/#spielplan");
  const mine = page.locator("#planMine");
  await mine.click();
  await expect(mine).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#planList .match")).toHaveCount(2); // the first round and the next match; nothing he only might reach
  await expect(page.locator("#dayStrip button:not(:disabled)")).toHaveCount(2);
  await mine.click();
  await expect(page.locator("#planList .match")).toHaveCount(127);
  await expect(page.locator("#dayStrip button:disabled")).toHaveCount(0);
});

test("player sheet works with the keyboard and saves a favorite", async ({ page }) => {
  await page.goto("/#spielplan");
  const trigger = page.locator('#planList [data-player="Tommy Morris"]').first();
  await trigger.focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Tommy Morris" });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText("Ausgeschieden in der 1. Runde");
  await expect(sheet).toContainText("Verloren 1:3 gegen Joe Cullen");
  await expect(page.locator("#playerClose")).toBeFocused();

  await sheet.getByRole("button", { name: "Als Favorit merken" }).click();
  await expect(sheet.getByRole("button", { name: "Aus Favoriten entfernen" })).toHaveAttribute("aria-pressed", "true");
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("darts-wm-2027-favorites-v1")));
  expect(stored).toContain("Tommy Morris");

  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("player sheet shows the way through the bracket", async ({ page }) => {
  await page.goto("/#spielplan");
  await page.locator('#planList [data-player="Luke Littler"]').first().click();
  const sheet = page.getByRole("dialog", { name: "Luke Littler" });
  await expect(sheet).toContainText("Noch im Turnier");
  await expect(sheet).toContainText("Gewonnen 3:0 gegen Christian Kist");
  await expect(sheet).toContainText("Gegen Kuivenhoven oder Sevada");
});

const late = (round, last) => ({ contentType: "application/json", body: JSON.stringify(playedUntil(JSON.parse(FEED), round, last)) });
const slot = (page, id) => page.locator(`[data-slot="${id}"]`);
const parts = page => page.locator(".tree-part:visible");

// The evening of December 22: the afternoon is played, `last` sets the evening. Round two has its real times here.
const FEED_20 = readFileSync(path.join(__dirname, "../fixtures/results-2026-12-20.json"), "utf8");
const AFTERNOON = [17, 21, 18, 22].map(slot => ({ round: 2, slot, status: "finished", sa: 3, sb: 1 }));
const evening = last => {
  const feed = playedUntil(JSON.parse(FEED_20), 1, [...AFTERNOON, ...last]);
  for (const { slot } of AFTERNOON) feed.rounds[1][slot].winner = feed.rounds[1][slot].a;
  return { contentType: "application/json", body: JSON.stringify(feed) };
};

test("the live match stands on top, whoever plays", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-22T20:40:00+01:00"));
  await page.addInitScript(() => localStorage.setItem("darts-wm-2027-favorites-v1", JSON.stringify(["Gian van Veen"])));
  await page.route("**/data/results.json", route => route.fulfill(evening([{ round: 2, slot: 23, status: "live", sa: 1, sb: 0 }])));
  await page.goto("/");
  const live = page.locator("#todayLive");
  await expect(live.locator(".session-head")).toContainText("Läuft gerade");
  await expect(live.locator(".match")).toHaveCount(1);
  await expect(live).toContainText("Dirk van Duijvenbode");
  await expect(live).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".spotlight")).toContainText("Gian van Veen");
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations.map(v => v.id)).toEqual([]);
});

test("a favorite's live match moves up and the spotlight names the one after it", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-22T22:40:00+01:00"));
  await page.addInitScript(() => localStorage.setItem("darts-wm-2027-favorites-v1", JSON.stringify(["Gian van Veen"])));
  await page.route("**/data/results.json", route => route.fulfill(evening([{ round: 2, slot: 16, status: "live", sa: 1, sb: 0 }])));
  await page.goto("/");
  await expect(page.locator("#todayLive")).toContainText("Gian van Veen");
  await expect(page.locator(".spotlight-when")).toHaveText("27. bis 29. Dezember, Uhrzeit offen");
});

test("an old feed does not call last night's match live", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-23T08:00:00+01:00"));
  await page.route("**/data/results.json", route => route.fulfill(evening([{ round: 2, slot: 20, status: "live", sa: 1, sb: 0 }])));
  await page.goto("/");
  await expect(page.locator("#todayList .match").first()).toBeVisible();
  await expect(page.locator("#todayLive")).toBeEmpty();
});

test("the finished afternoon folds up and stays open once tapped", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-22T20:40:00+01:00"));
  let sets = 0;
  await page.route("**/data/results.json", route => route.fulfill(evening([{ round: 2, slot: 23, status: "live", sa: sets, sb: 0 }])));
  await page.goto("/");
  const fold = page.locator("#todayList summary");
  await expect(fold).toHaveText("Nachmittag 4 Ergebnisse");
  await expect(page.locator("#todayList .match:visible")).toHaveCount(4);
  await fold.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#todayList .match:visible")).toHaveCount(8);
  // A new score redraws the list without closing it or losing the focus.
  sets = 2;
  await page.evaluate(() => document.querySelector("#refreshResults").click());
  await expect(page.locator("#todayLive .side-sets").first()).toContainText("2");
  await expect(page.locator("#todayList .match:visible")).toHaveCount(8);
  await expect(fold).toBeFocused();
});

test("the bracket marks the way of a tapped player to the final", async ({ page }) => {
  await page.route("**/data/results.json", route => route.fulfill(late(2)));
  await page.goto("/#turnier");
  await expect(slot(page, "3-0")).toHaveAttribute("aria-pressed", "true");
  await expect(slot(page, "3-0")).toContainText("Littler (1)");
  await expect(page.locator("#way h3")).toHaveText("Luke Littler: Weg ins Finale");
  await expect(page.locator("#way dt")).toHaveText(["3. Runde", "Achtelfinale", "Viertelfinale", "Halbfinale", "Finale"]);
  await expect(page.locator("#way dd").first()).toHaveText("Cullen (32)");
  await expect(page.locator("#way dd").last()).toContainText("oder 15 weitere");

  await slot(page, "3-1").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#way h3")).toHaveText("Joe Cullen: Weg ins Finale");
  await expect(slot(page, "3-1")).toBeFocused();
  await expect(slot(page, "4-0")).toHaveText("möglich: Cullen");
  await page.keyboard.press("Enter");
  await expect(page.locator("#way")).toContainText("Tippe auf einen Namen");
  await expect(page.locator(".slot.is-way")).toHaveCount(0);

  await slot(page, "3-0").click();
  await page.locator("#way [data-player]").click();
  await expect(page.getByRole("dialog", { name: "Luke Littler" })).toBeVisible();
});

test("the bracket switches between quarters on a phone and shows everything on a laptop", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/data/results.json", route => route.fulfill(late(2)));
  await page.goto("/#turnier");
  await expect(page.locator("#treeTabs button")).toHaveText([/^1\. Viertel\s*Littler/, /^2\. Viertel\s*Humphries/, /^3\. Viertel\s*van Veen/, /^4\. Viertel\s*Price/, /^Finale/]);
  await expect(parts(page)).toHaveCount(1);
  await page.getByRole("button", { name: "3. Viertel" }).click();
  await expect(parts(page)).toHaveAccessibleName("3. Viertel");
  await expect(page.locator("#way h3")).toHaveText("Gian van Veen: Weg ins Finale");
  await page.locator("#treeTabs button").last().click();
  await expect(parts(page).locator("h3")).toHaveText(["Halbfinale", "Finale", "Weltmeister"]);
  await expect(parts(page)).toContainText("1. Viertel");

  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(parts(page)).toHaveCount(5);
  await expect(page.locator("#treeTabs")).toBeHidden();
  await expect(page.locator(".tree-title:visible")).toHaveText(["1. Viertel", "2. Viertel", "3. Viertel", "4. Viertel", "Halbfinale und Finale"]);
});

test("the bracket search jumps to a player's slot in another quarter", async ({ page }) => {
  await page.route("**/data/results.json", route => route.fulfill(late(2)));
  await page.goto("/#turnier");
  const search = page.getByLabel("Spieler im Turnierbaum suchen");
  await search.fill("van veen");
  await expect(page.locator("#treeResults button")).toHaveText(/Gian van Veen\s*3\. Viertel/);
  await search.press("Enter");
  await expect(page.locator("#way h3")).toHaveText("Gian van Veen: Weg ins Finale");
  const chosen = page.locator('.tree-part[data-part="2"] .tree-col:first-of-type .is-way [data-slot]');
  await expect(chosen).toBeFocused();
  await expect(chosen).toBeInViewport();
  await expect(search).toHaveValue("");
  await expect(page.locator("#treeResults")).toBeHidden();

  await search.fill("zzz");
  await expect(page.locator("#treeResults")).toHaveText("Kein Spieler mit diesem Namen.");
});

test("the bracket names players who went out before it begins", async ({ page }) => {
  await page.route("**/data/results.json", route => route.fulfill(late(2)));
  await page.goto("/#turnier");
  await expect(page.locator("#treeFavorites .is-out").first()).toHaveText(/ausgeschieden$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await page.getByLabel("Spieler im Turnierbaum suchen").fill("tommy morris");
  await expect(page.locator("#treeResults button")).toHaveText(/Tommy Morris\s*in der 1\. Runde ausgeschieden/);
  await page.locator("#treeResults button").click();
  await expect(page.getByRole("dialog", { name: "Tommy Morris" })).toBeVisible();
});

test("a favorite above the bracket jumps to its slot", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("darts-wm-2027-favorites-v1", JSON.stringify(["Gian van Veen", "Luke Humphries"])));
  await page.route("**/data/results.json", route => route.fulfill(late(2)));
  await page.goto("/#turnier");
  await expect(page.locator("#treeFavorites button")).toHaveText(["Humphries", "van Veen"]);
  await page.locator("#treeFavorites button").first().click();
  await expect(page.locator("#way h3")).toHaveText("Luke Humphries: Weg ins Finale");
  await expect(page.locator("#treeFavorites button").first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('.tree-part[data-part="1"]')).toBeVisible();
});

test("the bracket shows scores, live matches and where a player went out", async ({ page }) => {
  await page.route("**/data/results.json", route => route.fulfill(late(3, [{ round: 4, slot: 0, status: "live", sa: 2, sb: 1 }])));
  await page.goto("/#turnier");
  await expect(slot(page, "3-0")).toHaveText("Littler (1), Favorit, 4 Sätze");
  await expect(slot(page, "4-0")).toHaveText("Littler, läuft gerade, 2 Sätze");
  await expect(page.locator("#way dd").nth(1)).toContainText(/^2:1 gegen .*, läuft gerade$/);
  await slot(page, "3-1").click();
  await expect(page.locator("#way h3")).toHaveText("Joe Cullen: in der 3. Runde ausgeschieden");
  await expect(page.locator("#way dd")).toHaveText(["0:4 gegen Littler (1)"]);
});

test("two possible players share a slot and can both be chosen", async ({ page }) => {
  await page.route("**/data/results.json", route => route.fulfill(late(1)));
  await page.goto("/#turnier");
  await expect(slot(page, "3-0")).toHaveText("Littler oder Kuivenhoven");
  await expect(page.locator(".tree-pairs:visible").first()).toHaveText("Zwei Namen auf einem Platz spielen noch gegeneinander.");
  await expect(page.locator("#way h3")).toHaveText("Luke Littler: Weg ins Finale");
  await slot(page, "3-0").click();
  await expect(page.locator("#way h3")).toHaveText("Maik Kuivenhoven: Weg ins Finale");
  await slot(page, "3-0").click();
  await expect(page.locator("#way h3")).toHaveCount(0);
});

test("after the final the bracket opens with the champion", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2027-01-04T12:00:00+01:00"));
  await page.route("**/data/results.json", route => route.fulfill(late(7)));
  await page.goto("/#turnier");
  await expect(slot(page, "8-0")).toHaveText("Littler");
  await expect(page.locator("#way h3")).toHaveText("Luke Littler: Weltmeister 2027");
  await page.goto("/#spielplan");
  await expect(page.locator("#dayStrip [aria-pressed='true']")).toHaveAccessibleName("Sonntag, 3. Januar");
});

test("favorite editor saves at once and the reset can be undone", async ({ page }) => {
  await page.goto("/#meine");
  await expect(page.locator("#favoriteChips .chip")).toHaveCount(18);
  await page.getByRole("button", { name: "Spieler auswählen" }).click();
  await page.getByLabel("Spieler in der Liste suchen").fill("ashton");
  await page.getByLabel("Lisa Ashton").check();
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem("darts-wm-2027-favorites-v1")));
  expect(await stored()).toContain("Lisa Ashton");

  await page.getByRole("button", { name: "Startauswahl laden" }).click();
  expect(await stored()).not.toContain("Lisa Ashton");
  await page.getByRole("button", { name: "Rückgängig" }).click();
  expect(await stored()).toContain("Lisa Ashton");
  await page.getByRole("button", { name: "Auswahl schließen" }).click();
  await expect(page.locator("#favoriteChips .chip:visible")).toHaveCount(19);
});

test("navigation follows the address and marks the current view", async ({ page }) => {
  await page.goto("/");
  for (const view of ["spielplan", "turnier", "meine", "heute"]) {
    await page.locator(`.bottombar [data-nav='${view}'], .tabs [data-nav='${view}']`).locator("visible=true").click();
    await expect(page).toHaveURL(new RegExp(`#${view}$`));
    await expect(page.locator(`#view-${view}`)).toBeVisible();
    await expect(page.locator(`[data-nav='${view}'][aria-current='page']`)).toHaveCount(2);
  }
  await page.goBack();
  await expect(page.locator("#view-meine")).toBeVisible();
});

test("marks a played match as seen and keeps it after reload", async ({ page }) => {
  await page.goto("/#spielplan");
  const toggle = match(page, "Joe Cullen").first().locator("[data-seen]");
  await toggle.click();
  await expect(match(page, "Joe Cullen").first().locator("[data-seen]")).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(match(page, "Joe Cullen").first().locator("[data-seen]")).toHaveAttribute("aria-pressed", "true");
  await expect(match(page, "Luke Woodhouse").first().locator("[data-seen]")).toHaveCount(0);
});

test("calendar export creates an iCalendar file", async ({ page }) => {
  // Scott Williams played at 13:45; the frozen feed still lists that match as open.
  await page.addInitScript(() => localStorage.setItem("darts-wm-2027-favorites-v1", JSON.stringify(["Gabriel Clemens", "Scott Williams"])));
  await page.goto("/#meine");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Kalenderdatei laden" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("darts-wm-2026-27.ics");
  const text = await (await file.createReadStream()).toArray().then(chunks => Buffer.concat(chunks).toString("utf8"));
  expect(text).toContain("BEGIN:VCALENDAR");
  expect(text).toContain("SUMMARY:Darts-WM: Gabriel Clemens gegen Mal Cuming");
  expect(text).toContain("DTSTART:20261212T221500Z");
  // Matches that already started are no reminder any more, even while the feed still lists them as open.
  const starts = [...text.matchAll(/^DTSTART:(\d{8}T\d{6}Z)/gm)].map(m => m[1]);
  expect(starts.length).toBeGreaterThan(0);
  expect(starts.filter(stamp => stamp < "20261212T204000Z")).toEqual([]);
});

const withTimes = times => JSON.stringify({ ...JSON.parse(FEED), times });

test("a match-free day shows the next round without invented start times", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-24T12:00:00+01:00"));
  await page.goto("/#heute");
  await expect(page.locator("#todayTitle")).toHaveText("Heute ist spielfrei");
  await expect(page.locator(".spotlight-when")).toHaveText("27. bis 29. Dezember, Uhrzeit offen");
  await expect(page.locator("#todayList .session-head")).toContainText("27. bis 29. Dezember");
  await expect(page.locator("#todayList .match")).toHaveCount(16);
  await expect(page.locator("#todayList time, .spotlight time")).toHaveCount(0);
});

test("the schedule groups matches without a start time under their round", async ({ page }) => {
  await page.route("**/data/results.json", route => route.fulfill({
    contentType: "application/json", body: withTimes([{ round: 3, slot: 9, date: "2026-12-27", time: "13:45" }]),
  }));
  await page.goto("/#spielplan");
  await page.getByRole("button", { name: "Suche und Rundenwahl" }).click();
  await page.locator("#roundFilter").selectOption("3");
  await expect(page.locator("#planList .day-title")).toHaveText(["Sonntag, 27. Dezember", "27. bis 29. Dezember"]);
  await expect(page.locator("#planList .day").first().locator(".match")).toHaveCount(1);
  await expect(page.locator("#planList .day").last().locator(".match-when").first()).toContainText("Uhrzeit offen");
  await expect(page.locator("#planList .day").last().locator(".match")).toHaveCount(15);
  await page.locator("#roundFilter").selectOption("5");
  await expect(page.locator("#planList .day-title")).toHaveText("Freitag, 1. Januar");
});

test("calendar export leaves out matches without a start time", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-24T12:00:00+01:00"));
  await page.addInitScript(() => localStorage.setItem("darts-wm-2027-favorites-v1", JSON.stringify(["Luke Littler"])));
  await page.goto("/#meine");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Kalenderdatei laden" }).click();
  const text = await (await (await download).createReadStream()).toArray().then(chunks => Buffer.concat(chunks).toString("utf8"));
  // Only the final has a fixed slot before the order of play is out.
  expect([...text.matchAll(/^DTSTART:(\d{8}T\d{6}Z)/gm)].map(m => m[1])).toEqual(["20270103T201500Z"]);
});

test("keeps working when the results feed fails", async ({ page }) => {
  await page.route("**/data/results.json", route => route.fulfill({ status: 500, body: "kaputt" }));
  await page.goto("/#spielplan");
  await expect(page.locator("#planList .match")).toHaveCount(127);
  await page.goto("/#heute");
  await expect(page.locator("#dataStatus")).toHaveText("Die Ergebnisse sind gerade nicht erreichbar. Der Spielplan funktioniert trotzdem.");
});

test("says when the results check is overdue", async ({ page }) => {
  await page.goto("/#heute");
  await expect(page.locator("#dataStatus")).toContainText("Der automatische Abruf hängt");

  const fresh = JSON.stringify({ ...JSON.parse(FEED), checkedAt: "2026-12-12T20:30:00Z" });
  await page.route("**/data/results.json", route => route.fulfill({ contentType: "application/json", body: fresh }));
  await page.reload();
  await expect(page.locator("#dataStatus")).toHaveText("Ergebnisse von Darts1, zuletzt geprüft heute um 21:30 Uhr.");
});

test("names Wikipedia when the fallback source delivered the results", async ({ page }) => {
  const wiki = JSON.stringify({ ...JSON.parse(FEED), source: "https://en.wikipedia.org/wiki/2027_PDC_World_Darts_Championship", checkedAt: "2026-12-12T20:30:00Z" });
  await page.route("**/data/results.json", route => route.fulfill({ contentType: "application/json", body: wiki }));
  await page.goto("/#heute");
  await expect(page.locator("#dataStatus")).toHaveText("Ergebnisse von Wikipedia, da Darts1 gerade nicht lesbar ist, zuletzt geprüft heute um 21:30 Uhr.");
});

test("a failed refresh keeps the last results and says so", async ({ page }) => {
  await page.goto("/#heute");
  await expect(page.locator("#dataStatus")).toContainText("zuletzt geprüft");
  await page.route("**/data/results.json", route => route.fulfill({ status: 500, body: "kaputt" }));
  await page.getByRole("button", { name: "Ergebnisse neu laden" }).click();
  await expect(page.locator("#dataStatus")).toContainText("Neuer Abruf gerade nicht möglich");
});

test("keeps keyboard focus when the results refresh in the background", async ({ page }) => {
  await page.clock.install({ time: NOW });
  await page.goto("/#spielplan");
  const toggle = match(page, "Joe Cullen").first().locator("[data-seen]");
  await toggle.focus();
  const refreshed = page.waitForRequest("**/data/results.json");
  await page.clock.runFor(125_000);
  await refreshed;
  await expect(toggle).toBeFocused();
});

test("full hours read without zero minutes", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-12T21:15:00+01:00"));
  await page.goto("/#heute");
  await expect(page.locator(".spotlight-when")).toHaveText("In 2 Std.");
});

test("ships a content security policy", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute("content", /default-src 'self'/);
});

test("ignores malformed local data", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("darts-wm-2027-state-v2", "[kaputt");
    localStorage.setItem("darts-wm-2027-favorites-v1", JSON.stringify(["Unbekannt", 42, "Luke Littler"]));
  });
  await page.goto("/#meine");
  await expect(page.locator("#favoriteChips .chip")).toHaveText(["Luke Littler"]);
});

test("reports a failed favorite save honestly", async ({ page }) => {
  await page.goto("/#meine");
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error("voll"); }; });
  await page.getByRole("button", { name: "Spieler auswählen" }).click();
  await page.getByLabel("Spieler in der Liste suchen").fill("ashton");
  await page.getByLabel("Lisa Ashton").click();
  await expect(page.locator("#toast")).toContainText("nicht gespeichert");
  await expect(page.getByLabel("Lisa Ashton")).not.toBeChecked();
});

test("has no horizontal overflow at 320 px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  for (const view of ["heute", "spielplan", "turnier", "meine"]) {
    await page.goto(`/#${view}`);
    await expect(page.locator(`#view-${view}`)).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, view).toBeLessThanOrEqual(0);
  }
});

test("passes axe checks in every view and in the player sheet", async ({ page }) => {
  for (const view of ["heute", "spielplan", "turnier", "meine"]) {
    await page.goto(`/#${view}`);
    await expect(page.locator(`#view-${view}`)).toBeVisible();
    if (view === "spielplan") await page.getByRole("button", { name: "Suche und Rundenwahl" }).click();
    if (view === "meine") await page.getByRole("button", { name: "Spieler auswählen" }).click();
    if (view === "turnier") await page.getByLabel("Spieler im Turnierbaum suchen").fill("luke");
    const result = await new AxeBuilder({ page }).analyze();
    expect(result.violations.map(v => `${view}: ${v.id}`)).toEqual([]);
  }
  await page.goto("/#spielplan");
  await page.locator('#planList [data-player="Luke Littler"]').first().click();
  await page.hover("#playerFavorite"); // its pressed state once turned dark on dark under a mouse
  // The sheet fades in; its colors only count once it stands still.
  await page.evaluate(() => Promise.all(document.querySelector("#player").getAnimations({ subtree: true }).map(a => a.finished)));
  const result = await new AxeBuilder({ page }).include("#player").analyze();
  expect(result.violations.map(v => v.id)).toEqual([]);
});
