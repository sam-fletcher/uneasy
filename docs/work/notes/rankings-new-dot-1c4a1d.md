# Rankings: a blue dot on the podium when the ranks update

Builds `next/rankings-new-dot.md` (deleted here).

## What changed and why

The podium in the title bar carries the blue "new since you looked" dot after each rank update.
It is stored per player on the server, like the Laws and Rumors markers, so the dot agrees across
a player's devices.

- **The marker** is the last rank update the player has seen, named by the row it falls after:
  `NULL` none, `0` the Prologue's, then `4`, `8`, `12`. Migration 064 adds it as a nullable
  `SMALLINT` (`rankings_seen_update`) on `player_laws_rumors_seen`, beside the two list markers
  (same table, same "nothing selects it except the viewer's own row" rule as 058).
- **The game's latest update is derived, never stored**, in one Go function,
  `latestRankingUpdate` (`handler/ranking_latest.go`), and mirrored in one TS function of the same
  name in `lib/rankingsSheet.ts`. The update after row L runs when the row advance crosses L
  (`isEngrailedLine` in `turn.go`), so it has run once `current_row > L`: row 4 is still the
  Prologue's board, row 5 the first update's, row 13 the third's; none in the lobby and Prologue,
  `0` once the main event has begun, `12` for the Shake-Up and the end (bumps never count). The
  Go and TS tables are tested on the same cases, and a Go test pins the derivation to the advance
  itself (`TestLatestRankingUpdate_AgreesWithTheAdvanceThatRunsTheUpdate`).
- **`PUT /api/tables/{id}/seen/rankings`** `{"seen_update": N}` returns `{"seen_update": stored}`.
  Monotonic (`GREATEST`) and clamped to the game's latest (`LEAST`); null while no update has landed.
  `GET /tables/{id}/seen` gains `"rankings"`, and `/state` carries it in `laws_rumors_seen.rankings`
  (it rides the existing `GetLawsRumorsSeen` read, so `/state` costs no extra query).
- **The client**: `rankingsDot(latest, seen)` lights the dot when an update has landed and the marker
  is `null` or lower. `RankingsSheet` reports each update it has had on screen (as it opens, on either
  chip, and again if the latest changes while it is open, so an update landing under an open sheet
  never lights the dot; it re-runs when the dot itself lights, too, because on a table painted from its
  snapshot the podium shows before `/state` has loaded the marker, so a sheet opened in that gap must
  report the update the moment the marker arrives). The page clears the dot at once, sends the PUT best effort, and folds `/state`
  and the foreground re-read in forward only (`advanceRankingsMarker`). A server that sends no
  `rankings` field leaves the marker "unknown", which shows no dot and makes no PUT.
- **The dot** is the blue `CornerMark` (what `NewDot corner` draws) on the podium glyph's own corner (not the 44px tap box's: the
  first try, on the button's corner, floated 20px off the glyph). It is hidden from a screen
  reader (no label); the button's name carries the words: `Rankings, new update`. Its ring follows the
  button's hover background.
- **Existing specs**: `seen_across_devices.spec.ts`'s "no dot lit" test now also opens the Rankings
  sheet before it asserts a return makes no request, because a seeded seat has seen no update, so the
  podium's dot is a dot a read could clear. `rankings_sheet.spec.ts` finds the podium by `/^Rankings/`
  for the same reason.

- **The podium first appears when the main event begins** (owner ruling, a later commit): never in the
  lobby or any Prologue step, the closing included, because the closing's Play area already shows the
  board and the podium then needs no knowledge of the Prologue. `podiumShown` is now a check of the phase
  alone; `updateAhead` (server) drops its Prologue-closing case, so the projected board is only ever sent
  in the main event while an update is ahead (`/state` and `/rankings` send `null` through the whole
  Prologue); the refetch on `prologue.ranking_step_changed` → `closing` that #201 added is gone, and its
  test now asserts the opposite (no fetch for any Prologue step). The dot needs no logic change: at row 1
  the latest update is 0 and a new player's marker is `NULL`, so it lights for everyone on row 1, which
  the owner welcomed as drawing attention to a new permanent button.

