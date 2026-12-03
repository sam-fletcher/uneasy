# festivity-state-writers — hand-over note

Branch `claude/festivity-state-writers-10ebae`. Built from
`docs/work/next/festivity-state-writers-outside-the-routes.md` (deleted), the item
`notes/objective-hofstadter-e1f8af.md` left behind: the two writers of the festivity's state
that are not routes, and so were not under `hfRunLocked`.

## What changed and why

**`hfHandler.OnResolve`** (host's outcome at kickoff). It cannot open a transaction:
`startPlanResolution` builds its deps as `&db.Store{Q: q}`, no pool. It also runs after the
`plan.resolving` broadcast, and moving the save ahead of that would not close the window,
because the status flip is already committed before anything is announced (and
`startPlanResolution` is shared by every plan). So the fix is the one the brief suggested: it
writes only its own keys. (Not "it has no pool": with `Queries.InTx` below it could open a transaction when `q` is
pool-backed. The reasons that hold are that a load-modify-save is the bug, and that a kickoff path may already be
inside a transaction, where a nested call would be a savepoint, not a lock of its own.) New query `SetFestivityHostOutcome` (`db/queries/plans.sql`) is one
`UPDATE` that adds the host's key to `festivity.outcomes` and sets `festivity.availability` only if
no save has put it there yet; every other key, a guest's opt-out above all, is carried over from the
row as it stands *when the statement gets its row lock*. Two details that matter:

- `resolution_data` is `TEXT`, so the statement casts to jsonb and back, and reads the column
  through a correlated subquery on the target row itself. A `FROM (SELECT … FROM plans)` join
  would read a second copy of the row from the statement's snapshot, not the version a concurrent
  route just committed (READ COMMITTED only re-checks the target row), which would have put the
  bug back in SQL.
- Missing or empty text, `{}`, `"festivity": null` and `"outcomes": null` are each read as empty
  (a test per shape). jsonb re-orders keys; nothing reads the order.

The availability answers are still computed in Go before the statement (two reads), so in a
millisecond window a route's fresher answers could be replaced by answers read just before them —
which is why the statement keeps an answers block that is already there.

**`hfFestivityAfterDuel`** (clears the pending duel when the nested Propose Duel resolves). Locked
the way the routes are: `LockPlanForUpdate` first (`FOR NO KEY UPDATE`, never `games`), the festivity
re-decided on the locked row (still resolving? still naming this duel? a route may have cleared it, in
which case it saved fresh answers and this does nothing), every read and write through the
transaction's `q`, and the broadcasts after the commit. Nothing is broadcast inside the
transaction, so `hub.Held` is not needed.

*Where the duel's resolution can open that transaction.* It cannot be opened from `deps`: the
resolution is reached from the roll (`finalizeRoll` → `applyAutoChoiceOnRoll` →
`maybeAutoComplete`), from `MakeChoice`, from `autoCompleteIfDone`, and from the fall-through
(`finale.go`), and the tail they share, `resolvePlan` → `announcePlanResolved`, takes only a
`*dbgen.Queries`. Threading a `Store` through those would touch roughly thirty signatures in files
other sessions are editing. So I added **`Queries.InTx`** (`db/gen/intx.go`, hand-written and not
sqlc output; `sqlc generate` leaves it alone): it begins a transaction on whatever the `Queries` is
connected to. A pool gives a real transaction; a `Queries` already inside one (`WithTx`) gives a
savepoint, so a future caller already in a transaction joins it instead of opening a second
connection that waits on its own locks. The festivity hand-off is the only user.

## How verified

- `make check-fast`: passes.
- `make test-integration`, whole suite, on private database
  `uneasy_claude_festivity_state_writers_10ebae`: passes (`handler` 431s).
- New tests, `handler/plan_host_festivity_writers_integration_test.go` (13 tests). Each window test
  holds the plan row in a transaction of the test's own, parks a guest's opt-out behind it, then fires
  the writer, so the opt-out commits first and the writer runs on a copy read before it. Run on a clean
  checkout of `main`'s tip (the file copied in; it uses only symbols `main` has):
  - `OnResolve_GuestOptOutInTheWindowStands` — **fails on `main`** (the opt-out and the make it earned are gone), passes here.
  - `DuelResolution_GuestOptOutInTheWindowStands` — **fails on `main`** (opt-out gone), passes here.
  - `DuelResolution_AnswersComputedAfterTheLock` — **fails on `main`** (answers computed before the lock), passes here.
  - `OnResolve_ReadsEveryStoredShape`, the "another save already wrote it" case — fails on `main` (it kept nothing); the other six shapes pass on both (they are the deploy guard for the SQL).
  - Kept as guards, pass on both: the opposite order for each writer, `PausedOnDuelAtDeploy_FinishesNormally`,
    `MidEventAtDeploy_FinishesNormally` (stored state without the availability key, which is what an
    older festivity has; a guest acts, the host ends the event, the plan resolves),
    `OnResolve_FailedWriteLeavesNothing`, `DuelResolution_FailedHandOffLeavesNothing` (a trigger fails
    every update of a festivity plan row: the duel still resolves, the festivity's stored state is
    byte-identical, a refused request after it leaves no state and no log line, and with the trigger gone the
    festivity carries on and ends).
- e2e `host_festivity.spec.ts` and `propose_duel.spec.ts` (24 tests) against this worktree's own server
  (`make build`, port 8187, its own database): 24 passed. Server stopped, databases dropped.
- Server-only change: no screenshots.
- **Not run:** the duel's resolution through the HTTP routes with a festivity request in flight (the
  test resolves the duel through `resolvePlan`, the tail every route shares, as the existing availability
  test does); two real browsers at once.

