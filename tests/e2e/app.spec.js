import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const pageErrors = new WeakMap();

test.beforeEach(async ({ page }) => {
  const errors = [];
  pageErrors.set(page, errors);
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
});

test.afterEach(async ({ page }) => {
  expect(pageErrors.get(page)).toEqual([]);
});

test("loads the full fixture list, app metadata and current result status", async ({ page }) => {
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));

  await expect(page).toHaveTitle(/Darts WM 2026\/27/);
  await expect(page.locator("#matches .card")).toHaveCount(64);

  const manifestResponse = await page.request.get("/manifest.webmanifest");
  expect(manifestResponse.ok()).toBeTruthy();
  const manifest = await manifestResponse.json();
  expect(manifest.display).toBe("standalone");
  expect(manifest.name).toContain("Darts WM 2026/27");

  await expect(page.locator("#updateStatus")).toContainText(
    /zuletzt (erfolgreich )?geprüft:/i
  );
  expect(pageErrors).toEqual([]);
});

test("detects an app deployment after being opened offline", async ({ page }) => {
  await page.evaluate(() =>
    localStorage.setItem("darts-wm-published-app-version-v1", "previous-build")
  );
  let versionRequests = 0;
  page.on("request", request => {
    if (new URL(request.url()).pathname.endsWith("/app-version.json")) versionRequests += 1;
  });
  await page.route("**/app-version.json", route =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ version: "current-build" })
    })
  );

  let pageLoads = 0;
  page.on("load", () => { pageLoads += 1; });

  await page.reload();
  await expect.poll(() => versionRequests, { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
  // One reload is initiated by the test; the app performs a second reload after
  // detecting the changed version. Wait for its load event before reading storage.
  await expect.poll(() => pageLoads, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  await expect(page.locator("#matches .card")).toHaveCount(64);
  await expect.poll(async () => {
    try {
      return await page.evaluate(() =>
        localStorage.getItem("darts-wm-published-app-version-v1")
      );
    } catch (error) {
      // Navigation can briefly destroy an execution context; retry on the new page.
      return null;
    }
  }, { timeout: 10_000 }).toBe("current-build");
});

test("searches players and filters the schedule by date", async ({ page }) => {
  const search = page.locator("#search");
  await search.fill("Luke Littler");
  await expect(page.locator("#matches .card")).toHaveCount(1);
  await expect(page.locator("#matches")).toContainText("Luke Littler");

  await search.fill("");
  await page.locator("#day").selectOption("2026-12-11");
  await expect(page.locator("#matches .card")).toHaveCount(4);
});

test("opens a player profile and saves a personal favorite", async ({ page }) => {
  await page.locator('#matches [data-player="Joe Cullen"]').click();

  const dialog = page.locator("#playerModal");
  await expect(dialog).toBeVisible();
  await expect(page.locator("#playerTitle")).toHaveText("Joe Cullen");
  await expect(page.locator("#playerMatches .profile-match")).toHaveCount(2);
  await expect(page.locator("#playerSummary")).toContainText(
    "noch nicht als Favorit markiert"
  );

  const favoriteButton = page.locator("#toggleFavorite");
  await expect(favoriteButton).toHaveText("Zu meinen Favoriten hinzufügen");
  await favoriteButton.click();
  await expect(favoriteButton).toHaveText("Aus meinen Favoriten entfernen");

  const savedFavorites = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("darts-wm-2027-favorites-v1") || "[]")
  );
  expect(savedFavorites).toContain("Joe Cullen");

  await page.keyboard.press("Escape");
  await expect(page.locator("#playerModal")).toBeHidden();
  await expect(page.locator('#matches [data-player="Joe Cullen"]')).toBeFocused();
});

