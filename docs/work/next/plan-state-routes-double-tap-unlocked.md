---
title: "The rest of the plan routes still read, change and save resolution_data with no lock"
order: 160
---

Found by the plan-write-races session ([#233](https://github.com/sam-fletcher/uneasy/pull/233)); reproduced
on `spread_rumors.spec.ts` "mar: break and hide land…", which failed 5 runs of 25.

**The bug.** A route that reads `resolution_data`, checks a guard on that copy, changes its own field and
saves the whole blob drops whatever another request of the same player saved in between, and applies its
effects twice. Two taps on different steps (break and hide on Spread Rumors) lose one step's counter, so the
plan can never complete. A double tap on one step passes the "not yet done" guard twice and spends twice (a
second marginalia torn, on the same asset).

**The rule.** A move decides nothing until it holds the plan's row lock; it re-checks on the locked row,
writes the state, its effects and (from PR 2) the close through `tx`, and announces only after the commit.
The one helper is `updatePlanLocked` ([handler/plan_lock.go](../../../handler/plan_lock.go)).
`castPlanRoll` stays as its thin wrapper for the casts, and `hfRunLocked` stays as Host Festivity's: it is
correct, and folding it would fix nothing. `InTx` is the transaction primitive under both.

**Lock order:** the plan row, then assets by id (`LockAssetsByIDs`), then marginalia. Every tear locks its asset
first (`breakAssetWrites`), so a move that holds an asset sees any tear made meanwhile. A move that checks an
asset and then changes it takes the lock and reads the row from it. A move in a war under way locks the war's row
where a plan's move would lock the plan.

## What is locked

- **Locked before this item's plan:** Seek Answers' every route, Spread Rumors' `break-target`,
  `hide-source` and `sr-forfeit-step`, Host Festivity, Liaise, Propose Duel, Decree's joins, `chMarChoiceInTx`,
  `introductions-mar` and `introductions-marginalia` (then `miMarOutcomeInTx` and `miMarginaliaInTx`; now
  `updatePlanLockedClosing` moves, PR 2b), `mdNarrateHandler`.
- **The casts (#511):** `castPlanRoll` makes the roll, its dice, the narration and the plan's state one
  transaction for Chronicle `cast-roll`, `sr-cast-roll`, `sp-cast-roll`, `seek-cast-roll`, Courtiers' decline of
  a fair trade, Decree `call-roll` and Make Introductions `finalize-peers`; `planLeverageAdvance` is locked too.
  Drop these from any older list of this item.
- **A plan's choice is made once (PR 1, `claude/a-choice-is-made-once`):** `make-choice` on every plan, and
  the consented take (`respond-take-consent` whole: agree, refuse, lapse; and the self-consent commit
  `srCommitTakeConsent`), run `ApplyChoice` and the save in `updatePlanLocked`, re-check on the locked row and
  refuse a choice already made with a 409 (`errChoiceAlreadyMade`). A make-choice is also refused while a take
  request waits for its owner, and an Agree on a plan whose choice is already made lapses the request, so a game
  left in that state frees the row. (That refusal also closed a plan that owed nothing, as a
  repair, until every move closed in its own transaction.) A duel counts as made only when its phase is `done`: an
  empty claim sets `ChoiceSubmitted` with nothing decided. `broadcast_after_commit_test.go` now also refuses a
  captured `*Queries`, `*Store` or pool inside a transaction closure.

- **A plan closes in the move that finishes it (PR 2a, `claude/close-in-one-save-6110de`):** `updatePlanLocked`
  runs `closeIfDone` after its save, so a plan that owes nothing is closed through `tx` (the result, the
  plan.resolved event, the "resolved" line and its scene's end) in the same commit as the step. Casts never close
  (`lockAndUpdatePlan(…, false, …)`). This covers `make-choice` on every plan, Seek Answers' every route and the
  locked Spread Rumors routes. `finalizeRoll` settles a plan's roll in one transaction that takes the plan lock first
  (`settleRoll`: dice, outcome, the roll's line, `applyAutoChoiceOnRoll`, the close), and the duel's last bout is one
  transaction with its final roll (`pduelSettleFinalRoll`). After the commit: `afterPlanClosed` frees the festivity a
  duel was nested in (its own transaction) and sends the row state, which starts the next plan. The "Next: …" line and
  the order of log lines are unchanged (`TestCloseInOneTransaction_TheLogReadsInTheOrderItAlwaysDid` passes on `main`
  too). Order of events changed in three routes (Seek Answers `answer-question`, Spread Rumors
  `respond-take-consent` and the self-consent `request-take-consent`): the row state that used to precede
  `plan.resolved` now follows it; the held-route table says so. `maybeAutoResolve` runs only from the ready,
  leverage and demand routes, so a roll whose last "ready" saved and then failed or was stopped is retried by
  nothing but the next such tap. That is not the same on `main` for every failure: on `main` a failure after the
  result was stored left the roll resolved, repaired by the preparer's make-choice; the new roll is left open with
  everyone ready, and nobody was waited on. The page now offers "Try the roll again" (a repeated ready, which the
  server settles on) to every participant, always after three seconds of a roll that stays open with everyone ready
  (`lib/rollRetry.ts`, `stuck_roll_integration_test.go`, `roll_retry.spec.ts`). `plan_closers_guard_test.go` is the
  allowlist for the closers, and the list of what is left of this step.

- **The rest of step 1 (PR 2b, `claude/close-in-one-save-2b-ca3696`):** `CompletePlan` locks the plan, checks the
  status, `CanComplete` and the result again on the locked row (same refusals, same words) and closes through
  `closeCompletedInTx`, which makes every test the automatic close makes except the handler's opt-in. Chronicle's
  "... wrapped the scene." (a Make Demands winner standing in) is worded on the locked row and posted after
  "resolved", inside the same transaction. Make Introductions' `introductions-mar` and `introductions-marginalia`
  are `updatePlanLockedClosing` moves, so the last fate or marginalia closes the plan with itself, and the
  "joined X's retinue" line and the mar outcomes' lines are written inside it, before "resolved". Spread Rumors'
  `respond-take-consent` lost its lapse tail: the lapse already closed in `updatePlanLocked`, which tests the locked
  row whether or not this move finished the plan, so a plan stranded earlier closes there too. `closeIfDone` decides
  from the plan's state (`autoCompletes`) before it reads the roll, so a move that leaves the plan open no longer
  spends a query on the roll under the lock. Order of events changed: a closed Make Introductions move sends one
  row state (not two), and a Complete's wrap line now reads before the lines of the plan the close starts next
  (only an Explosive Finale's row 13 starts a plan straight off a close).

- **Spread Propaganda and Spread Rumors (step 2, `claude/propaganda-rumors-one-save-989d9a`):** every route of
  both plans now saves in one locked move, and `withAutoComplete` is gone. The routes this step moved make every
  check on the locked row. Rumors' `break-target`, `hide-source` and `sr-forfeit-step` were locked already and
  still check the actor before the lock; the two casts check the preparer before it, who cannot change. A declined
  counter-propaganda closes with a named fizzle (`closeRule{outcome: fizzledOutcome}`). A take request decides
  "from yourself or from someone else" on the locked row, from who owns the rumor's subject there. The rules that
  came with it: a refused take stays refused (`errTakeRefused`), and an answer names the assets the page showed
  (`asset_ids`, else 412; a page that sends none answers what stands). `stashSecretRumor` was never part of
  `sr-counter-rumor`: it runs in `PreparePlan`'s transaction on a row nobody else can see, and only its re-read
  now fails the prepare.

- **The war and the re-aim (step 6, `claude/war-reaim-one-save`):** `propose-peace`, `vote-peace` and
  `take-surrender-asset` each check and write in one transaction under the war's lock, lines included; a treaty is
  sent after the commit. A join rechecks under that lock that the war is still on, and a payment breaks or
  leverages only an asset it holds locked. `reaim` is one transaction under the plan lock, the resumed kickoff
  included: a pick gone stale while it waited rolls back, and with nothing left to aim at the close stands. A
  refusal on the war or re-aim forms rereads.
- **Exchange Courtiers and Chronicle `make-step` (step 3, `claude/courtiers-chronicle-one-save-54a61b`):**
  `fair-trade` (offer, accept, decline), `messy-break`, `riposte-break` and `make-step` are each one transaction
  under the plan lock, the close included. Peers are locked after the plan row, in id order (`LockAssetsByIDs`), and
  `breakAssetWrites` now locks the asset before it tears a note, so the converted moves take the plan, then assets
  by id, then marginalia. The festivity wind-down and the liaison's share reveal, which move several assets in the
  order players chose, lock them all by id first. One move is a known exception, read and not run: Propose Duel
  still leverages its stakes in the order they were staked (`handler/plan_propose_duel.go`, "Leverage every staked
  asset"), so it could in principle deadlock against a move that locks by id. `lockAndUpdatePlan` takes how to
  close (`closeRule`): when nothing is owed, never (a cast), or a named
  outcome for a move with no roll to read it from (accepting a fair trade). `closeIfDone` takes only "no roll" as
  none; any other failed read of the roll fails the move.

- **Preparing a plan (step 6, first half, `claude/war-reaim-prepare-one-save-5a6a6d`):** the plan, what its
  type stores, the lines that tell the table of it (its own, a hidden secret's, a held counter-demand's) and
  the focus marker are one transaction under the game's lock (`commitStepFive`); every event waits for the
  commit, in the order it was always sent. The place on the row is counted under that lock and a failed count
  fails the move. A plan that cannot be read back, or a failed read of the next player, fails it too (only "no
  rows" means none). A failed row advance after a turn's end still sends the row state, on all three routes.
  The pass's own line and the row advance still follow the commit. A second preparation is refused by the
  re-check under that lock: the marker moved, or the row state closed, as it is while a delay reveal is open.

## What was reproduced, and what was only read

Reproduced (two requests parked on the plan row, on #511 + #516 code, then again as the failing tests of PR 1,
which pass on the change and fail on the code before it):

- Duel: different claims at once gave the winner three stakes on a budget of two; the same claim logs "won the
  duel" twice.
- Exchange Courtiers: forfeit and fair trade at once both applied; a later choice is accepted while the messy
  break or riposte is owed, and a messy then legal choice leaves phase `done` with the break still owed.
- Spread Rumors (mar): two rumors on the record, and a later repeat adds a third. The consented take: agreed to
  twice, or agreed to after the choice was made another way.
- Spread Propaganda (mar): two counter-propaganda plans.
- Seek Answers: the log line twice, and later picks replace the first.
- Reproduced by the reviewer, covered by PR 1's tests: a choice made while a take request is open stranded the
  victim (every Agree answered 409); a refusal and an agreement sent together both answered 200 and the asset
  was taken; an agreement followed by a stale refusal wiped the choice while the asset and rumor stayed.
- Reproduced by the reviewer only, not in PR 1's tests: Chronicle overwrites the stored picks; Make
  Introductions already refuses a second choice.

Only read in the code, never reproduced: every harm below for a route not yet moved, and whether a unique index
already stops a second roll (`resolve`).

## What is still unlocked, in the order to do it

A survey of which routes reach a lock wrapper from their own file is approximate: redo it with `go/types` at the
start of each PR, because a route can lock through another file's helper. The functions that still save plan state
are listed in `plan_saves_guard_test.go`, each with its step.

1. **Closing in the same transaction (PR 2): done.** PR 2a (above) did the close inside `updatePlanLocked`, the
   roll's settling and the last duel bout; PR 2b did `CompletePlan`, Make Introductions' mar and marginalia routes
   and Spread Rumors' lapse tail (above). `autoCompleteIfDone`, the repair a refused
   choice made for a plan stranded before, is gone with `maybeAutoComplete` and `finalizePlanResolution`: every move
   closes in its own transaction, and no production game was past row 1 to hold a stranded plan. The closers left in
   `plan_closers_guard_test.go` are closes that are one step by design. "Make War's tally" closes a war, not a plan:
   it is step 6.
2. **Spread Propaganda and Spread Rumors: done** (above). Left as they are: `break-target`, `hide-source` and
   `sr-forfeit-step` check the actor before their lock (only the rumor's subject changing hands in that instant
   would matter).
3. **Exchange Courtiers and Chronicle `make-step`: done** (above).
4. **Make Demands: done.** `draft-choice`, `counter-demand`, `demand-leverage`, `demand-retarget` and the held
   counter-demand a preparation answers. `counter-demand` is the one move with more than one lock: the demand's
   plan row, then the game's (`LockGameForTurnEnd`, which every row shift holds), then the rows the shift moves.
   The held counter is a savepoint of the preparation, holding only writes and reads whose errors are returned, so
   it can fail without losing the preparation. A retarget may be made on a pending plan
   (`neverCloseEvenPending`).
5. **Propose Decree and Make Introductions: done.** `start-debate`, `amend-decree`, `skip-amend`, `set-addendum`
   and `enact-law` are each one move under the plan lock, `enact-law`'s law, resource, line and close included. The
   Make Demands stand-in and keep-assets winner are read once, before the lock (they can't change while the plan
   resolves). `start-debate` also waits for the council to be seated: the kickoff's own save is still unlocked.
   `finalize-peers` takes every name (`create-peer` is gone), and `introductions-arrival` is a locked move that
   closes the plan.
6. **Make War's peace moves, `reaim` and `PreparePlan`: done** (above).

Each unlocked read of `planRollIsMar` before a lock is the same shape: read it on the locked row.

## Decisions

- **No `lockedPlan` type and no renames.** Static tests keyed by function list who may still save plan state
  (`plan_saves_guard_test.go`) and close a plan (`plan_closers_guard_test.go`) outside a locked move, each with a
  reason. Each fails on a new caller and on an entry that no longer calls, so the lists only shrink. A move that
  lands takes its functions off both.
- **"One plan lock per transaction"**, with one stated exception: `counter-demand`. A move that changes a second
  plan (a duel's festivity, a demand's target) does it in a second transaction after the first commits, driven by
  a durable marker saved in the first (`pending_duel_plan_id`) and an idempotent repair. If two plan locks are
  ever needed, take them in ascending plan id.
- **`startPlanResolution` stays as it is:** the owner declined making it atomic.
- **`lock_timeout` is not part of this item:** it has its own item, with its own traps
  (`abandoned-moves-hold-the-database-pool.md`).
- **Left alone:** the `PlanHandler` and `ApplyChoice` signatures, the routes already locked, the client busy
  flags (Tear, Hide, Reveal and Skip return early on a flag of their own, so what overlaps is two different
  forms, a second tab or a reload; the guard has to be the server's), the close's conditional
  store (a backstop behind the lock), the early unlocked checks that only answer sooner, and Make War's
  war-lock paths.

## Closing a plan, today

A move closes its plan inside its own transaction, under the plan lock, with a conditional update
(`SetPlanResultIfResolving`, `storeCloseInTx`), so a second close announces nothing. The other closers
(`resolvePlan` called directly by Host Festivity, Make War and the fizzled re-aims, and Liaise's own) still close
unconditionally; each is inside a locked or single-actor step today, so none is known to double-close.
