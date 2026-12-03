# stale-row-advance — hand-over note

Branch `claude/stale-row-advance-a679d2`. Built from
`docs/work/next/row-advance-from-a-stale-row.md` (deleted).

## What changed and why

`finishFocusPass` checks for pending plans on `game.CurrentRow` as read *before* the pass's
transaction, then advanced with `AdvanceRow`, which adds one to whatever row the database holds
*now*. A row that moved in the gap was advanced a second time, past a row whose plans never
resolved. Only the dev route could move it today, so this makes the advance safe by construction.

- New query `AdvanceRowFrom` (`UPDATE games SET current_row = current_row + 1 WHERE id = $1 AND
  current_row = $2 RETURNING current_row`), beside `AdvanceRow`. No lock on `games`.
- `advanceRowFromRead` (`handler/turn.go`) runs it; no row returned (`pgx.ErrNoRows`) means someone
  else advanced, so it returns `advanced=false` and does nothing: no ranking update, no event, no
  "Row N begins" post. The two pass tails (`finishFocusPass`, `PassFocus`) then send one
  `broadcastRowState` through the manager they were given: the loser has already sent `focus.changed`,
  and if the winner's row-state broadcast went out before the loser's marker move committed, clients
  would hold a state naming the old holder. A recompute changes no state. The shared tail of the old function (Shake-Up hand-off, ranking
  update, `row.advanced`, the post, the row-state broadcast) moved into `finishRowAdvance`, used by
  both entry points, so the two cannot drift.
- `advanceRowInner` stays as the **unconditional** advance and its comment now says so.

Decision per caller (`git grep -n 'advanceRowInner\|AdvanceRow('`):

| Caller | Decision |
|---|---|
| `finishFocusPass` tail (`turn.go`, reached from `autoPassFocus` and the step-5 routes) | conditional on the row its checks read; lost → recompute and broadcast the row state, nothing else (no log post, no focus change, no battle-cost broadcast) |
| `PassFocus` (`turn.go`) | conditional; lost → same row-state recompute, then 200 with the pass's focus fields only, no `row_number` |
| ending-vote resolution (`ending_vote.go`) | conditional: the vote's deferred advance must not repeat one someone else made; lost → no battle-costs broadcast. **Player-reachable:** two final votes cast together could both resolve and advance 7 → 9 |
| `finaleTerminalAdvance` (`finale.go`) | conditional; still returns true when it lost, so `broadcastRowState` recomputes its state instead of broadcasting the finished-row state it read over the winner's |
| dev `advance-row` "really" loop (`dev.go`) | unconditional: a deliberate push, and it re-reads the game each pass |
| `plan_make_war_integration_test.go` | unconditional: a test calling it with a freshly loaded game |

None of the conditional callers is inside `deps.InTx`: the advance runs after the pass has
committed, on `s.Q`, so the held-manager rule from #259 is not in play.

## How it was verified

- Three new integration tests. In `handler/row_advance_stale_integration_test.go`: a row moved
  between the pass's commit and its tail ends advanced exactly once, with no `row.advanced` post or
  event and one row-state event; six tails finishing together on one row advance it once and post
  "Row N begins" once. In `ending_vote_integration_test.go`: two final ending votes cast together,
  25 fresh games, advance the row once (7 → 8). Each fails with the conditional advance put back on
  `AdvanceRow` (the vote test ends on row 9 in round 0), and the row-state assertion fails without the
  miss broadcast.
- `make check-fast` and `make test-integration` on a private database, results in the PR.
- Not run: e2e and the browser. No client code changed.

## Behaviour changes to look at before merging

The ending-vote race is player-reachable and is fixed here: two final votes cast together used to
advance the row twice (7 → 9), skipping row 8. The pass-tail race is reachable only through the dev
route. A pass whose row has moved under it now sends a row-state recompute and nothing else where it
used to advance again.

## Open questions for the owner

None.

## Noticed, not fixed

Each is a file in `docs/work/next/` (`finale-row-complete-posted-twice.md`,
`ending-vote-mode-set-posted-twice.md`, `ws-test-watcher-connect-race.md`).

- A test watcher can miss its first WebSocket marker: the dial returns before the hub registers the
  client. `TestTearOldMainCharacterMarginalia_TornElsewhereStillDestroysOnce` failed once this way in
  a full run and passed three times alone. `settleWatcher` (my test file) works around it for my test until PR #269 fixes `connectTableWS`;
  `docs/work/next/ws-test-watcher-connect-race.md` removes the workaround after #269 merges.
- Two racing final ending votes can still post `endgame.mode_set` twice (and send its event twice):
  each resolution sets the mode, closes the vote and posts. Only the row advance is now once.
- `finaleTerminalAdvance` posts `finale.row_complete` *before* its advance (deliberately, so it
  reads before the Shake-Up boundary and can anchor to row 13). Two concurrent runs both post it;
  with this change only one advances, but the line can still appear twice. Fixing it needs a hook
  run after the conditional update and before the Shake-Up hand-off.
