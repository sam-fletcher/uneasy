---
title: "Should /resolve really recover a failed OnResolve, or should the retry job be dropped?"
checked: "DECISIONS (facilitator-powers removal) read: it keeps pass-focus and resolve as the two recovery routes, 'each recovers from a defect', so it assumes resolve can recover one and does not say how. RULINGS and DESIGN_PRINCIPLES searched for the kickoff and for retry: nothing on either. So the choice below is open, and dropping the job reverses a recorded reason."
---

Found reviewing #182; the two races beside it are fixed in the same PR as this file. This one
is left as it was, because it is a decision.

## What happens today

`POST /plans/{id}/resolve` says in its doc that it re-triggers a failed `OnResolve`. It cannot.
`kickoffPlanResolution` flips the plan from `pending` to `resolving` *first*, then runs
`OnResolve`. If `OnResolve` returns an error, the plan is already `resolving`, so:

- the route answers 409 ("plan is not in pending status") to every retry;
- the table's row state is `plan_resolving`, waiting on the preparer, with whatever `OnResolve`
  had not yet done (a roll, a pre-roll step's seed data) missing;
- nothing in the UI calls `/resolve`. Only the e2e helpers do, and they all tolerate the 409.

So today the route's only live use is starting a plan the table is waiting to start, which the
auto-kickoff already does.

The pending-only status flip in this PR does not change that: a failed `OnResolve` still leaves
the plan `resolving`.

## Option A: make the kickoff atomic

Run the status flip and `OnResolve` in one transaction, so a failure rolls the plan back to
`pending` and `/resolve` really is a retry.

- For: it makes the doc true, and the recorded reason for keeping the route ("recovers from a
  defect") holds.
- Against: `OnResolve` runs through `PlanDeps`, and the twelve handlers broadcast, post log lines
  and open plan scenes inside it. Those would fire for work that then rolls back, so each
  would have to move after the commit, or the transaction would have to carry them. That is a
  change in every plan handler's `OnResolve`, which the plan-handler sessions are editing.
- A failed `OnResolve` is a database error, so it will mostly fail again on the retry.

## Option B: drop the retry job

Say plainly that `/resolve` has no recovery job: fix the doc comments to match (this PR already
corrects the two that claim a retry), and decide later whether the route stays at all.

- For: nothing to build, and no risk to the plan handlers.
- Against: a failed `OnResolve` then has no recovery from inside the app, and the table sits in
  `plan_resolving` until someone repairs the row by hand. It also reverses the line in DECISIONS
  that keeps the route for that reason.
- If the route goes, the e2e helpers that call it and tolerate the 409 need their calls removed
  with it.

## Recommendation

**B now, with A kept as a follow-up only if it ever happens.** I know of no report of an
`OnResolve` failing, so the cost of A, a change across all twelve handlers,
buys a recovery for a case that has not occurred. The auto-kickoff logs a failure at error level
("auto-kickoff failed"), so it would be seen if it did. If you agree, the route can stay as the
gated way to start the plan the table is waiting on, with its doc corrected, and the DECISIONS
line should stop calling it a recovery route.
