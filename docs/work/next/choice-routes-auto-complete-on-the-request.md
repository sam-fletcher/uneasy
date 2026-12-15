---
title: "The routes that finish a plan after their own commit still run its close on the request"
order: 342
---

Found reviewing #507. A phone that drops the connection just after a step commits cancels the request's context.
#507 made the close itself survive that: `autoCompleteIfDone`, `announceStoredResolution` and
`announcePlanResolved` (every close: the shared completion path, `resolvePlan`, and the plans that store their own
result) run on `context.WithoutCancel`, so a dropped request no longer leaves a finished plan waiting for Complete
or a festivity paused on a duel that has resolved.

What is left is the callers of `maybeAutoComplete` that don't go through `autoCompleteIfDone`: the make/mar choice
route ([handler/plan_resolution.go](../../../handler/plan_resolution.go), `MakeChoice`), Exchange Courtiers' two
call sites, Propose Decree's enact-law step and the roll's own auto-apply. Each reads the plan's outcome and
`CanComplete` with the request's context and only then reaches the close, so a request dropped between its commit
and that read leaves a plan that resolves itself waiting on the preparer's Complete click. Nothing is lost (Complete
still works, and the plan's panel shows it), so this is a stall, not a stranding.

Fix to look at: detach at the top of `maybeAutoComplete` (one line, the same reasoning as `autoCompleteIfDone`), with
a test per kind of caller that cancels the request as its answer is written (`cancelOnAnswer` in
`close_survives_dropped_request_integration_test.go`).
