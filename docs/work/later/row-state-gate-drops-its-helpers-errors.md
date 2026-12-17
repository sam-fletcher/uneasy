---
title: "Make planResolvingGate fail the row state when a helper's read fails"
order: 321
---

**Rare:** needs a database failure.

`planResolvingGate` ([row_state.go](../../../handler/row_state.go)) calls
`pendingDemandRetargetChooser`, `pendingControlLeverageChooser`,
`pendingPerformStepsChooser` and, through `planResolvingWaitees`, a plan's
`ResolvingWaitees`. None returns an error: a read that fails inside one reads as
"nobody owes anything", and the gate falls through to the generic case and names
the preparer. So `/state` and `broadcastRowState` can answer 200 with the wrong
person told to act, which is the failed-read shape the routes PR closed for
everything `computeRowStateForGame` does return an error for. It was shown with a
stand-in that owed the choice: a failed `GetPlansTargeting` or
`GetDiceRollByPlanID` named the preparer.

It is older than the routes PR and was left alone because the helpers go through
`performStepsWinner` ([demands.go](../../../handler/demands.go)), which #499 is
changing, and the demand checks belong to the session that owns `demands.go`.
Once those have merged: give the helpers an error return, return it from the gate,
and add a case to `failed_read_routes_integration_test.go` that fails each of those
reads on a plan whose chooser is not its preparer and expects the 500.
