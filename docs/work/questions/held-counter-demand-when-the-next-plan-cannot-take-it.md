---
title: "When the next plan can't take a held counter-demand, which plan does it land on?"
checked: "docs/rulings/plans/make-demands.md: the counter 'is taken by the target's next prepare even if that's rows away', Make War can't be demanded against, and a demand can't target a demand. Principle 9 and the decisions index add nothing on it. None says what happens when that next prepare is one of those, or has no row yet."
---

Bob has deferred a counter-demand, so it is owed against Ann's next plan.

1. **She prepares Clandestinely Liaise.** It has no row until both sides choose a delay. Does Bob's demand land
   on this liaison once it has a row, or on the plan she prepares after it?
2. **She prepares Make War or Make Demands.** Neither can be demanded against here. Does Bob wait for the one
   after?

**Built (unchanged):** in all three cases Bob waits, and it lands on the first later plan of Ann's that has a row
and can be demanded against (`answerPendingCounterDemand`,
[handler/plan_make_demands_counter.go](../../../handler/plan_make_demands_counter.go)).
