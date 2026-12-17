---
title: "A server stopped just after a commit can leave the next plan waiting, or a turn's end half done"
order: 342
---

**Rare:** needs the server to stop mid-move (a crash, or a deploy at that moment), or a request that outlives its deadline.

`MovesOutliveTheConnection` ([middleware/moves.go](../../../middleware/moves.go)) lets every writing request run to
its end when the player's connection drops. It cannot carry a move past the server stopping (a deploy, a crash)
or past the request timeout (30 s). Found reviewing #507.

A plan now closes in the same transaction as the move that finishes it, so a stop can no longer leave such a plan
finished but resolving. A kickoff is not a move, and two still commit the plan as resolving and then close it
separately: Make War's resolve (`handler/plan_make_war.go`) and a fizzled re-aim (`handler/plan_reaim.go`). A stop
between the two strands the plan, and the owner turned down making the kickoff atomic (the comment above
`ResolvePlan` in `handler/plan_resolution.go`).

What is left of a move is what follows its commit: the festivity a duel was nested in is freed (it ignores a
resolved duel, and frees itself at the next guest's action), and the row state starts the next plan.
Loading the page computes the row state (`handler/phases.go`) but broadcasts nothing, and no button on the page
calls `/resolve`, so a table whose next plan is pending waits until some other action broadcasts the row state
(leveraging an asset, a chat nudge). The explosive finale's last row (its terminal advance, in
`broadcastRowState`) is the same. A repair would be a kickoff on page load or a periodic sweep: not built.

**A turn's end.** Preparing a plan or refreshing moves the focus marker in its own transaction; the pass's log
line and the row advance follow it (`finishFocusPass`, [handler/turn.go](../../../handler/turn.go)). A stop
between leaves the focus passed, no line for it and the row not advanced, until the next turn ends.
