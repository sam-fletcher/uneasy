# Title bar's icons at the gutter

## What changed and why

The owner ruled (2026-12-11, "Tighter names and the title bar's edge") that the title bar's Home and Help icons sit at the 8px screen gutter, like the player chips. They sat about 20px in: 20px icons centred in 44px tap boxes, inside the bar's 8px padding.

- `TableTitleBar.svelte`: `.title-bar` has no side padding. `.home` keeps its 44×44 box (now `box-sizing: border-box`) and pins the icon 8px in with `justify-content: flex-start` and `padding-left: var(--layout-gutter)`. The header comment says why.
- `HelpButton.svelte`: a new `atEdge` prop (default false) adds `.at-edge`: `justify-content: flex-end; padding-right: var(--layout-gutter)`. Only the title bar passes it. A prop, not a `:global` rule from the title bar, because the button is also used in `routes/+layout.svelte` and `routes/+page.svelte`, where the icon stays centred.
- The podium (`RankingsSheet.svelte`) is untouched. It still sits against Help, and the `.balance` spacer (44px) still matches it.
- The two `max-width` calcs on `.title` are unchanged and still right. `100%` in a `max-width` is the container's content box: it was the bar minus 16px of padding, and is now the full bar, so the title gets exactly 16px more room, and the calcs subtract what the buttons and margins really take (checked below).
- **Title margins 4px (owner, 2026-12-11, added after the first review).** `.title` `margin: 0 var(--space-1)` (was `--space-2`), and both `max-width` calcs subtract `2 * var(--space-1)`. With the podium the room is 227px at 375, and 8px more is what fits "Row 13 · Clandestinely Liaise" (232.8px in Spectral 18px). Measured in the real bar on this branch's server (text forced, since no seed reaches row 13 with that plan; the layout is the real one), 375px with the podium: Clandestinely Liaise 232.8px, Make Introductions 229.8, Exchange Courtiers 228.4, Chronicle Histories 227.9: all four ellipsised before (room 227) and all draw whole after (room 235, 2.2px to spare on the longest; thin against Linux's ~1.4px wider text, so a real phone is the check). 360px with the podium: room 212 before, 220 after; row 13's four long names still shorten (7.9–12.8px over), and on rows 1–9 Clandestinely Liaise (3.8 over) and Make Introductions (0.8 over) do; accepted in the ruling.
- **Focus rings drawn inside the boxes:** `outline-offset: -2px` on `.home` and `.help-button.at-edge`, because the boxes run to the screen's edge and an outside ring would be clipped.
- `docs/STYLE_GUIDE.md` ("One screen gutter"): the title bar's exception is described.
- Tests: `lobbyShakeupEnd.test.ts` no longer lists the title bar among the "pads its sides by the gutter" rows (it has no padding now); a new test pins the bar's `padding: 0`, Home's pin and box, the focus-ring offsets and Help's `.at-edge` rule. A second guard pins that `HelpButton` is centred by default and that `+layout.svelte` and `+page.svelte` don't pass `atEdge`. `rankingsSheet.test.ts` gains the `padding: 0` and margin lines next to the max-width calcs (and the calcs now pin `--space-1`). Each new assertion was proved to bite with `make bite` (bar padding put back; `.at-edge` justify changed; `atEdge` passed from the site header).

## How it was verified

- `make check-fast` passes.
- `table_shell.spec.ts` (e2e, 10 tests) passes against a private server built from this branch (:8172, private database `uneasy_claude_title_bar_edge_5a645d`).
- Before/after on the same database: two builds (current `main` and this branch), same seeded games (a Prologue game with no podium, a main-event game with the podium), Chromium at 375 and 360. Servers stopped afterwards; the private database is kept.
- Not run: `make test-integration` (no Go change), the full e2e suite, a real phone.

Icon insets from the screen edge (px, measured as the SVG's box), and the chips' left inset for comparison:

| | before | after |
|---|---|---|
| Home icon, left | 20 | 8 |
| Help icon, right | 20 | 8 |
| player chips, left | 8 | 8 |
| title room, 375px, no podium | 255 | 271 |
| title room, 375px, podium | 211 | 227 |
| title room, 360px, no podium | 240 | 256 |
| title room, 360px, podium | 196 | 212 |

The site header on `/profile` is byte-identical before and after (screenshot `cmp`).

## The suspected bug (title cut short ~8px early): not reproduced

The title text was grown one character at a time in the live bar (375 and 360px, with and without podium) and, at each step, the title box was compared with its neighbours. In all four cases, before and after the change, the ellipsis starts at the first character that no longer fits and at that step the title box is exactly the room between Home and the right-hand group less its two 8px margins: 0px unused on either side. The step before it has no ellipsis. With the podium, the spacer has shrunk to 0 by then (0 to 3px left at the last whole step), so the title has also given up centring first, as designed (~21px left of centre).

So the 8px the owner half-remembers is not an early cut. What is there by design: the title's own 8px margins either side of its box, and the 12px of empty tap box around each icon (now 4 on the outer side). Nothing was fixed for it. If the owner saw it on a real device, a real-phone check with a long title would be the next step (the title is derived from the game state, so the longest real ones are short: "Row 12 · Clandestinely Liaise" needed a forced text to reach the ellipsis).

## Behaviour changes to look at before merging

- Home and Help icons are 12px closer to the edge; the title is 16px wider.
- On desktop, hovering Home or Help tints the whole 44px box, so the icon looks off-centre in the tint (accepted in the ruling).
- Help's tap box now runs to the very edge of the screen (the right 8px of padding that used to be dead space now taps).

## Open questions for the owner

None.

## Noticed, not fixed

- `app.css` has no global `box-sizing` reset, so every padded fixed-size box needs `box-sizing: border-box` spelled out (`.home` did not have it; `<button>` has it by default).
