# Title bar: centred while it fits, shifts left when it doesn't

## What changed and why

Only `frontend/src/lib/components/table/TableTitleBar.svelte` (CSS, one class, the header comment) and one unit test in `rankingsSheet.test.ts`.

- **The title never shrinks; the spacer does.** The title is `flex: 1 0 auto`: it grows into the free room (so it is centred while it fits), and its shrink factor is 0. The spacer after Home (`.balance`) is `flex: 0 1 auto` at one tap target wide, so it is the only item that shrinks. When the title is too long, the spacer gives up all of the overflow and the title moves left into the room.
- **The title is capped once the spacer is gone.** `max-width` on `.title` is the room left with the podium and Help on the right: `calc(100% - 3 * var(--size-tap) - 2 * var(--space-2))` (`.title-bar.with-podium .title`), or with two buttons when there is no podium. A `with-podium` class on the header picks the rule. So the title can't push the podium off the bar, and `min-width: 0`, `overflow: hidden` and the ellipsis still apply.
- **No gap in the bar.** `gap` on `.title-bar` is gone. The title has `margin: 0 var(--space-2)`, so the 8px sits on each side of the title. The podium and Help touch, each still 44px.
- **Symmetric.** Home + spacer = 88px on the left; podium + Help = 88px on the right; the same 8px margin on each side. So the title's box is centred on the bar while it fits.
- **Without the podium** (Prologue and the lobby): no spacer, Home and Help are both 44px, and the title's cap is the room between them.

### Why the first version left a sliver (for the owner)

The first version gave the title `flex: 1 1 auto` and the spacer a shrink factor of 1000. Flex shrinking is shared out in proportion to each item's shrink factor times its size. The spacer's share was 1000 × 44 = 44,000; the title's was 1 × 187 = 187. So about 0.4% of any overflow landed on the title, and the title's box was then a fraction of a pixel narrower than its text.

That is enough. `text-overflow: ellipsis` draws the ellipsis whenever the text doesn't fit its box, even by a fraction of a pixel. So "Row 5 · Make Demands" showed an ellipsis while the spacer still had room. The note's earlier "sub-pixel rounding" explanation was wrong; this was the rule itself. A bigger factor on the spacer only makes the sliver smaller; it never makes it zero. The fix is to stop the title shrinking at all (factor 0), which is the reason for the `max-width` cap.

## How it was verified

- `make check-fast`: passed (155 Vitest files, 3099 tests, plus the Go and Python checks).
- Unit test `the podium button › shrinks only the spacer when the title is too long, and caps the title at the room the spacer leaves`. It pins: no `gap` on `.title-bar`; `.title` at `1 0 auto`; the spacer's shrink factor above 0; the two `max-width` calcs. Against the previous commit's CSS it fails; against this CSS it passes.
- `make test-integration` on a private database (`uneasy_claude_title_bar_fit_fce2b4_it`, dropped afterwards): passed on the first version. This version touches only CSS, so it was not re-run.
- e2e against this worktree's own server on `:8192` (private database), `E2E_BASE_URL=http://localhost:8192`:
  - `tests/e2e/rankings_sheet.spec.ts` (includes "the title stays centred with the podium there")
  - `tests/e2e/table_shell.spec.ts`
  - `tests/e2e/back_dismiss.spec.ts`
  - 23 of 23 passed on this version.
- Measured in the bar (`getBoundingClientRect`), 375px and 1280px, before and after this version:

  | Case | Before (previous `main`) | After |
  |---|---|---|
  | Row 1 (fits, podium) | centred, offset 0; podium–Help gap 8px | centred, offset 0; gap 0 |
  | Row 5 · Make Demands (375) | cut to "Row 5 · Make De…" | whole title, no ellipsis; spacer 44 → 33px |
  | Row 7 · Clandestinely Liaise (375) | cut to "Row 7 · Clandesti…" | spacer 0; title box 219px, shifted left; "Row 7 · Clandestinely Liai…" |
  | Prologue · Closing, no podium (375) | centred, offset 0 | centred, offset 0 |
  | Row 7 · Clandestinely Liaise (1280) | centred, offset 0 | centred, offset 0 |
  | Prologue · Closing (1280) | centred, offset 0 | centred, offset 0 |

- Screenshots (title bar only, 375px and 1280px, before and after) are attached to the PR as one composite; they were taken with a scratch Playwright script against the private server, not committed.

Not verified: real devices and other browsers; the Shake-Up and Ended phases (same markup, not screenshotted); the two- and three-column desktop layouts beyond one 1280px width; the full e2e suite (only the three specs above).

## Behaviour changes to look at before merging

- Titles that don't fit show more text: the title starts up to 48px further left, the spacer plus its margin.
- The podium and Help now touch. Each is still a 44px tap target; the visual gap between them is gone.
- Nothing else changes: the title's copy, the podium's behaviour and Help's behaviour are untouched.

## Open questions for the owner

None.

## Noticed, not fixed

- A title that is longer than the room left once the spacer is gone is cut with an ellipsis, as before. That is the intended last step.
