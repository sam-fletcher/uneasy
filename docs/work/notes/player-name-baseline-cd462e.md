# Player name baseline (who-line)

## What changed and why

A labelled `<PlayerName label>` is a flex box: the player's shape, then the name.
A flex box lines up on the line of text around it by its first item's baseline.
The first item was the shape, an `<svg>`, whose baseline is its bottom edge, so the
name's text sat 1.8px above "Waiting on" in the step heading's who-line (and 1.25px
above at 16px). The fix is in `frontend/src/lib/components/shared/inlineText.css`:

- `.player-name.labelled` now uses `align-items: baseline`, so the box lines up by the
  name's text, the same baseline as the words beside it.
- `.player-name.labelled > .player-shape` uses `align-self: center`, so the shape still
  centres on the name, as it did before.

Nothing else changed in the components. The style guide's "Inline text" paragraph
gets one sentence saying the baseline rule holds for a labelled name.

## How it was verified

Against this worktree's own server (built from this branch, private database
`uneasy_claude_player_name_baseline_cd462e`, port 8192). A second server built from
`HEAD` (before the fix) ran on 8193 for the before numbers.

- **Baseline, in running text** (`/dev/styleguide`, 375px). The bottom of each name's
  text, minus the bottom of the words beside it, measured with `Range` boxes:
  - before: -1.80 (14px who-line), -1.25 (16px name)
  - after: 0.00 for every one of the 9 who-lines and 9 in-line names on the page
- **Prologue table** (alice's view, 375px, a who-line that reads "Waiting on bob"):
  before -1.80, after 0.00.
- **Unit guard**, `inlineText.test.ts`: two tests check that the labelled rule aligns by
  baseline and the shape centres itself. Both fail on `HEAD`'s CSS and pass now.
- **e2e guard**, `styleguide.spec.ts`: the who-line baseline test fails on the pre-fix
  server (1.797px) and passes on this branch; a second test checks every labelled name
  on the style guide keeps its shape centred on its text (< 0.5px).
- **Flex items unchanged**, checked by byte-comparing before and after screenshots at 3x
  (375px): the style guide's chip row, the Prologue player row and a Laws & Rumors
  byline are pixel-identical. Box and text geometry for every labelled name on the
  style guide is also identical apart from the baseline (box heights, text offsets,
  shape offsets from the box top).
- **Suites run against this worktree's server (`E2E_BASE_URL=http://localhost:8192`)**:
  `styleguide`, `prologue_screens`, `prologue_claim`, `profile_tables`, `table_shell`,
  `plan_rows` (34 passed); `spread_rumors`, `chronicle_histories`, `make_war`,
  `propose_duel`, `host_festivity` (76 passed).
- `make check-fast` (exit 0; 190 Vitest files, 4022 tests) and `make test-integration`
  on the private database (exit 0).

**Not verified live:**
- "Claimed by" (`PrologueView.svelte:1262`). The probe could not reach the tile-choice
  screen, so no before/after on a real tile. The mechanism is the same as the who-line,
  and the shape size 12 is covered on the style guide (the 12px shape at 14px and 16px).
- The ranking board's chips (`TrackBoard`), `SetAsidePlacer`, `DiceRollPanel`,
  `GuestList`, `WarStatus`, `CostOfBattle`, `BoutsPhase`, `StandingsRecap`, `TokenPips`.
  They were not measured one by one. Their labelled names sit in an in-line or flex
  parent with no taller sibling, so the geometry should match. See "Noticed, not fixed".

## Behaviour changes to look at before merging

- In running text, a labelled name's text now sits on the baseline of the words beside it.
  That is the intended change; the shift is 1–2px in the who-line.
- A labelled name's shape and text keep their boxes, offsets and sizes in every checked
  case. In a text line, the line's own box can move by a fraction of a pixel, because the
  name's box now sits on the baseline instead of hanging below it. Measured on the style
  guide and the Prologue who-line; not measured on the ranking board or the set-aside placer.

## Open questions for the owner

- None. The fix is the one the brief describes.

## Noticed, not fixed

- A labelled name inside a flex box that is taller than its text would have its text move
  to the top of the box (baseline alignment puts the group at the cross start), where the
  old centring kept it in the middle. None of the checked cases is taller than its text, and
  the parents I grepped either centre their items or hold the name inline. Not audited one by
  one; a consumer with a default-stretch flex parent and a taller sibling is the case to check.
- The dev server prints a service-worker registration error and a 401 on `/dev/styleguide`
  (in the Browser pane console). Unrelated to this change, and it does not stop the page.