test("keeps the player profile keyboard accessible", async ({ page }) => {
  const trigger = page.locator('#matches [data-player="Joe Cullen"]');
  await trigger.click();

  const dialog = page.locator("#playerModal");
  const closeButton = page.locator("#closePlayerProfile");
  const favoriteButton = page.locator("#toggleFavorite");

  await expect(dialog).toBeVisible();
  await expect(closeButton).toBeFocused();
  await expect(page.locator(".shell")).toHaveJSProperty("inert", true);
  await expect(page.locator(".bottom")).toHaveJSProperty("inert", true);

  await page.keyboard.press("Tab");
  await expect(favoriteButton).toBeFocused();

  await page.keyboard.press("Tab");
  await expect(closeButton).toBeFocused();

  await page.keyboard.press("Shift+Tab");
  await expect(favoriteButton).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator(".shell")).toHaveJSProperty("inert", false);
  await expect(page.locator(".bottom")).toHaveJSProperty("inert", false);
  await expect(trigger).toBeFocused();
});


test("shows live set scores and recent finished matches in the dedicated live view", async ({ page }) => {
  await page.route("**/live-results.json", route =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "ok",
        checkedAt: "2026-12-11T18:00:00Z",
        matches: [
          { matchNumber: 3, player1: "J.Cullen", player2: "T.Morris", score1: 2, score2: 1, status: "in_progress" },
          { matchNumber: 1, player1: "L.Littler", player2: "C.Kist", score1: 3, score2: 1, status: "finished" }
        ]
      })
    })
  );
  await page.reload();
  await page.locator(".tabs [data-view='live']").click();

  await expect(page.locator("#view-live")).toBeVisible();
  await expect(page.locator("#liveSummary")).toContainText("1 laufende Partie");
  await expect(page.locator("#liveNow")).toContainText("Joe Cullen");
  await expect(page.locator("#liveNow")).toContainText("2 : 1");
  await expect(page.locator("#liveNow")).toContainText("LIVE");
  await expect(page.locator("#liveFinished")).toContainText("Luke Littler");
  await expect(page.locator("#liveFinished")).toContainText("3 : 1");
  await expect(page.locator("#liveFinished")).toContainText("BEENDET");
  await expect(page.locator("#liveFeedNote")).toContainText("Darts1");
  const fallback = page.locator("#view-live a[href=\"https://dartcloudapp.de/spiele\"]");
  await expect(fallback).toHaveText("DartCloud Live-Ergebnisse öffnen ↗");
  await expect(fallback).toHaveAttribute("target", "_blank");
  await expect(fallback).toHaveAttribute("rel", "noopener noreferrer");
  await expect(page.locator("#view-live")).toContainText("automatische Übernahme in unseren Spielplan");
});

test("shows live and finished set scores directly in the schedule cards", async ({ page }) => {
  await page.route("**/live-results.json", route =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "ok",
        checkedAt: "2026-12-11T18:00:00Z",
        matches: [
          { matchNumber: 3, player1: "J.Cullen", player2: "T.Morris", score1: 2, score2: 1, status: "in_progress" },
          { matchNumber: 1, player1: "L.Littler", player2: "C.Kist", score1: 3, score2: 1, status: "finished" }
        ]
      })
    })
  );
  await page.reload();

  const joeCard = page.locator("#matches .card").filter({ hasText: "Joe Cullen" });
  await expect(joeCard.locator(".live-score")).toHaveText("2 : 1");
  await expect(joeCard).toContainText("LIVE");
  await expect(joeCard).toContainText("Aktueller Satzstand");

  const lukeCard = page.locator("#matches .card").filter({ hasText: "Luke Littler" });
  await expect(lukeCard.locator(".live-score")).toHaveText("3 : 1");
  await expect(lukeCard).toContainText("BEENDET");
  await expect(lukeCard).toContainText("Sieger: Luke Littler");

  await page.locator('#filters [data-filter="important"]').click();
  await expect(joeCard).toBeVisible();
  await expect(joeCard.locator(".live-score")).toHaveText("2 : 1");
});

