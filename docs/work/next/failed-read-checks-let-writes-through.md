---
title: "More checks that read a failed read as no, and let a write through"
order: 314
---

Found by listing every query in `handler/` whose error is swallowed (an
`err == nil` guard, a dropped `_`, or an `err != nil` that returns false, zero
or nothing) while fixing the write-throughs in
[failed-read-guards-answer-false.md](failed-read-guards-answer-false.md)'s
first list. These gate a write outside a transaction, so a failed read lets it
through; inside one the failed query stops the commit anyway. Each is the same
fix as there: give the helper an `error`, pass it to `respondLookup`,
`lookupStatus` or `lookupErr`, and test it by failing that one read
(`postFailing` in
[failed_read_writes_integration_test.go](../../../handler/failed_read_writes_integration_test.go),
with `nth` to fail one run of a query).

Fixed since: `planRollIsMar` (strict, with `planRollIsMarShown` for the Waiting On bar) and its callers,
`marChoiceTargetRole`, `ecRiposteBreakHandler`, `mwProposePeaceHandler`, the Make Demands holds
(`pendingDemandWinner`, `pendingDemandChooser`, `pendingControlLeverageChooser`,
`pendingDemandRetargetChooser`, `demandAimLocked`, `pendingDemandRollBlockers`,
`rollDemandBlockersPending`; the bar uses the `...Shown` twins) and Spread Propaganda's counter wait
(`spCounterParent`, `spCounterWaitsOnParent`, `spCounterAwaitsInterferer`). Their tests are in
[failed_read_more_integration_test.go](../../../handler/failed_read_more_integration_test.go). A read inside a
held transaction cannot be broken by `postFailing` (the transaction is the pool's own), so
Seek Answers' mar self-flaw count is covered by the code, not a test. That is the one read left untested.

A failed read answers 500 only before the request's first write, or inside its transaction (see
[recurring-bug-shapes.md](../../decisions/recurring-bug-shapes.md)). The casts of the roll-opening plans
(Spread Propaganda, Spread Rumors, Seek Answers, Chronicle Histories, Make Introductions, Propose Decree, Exchange
Courtiers' decline, Make Demands' narration) now write the plan's state, the narration or line and the roll with its
dice and participants in one transaction (`castPlanRoll`, or `updatePlanLocked` directly), so a failure anywhere
leaves the plan as it was and the retry posts its line once. The last vote and a skipped vote read what the advance
needs (`planLeverageAdvance`) before the first write; a festivity guest's roll reads it inside the festivity's
transaction. The auto-ready sweep, which runs after a die or decision is saved, logs a failed read and leaves the
player unready.

Still open, all of it on `main` too, and all of it the roll's own:

- **Resolving a roll.** Once a roll is at its leverage stage, `maybeAutoResolve` and `finalizeRoll` read and write
  to resolve it, and a failure there answers 500 with the stage saved. Any roll whose last Ready or last die fails to
  resolve sticks like this if nobody has dice left: every participant is ready and nothing is left to press. A roll
  that skipped its leverage stage is the common case, not the only one.
- **The last vote's own writes.** If `SetDiceRollAdjustedDifficulty` or the stage save fails after the vote is in, the
  roll stays at `voting` with every vote in, and the UI has disabled both vote buttons for a player who has voted.
  The server takes a repeat vote (votes are upserts) and moves on; only the UI blocks it. The reads are made first,
  so this is a failed write, not a failed read.
- **The likely fix for both is in the UI.** The server already accepts a repeat Ready and resolves the roll, and a
  repeat vote. Offer Ready again when everyone is ready and the roll is unresolved, and the vote buttons again
  while the roll is at `voting` with every vote in. The alternative is to put the last vote, or the whole
  resolution, in one transaction; `finalizeRoll` makes dice and posts of its own, which makes that larger.

Still to do, left because another session owns the file:

- **Pass focus and Refresh Assets.** `requirePassFocusOpen` and `RefreshAssets`
  ([turn.go](../../../handler/turn.go)) both skip "your delay reveal is still
  open" when `ListPlansByGame` fails, and the pass or refresh goes ahead, which
  spends the turn the reveal still owes.

Not checked for what they gate; look before fixing: `PreparePlan`'s `CountPlansOnRow` (a failed count is read
as 0), `updateAccountFields` and `CreateAccount` (a unique index probably catches both). Closed: `hfNestedDuelInProgress`
(all seven callers run in a transaction, which a failed read would fail), and the duel champion and stakes
reads (they only pick a name for the log).

Most of the other swallowed reads (about a hundred, nearly all `GetGameByID`
before a broadcast or a log line) are best-effort and fine.
