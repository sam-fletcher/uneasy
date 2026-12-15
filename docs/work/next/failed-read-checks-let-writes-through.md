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
Seek Answers' mar self-flaw count is covered by the code, not a test; and
`spCounterAwaitsInterferer`'s roll read is unreachable in play (`PreRollDone` is set first), so it has none.

Still to do, left because another session owns the file:

- **Pass focus and Refresh Assets.** `requirePassFocusOpen` and `RefreshAssets`
  ([turn.go](../../../handler/turn.go)) both skip "your delay reveal is still
  open" when `ListPlansByGame` fails, and the pass or refresh goes ahead, which
  spends the turn the reveal still owes.

Not checked for what they gate; look before fixing:

- `hfNestedDuelInProgress`
  ([plan_host_festivity_routes.go](../../../handler/plan_host_festivity_routes.go)):
  a failed read of the pending duel clears its id from the state, and the caller
  saves that. `hfRefusePaused` says its `q` is the transaction's, which would
  stop the commit; confirm every caller is inside one.
- `pduelElectChampionHandler` and `pduelSelectStakesHandler` (a failed
  `GetMainCharacterByOwner`), `PreparePlan`'s `CountPlansOnRow` (a failed count
  is read as 0), `updateAccountFields` and `CreateAccount` (a unique index
  probably catches both).

Most of the other swallowed reads (about a hundred, nearly all `GetGameByID`
before a broadcast or a log line) are best-effort and fine.
