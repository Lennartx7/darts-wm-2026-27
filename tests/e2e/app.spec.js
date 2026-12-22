import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import path from "node:path";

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
});

test("filter chips keep exactly one pressed state", async ({ page }) => {
  await page.goto("/#spielplan");
  for (const [name, count] of [["Highlights", 19], ["Noch offen", 123], ["Alle", 127]]) {
    await page.getByRole("button", { name, exact: true }).click();
    await expect(page.locator("#filters [aria-pressed='true']")).toHaveText(name);
    await expect(page.locator("#planList .match")).toHaveCount(count);
  }
  await page.getByRole("button", { name: "Meine Spieler", exact: true }).click();
  const favoriteRows = await page.locator("#planList .match").count();
  expect(favoriteRows).toBeGreaterThan(18);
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

test("bracket view shows advanced winners and open opponents", async ({ page }) => {
  await page.goto("/#turnier");
  await expect(page.locator("#roundSwitch [aria-pressed='true']")).toContainText("1. Runde");
  await page.locator("#roundSwitch [data-round='2']").click();
  await expect(page.locator("#bracketTitle")).toHaveText("2. Runde");
  const first = page.locator("#bracketList .match").first();
  await expect(first).toContainText("Luke Littler");
  await expect(first).toContainText("Kuivenhoven oder Sevada");
  await expect(page.locator("#bracketList .pair-next").first()).toContainText("in der 3. Runde");
  await page.locator("#roundSwitch [data-round='7']").click();
  await expect(page.locator("#bracketList .match")).toHaveCount(1);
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
  await page.locator("#roundFilter").selectOption("3");
  await expect(page.locator("#planList .day-title")).toHaveText(["Sonntag, 27. Dezember", "27. bis 29. Dezember"]);
  await expect(page.locator("#planList .day").first().locator(".match")).toHaveCount(1);
  await expect(page.locator("#planList .day").last().locator(".session-head")).toContainText("Uhrzeit offen");
  await expect(page.locator("#planList .day").last().locator(".match")).toHaveCount(15);
  await page.locator("#roundFilter").selectOption("5");
  await expect(page.locator("#planList .day-title")).toHaveText("Freitag, 1. Januar");
});

test("the bracket names the period while the next start time is open", async ({ page }) => {
  await page.goto("/#turnier");
  await page.locator("#roundSwitch [data-round='2']").click();
  await expect(page.locator("#bracketList .pair-next").first()).toHaveText("Die Sieger treffen zwischen dem 27. und 29. Dezember in der 3. Runde aufeinander. Die Uhrzeit ist noch offen.");
  await page.locator("#roundSwitch [data-round='4']").click();
  await expect(page.locator("#bracketList .pair-next").first()).toHaveText("Die Sieger treffen am 1. Januar im Viertelfinale aufeinander. Die Uhrzeit ist noch offen.");
  await expect(page.locator("#bracketLead")).toContainText("Gespielt vom 29. Dezember bis 30. Dezember.");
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
    if (view === "meine") await page.getByRole("button", { name: "Spieler auswählen" }).click();
    const result = await new AxeBuilder({ page }).analyze();
    expect(result.violations.map(v => `${view}: ${v.id}`)).toEqual([]);
  }
  await page.goto("/#spielplan");
  await page.locator('#planList [data-player="Luke Littler"]').first().click();
  const result = await new AxeBuilder({ page }).include("#player").analyze();
  expect(result.violations.map(v => v.id)).toEqual([]);
});
