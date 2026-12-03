# xenodochial-wing-d616e3 — hand-over note

Branch `claude/xenodochial-wing-d616e3`. Built from four items filed by #233
(`duel-setup-simultaneous-commits-lose-writes`, `chronicle-mar-choice-all-players-lose-writes`,
`make-introductions-marginalia-authors-lose-writes`, `liaise-simultaneous-submissions-share-one-blob`),
all deleted. One commit per plan, so each can be reviewed alone.

## What changed and why

The same bug as #233 in four more plans: a route reads `plans.resolution_data`, changes it and saves the
whole blob back with nothing stopping a second request doing the same, so the second save puts back the
first one's old copy. All four now use #233's shape: `LockPlanForUpdate` (`FOR NO KEY UPDATE` on `plans`, never
`games`, never `FOR UPDATE`) as the first statement of one `deps.InTx` transaction; every guard, count and
write goes through the transaction's `q`; broadcasts, log lines and finishing steps run after the commit.
A refusal is an `*httpError`, which rolls the whole transaction back.

**Propose Duel setup** (`plan_propose_duel_setup.go`): `elect-champion` and `select-stakes`. Reproduced on
`main`: the second election erased the first (every round); two stake commits each counted before the other's
rows were visible, so both advanced the duel and narrated the reveal twice; one seat's double commit staked
twice. The stake count is now taken under the lock, so the second commit is the one that advances.

**Chronicle Histories** (`plan_chronicle_histories.go`): `mar-choice`. Reproduced: two players choosing at once
left both tears applied but one choice and one step recorded, so the gate waited on a player who had chosen.
`chApplyMarEffect` takes the transaction's queries and returns a `marEffect` instead of announcing and logging
as it goes; `make-step` (single actor, no transaction) announces at once. `breakAsset` is split into
`breakAssetWrites` (rows) and `announceBreak` (events and the destruction post); `breakAsset` calls both, so its
other callers are unchanged. The mar route runs the writes in the transaction and `announceBreak` after it.

**Make Introductions** (`plan_make_introductions.go`): `introductions-marginalia` and, after review,
`introductions-mar`. Reproduced: two authors at once created both peers but kept one `Done` flag and one arrival,
so the plan stayed "resolving" with nothing owed; one author's double submit created the peer twice; and the
preparer's `introductions-mar` for peer 2 (a second writer of the same blob) dropped peer 1's author's `Done` and
arrival. Both routes take the same lock and read the outcome, `Done`, author and draft from the locked row.
`introductions-mar`'s outcomes write through the transaction's queries (`scheduleDelayedArrival` and
`applyMIBrokenJourney` no longer open their own transaction; nesting one while the plan row is held could
self-deadlock) and queue their events and log lines on the shared `afterCommit` list (`plan_after_commit.go`).

**Clandestinely Liaise** (`plan_clandestinely_liaise_*.go`, `reveals.go`): `keep-secret`, `share-choice`,
redelay. Reproduced on all three: a lost `KeptSecrets` entry; the reveal and both effects applied twice (two dice
each) or the advance missed; two follow-up meetings or none.
- `keep-secret`: the secret insert joins the transaction.
- `advance-liaise` takes the same lock (after review): an advance overlapping the second share-choice could open
  a second redelay reveal from an old copy.
- `share-choice`: the second pick applies both choices and opens the redelay reveal in one commit. A gift another
  plan destroyed meanwhile is a logged no-op (as break and update already were); with the reveal one transaction,
  the refusal would roll it back on every retry and strand the liaison. The appliers
  write rows only and queue their events and log lines on a `clAfterCommit` list the route runs after the commit.
  New `takeAssetWrites` / `announceTake` are the halves of `takeAssetEffect` (which calls both).
- **Redelay: the table's own panel submits through the generic `POST /api/reveals/:id/submit`, not the plan's
  `redelay-reveal` route.** Fixing only the plan route would have fixed nothing the players use, so both now share
  `clSubmitRedelay`. The second face in completes the reveal, schedules the follow-up, marks the liaison done and
  resolves the plan in one commit. `clApplyRedelayOutcome` and `applyLiaiseRedelayResult` are gone.

No migration. Games parked mid-step carry on unchanged: nothing about the stored shape moved.

## How it was verified

All against this worktree's code.
- `make check-fast`: passes.
- `make test-integration`, whole suite, on private database `uneasy_claude_xenodochial_wing_d616e3` (not
  `uneasy_test`): passes (`handler` 334s), re-run on the final code after review.
- e2e against this worktree's own server (`make build`, port 8181, a second private database
  `uneasy_claude_xenodochial_wing_d616e3_e2e`): `chronicle_histories.spec.ts`, `clandestinely_liaise.spec.ts`,
  `clandestinely_liaise_secret_text.spec.ts`, `make_introductions.spec.ts`, `propose_duel.spec.ts`: 51 passed.
