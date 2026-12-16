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

## What is locked

- **Locked before this item's plan:** Seek Answers' every route, Spread Rumors' `break-target`,
  `hide-source` and `sr-forfeit-step`, Host Festivity, Liaise, Propose Duel, Decree's joins, `chMarChoiceInTx`,
  `miMarOutcomeInTx`, `miMarginaliaInTx`, `mdNarrateHandler`.
- **The casts (#511):** `castPlanRoll` makes the roll, its dice, the narration and the plan's state one
  transaction for Chronicle `cast-roll`, `sr-cast-roll`, `sp-cast-roll`, `seek-cast-roll`, Courtiers' decline of
  a fair trade, Decree `call-roll` and Make Introductions `finalize-peers`; `planLeverageAdvance` is locked too.
  Drop these from any older list of this item.
- **A plan's choice is made once (PR 1, `claude/a-choice-is-made-once`):** `make-choice` on every plan, and
  the consented take (`respond-take-consent` whole: agree, refuse, lapse; and the self-consent commit
  `srCommitTakeConsent`), run `ApplyChoice` and the save in `updatePlanLocked`, re-check on the locked row and
  refuse a choice already made with a 409 (`errChoiceAlreadyMade`). A make-choice is also refused while a take
  request waits for its owner, and an Agree on a plan whose choice is already made lapses the request, so a game
  left in that state frees the row. The refusal still closes a plan that owes nothing (`autoCompleteIfDone`), so a retry
  heals a server stop between the save and the close. A duel counts as made only when its phase is `done`: an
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
  server settles on) to every participant, at once after their own refused tap and otherwise after three seconds
  (`lib/rollRetry.ts`, `stuck_roll_integration_test.go`, `roll_retry.spec.ts`). `plan_closers_guard_test.go` is the
  allowlist for the closers, and the list of what is left of this step (`withAutoComplete`, `maybeAutoComplete`,
  `CompletePlan`, Make Introductions' routes, Exchange Courtiers' and Propose Decree's).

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

Only read in the code, never reproduced: every harm below for a route not yet moved, whether a unique index
already stops a second roll (`resolve`) or a second plan (`prepare`), and what `counter-demand`'s row shifting
locks.

## What is still unlocked, in the order to do it

My own survey (an AST pass for which routes reach a lock wrapper from their own file) is approximate: redo it
with `go/types` at the start of each PR, because a route can lock through another file's helper.

1. **Closing in the same transaction (PR 2).** PR 2a (above) did the close inside `updatePlanLocked`, the roll's
   settling and the last duel bout. **Left for PR 2b:** `CompletePlan` (lock the plan, re-check `CanComplete`
   on the locked row, close through `tx`; the Chronicle wrap line after), Make Introductions'
   `miMarOutcomeInTx` and `miMarginaliaInTx` (their own `LockPlanForUpdate` transactions, which still call
   `autoCompleteIfDone` after the commit), and Spread Rumors' `respond-take-consent` lapse tail
   (`autoCompleteIfDone` after a lapse: now a no-op when the lapse closed the plan, and still the repair for a
   plan stranded earlier). `autoCompleteIfDone` stays, as the repair for plans already stranded at the deploy.
   The callers that stay on `maybeAutoComplete`/`finalizePlanResolution`, with their step, are the allowlist in
   `plan_closers_guard_test.go`. "Make War's tally" closes a war, not a plan: it is step 6.
2. **Spread Propaganda and Spread Rumors.** Propaganda: `break-self`, `give-peer`, `sp-forfeit-step`,
   `sp-decline-counter`, `create-artifact` (a transaction with no plan lock), `applyCoOpt`. Rumors:
   `sr-counter-rumor`, `request-take-consent`, `respond-take-consent`'s refuse and lapse paths,
   `stashSecretRumor`. A double tap spends twice: a second marginalia torn, a peer given twice, a step forfeited
   twice.
3. **Exchange Courtiers and Chronicle `make-step`:** `messy-break`, `riposte-break` and `ecRiposteSurrender`,
   fair-trade offer and accept (accept swaps both assets).
4. **Make Demands:** `demand-leverage`, `demand-retarget`, `draft-choice`, `counter-demand`.
   `counter-demand` moves other plans' rows (`ShiftRowOrderAtOrAfter`), so it is the one move that needs more
   than one lock in a transaction, with a written lock order.
5. **Propose Decree** (`start-debate`, `amend-decree`, `skip-amend`, `set-addendum`, `enact-law`) and Make
   Introductions' `create-peer` and re-aim helpers: lost text and counters, and `enact-law` creates a law.
6. **Make War** `propose-peace` and `vote-peace` (they write their own tables, not `resolution_data`, so a check
   on `saveResolutionData` never sees them; votes are upserts, but two last votes can both tally and both
   close), `reaim` and `PreparePlan`.

Each unlocked read of `planRollIsMar` before a lock is the same shape: read it on the locked row.

## Decisions

- **No `lockedPlan` type and no renames.** A static test keyed by function lists the callers still allowed to
  call `saveResolutionData` (and the closers, `setPlanResult`, `resolvePlan`, `finalizePlanResolution`) outside a
  locked move, each with a reason. It fails on a new caller and on an entry that no longer calls, so the list
  only shrinks. Show it failing on a real violation, on empty input, on a renamed helper and on a method value
  (`work-session` §4). Written for the closers only (`plan_closers_guard_test.go`, PR 2a); the
  `saveResolutionData` half (about 150 callers) is not written: do it with the first PR that moves one off.
- **"One plan lock per transaction"**, with one stated exception: `counter-demand`. A move that changes a second
  plan (a duel's festivity, a demand's target) does it in a second transaction after the first commits, driven by
  a durable marker saved in the first (`pending_duel_plan_id`) and an idempotent repair. If two plan locks are
  ever needed, take them in ascending plan id.
- **`startPlanResolution` stays as it is:** the owner declined making it atomic.
- **`lock_timeout` is not part of this item:** it has its own item, with its own traps
  (`abandoned-moves-hold-the-database-pool.md`).
- **Left alone:** the `PlanHandler` and `ApplyChoice` signatures, the routes already locked, the client busy
  flags (Tear, Hide, Reveal and Skip return early on a flag of their own, so what overlaps is two different
  forms, a second tab or a reload; the guard has to be the server's), `finalizePlanResolution`'s conditional
  close (a backstop until the closers move), the early unlocked checks that only answer sooner, and Make War's
  war-lock paths.

## Closing a plan, today

Two requests that each land the last step both reached `autoCompleteIfDone`, both read the plan as resolving
and both closed it ("resolved" posted twice). `finalizePlanResolution` now closes with a conditional update
(`SetPlanResultIfResolving`) and says whether it did, so the loser announces nothing. The other closers
(`resolvePlan` called directly by Host Festivity, Make War, the fizzled re-aims, Liaise and Exchange
Courtiers' own `setPlanResult`) still close unconditionally; each is inside a locked or single-actor step today,
so none is known to double-close.
