# rankings-help-mark-7c1e2a — hand-over note

Branch `claude/rankings-help-mark-7c1e2a`. The owner's idea, ruled 2026-12-13 in conversation and
recorded in the private decisions file ("Concepts where they're met", the fifth mark). No tracker item:
it came straight from the owner.

## What changed and why

The Rankings sheet (the podium in the title bar) now has the small gold "?" beside its title, the same
mark the Prologue's choosing screen shows after "Claim one tile from any category.". It opens Help on
the Rankings tab, over the sheet. The sheet is where a player looks at the board and wonders what a rank
does, and the podium opens it from every pane all game, so the mark is in every phase and for every seat
(the sheet is the same for everyone).

`RankingsSheet.svelte`: the title and the mark share a `.title-line` row, as on "Your Retinue". The row,
not the heading, keeps clear of the close button and keeps the title's space below, so the board sits
exactly where it did. The box is the full 44×44: the title is 44px tall and alone on its line.

## How it was verified

All against this branch's code:
- `make check-fast`.
- Unit (`helpMarks.test.ts`, "mark 5"): the mark is beside "Rankings" in the Prologue, with an update
  ahead, and after (no chips); the same for every seat and for a spectator; outside the heading; 44×44.
  `make bite` (removing the mark) fails three of the four; the "not in the heading" one passes without a
  mark by design.
- e2e on a private server and database (port 8106): `help_marks.spec.ts` (9 passed, one new: the box is
  44×44 and covers no control, the close button included; Help opens on Rankings; ✕, Escape and Back
  each close Help alone; then Escape closes the sheet) and `rankings_sheet.spec.ts` (all passed).
- Screenshots at 375px, before (main, :8080) and after: the Prologue's sheet and row 3's, and Help over
  the sheet. The board doesn't move.

Not run: `make test-integration`. No Go changed; CI runs it on the PR.

## Behaviour changes to look at before merging

- A "?" beside "Rankings" on the sheet, in every phase.

## Open questions for the owner

None.

## Noticed, not fixed

None.
