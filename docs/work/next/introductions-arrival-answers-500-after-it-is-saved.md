---
title: "Make Introductions' arrival answers 500 when closing the plan fails after the arrival is saved"
order: 341
---

Found reviewing #507. In the arrival route
([handler/plan_make_introductions.go](../../../handler/plan_make_introductions.go), after the `InTx` that
materialises the peer), the newcomer is committed first and the plan's close comes after it:
`finalizePlanResolution` for a delayed arrival, `autoCompleteIfDone` for the last ordinary one. When that close
fails, the route answers 500 ("could not close the arrival" / "could not complete the plan"), although the
arrival is already in. The player's retry then meets the state the write left and is refused as "already
arrived", so the 500 told them the move failed when it didn't, and nothing in the retry closes the plan. It is on
`main` too.

The rule it breaks is "a failed read answers 500 only before the request's first write, or inside its
transaction" (`docs/decisions/recurring-bug-shapes.md`). The close here is not a read, but it is the same shape:
what follows a committed write can fail the request. Two ways to look at: (1) after the arrival commits, log a
failed close and answer 201 (the plan is closed by the next request that finds it done, or by Complete), as the
auto-ready sweep does; or (2) put the close in the arrival's transaction. (2) means `finalizePlanResolution`
announcing after the commit, as `updatePlanLocked`'s callers do (`plan_lock.go`); the close's own announcement
already runs on a context that outlives the request.

Test it by failing the close's query (`failingQuery`, `SetPlanResultIfResolving`) after the arrival, then
retrying: the retry must not read "already arrived" with the plan still resolving.
