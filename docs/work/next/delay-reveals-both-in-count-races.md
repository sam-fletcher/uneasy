---
title: "Delay reveals: two faces submitted at once can each count one face, or both finish the reveal"
order: 74
---

Found by the liaise-write-races session (`notes/xenodochial-wing-d616e3.md`), by reading; not reproduced.

`SubmitReveal` (`handler/reveals.go`, POST `/api/reveals/:id/submit`) serves the three simultaneous reveals.
The liaison's redelay reveal now has its own locked transaction (`clSubmitRedelay`); the two **delay** reveals
(`liaise_delay` and `make_war_delay`, the prepare-time dice that decide which row a plan lands on) still take
the old shape: record this seat's face, then count `CountRevealEntriesSubmitted` against `CountRevealEntries` on
the pool, outside any transaction. Two seats submitting together can each count one face, so neither finishes
the reveal and the plan waits with no row; or each count two and both call `finalizeReveal`, which applies the
delay result (`applyLiaiseDelayResult` / `applyMakeWarDelayResult`) and passes focus twice.

**The fix:** the shape `clSubmitRedelay` uses: `LockPlanForUpdate` on the reveal's plan first in one `deps.InTx`
transaction, the face write and both counts through the transaction's queries, `SetRevealComplete` inside it so
only the second face in finalizes, and the delay result and the focus pass after the commit. Both delay reveals
carry a `plan_id`; check `make_war` and `liaise` prepare paths for a plan that does not exist yet when the reveal
is created.

**Done when:** an integration test submits both seats' delay faces at once (fresh game per round) and the plan
lands on its row exactly once every round, for each of the two reveal types; it fails on `main`.
