---
title: "Server: close the races on the plan-resolve and pass-focus routes"
order: 66
---

Found reviewing #182. All of this predates the row-state gates, which did not make it worse and
do not fix it. The first two are one root: both gates read `ComputeRowState` outside a
transaction.

- **`/resolve` racing the auto-kickoff.** A `/resolve` that lands while `broadcastRowState`'s
  auto-kickoff is starting the same plan can run `OnResolve` twice. The one-open-roll partial
  index (migration 035) catches only plans whose kickoff makes a roll; one that does something
  else (Make War, for one, resolves at kickoff) is not caught. Make `setPlanStatus` in
  `kickoffPlanResolution` a pending-only update (`... WHERE status = 'pending'`) and treat zero
  rows affected as "already started", 409 from the route, a no-op from the auto-kickoff.
- **Two concurrent `/pass-focus` calls can both move the marker.** Both read the focus holder,
  both pass the allowlist, both call `SetFocusPlayer`. Make the move conditional on the holder
  still being the caller (`UPDATE games SET focus_player_id = $new WHERE id = $1 AND
  focus_player_id = $old`) and refuse on zero rows. `autoPassFocus` has the same shape.
- **`/resolve` as a retry is nearly useless.** Its doc says it re-triggers a failed `OnResolve`,
  but `kickoffPlanResolution` marks the plan `resolving` before `OnResolve` runs, so after a
  failure the plan is no longer `pending` and the route answers 409. Either make the kickoff
  atomic (status flip and `OnResolve` in one transaction, so a failure leaves it pending) or
  say plainly the route has no recovery job and decide whether it should exist at all. The
  e2e helpers and tests still call it, so changing that is a decision, not a cleanup.

Write a failing test for each before the fix. **Model:** Sonnet.
