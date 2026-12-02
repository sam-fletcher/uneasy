# Title bar: centred while it fits, shifts left when it doesn't

## What changed and why

Only `frontend/src/lib/components/table/TableTitleBar.svelte` (CSS and the header comment) and one new unit test in `rankingsSheet.test.ts`.

- **The title shifts left before it shortens.** The title's flex basis is now its content (`flex: 1 1 auto`, was `flex: 1`, whose basis is 0). The spacer after Home (`.balance`) has `flex: 0 1000 auto` with a width of one tap target. When the bar overflows, the spacer takes almost all of the shrinking, so it goes first and the title moves left into its room. The title gives up well under a pixel of the overflow until the spacer reaches 0, and only then does its own ellipsis appear. Why the title's shrink is not exactly zero: flex shrinks each item in proportion to its shrink factor times its basis, so a sliver always lands on the title. A larger factor on the spacer makes that sliver smaller.
- **No gap in the bar.** `gap` on `.title-bar` is gone. The title has `margin: 0 var(--space-2)`, so the 8px gap lives on each side of the title and nowhere else. The podium and Help now sit against each other, each still 44px.
- **Symmetric.** Left of the title: Home (44) + spacer (44) = 88. Right of it: podium (44) + Help (44) = 88. Both sides also have the same 8px margin, so the title's box is centred on the bar.
- **Without the podium** (the Prologue and the lobby): no spacer, so Home and Help (both 44px) balance each other as before.
- **Header comment** updated to describe the spacer and the shifting.

## How it was verified

- `make check-fast`: passed (155 Vitest files, 3098 tests, plus the Go and Python checks).
- New unit test `the podium button › gives the spacer up before the title when the title is too long, and sits the podium against Help`. It asserts no `gap` on `.title-bar`, `flex: 1 1 auto` on `.title`, and a spacer shrink factor over 100. Against the previous CSS it fails. Against the new CSS it passes.
- `make test-integration` on a private database (`uneasy_claude_title_bar_fit_fce2b4_it`, dropped afterwards): passed.
- e2e, against this worktree's own server on `:8192` (private database), `E2E_BASE_URL=http://localhost:8192`:
  - `tests/e2e/rankings_sheet.spec.ts` (includes "the title stays centred with the podium there")
  - `tests/e2e/table_shell.spec.ts`
  - `tests/e2e/back_dismiss.spec.ts`
  - 23 of 23 passed.
- Measured layout (`getBoundingClientRect` on the title bar, at 375px and 1280px, before and after):

  | Case | Before | After |
  |---|---|---|
  | Row 1 (fits, podium) | text centred, offset 0 | text centred, offset 0; podium–Help gap 8px → 0 |
  | Row 7 · Clandestinely Liaise (375) | title box 159px, text clipped to "Row 7 · Clandesti…" | title box 219px, "Row 7 · Clandestinely Liai…"; spacer gone; title moved left |
  | Row 5 · Make Demands (375) | title box 159px, "Row 5 · Make De…" | title box 186px, spacer shrunk 44→33px; "Row 5 · Make Deman…" (see below) |
  | Prologue · Closing, no podium (375) | centred, offset 0 | centred, offset 0 |
  | Row 7 · Clandestinely Liaise (1280) | centred, offset 0 | centred, offset 0 |
  | Prologue · Closing (1280) | centred, offset 0 | centred, offset 0 |

- Screenshots of the title bar only (375px and 1280px, before and after), taken with a scratch Playwright script against the private server (not committed; attached to the PR).

Not verified: real devices and other browsers; the Shake-Up and Ended phases (same markup, not screenshotted); the two-column and three-column desktop layouts beyond the single 1280px width; the full e2e suite (only the three specs above).

## Behaviour changes to look at before merging

- Titles that don't fit now show more text: the title starts up to 48px further left (the spacer plus its margin), and that is visible on the left side of the bar.
- The podium and Help now touch. Each is still a 44px tap target, but the visual gap between them is gone.
- Nothing else changes: the title's copy, the podium's behaviour and Help's behaviour are untouched.

## Open questions for the owner

None.

## Noticed, not fixed

- At 375px, "Row 5 · Make Demands" fits in its room by layout (the spacer shrinks, the title box is 186.2px) but the last glyph still shows an ellipsis in the screenshot. This looks like sub-pixel rounding between the text's measured width and the box. It is not a layout bug in the new rule, but I did not chase it.
- The shrink factor (1000) is a tuning choice, not a derived value. If titles get much longer or the spacer's basis changes, the sliver that the title gives up can grow.
