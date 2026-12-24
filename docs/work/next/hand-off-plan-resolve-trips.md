---
title: "A plan resolving makes about 27 round trips before the next step (recount first)"
order: 74
---

**Recount before starting.** The figures below are from 2026-12-12. Since then plans close inside the move's own
transaction and several plans' moves became one save (#534 to #536), and the row state gained a read (#569).

Counted on a marred Exchange Courtiers that resolves from its `make-choice`
(5 players): 27 round trips before `row_state.changed`, about 0.7s in
production by the 25ms-per-trip model. Other plan types run their own effects,
so count the one you change (`row_state_trips` in the dev `db trace` line).

Seen in the chain:

- The plan is read twice on the way in and its dice roll three times.
- The row state is computed twice: once by `planAftermath`
  (`handler/plan_aftermath.go`) for the closing post's "Next: …" sentence, and
  again by `broadcastRowState`. `closePlanSceneIfAny` runs between them, so
  check the two cannot differ before reusing one.
- The result is written and the plan then re-read (`resolvePlan`).

Ending a scene (9 round trips) was left as it is.
