---
title: "Make War: a late joiner added to an open delay vote takes no plan lock, so it can change the total after the last face counted it"
order: 75
---

`mwJoinDuringDelayVote` (`handler/plan_make_war_join.go`) adds a war participant and a delay-reveal entry for
a free joiner while the vote is open, with no lock on the plan. The delay reveal's faces are now submitted
under the plan's row lock (`submitDelayFace`, `handler/reveals.go`), but a join that lands as the last face
is submitted can add its entry after that request has counted "submitted" against "total": the reveal then
closes without the joiner's face, or closes first and leaves the joiner's entry pending on a completed reveal.

**The fix** is the same shape: `LockPlanForUpdate` first in one `deps.InTx` transaction, re-read the reveal
through the transaction's queries, refuse the join (409) when the reveal has completed while it waited, add the
participant and the entry, and announce after the commit (`hub.Manager.Hold()` for anything broadcast inside).
Cases: a join and the last face at once (a fresh game per round); two joiners at once; a join after the reveal
completed; a refused join leaves no participant and no entry.

**Model:** Sonnet: a concurrency fix with the pattern already written; the brief should name the lock mode
(`FOR NO KEY UPDATE`, via `LockPlanForUpdate`) and say never to lock `games`.
