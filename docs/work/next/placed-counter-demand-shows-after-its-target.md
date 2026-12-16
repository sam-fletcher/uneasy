---
title: "A counter-demand placed at once shows after its target on the public record until a reload"
order: 354
---

A counter-demand takes its target's `row_order` and the target moves down one
(`createCounterDemand`, [handler/plan_make_demands_counter.go](../../../handler/plan_make_demands_counter.go)).
Only the new plan is announced, so an open page has both at one `row_order` and its stable sort
(`upsertPlanIntoRecord`, [ws-handlers.ts](../../../frontend/src/routes/table/[id]/ws-handlers.ts)) leaves the
target first. The record then reads as though the target resolves before the demand against it. The held
counter's preparation is right: it answers with the moved plan.
