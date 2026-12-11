# Working Rules for This Repository

## Product context

Read `PRODUCT.md` and `DESIGN.md` before making product or UI changes. This is a Darts World Championship companion PWA, not a generic dashboard or darts scoring application.

## Repository boundary

- Work only in `Lennartx7/darts-wm-2026-27`.
- Never inspect, modify, or deploy the user's separate Analyse Tool App repository.
- Keep the app compatible with static GitHub Pages hosting unless the product owner explicitly approves an architectural change.
- Do not add paid APIs, account requirements, telemetry, or runtime dependencies without a clear product benefit and explicit review.

## Design workflow

For a compatible coding-agent environment, Impeccable can be enabled from the repository root with `npx impeccable install`. Restart the coding agent after installation, then use its `critique`, `audit`, `polish`, `adapt`, and `harden` commands on focused UI targets. Follow the tool's current official instructions for the agent-specific command syntax. This is a developer-only aid; never bundle it into the public PWA or make production builds depend on it.

- For UI work, use the Impeccable skill when it is available in the coding environment. Prefer a narrow review target and use its `critique`, `audit`, `polish`, `adapt`, or `harden` workflows as appropriate. Do not claim that a skill or browser audit was run unless it actually was.
- Review applicable rules from Vercel's Web Interface Guidelines: https://github.com/vercel-labs/web-interface-guidelines
- Keep the product-specific design language in `DESIGN.md`. Avoid generic template styling and unnecessary visual effects.
- Make the smallest coherent improvement; preserve working flows and established state keys unless migration is intentional and tested.
- Prefer meaningful improvements to accessibility, hierarchy, clarity, and responsiveness over decorative complexity.

## Technical quality

- Preserve offline behavior, service-worker cache correctness, app-version refresh behavior, and the known-good result snapshot.
- Never imply that a result is live or automated beyond the data source and rounds that are actually verified.
- Keep schedule times in Europe/Berlin and state when a time is a session start rather than a guaranteed individual match start.
- Do not let a scraper failure replace valid result data with an empty or malformed feed.
- Escape all dynamic player and source text before inserting it as HTML.
- Avoid introducing frameworks or large libraries for functionality that can remain lightweight and reliable.

## Required checks before publishing

- Run `node --check` on the application JavaScript and `sw.js`.
- Run `python scripts/check_integrity.py` and keep its fixture/result/format assertions passing.
- Validate the PWA manifest and service-worker asset list when changing install or cache behavior.
- For interaction changes, use a real browser test (prefer Playwright) when the environment supports it; cover the primary flow, keyboard, mobile viewport, and console errors.
- Review UI changes against Impeccable and the current Web Interface Guidelines when available.
- Inspect the final GitHub Actions run and confirm the Pages deployment succeeded before saying the change is live.

## External references

- Impeccable: https://github.com/pbakaus/impeccable
- Vercel Web Interface Guidelines: https://github.com/vercel-labs/web-interface-guidelines
- Playwright: https://playwright.dev/
