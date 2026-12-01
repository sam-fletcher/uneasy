# Rankings sheet: a podium in the title bar, Now and After boards

Builds `next/rankings-sheet.md` (deleted here). `rankings-new-dot` and
`plan-prep-help-row` still wait on this and are not part of it.

## What changed and why

**The server sends the projected board with the current rankings, to every seat.**
`GET /state` and `GET /rankings` carry `projected_rankings`:
`{after_row, rankings, moves}`, or `null` once no update is ahead (before the
Prologue's closing, from row 13, the Shake-Up, game over). `moves` lists each
player who moves on each track, with `up`/`down` and how many places, counted
among real players (`realPlace`, so a climb over a dummy is one). It is built by
`projectedBoardFor` in `handler/ranking_projection.go` from the same run of the
update the plan page's marks use. `GET /state` pays one extra read (the plan
tokens), in its existing fan-out, and only while an update is ahead.

*Why this shape.* The board depends on plan tokens, rankings and the row, and
a dozen code paths change those. Pushing it in every WS payload would mean
computing it at each of them. So the client refetches `GET /rankings` on the
events that change it (`plan.prepared`, `rankings.updated`, `row.advanced`, a
plan that falls through, the Prologue's step reaching `closing`, and
`phase.changed` via the resync), and when the sheet opens. Each request, including the page's resync, takes a number from a
latest-wins guard (`$lib/projectedRankings`), and a response applies only while
it still holds the latest, so two players preparing in quick succession, or a
rank update landing while a resync is out, can't put an old board back.
Because the key is always present (null, not omitted, when nothing is ahead),
row 13 clears the chips even with the sheet open. `plan-eligibility` and its own
`projection` field are untouched (`plan-prep-help-row` removes them), and the
new field has none of that route's early-return gaps because it isn't on that
route.

**The podium and the sheet.** `table/RankingsSheet.svelte` is the button and the
sheet; `TableTitleBar` shows it from the Prologue's closing on and adds a 44px
spacer after Home while it is there, so the title stays centred (measured at
187.5 of 375 on all three panes). The sheet is a `RetinueSheet`, so it rises over
the Play column like Help. The board is `TrackBoard` (`showCards={false}`), with
a new `marks` prop: the After board draws `RankMark` arrows at the right edge of
each piece that moves. Both boards reserve the arrow's strip on every piece, so
a piece is the same size on both chips.

**The board must not move when the chips flip.** The sheet is bottom-anchored, so
the warning under After made it taller and pushed the board up 51px. Now carries
the warning's text hidden under its board (`.warning-room`) to hold the same
height. The e2e spec measures it.

**A small `RankMark` change** (this already does the "two arrows mean more than
one place" bullet of `plan-prep-help-row`: the double ↓ and the label; that item can drop it). It drew a double ↑ but only ever a single ↓, which
the After board needs for a player who falls more than one place. Added the
double ↓, and a `label` prop so the board's arrows read "rkcal climbs one place at
the next rank update" to a screen reader rather than the plan page's "…even so".

The sheet's rules that aren't drawing (when the podium shows, which chip shows
when an update lands under an open "After row 4") live in `lib/rankingsSheet.ts`.
`updateAhead` carries both the phase test and `nextRankingUpdate`, so `/state` and
`/rankings` read the plan tokens only while an update is ahead (not on row 13).
A failed token read on `GET /rankings` omits `projected_rankings` and still
sends the current rankings. A pick of After lapses to Now when the update it was for has landed.

## How it was verified

Against this branch's own server (`:8192`, private database):

- `make check-fast`: passed.
- `make test-integration` on a private database: all packages passed.
- New Go tests: `ranking_projection_test.go` (moves, empty-not-nil, dummy
  skipping, the phase gate) and `rankings_projected_integration_test.go` (every
  seat gets the same board from both routes; it changes after a real
  `prepare-plan`; null at row 13 and before the closing). Proved to bite by
  making `updateAhead` false in main events (the first two fail) and by adding 13 to the
  engrailed rows and dropping the phase gate (the last two fail).
- New Vitest: `rankingsSheet.test.ts`, `components/rankingsSheet.test.ts`, and a
  stale-response block in `ws-handlers.test.ts`.
- New e2e `rankings_sheet.spec.ts` (5 tests), plus these existing specs, all
  green against the branch: `table_shell`, `back_dismiss`, `sheet_swipe`,
  `plan_rows`, `prologue_screens`.
- By eye at 375px, as rkamy, rkben and rkcal on a game parked at row 3 with three
  prepared plans: sheet on Now and on After from a player who climbs, one who falls
  (including a double ↓) and one who doesn't move; same piece heights on both
  chips; row 13; the Shake-Up; the Prologue's closing (podium, Now and After);
  the Prologue before it (no podium, title still centred); the title bar on all
  three panes.

**Not run against this code:** a live two-browser check of an update landing
while a tab has After open (the guard is covered by unit tests only); two columns
and three columns were checked only by the e2e spec, not by eye.

## Behaviour changes to look at before merging

- A game parked mid-preparation gains the button on deploy; there's no migration.
- A tab still on the old code ignores the new field. New code treats a response
  without it as "no change", so an old server leaves Now only.
- The Now board holds an invisible warning's worth of empty space under it, so
  the sheet isn't shorter than After. The owner may prefer a different fix
  (a top-anchored sheet), which would touch every sheet.
- Name of the accessible label on arrows: "<player> climbs/falls <n> place(s) at
  the next rank update".

## Open questions for the owner

None.

## Noticed, not fixed

- A plan that falls through (`plan.resolved`, result `cancelled`) deletes its
  token but the client doesn't refetch the prep-grid pips (`refreshPlanTokens`
  isn't called there), so the pips stay until the next resync. The new board does
  refetch on it.
- `rankMarkFor` and the plan page's `projection` row stay as they were
  (`plan-prep-help-row`).
