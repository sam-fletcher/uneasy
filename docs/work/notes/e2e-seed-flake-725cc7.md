# e2e-seed-flake — hand-over note

Branch `claude/e2e-seed-flake-725cc7`. Built from
`docs/work/next/e2e-parallel-seed-and-preroll-flake.md` (deleted).

## What changed and why

**1. The dev seed raced itself (`gametest/seed.go`, `handler/dev.go`, `db/queries/accounts.sql`).**
`findOrCreateAccount` looked an account up, and on any miss tried a plain `INSERT`.
Two workers seeding the same cast both missed, and the second insert died on
`accounts_username_lower`. It is now `gametest.FindOrCreateAccount`: one
`INSERT … ON CONFLICT (LOWER(username)) DO NOTHING` (new query `EnsureAccount`), then
a read-back with `GetAccountByUsername`. A losing insert waits for the winner's commit
and does nothing, so the read-back always finds the row. `DevLogin` was the only other
dev get-or-create (grep of `dev.go`); it had the same lookup-then-insert and now calls the
same function. `handler/dev_seed_parallel_integration_test.go` runs 8 goroutines at the
same four names (five rounds, fresh names each round) and 8 concurrent dev logins of one
new name, mixed case.

**2. The pre-roll "The rumor" field timeout was the spec, not the app.**
`spread_rumors_open_blank.spec.ts` prepared the plan in the UI, then *polled the plans
list* until the plan existed, then called `/api/dev/advance-row`. But `PreparePlan`
commits the plan and the focus pass in one transaction and then finishes the pass
(`finishFocusPass`) from the game row it read before. In that tail, with nothing pending
on row 1, it calls `advanceRowInner`, which adds one to whatever row the database holds
by then. If the dev advance-row jumped the row to the plan's (row 5) inside that gap, the
tail moved it on to row 6, past the plan. The failing trace shows exactly that: plan on
row 5, game on row 6, focus on bob ("Waiting on bob · Set the scene"), no pre-roll ever
rendered. The fix is in the spec: wait for the prepare-plan response (registered before
the click), which arrives after the tail, and take the plan from its body. The old poll
is gone.

**3. The `propose_duel` "a new bout starts from Higher" flake is a cousin, fixed the same way.**
It is not the same mechanism, but it is the same mistake in the spec: an un-awaited UI
request followed by an API call that depends on it. Alice's UI Declare is not awaited, then
bob answers by API. `bout-declare` creates the bout row and *later* saves the duel's bout
counter into the plan's JSON blob; `bout-respond` loads the blob at its start and writes the
whole thing back. An answer that loads the blob between those two writes puts the old
counter (0) back, and bob's own declare then computes bout 1 and fails on
`duel_bouts_plan_id_bout_number_key` (500). The spec now waits for the declare response.

## How it was verified

All against this branch's own server on a private database (`uneasy_claude_e2e_seed_flake_725cc7`,
port 8147), never `uneasy_test` or the containers.

- Integration test fails on the old lookup-then-insert (`duplicate key … accounts_username_lower`
  from both the seed and the dev login, 7 of 8 logins returned 500) and passes on the fix, 3 runs in a row.
- Seed race in Playwright, before the fix: `--workers=6` of 12 repeats was not re-run on `main`
  (the item reports 9 of 12 failing). After the fix 12 of 12 passed at 6 workers, and 60 of 60 at 8.
- Pre-roll field (the spec as it was on `main`, seed fixed): 1 of 48 failed at 12 workers; 0 of 60 at 8
  workers; 0 of 96 at 12 workers with 6 busy-loop processes on the CPU. The window is narrow in a browser
  (the click to the poll takes a moment), so the Playwright counts alone do not discriminate. An API probe
  that does what the old spec did (poll for the plan, call advance-row at once, then check the row) put the
  game a row past its plan in **37 of 60** games; waiting for the prepare response first: **0 of 60**.
  The fixed spec: 96 of 96 passed under the same load.
- `propose_duel` "a new bout starts from Higher", 12 workers with 6 busy loops: **22 of 60 failed
  before, 0 of 60 after.**
- `make check-fast` passed (after one retry: another session's golangci-lint was running, which
  the linter refuses to run beside). `make test-integration`, the full suite on the private
  database, passed.

Not run: the other `advance-row` specs (list below), and anything on Linux/CI (CI runs no e2e).

## Behaviour changes to look at before merging

None for players. `gametest.FindOrCreateAccount` is exported (it was lowercase) so `DevLogin` can share it.

## Open questions for the owner

None.

## Noticed, not fixed

- **`finishFocusPass` reads a stale row.** It checks pending plans on `game.CurrentRow` as it was read
  before the transaction, then `advanceRowInner` adds one to the row *now* in the database. Only the dev
  advance-row can move the row in that gap in practice (a real second actor needs the focus broadcast the
  tail itself sends), so I left it. A fix would pass the expected row to `AdvanceRow` as a condition.
- **`bout-declare` is not atomic.** Create-bout and save-counter are two writes, and `bout-respond` rewrites
  the whole `resolution_data` blob from an earlier read. A responder only learns of the bout from the
  broadcast after the save, so players cannot hit it; only an API call fired early can.
- **Other specs share the shape** (UI action not awaited, then `advance-row` or an API step that needs its
  result): any spec that clicks Prepare and then reads or advances. I did not audit them. A greppable cue:
  `click()` on a prepare/declare button followed within a few lines by `request.post('/api/dev/advance-row'`.
