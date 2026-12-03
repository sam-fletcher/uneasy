---
title: "If the Liaise follow-up meeting can't be created, should the last redelay face fail, or should the liaison finish without it?"
checked: "RULINGS (Clandestinely Liaise, dice-delay plans) and DESIGN_PRINCIPLES read: they rule on how the follow-up row is chosen and what happens past row 13, not on a database failure while creating the plan. DECISIONS 'recurring bug shapes' read: nothing on partial failure. So it is open."
---

The redelay now finishes the liaison in one transaction: the reveal completes, the follow-up meeting is
created, the phase moves to done and the plan resolves, or none of it happens (`clFinishRedelayInTx`).
Before, creating the follow-up was best-effort: if it failed, the liaison still finished and the log said
"The pair arranged to meet again" about a meeting that was never made.

Inside a transaction a failed statement aborts the rest, so the choice is now forced: **(a)** the second face's
submission fails with a 500, nothing is committed, and either seat resubmits (what #237 does); or **(b)** the
follow-up is created in its own transaction after the liaison finishes, so a failure leaves the liaison done with
no follow-up and a line saying why. (a) keeps the table and the record agreeing and costs a retry; (b) never
blocks the ending and can lose the meeting.

The failure is a database error (no row to create the plan on, an insert failing), not a game situation, so it
should be rare. Both options are reversible code changes.