## Behaviour changes to look at before merging

- `OnResolve` no longer rewrites the whole blob: the stored text now comes back from jsonb, so its
  key order and spacing differ for a festivity that has just started. Nothing reads the order.
- `hfFestivityAfterDuel` now waits for the festivity's row lock inside the duel's resolution request. A
  festivity route holds it for milliseconds, so the wait is short; but a duel's resolution can now be
  held up by (and never races) a festivity route.
- Deploy: nothing about the stored shape moved and there is no migration. A festivity mid-event or
  paused on a nested duel when the new code starts needs nothing done: tested above.

## Open questions for the owner

- `questions/festivity-end-event-vs-war-join-lock-order.md`: can `end-event` and Make War's join deadlock on one
  player's assets? I judge not (see below), but the order of `end-event`'s asset updates was not checked.

## Noticed, not fixed

- **Lock order, `end-event` against Make War's join (recorded, not changed).** I don't think it can
  deadlock in a reachable flow, and I filed nothing. For a cycle you need all of: (a) the join gets past
  its window check, while (b) a festivity transaction that holds the plan row is mid-`end-event`, and (c)
  the two take the same player's assets in opposite order (the join locks them `ORDER BY id`; the
  festivity's updates are in an order nothing sorts, and I did not check it). (a) and (b)
  cannot both hold: the join checks `mwJoinWindowOpen` *before* `LockAssetsByOwner` and refuses unless the
  row state is the cost of battle, which outranks a resolving plan in `ComputeRowState`, so a festivity
  that is resolving with no cost owed refuses the join before it locks anything. A cost owed
  mid-festivity (not reachable in the normal flow, where costs are paid before a plan starts) is the only
  way in. The join also takes the war row, which no festivity route touches. If the cycle ever did form,
  Postgres fails one side with a 500 rather than hanging, as the earlier note said. Not reproduced; I did
  not try to force it, since the gate is the argument.
- **Writers in the duel's own resolution path are still unlocked** (I left them, as briefed): `MakeChoice`
  on a duel (apply the choice, then `saveResolutionData`), `applyAutoChoiceOnRoll` (same, on the roll's
  tail), and the final-roll resolution run load-modify-save on the duel's own `resolution_data` with no plan
  lock. The setup and bout routes are locked (`pduel…InTx`); these three are not. A double-tapped
  "take the stakes" is the case to look at. Not reproduced. Already tracked in
  [`next/plan-state-routes-double-tap-unlocked.md`](../next/plan-state-routes-double-tap-unlocked.md).
- `make sqlc` also re-wrapped the comment on `LockPlanForUpdate` in `db/gen/plans.sql.go`: generated
  output only, from the sqlc version, no source change.
