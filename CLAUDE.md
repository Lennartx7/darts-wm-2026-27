# CLAUDE.md

Read `AGENTS.md` first; its rules apply to every change.

## Stack

| Part | Choice |
| --- | --- |
| App | Static HTML, CSS, ES modules, no build, no runtime dependencies |
| Hosting | GitHub Pages, deployed from `site/` by `.github/workflows/deploy.yml` |
| Data | `site/data/schedule.json` (hand-maintained), `site/data/results.json` (scraper output) |
| Scraper | Python 3.12 stdlib, `scripts/refresh_results.py` |
| Tests | `node --test`, `unittest`, Playwright + axe |

## Commands

- `npm run serve` serves `site/` on port 4173.
- `npm test` runs everything; `npm run test:e2e -- --project=mobile-chromium` for one browser.
- `python3 scripts/refresh_results.py --html <saved page> --output /tmp/feed.json` parses a saved Darts1 page.