test("switches between schedule, tournament overview and highlights", async ({ page }) => {
  await page.locator(".tabs [data-view='bracket']").click();
  await expect(page.locator("#view-bracket")).toBeVisible();
  await expect(page.locator("#view-bracket")).toContainText("Runde 2");

  await page.locator(".tabs [data-view='highlights']").click();
  await expect(page.locator("#view-highlights")).toBeVisible();
  await expect(page.locator("#view-highlights .card").first()).toBeVisible();

  await page.locator(".tabs [data-view='plan']").click();
  await expect(page.locator("#view-plan")).toBeVisible();
  await expect(page.locator("#matches .card")).toHaveCount(64);
});


test("switches every schedule filter and keeps the selected state in sync", async ({ page }) => {
  const cards = page.locator("#matches .card");
  const allCount = await cards.count();
  expect(allCount).toBe(64);

  const filters = [
    ["important", "Wichtig für mich"],
    ["favorites", "Meine Favoriten"],
    ["highlights", "Highlights"],
    ["open", "Noch offen"],
    ["all", "Alle Spiele"]
  ];

  for (const [value, label] of filters) {
    const button = page.locator(`#filters [data-filter="${value}"]`);
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(button).toHaveClass(/active/);
    await expect(page.locator("#filters button[aria-pressed='true']")).toHaveCount(1);
    if (["important", "favorites", "highlights"].includes(value)) {
      await expect(cards).not.toHaveCount(allCount);
    }
    if (value === "all") {
      await expect(cards).toHaveCount(allCount);
    }
  }
});

test("opens and saves the personal favorite editor", async ({ page }) => {
  await page.locator(".bottom [data-view='more']").click();
  await expect(page.locator("#view-more")).toBeVisible();

  const edit = page.locator("#editFavorites");
  await edit.click();
  await expect(page.locator("#favoriteEditor")).toBeVisible();
  await expect(edit).toHaveAttribute("aria-expanded", "true");

  await page.locator("#favoriteSearch").fill("Luke Littler");
  const luke = page.locator("#favoriteOptions label").filter({ hasText: "Luke Littler" });
  await expect(luke).toHaveCount(1);
  await luke.locator("input").uncheck();

  await page.locator("#favoriteSearch").fill("Joe Cullen");
  const joe = page.locator("#favoriteOptions label").filter({ hasText: "Joe Cullen" });
  await expect(joe).toHaveCount(1);
  await joe.locator("input").check();

  // Searching must not discard unsaved changes to players outside the current result set.
  await page.locator("#favoriteSearch").fill("Luke Littler");
  await expect(page.locator("#favoriteOptions input[value='Luke Littler']")).not.toBeChecked();

  await page.locator("#favoriteSearch").fill("Joe Cullen");
  await page.locator("#saveFavorites").click();

  await expect(page.locator("#favoriteEditor")).toBeHidden();
  await expect(page.locator("#favlist")).toContainText("Joe Cullen");
  const saved = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("darts-wm-2027-favorites-v1") || "[]")
  );
  expect(saved).toContain("Joe Cullen");
  expect(saved).not.toContain("Luke Littler");
});

test("preserves the fixture list when the result source is unavailable", async ({ page }) => {
  await page.route("**/live-results.json", route =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: "simulated offline source" })
    })
  );
  await page.reload({ waitUntil: "domcontentloaded" });

  await expect(page.locator("#matches .card")).toHaveCount(64);
  await expect(page.locator("#updateStatus")).toContainText(
    "Ergebnisdaten momentan nicht erreichbar"
  );
  await expect(page.locator("#updateStatus")).toContainText(
    "letzter erfolgreicher Feed-Abruf auf diesem Gerät:"
  );
  await expect(page.locator("#updateStatus")).not.toContainText("noch keiner");
});