## How it was verified

Against this worktree's code, on private databases (`uneasy_claude_rankings_new_dot_1c4a1d`, and a
second `_srv` one for the server so the integration suite's TRUNCATE could not hit it):

- `make check-fast`: passed.
- `make test-integration`: see the PR body for the final run. New tests: `rankings_seen_integration_test.go`
  (monotonic and clamp, two devices in either order, per-player isolation, nothing stored before the main
  event, the route reading every boundary row, and the migration's backfill: it executes the migration's
  own statement against nine phase/row cases and checks each against `latestRankingUpdate`, for a seat with
  a marker row and one without), `ranking_latest_test.go`, and the `GET /seen` key-count assertion now
  expects four keys.
- e2e, the late marker: `rankings_sheet.spec.ts` "a marker that loads after the sheet is open never leaves
  the dot lit when it closes" (returns to a table by clicking so it paints from its snapshot, holds `/state`
  for 1.5s, opens the sheet in the gap). It fails with the effect's `newDot` condition removed.
- Unit: `rankingsSheet.test.ts` (`latestRankingUpdate`, `rankingsDot`), `seenMarkers.test.ts`,
  `components/rankingsSheet.test.ts` (the lit button's name and dot).
- Bite checks: flipping `>` to `>=` in both derivations fails the Go and Vitest boundary tests.
- e2e against a private server on :8167: `rankings_sheet.spec.ts` (12 tests: the 5 existing plus 7 new: dot
  lights for every seat when the row 4 → 5 advance lands, opening clears it for that player only and holds
  across a reload; a second device of the same player loses it after a visibility change while nothing is
  pushed; an update landing under an open sheet never lights it; a marker that loads after the sheet is
  open; the Shake-Up; row 1 lights the dot for every seat; the Prologue's closing has no podium),
  `seen_across_devices.spec.ts` (all 8) and `prologue_screens.spec.ts`.
- 375px screenshots (each opened and looked at): the dot lit for alice and for bob after the row-5 advance,
  alice after opening (dark) with bob still lit, bob's second device before and after coming back, row 1
  with the podium lit, and the Prologue's closing with no podium.
- Bite checks (podium from the main event): re-allowing the Prologue in `updateAhead` fails
  `TestProjectedBoardFor_WhenAnUpdateIsAhead` and `TestUpdateAhead_NotFromRow13`.

Not run against my code: the rest of the e2e suite (only the specs above, which cover what I touched),
and no run against a copy of production data (the backfill is exercised on fixtures only).

## Behaviour changes to look at before merging

- **Down migration:** only safe paired with the old code. The new code selects the column in
  `GetLawsRumorsSeen`, so new code against a database with 064 reverted breaks that read, and with it
  the Laws and Rumors dots and `/state`'s markers.
- **Merge danger (deploy):** the migration backfills every player already in a main-event, Shake-Up or
  ended game to their game's current latest update, so no running game lights the dot on deploy. Lobby
  and Prologue players are left `NULL`; new players start `NULL`. A tab on old code never calls the new
  route and ignores the new field; a new client on a server that doesn't send the field shows no dot. The
  migration only adds a nullable column, so it is a two-way door (the down migration drops the column and
  only relights the dot once).
- **Row 1 lights the dot for everyone** (the Prologue's update is the first, and the podium first appears
  then; ruled, and welcomed). So does a dev-seeded main-event table: seeded players have seen nothing.
- **Failure is quiet**: the PUT is best effort and the dot clears locally first. A failed PUT leaves the
  server's marker behind (the dot returns on reload, and stays on the player's other devices), the same
  trade as Laws and Rumors.

## Open questions for the owner

None.

## Noticed, not fixed

- `gofmt -l handler` lists `plan_make_war_integration_test.go`, `push_notifications_integration_test.go`
  and `wait_state_integration_test.go` as unformatted on `main`. Not mine.
