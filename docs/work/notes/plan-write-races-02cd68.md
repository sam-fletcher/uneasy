# plan-write-races — hand-over note

Branch `claude/plan-write-races-02cd68`. Built from
`docs/work/next/decree-council-joins-can-lose-each-other.md` and
`docs/work/next/duel-bout-writes-not-atomic.md` (both deleted).

## What changed and why

**The problem.** Plan routes keep per-plan state in `plans.resolution_data` and, to change it,
read the whole blob, edit it and save the whole blob back, with nothing stopping two requests
doing that at once. The second save puts back the first one's old copy. For the decree that lost a
whole council seat after the joiner's asset was leveraged and their `decree` die minted; for the duel
it let a `bout-respond` put an old bout counter back between `bout-declare`'s two writes, so the next
declare failed with a 500 on `duel_bouts_plan_id_bout_number_key`.

**The shape** (`db/queries/plans.sql`, `LockPlanForUpdate`): every fixed route does its writes in one
transaction (`deps.InTx`) whose first statement is `SELECT * FROM plans WHERE id = $1 FOR NO KEY UPDATE`,
and decides from the row that returns, not from the copy `requirePlanAccess` read before. The locks never
touch `games`, and never use `FOR UPDATE` (it conflicts with the KEY SHARE every foreign-key insert takes).
A refusal is returned as an `*httpError`, which rolls the transaction back and is answered after it ends.
Every broadcast, log line and plan-scene join waits for the commit. The "already joined / declined / bout
in progress" guards are re-checked on the locked row.

- `join-council` (`pdJoinCouncilInTx`): leverage the asset, mint the die, add the member and the
  `CouncilLeverage` entry, one transaction. The `asset.leveraged` event used to go out mid-loop; it now goes
  after the commit. A refused or losing join pays nothing.
- `decline-council`: same shape.
- `bout-declare` (`pduelDeclareInTx`): the guards, the bout row and the counter save are one transaction.
  Two declares at once give one bout and one 409.
- `bout-respond` (`pduelRespondInTx`): resolve the bout, mark both stakes, swap initiative and either save
  the state or, on the last bout, create the final roll (`pduelCreateFinalRoll`, now taking the transaction's
  queries and announcing nothing) and move the duel to its roll phase, all in the transaction. The bout-result
  log, `roll.created` / `bouts_complete` events and `finalizeRoll` (`pduelResolveFinalRoll`) run after the
  commit, in the same order as before. The two `SetDuelStakeResolved` errors used to be discarded; inside a
  transaction a failed statement poisons it, so they are now returned.
- No migration. Games parked mid-council or mid-duel carry on unchanged: nothing about the stored shape moved.

**The audit** (every function that calls `saveResolutionData` / `saveFestivity`, found by script, then
read for who may call it):

| Route(s) | Verdict |
|---|---|
| Propose Decree `join-council`, `decline-council` | **Fixed** here |
| Propose Duel `bout-declare`, `bout-respond` | **Fixed** here |
| Propose Duel `elect-champion`, `select-stakes` | Racy (both duellists act together; two commits can leave the duel stuck in setup). **Filed:** `duel-setup-simultaneous-commits-lose-writes` |
| Clandestinely Liaise keep-secret / `share-choice` / redelay | Racy (two seats submit "simultaneously"). **Filed:** `liaise-simultaneous-submissions-share-one-blob` |
| Chronicle Histories `mar-choice` | Racy (every player chooses on a mar). **Filed:** `chronicle-mar-choice-all-players-lose-writes` |
| Host Festivity routes (`saveFestivity`) | Racy (phaseless, guests act independently). **Filed:** `festivity-routes-unlocked-read-modify-write` |
| Make Introductions `introductions-marginalia` | Racy: on a mar each outcome has its own `AuthorPlayerID`, so several authors write at once; each reads the blob before its `InTx` and saves it whole, so one author's `Done` or arrival can be lost and the peer stuck or created twice. **Filed:** `make-introductions-marginalia-authors-lose-writes` (corrected after review: first put under single-actor) |
| Propose Decree `start-debate`, `amend`, `skip-amend`, `set-addendum`, `enact-law`, `call-roll`, `OnResolve`; Seek Answers, Spread Rumors, Spread Propaganda, the rest of Make Introductions, Exchange Courtiers, Make Demands, Chronicle `cast-roll` / `make-step`, re-aim helpers, `MakeChoice`, `applyAutoChoiceOnRoll`, the `OnPrepare` / `OnResolve` writers | One legitimate actor at a time ("the game waits on one step at a time"), so two *players* cannot collide; the same player's double tap still can. Not changed. **Filed once:** `plan-state-routes-double-tap-unlocked` |
| `createPlanInTx`, the saves inside `introductionsArrivalHandler`, `scheduleDelayedArrival`, `spCreateArtifactHandler`, `clKeepSecretHandler`'s secret insert | Already in a transaction, but none takes the plan lock, so they are in the same bucket as the row above for a double tap |

