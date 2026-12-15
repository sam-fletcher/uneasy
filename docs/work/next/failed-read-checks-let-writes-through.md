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

Checked in the code, worst first (the review's order):

- **`planRollIsMar`** ([plan_access.go](../../../handler/plan_access.go))
  answers "not a mar" on a failed read. Callers that act on it: `srAuthorizeActor`
  lets the preparer do the target's mar steps; `makeChoiceAuthorized` lets the
  preparer choose a mar that is the target's to choose; `saBreakResourceHandler`
  counts a mar self-flaw as one of the make-list picks. `marChoiceTargetRole`
  has the same shape for its `GetAssetByID`.
- **`ecRiposteBreakHandler`**
  ([plan_exchange_courtiers.go](../../../handler/plan_exchange_courtiers.go)): a
  failed `CountIntactMarginalia` skips "cannot break the peer's last
  marginalia", so the peer meant to survive is destroyed.
- **`mwProposePeaceHandler`**
  ([plan_make_war_peace.go](../../../handler/plan_make_war_peace.go)): a failed
  `GetOpenPeaceProposal` lets a second open proposal in; no unique index stops
  it.
- **Pass focus and Refresh Assets.** `requirePassFocusOpen` and `RefreshAssets`
  ([turn.go](../../../handler/turn.go)) both skip "your delay reveal is still
  open" when `ListPlansByGame` fails, and the pass or refresh goes ahead, which
  spends the turn the reveal still owes.
- **Make Demands holds on a roll.** `pendingDemandWinner`, `pendingDemandChooser`,
  `demandAimLocked`, `pendingDemandRetargetChooser` and
  `pendingControlLeverageChooser`
  ([demands.go](../../../handler/demands.go)) answer 0: `requireDemandAimSettled`
  then lets a Propose Duel or Clandestinely Liaise take its first step before
  the winner has settled the aim, and `rollDemandBlockersPending` and
  `seedRollParticipants` ([rolls_stage.go](../../../handler/rolls_stage.go)) stop
  holding the roll for the winner who owes a decision. The same helpers feed
  the Waiting On bar, where a best-effort answer is right; split them the way
  `performStepsWinner` and `performStepsWinnerShown` are.
- **Spread Propaganda's counter wait.** `spCounterParent`,
  `spCounterWaitsOnParent` and `spCounterAwaitsInterferer`
  ([plan_spread_propaganda.go](../../../handler/plan_spread_propaganda.go)): on a
  failed read `sp-cast-roll` no longer waits for the parent plan.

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
