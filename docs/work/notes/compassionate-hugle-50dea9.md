# compassionate-hugle-50dea9 — hand-over note

Branch `claude/compassionate-hugle-50dea9`. Built from
`docs/work/next/finale-row-complete-posted-twice.md` (deleted).

## What changed and why

Under an Explosive Finale, `finaleTerminalAdvance` posted `finale.row_complete` and *then* advanced
the row. Two concurrent runs on a finished row 13 both passed the checks and both posted; since #268
only one advanced, but the line could appear twice.

- `advanceRowFromReadThen` (`handler/turn.go`) is `advanceRowFromRead` plus an `afterClaim func()`
  hook. It runs only when the conditional `AdvanceRowFrom` update landed, before the Shake-Up
  hand-off and the "Row N begins" post. `advanceRowFromRead` is now a one-line wrapper passing nil,
  so its signature and every caller of it are unchanged (including `ending_vote.go`, untouched).
- The finale's post moved into that hook (`handler/finale.go`). A run that loses the race posts
  nothing. The post still reads before the Shake-Up's boundary posts, and still anchors to row 13:
  the closure uses the `game` read before the claim, so `logRow(game)` is 13 although the database
  already holds 14.
- Why a wrapper, not a changed signature: a Go function has no optional argument, and the ending
  vote's call site is in a file another session may be editing.

- **Second bug, found by CI on the first version of this PR, and also on `main`:** a run that read
  the game in the gap after the winner's claim (row 14, phase still `main_event` until
  `BeginShakeUp` flips it) passed every check, and its conditional advance 14 → 15 landed. The row
  ended at **15**, with a second `finale.row_complete` post anchored to nothing. `finaleTerminalAdvance`
  now returns early unless the game is on row 13 of a finale game, in the main event
  (`finaleRowNoScenes` and `Phase`); it returns true, as for any lost race, so the caller recomputes.
  The first test version asserted the post count before the final row, so the 15 was hidden behind it;
  the row and phase are asserted first now.

Callers of the shared advance, and what they get:

| Caller | Hook |
|---|---|
| `finaleTerminalAdvance` (`finale.go`) | **posts `finale.row_complete`** (new) |
| `finishFocusPass` tail, `PassFocus` (`turn.go`) | none, via `advanceRowFromRead`; unchanged |
| ending-vote resolution (`ending_vote.go`) | none, via `advanceRowFromRead`; unchanged |
| `advanceRowInner` callers (dev advance-row, a Make War test) | not touched; unconditional |

One new window: the row is now 14 for the moment between the claim and the post (and the Shake-Up
hand-off). The same gap already existed between the update and "Row N begins" for every row, and the
hand-off follows immediately in the same call.

## How it was verified

- New integration test `TestFinaleTerminalAdvance_ConcurrentRunsPostTheRowCompleteLineOnce`
  (`finale_integration_test.go`): 40 rounds, a fresh game each, 6 `finaleTerminalAdvance` runs at
  once. Per round: row 14 and phase `shake_up`, one `finale.row_complete` post anchored to row 13, one `shake_up.began`, the line
  with a lower id than the Shake-Up's posts, phase `shake_up`, row 14. With the post put back before
  the advance it fails in round 0 with 4 posts; without the row-13 guard it fails in round 0 with
  the row at 15. With both, 5 runs of the test (200 rounds) pass.
- Existing `TestFinaleRow13_*` pass. `make check-fast` and `make test-integration` on a private
  database (results in the PR).
- Not run: e2e and the browser; no client code, payload or copy changed.

## Behaviour changes to look at before merging

None visible. The line is posted exactly once where it could be posted twice.

## Open questions for the owner

None.

## Noticed, not fixed

Nothing.
