# Design System: Darts WM 2026/27

## Art direction

A light, modern darts companion. The palette comes from the board itself: paper white, board green, double-ring red and a sisal tone, with a dark scoreboard strip for set scores. It should read like a sports app on a phone, not like a SaaS dashboard or a spreadsheet.

Light is the default and the only theme. A dark theme needs an explicit request from the product owner.

## Design tokens

`site/css/app.css` `:root` is the source of truth.

| Token | Value | Use |
| --- | --- | --- |
| `--paper` | `#f2f4f1` | Page background |
| `--surface` | `#ffffff` | Panels and match rows |
| `--ink` | `#121614` | Primary text, primary buttons |
| `--muted` | `#565f5a` | Secondary text (AA on paper and surface) |
| `--line` | `#dce1dd` | Borders and separators |
| `--green` / `--green-soft` | `#0b6e45` / `#e2f0e7` | Favorites, selection, winners |
| `--red` / `--red-soft` | `#c3132b` / `#fbe8eb` | Live state only |
| `--strip` / `--strip-dim` | `#171c1a` / `#8f9893` | Scoreboard set strip, spotlight panel |
| `--sisal` | `#ede5cf` | Highlight fixtures |

Type: Barlow Condensed 600/700 (self-hosted woff2, OFL) for headings, times and scores via `--display`; the system font stack for body text via `--body`. Scores and times use tabular numerals.

## Layout

- Mobile first. Bottom bar navigation below 720 px, top tabs above. Content max width about 1040 px.
- Four views with hash routing: `#heute`, `#spielplan`, `#turnier`, `#meine`.
- A match row reads: time and round, players (favorites marked with a star), set strip. Open matches hide the strip.
- Only "Live" gets a badge. Finished matches show the score and the winner in bold; no "Beendet" labels.
- No side stripes, nested cards, gradients or glass effects. Space and type carry hierarchy.

## Interaction

- Touch targets at least 44 x 44 px; inputs at least 16 px text.
- Visible `:focus-visible` everywhere; every icon-only control has an accessible name.
- Small controls reach 44 px through an invisible `::after` tap area instead of a taller row.
- `:hover` rules live in one block for devices that can hover; every control also has an `:active` state. Press feedback changes color at once, without motion.
- The player profile is a native `<dialog>` with `showModal()`, Escape closes it and focus returns to the trigger. Below 720 px it can also be swiped down (`site/js/sheet.js`).
- The app starts with the results of the last visit (`localStorage`) and only rewrites a list when its content changed.
- Each view keeps its scroll position; tapping the current tab goes to the top.
- Status messages use `aria-live="polite"`; the toast offers an undo where an action replaces data.
- `prefers-reduced-motion` turns off transitions.
- Safe-area insets keep the bottom bar clear of the home indicator.

## State language

- Text always names the state; color only supports it.
- Confirmed players and results come from the feed. Possible opponents read "X oder Y" or "Sieger vom <date>, <time> Uhr".
- From round three on, a match without a published start time shows the days its round still has free and "Uhrzeit offen", never the planned slot from `schedule.json`. It is left out of the calendar export, and the next round names it "Sieger aus dem Achtelfinale".
- Times are scheduled start times in Europe/Berlin and may slip.
- The results line names the last Darts1 check. Older than 90 minutes, it says the automatic check is stuck; a failed refresh says so and keeps the last results.

## Quality bar

Before shipping a visual change, check 320, 390 and 1280 px widths, keyboard-only use, empty and offline states, long names, live and finished scores, reduced motion, and run the Impeccable detector on `site/index.html`, `site/css/app.css` and `site/js/app.js`.
