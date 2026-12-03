---
title: "Delay reveals: a crash between the commit and the placement leaves a completed reveal and a plan with no row"
order: 76
---

The last delay face closes the reveal in its transaction (`submitDelayFace`, `handler/reveals.go`), and the
placement that follows (`applyLiaiseDelayResult` / `applyMakeWarDelayResult`) and the focus pass run after the
commit. If the process dies in that gap, or the placement's database calls fail, the reveal is complete, the
plan has no row, and nobody has a face left to submit: the table waits for ever, with no retry. The apply
helpers also swallow their own errors, so a failure there is silent.

Narrowed already: the work after the commit runs on a context that outlives the client, so a phone dropping
right after its tap no longer causes it (`TestDelayReveal_ClientGoneAfterCommit_PlanStillLands`). What is left is a
crash or a database error.

**The fix** is either to place the plan inside the same transaction (the apply helpers must first return their
errors instead of swallowing them, and broadcast through `hub.Manager.Hold()`), or to make the state
recoverable: a completed delay reveal whose plan has no row is detected by row state or at startup and placed from
`result_delay`, once. Prefer the first; the second is the fallback if placing inside the transaction drags in too
much.

**Model:** Sonnet: concurrency and transaction shape.
