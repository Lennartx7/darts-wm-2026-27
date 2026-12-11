# Product Brief — Darts WM 2026/27

## Product purpose

A fast, trustworthy, installable companion for the PDC World Darts Championship 2026/27. The app helps a group of fans follow the tournament without needing an account, a separate app-store installation, or technical knowledge.

## Audience

- Darts fans checking fixtures and results on a phone, often in short sessions.
- Friends opening the same shared link, each with their own favorite players.
- Desktop visitors who want a broader schedule view.

## Core jobs

1. Find a match by player, date, round, or personal relevance.
2. See when a match is scheduled and how many sets are required to win.
3. Follow automatic first-round results and understand when the source was last checked.
4. See which players have qualified into the next published round.
5. Maintain a private-to-this-device favorites list and personal match markers.
6. Install the PWA on iOS or Android and return to it quickly.

## Product principles

- **Trust over apparent completeness.** Never invent a score, winner, confirmed pairing, or exact start time.
- **Useful immediately.** The shared URL must work without signup or onboarding.
- **Personal, not shared state.** Favorites, seen markers, and manual notes belong to the current device unless a future, explicitly designed sync feature changes that.
- **Mobile first.** The phone experience is the primary product; desktop should use the extra space well.
- **Fast and resilient.** Keep the app lightweight, usable on a weak connection, and graceful when the results source is unavailable.
- **Clear source transparency.** The feed records the last successful upstream source check (`checkedAt`) separately from the last result change (`updatedAt`); the client fetch time is shown as a third, device-local value.

## Technical constraints

- Static web app hosted on GitHub Pages.
- No backend, account system, paid API, or mandatory third-party runtime.
- PWA / service worker with network-aware refresh and offline fallback.
- Personal preferences stored locally in the browser.
- Results currently automated for the 64 first-round fixtures from the configured Darts1 feed. Later-round times and results must not be presented as automatically verified unless a future data source and tests explicitly support that.
- All displayed event times use Europe/Berlin local time.
- External schedule and result sources can change; show source context and handle unavailable data without losing the last known-good state.

## Scope discipline

Prioritize match discovery, player context, results trustworthiness, and tournament progression. Do not turn the app into a darts scoring tool, social network, or generic tournament-management platform unless the product direction is deliberately changed.
