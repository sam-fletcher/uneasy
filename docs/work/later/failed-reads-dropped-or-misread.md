---
title: "Database reads that fail and are dropped, or answered as the player's mistake"
order: 314
---

**Rare:** each needs a database failure.

Seven items in one, because they share a cause and would be one sweep. How a failed read should answer is in
[recurring-bug-shapes.md](../../decisions/recurring-bug-shapes.md): a 500 with the server's words, before the
request's first write or inside its transaction (`respondLookup`, `lookupStatus`, `lookupErr`,
[read_failed.go](../../../handler/read_failed.go)). The work these used to wait on (#499, #511 and the 500 answers'
text) has merged. Test each by failing that one read (`postFailing`, with `nth` for one run of a query, in
[failed_read_writes_integration_test.go](../../../handler/failed_read_writes_integration_test.go)).

## 1. A roll that fails to resolve is stuck, with no button to try again

The worst of these: the game stops.

- **Resolving a roll.** At the leverage stage, `maybeAutoResolve` and `finalizeRoll` read and write to resolve it. A
  failure answers 500 with the stage saved. If nobody has dice left, every participant is ready and nothing is left
  to press. A roll that skipped its leverage stage is the common case, not the only one.
- **The last vote's own writes.** If `SetDiceRollAdjustedDifficulty` or the stage save fails after the vote is in,
  the roll stays at `voting` with every vote in, and the UI has disabled both buttons for a player who has voted.

The likely fix is in the UI, because the server already takes a repeat Ready (and resolves the roll) and a repeat
vote (votes are upserts): offer Ready again when everyone is ready and the roll is unresolved, and the vote buttons
again while the roll is at `voting` with every vote in. The alternative, one transaction for the last vote or the
whole resolution, is larger, since `finalizeRoll` makes dice and posts of its own.

## 2. The row state names the wrong player

`planResolvingGate` ([row_state.go](../../../handler/row_state.go)) asks helpers that read a failure as "nobody owes
anything": `pendingDemandRetargetChooserShown`, `pendingControlLeverageChooserShown`, `pendingPerformStepsChooser`
and, through `planResolvingWaitees`, a plan's `ResolvingWaitees`. So `/state` and `broadcastRowState` can answer 200
and name the preparer. Shown with a stand-in who owed the choice: a failed `GetPlansTargeting` or
`GetDiceRollByPlanID` named the preparer. The first two now have forms that return the error (without `Shown`).
Return errors from the gate, and add a case to `failed_read_routes_integration_test.go` for each read, on a plan
whose chooser is not its preparer.

## 3. A player is refused as though it were their mistake

- `canEditLaw` and `canEditRumor` ([laws_rumors.go](../../../handler/laws_rumors.go)): an unreadable origin plan
  reads as "not the preparer", a 403. Return the error to `respondLookup`; each has one caller.
- Validators that return only a message (`clValidateMeetingPeer`, `miValidateOtherPlayer`,
  `validateExchangeCourtiersPlan`, and `ValidatePreparation` in
  [plan_contract.go](../../../handler/plan_contract.go)): a failed read says "not found", a 400 or 422.
  `ValidatePreparation` returns `(targetRow, errMsg)`, so the fix changes the interface for every plan: return an
  `error` that may be an `*httpError`, as `ChoiceGate.CheckChoice` does.

## 4. A refusal carries the database error's text

The client shows a 4xx's body to the player, and a driver's error can name the database, its user and its host.

- **Host Festivity, three sites:** `hfApplyOption`
  ([plan_host_festivity_options.go](../../../handler/plan_host_festivity_options.go)) writes, and its callers answer
  any error as a 400 from `err.Error()`: the guest's choice
  ([plan_host_festivity.go](../../../handler/plan_host_festivity.go)), the host's mar and the host's make
  ([plan_host_festivity_routes.go](../../../handler/plan_host_festivity_routes.go)).
- **Spread Rumors, make-choice:** `CheckChoice` ([plan_spread_rumors.go](../../../handler/plan_spread_rumors.go))
  returns `srIsMarActor`'s read error, and `MakeChoice`'s gate answers any error that is not an `httpError` as a 409
  from its text.

Return a plain error for a failed read and let `respondHTTPErr` answer it; give the callee's own refusals an
`httpError`. Read through and not affected: `CanComplete`, `ValidateChoices` and the pure parsers.

## 5. A saved change answers 500

`UpdateAsset` ([assets.go](../../../handler/assets.go), "could not reload asset") renames an asset or changes the
main character, then reads it back. If that read fails, the player is told the change failed when it had saved, and
the broadcast and row-state recompute are skipped. Answer from the asset as the request left it (`asset` already has
the new name and flag), send it as `asset.updated` (the client merges it), and always recompute. A retry is harmless
meanwhile.

## 6. The log loses the cause

- **Inside a transaction,** a dropped error leaves Postgres refusing every later statement with "current transaction
  is aborted" (25P02), and that is all the log says. Nothing is written wrongly. Sites:
  `vetoable = tErr == nil && …` in [plan_seek_answers_routes.go](../../../handler/plan_seek_answers_routes.go);
  `breakAssetWrites`, `takeAssetWrites` and `grantSecretsOnTakeWrites` in
  [asset_effects.go](../../../handler/asset_effects.go) (shared by every take); the bump-a-rank effect in
  [shake_up_effects.go](../../../handler/shake_up_effects.go). Return each error wrapped with `%w`.
- **Loading a table's state,** `loadGameStateReads` ([phases.go](../../../handler/phases.go)) keeps nine reads
  best-effort on purpose, each written `out.xOK = e == nil`, so a failure logs nothing. One small helper that records
  the error and returns the flag would do.

## Keeping it fixed

`failed_read_guard_test.go` and `server_error_guard_test.go` don't see a dropped `_`, or `err == nil` inside a
boolean expression. A source scan of `handler/` for a query whose error goes to `_`, with the deliberate ones listed
and each given a reason, would catch the first. golangci-lint's `errcheck` has a `check-blank` setting, off here,
that may do the same; not tried. Neither sees a helper that swallows the error for its caller. For
those, fail the nth query of a plan step's transaction (`postFailing` can't, so it needs a helper of its own) and check that the log names that query and
doesn't end at "current transaction is aborted" (one case per route). Most of the hundred or so other swallowed reads (`GetGameByID` before a broadcast
or a log line) are best-effort and fine. Not checked for what they gate: `updateAccountFields` and `CreateAccount`.
One fixed read has no test: Seek Answers' count of flaws on a mar, because `postFailing` can't break a read inside a
held transaction.