The verdicts come from reading each route's guards and doc comment, not from reproducing each race; only the
four fixed routes were reproduced.

## How it was verified

- `make check-fast`: passes.
- `make test-integration`, whole suite, on a private database `uneasy_claude_plan_write_races_02cd68`
  (not `uneasy_test`): passes (`handler` 297s).
- e2e `propose_decree.spec.ts` and `propose_duel.spec.ts` against this worktree's own server (built with
  `make build`, port 8172, same private database): 21 passed.
- New tests, `handler/plan_write_races_integration_test.go` (goroutines released together, a fresh game per
  round, six rounds each): two joins at once (both seated, both assets on the list, each charged once); one
  player joining twice at once (one 200, one 409, one asset spent); a join and a decline from different
  players (both recorded, no one left pending); one player joining and declining at once; a respond fired
  between declare's writes (the plan row is held by the test so declare parks at its save, the respond is
  queued behind it, then released; the counter, the initiative and the next bout number are checked); two
  declares at once (one bout, one 409, never a 500). **All six fail on `main`'s route code** (lost seats in
  every round, two assets spent on one seat, `duplicate key value violates unique constraint
  "duel_bouts_plan_id_bout_number_key"` as a 500) **and pass on this branch.** The route files were swapped for
  `origin/main`'s for the first run and swapped back.
- The concurrent calls bypass the harness's board guard (`serveGuarded`): it snapshots the whole board
  around one request, so a request running beside another is blamed for the other's writes. The tests check
  what a refusal must not do (asset leveraged, die minted) directly instead.
- Not run: no screenshots (server-only change).

## Behaviour changes to look at before merging

- A request refused by the transaction answers with the same status and message as before, but a few checks
  now run in a different order: `bout-declare` and `bout-respond` read and validate the request body (400)
  before the state checks (409/403), where they used to do it after.
- Both routes also re-check `plan.Status == resolving` on the locked row (409 "plan is not in resolving
  status"); before, a plan that finished between the access check and the write was not noticed.
- A rolled-back request still sends `plan.updated` / row-state for the plan, because `AnnouncePlanChanges`
  announces whatever the status (a refetch is harmless). The leveraged-asset event, the log line and the
  scene-peer join are what moved behind the commit.

## Open questions for the owner

None.

## Noticed, not fixed

Filed as items: the five racy plans above, and the single-actor double-tap class
(`plan-state-routes-double-tap-unlocked`, with a suggested `withLockedPlan` helper and a static guard).
Beyond those:

- If `finalizeRoll` fails after a final-bout `bout-respond` has committed, the duel is left in its roll phase with an unresolved roll and a retry is refused (the bout is already resolved). This was true before this PR (the roll was created and resolved in separate statements then too); the commit now makes the roll's creation atomic with the bout, not its resolution.
- `serveGuarded`'s whole-board snapshot makes any concurrent-request test noisy; if more race tests follow,
  a per-request opt-out in the harness would be cleaner than a second `post`.
- The decree join leverages an asset after a read of it inside the transaction, but takes no lock on the
  player's assets (`LockAssetsByOwner` is what Make War's join uses). A leverage of the same asset through
  another route at the same instant is a separate race and was not touched.
