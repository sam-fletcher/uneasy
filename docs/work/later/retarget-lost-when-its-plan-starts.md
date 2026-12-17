---
title: "A retarget that lands as the target plan starts resolving can be saved over"
order: 353
---

**Rare:** needs a retarget within the moment its target's resolution starts.

`startPlanResolution` ([handler/plan_resolution.go](../../../handler/plan_resolution.go)) flips the plan to
resolving and then hands `OnResolve` the copy of the plan it read before the flip. A Make Demands winner may
settle a plan's aim while it is pending, so a `demand-retarget` can commit between that read and an `OnResolve`
that saves `resolution_data` from the old copy: the aim's flag, and a liaison's new partner, are gone, with the
winner told it worked. Read in the code, not reproduced; the window is the kickoff itself.
