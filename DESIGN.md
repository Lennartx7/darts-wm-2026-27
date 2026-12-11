# Design System — Darts WM 2026/27

## Art direction

A distinctive, premium-feeling darts broadcast companion: dark arena atmosphere, deep green surfaces, lime scoring accents, and restrained gold for special fixtures. It should feel focused, energetic, and legible—not like a generic SaaS dashboard or a dense spreadsheet.

Keep the existing dark-green identity. Improve it through consistency, hierarchy, and interaction quality rather than gratuitous gradients, glass effects, animation, or nested cards.

## Design tokens

The current CSS custom properties are the source of truth. Preserve and gradually consolidate duplicate declarations rather than introducing competing palettes.

| Token | Current value | Use |
| --- | --- | --- |
| `--bg` | `#0a100c` | Page background |
| `--panel` | `#141e17` | Main panels |
| `--panel2` | `#1d2b21` | Raised surfaces |
| `--line` | `#304034` | Borders and separators |
| `--txt` | `#f4f7f2` | Primary text |
| `--muted` | `#adbaae` | Secondary text |
| `--green` | `#c5f58b` | Primary accent, selection, key score |
| `--gold` | `#ffd37e` | Highlights / special emphasis |
| `--blue` | `#9bd0fa` | Provisional or informational states |

## Layout and hierarchy

- Mobile-first, fluid layout; the main content should remain comfortable at 320–430 px.
- Keep the page shell readable on desktop; current maximum width is approximately 1040 px.
- Use one clear page-level hero, simple navigation, then match lists grouped by date.
- A match card has a predictable reading order: date/time and state → players and score → set format → secondary actions/details.
- Favorited and highlighted matches need a restrained visual distinction; do not rely on color alone.
- Use space and typography to establish hierarchy. Avoid adding another container around every existing container.
- Overlays and profile sheets should feel native on mobile and remain keyboard accessible on desktop.

## Typography and data

- Use the platform system font stack to preserve speed and offline behavior.
- Keep player names and scores visually dominant within a match.
- Use tabular numerals for scores, times, and numeric statistics where possible.
- Use German wording, German date/time formatting, and concise, explicit labels.
- Do not truncate player names in a way that makes opponents ambiguous.

## Interaction

- Minimum mobile touch target: 44 × 44 CSS px where practical.
- Mobile input text: at least 16 px to avoid iOS Safari auto-zoom.
- Visible `:focus-visible` styles for keyboard users.
- Every icon-only action must have an accessible name.
- Use semantic buttons for actions and links for navigation.
- Announce important asynchronous status messages with `aria-live="polite"`.
- Dialogs must label themselves, support Escape, contain keyboard focus, and return focus when closed.
- Honor `prefers-reduced-motion`; motion should explain an interaction, not decorate every surface.
- Respect device safe areas and keep the bottom navigation clear of the home indicator.

## State language

- Green: primary action, selected state, or confirmed positive state.
- Gold: live / special / attention state.
- Blue: provisional, unconfirmed, or informational state.
- Text must always explain the state; color is supplementary.
- Clearly distinguish confirmed results, manually entered local notes, and provisional future pairings.

## Quality bar

Before shipping a visual change, review:
1. iPhone-sized viewport and touch interaction.
2. Android Chrome viewport and install behavior.
3. Desktop width and keyboard-only operation.
4. Empty, loading, offline, and source-error states.
5. Long player names, provisional pairings, and live/finished score states.
6. Reduced-motion and visible focus behavior.

Do not change the visual identity wholesale without a concrete usability reason and a before/after review.