- New tests (goroutines released together via #233's `fireTogether`/`postConcurrently`, a fresh game per round,
  six rounds each): `plan_propose_duel_setup_races_integration_test.go` (both elections; both stake commits;
  one seat committing twice), `plan_chronicle_mar_races_integration_test.go` (two choices; one player twice),
  `plan_make_introductions_races_integration_test.go` (two authors; one author twice; the preparer's mar against an
  author's marginalia, for a plain outcome and for a broken journey that creates a peer),
  `plan_clandestinely_liaise_races_integration_test.go` (both keep-secrets; one seat twice; both share-choices with
  leverage effects; one seat sharing twice; both redelay faces via the reveal route and via the plan route), plus rollback tests that
  make one database statement fail partway (a trigger, removed afterwards) after earlier writes in the same
  request: keep-secret's plan save failing rolls back the secret; a failing second share-choice effect rolls back the
  first pick's leverage and banked die, the pick's row, the phase and the redelay reveal; a failing follow-up insert
  rolls back the last redelay face, the reveal's completion, the phase and the plan's result, and the seat can
  resubmit to finish once; refused keep-secret and share-choice requests leave no row, log line or seat write; a
  destroyed gift is a no-op.
  Each race test fails on `main`'s route code and passes here. Three tests pass on both and are guards, not proofs
  of a fix: `TestLiaise_SameSeatSharesTwiceAtOnce_NothingRevealed` (never racy), and the refused-keep-secret /
  refused-share-choice / keep-secret-failing tests (those refusals and that save were already clean on `main`). The
  mid-way failure tests for share-choice and redelay, and the destroyed-gift test, fail on `main`. The introductions-
  mar race test fails against the branch's earlier commit, before `introductions-mar` was locked. To show it, the
  route files were swapped for `origin/main`'s, the tests run, and the files swapped back.
- No screenshots: server-only change.
- Not run: nothing else; the e2e specs for these plans do not fire two requests at once, so they prove the single-
  request flows still work, the integration tests prove the race.

## Behaviour changes to look at before merging

- **Check order.** The body is read and validated (400) before the state guards (409/403) in the routes that now
  decide inside the transaction, as in #233. A request that is both malformed and out of turn now answers 400.
- **Redelay finishes in one commit.** The follow-up meeting is created in the same transaction as the liaison's
  last phase and result. `clScheduleNewMeeting` used to swallow its failures and the log said "arranged to meet
  again" regardless; inside a transaction a failed statement aborts the rest, so it now returns them and a failed
  scheduling fails the second face's submission (500, nothing committed, the seat may resubmit). Before, the
  liaison would finish with no follow-up and a line claiming one.
- A gift destroyed by another plan between the pick and the reveal is now a logged no-op (a Minor line, "could not
  take ... already destroyed") instead of a failure.
- A seat with no seat-holder rights on the generic reveal route is refused with the plan route's 403 wording
  ("only the partner, and whoever holds the preparer's slot, may submit redelay-reveal") rather than "you are not a
  participant in this reveal".
- Events and log lines moved behind the commit: each Things We Share effect's events and log line, the keep-secret
  announcement, the redelay's reveal-complete / plan-prepared / phase / resolved announcements, the mar break's
  announcements. Their order within a request is unchanged.

## Open questions for the owner

Both filed in `docs/work/questions/`:
- `redelay-follow-up-failure-fails-the-finish`: a failed follow-up now fails the last redelay face (nothing
  committed, resubmit) instead of finishing the liaison with no meeting and a log line claiming one.
- `refusal-order-body-before-state`: 400 for a malformed body now comes before the 409/403 state guards.

## Noticed, not fixed

- **If a post-commit step fails** (the log post, a broadcast, or `autoCompleteIfDone` in
  `introductions-marginalia`): the writes stand and the request answers 500. For introductions-marginalia that
  leaves the peer and its `Done` flag in place, the plan "resolving" with nothing owed, and a retry refused as "already
  written"; the preparer's Complete finishes it. Log posts and broadcasts fail only by being dropped (they log
  and carry on).
- `materializeDraftPeer` (shared with Host Festivity, not touched) still broadcasts `asset.created` and writes its
  generic "created" post as it runs, ahead of the commit; the post rides the transaction, the broadcast does not. A
  losing request is refused by the guards before it gets there, so the race cannot produce a ghost event; only a
  failing save after the materialise could. Part of the existing `broadcast-after-commit` item.
- `breakAssetWrites` and `takeAssetWrites` ignore the errors of the secret-visibility grant and the destroy-if-all-torn
  check, as the helpers always did. Inside a transaction a failed statement aborts it, so the next statement's error
  surfaces; it was never silent, but the cause is.
- The Things We Share effects take no lock on the asset rows they change (leverage, transfer, tear); a leverage or
  break of the same asset by another plan at the same instant is a separate race, as #233 noted for the decree join.
  Nothing locks `FOR UPDATE` (it conflicts with foreign-key inserts) and no helper to lock a set of assets by id exists.
- Filed: `delay-reveals-both-in-count-races` (the generic reveal route's two prepare-time delay reveals still count
  faces outside any transaction).