test("labels cached results as offline and preserves the last online check", async ({ page }) => {
  await expect(page.locator("#updateStatus")).toContainText("Darts1 zuletzt geprüft:");
  const before = await page.evaluate(() =>
    localStorage.getItem("darts-wm-last-results-fetch-v1")
  );
  expect(before).toBeTruthy();

  await page.route("**/live-results.json", async route => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: {
        ...response.headers(),
        "X-Darts-Data-Source": "cache"
      }
    });
  });
  await page.reload();

  await expect(page.locator("#updateStatus")).toContainText(
    "Gespeicherte Ergebnisdaten"
  );
  await expect(page.locator("#updateStatus")).toContainText(
    "Darts1 zuletzt geprüft:"
  );
  await expect(page.locator("#updateStatus")).toContainText(
    "Feed zuletzt auf diesem Gerät abgerufen:"
  );
  const after = await page.evaluate(() =>
    localStorage.getItem("darts-wm-last-results-fetch-v1")
  );
  expect(after).toBe(before);
});

test("has no horizontal overflow on a narrow phone viewport", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });

  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth
  }));
  expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport);

  const searchFontSize = await page.locator("#search").evaluate(element =>
    Number.parseFloat(getComputedStyle(element).fontSize)
  );
  expect(searchFontSize).toBeGreaterThanOrEqual(16);
});

test("passes automated accessibility checks on the schedule and player profile", async ({ page }) => {
  const homeAudit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(homeAudit.violations).toEqual([]);

  await page.locator('#matches [data-player="Joe Cullen"]').click();
  const profileAudit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(profileAudit.violations).toEqual([]);
});


test("keeps top and bottom navigation states synchronized on every view", async ({ page }) => {
  for (const view of ["live", "bracket", "highlights", "more", "plan"]) {
    await page.locator(`.tabs [data-view="${view}"]`).click();
    await expect(page.locator(`#view-${view}`)).toBeVisible();
    await expect(page.locator(`[data-view="${view}"]`)).toHaveCount(2);
    await expect(page.locator(`[data-view="${view}"][aria-pressed="true"]`)).toHaveCount(2);
    await expect(page.locator('[data-view][aria-pressed="true"]')).toHaveCount(2);
  }

  for (const view of ["highlights", "live", "more", "bracket", "plan"]) {
    await page.locator(`.bottom [data-view="${view}"]`).click();
    await expect(page.locator(`#view-${view}`)).toBeVisible();
    await expect(page.locator(`[data-view="${view}"][aria-pressed="true"]`)).toHaveCount(2);
    await expect(page.locator('[data-view][aria-pressed="true"]')).toHaveCount(2);
  }

  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await page.locator(".bottom [data-view='bracket']").click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(5);
});



test("keeps the favorite editor open and reports a storage failure honestly", async ({ page }) => {
  await page.addInitScript(() => {
    const originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === "darts-wm-2027-favorites-v1") {
        throw new DOMException("Storage blocked", "QuotaExceededError");
      }
      return originalSetItem.call(this, key, value);
    };
  });
  await page.reload();

  await page.locator(".bottom [data-view='more']").click();
  await page.locator("#editFavorites").click();
  await page.locator("#favoriteSearch").fill("Joe Cullen");
  await page.locator("#favoriteOptions input[value='Joe Cullen']").check();
  await page.locator("#saveFavorites").click();

  await expect(page.locator("#favoriteEditor")).toBeVisible();
  await expect(page.locator("#toast")).toContainText("Favoriten konnten nicht gespeichert werden");
  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("darts-wm-2027-favorites-v1") || "[]")
  );
  expect(stored).not.toContain("Joe Cullen");
});

test("passes accessibility checks in every navigation view and the favorite editor", async ({ page }) => {
  const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
  for (const view of ["bracket", "highlights", "more"]) {
    await page.locator(`.tabs [data-view="${view}"]`).click();
    const audit = await new AxeBuilder({ page }).withTags(tags).analyze();
    expect(audit.violations).toEqual([]);
  }

  await page.locator("#editFavorites").click();
  const editorAudit = await new AxeBuilder({ page }).withTags(tags).analyze();
  expect(editorAudit.violations).toEqual([]);
});


test("recovers safely when locally stored match state is malformed", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("darts-wm-2027-state-v2", "null");
  });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.reload();
  await expect(page.locator("#matches .card")).toHaveCount(64);
  expect(errors).toEqual([]);
});
