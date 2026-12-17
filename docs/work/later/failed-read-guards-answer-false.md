---
title: "Stop checks that refuse a player when their read fails"
order: 316
---

**Rare:** needs a database failure.

Some checks answer false or a message when their read fails, and the route
refuses a player it should not, as though the thing weren't there or weren't
theirs. The same family as the lookups
([read_failed.go](../../../handler/read_failed.go)), left out because each
needs a new error return. The checks that let a *write* through when their
read fails are fixed (`planHasRoll`, `performStepsWinner`, `breakerFor`,
`actsForPreparer`; see [the other item](failed-read-checks-let-writes-through.md)
for the ones still open).

- `canEditLaw` and `canEditRumor`
  ([laws_rumors.go](../../../handler/laws_rumors.go)): an unreadable origin
  plan reads as "not the preparer", so the preparer gets a 403. Their one
  caller each is a route; return the error and pass it to `respondLookup`.
- Validators that return only a message, such as `clValidateMeetingPeer`,
  `miValidateOtherPlayer`, `validateExchangeCourtiersPlan` and several plans'
  `ValidatePreparation` (the `PlanHandler` interface,
  [plan_contract.go](../../../handler/plan_contract.go)): a failed read says
  "not found" or "could not load", a 400 or 422 the client shows as the
  player's mistake. `ValidatePreparation` returns `(targetRow, errMsg)`, so the
  fix changes the interface for every plan: have it return an `error` that
  may be an `*httpError`, as `ChoiceGate.CheckChoice` does.

Done when a failed read in each answers 500 (`lookupErr`), with a test that
fails that one read and shows the answer, as in
[failed_read_writes_integration_test.go](../../../handler/failed_read_writes_integration_test.go).
`failed_read_guard_test.go` still does not see either shape.
