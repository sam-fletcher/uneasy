---
title: "Can Host Festivity's end-event and Make War's join deadlock on one player's assets?"
checked: "DECISIONS, RULINGS and DESIGN_PRINCIPLES searched for lock order and deadlock: only an unrelated Make Demands completion-gate entry turns up, so no ruling covers it. Read notes/objective-hofstadter-e1f8af.md (where the clash was first recorded) and the code on both sides (hfEndEventInTx, mwJoinInTx, LockAssetsByOwner, ComputeRowState precedence). This is an engineering risk, not a rule or design call, so nothing in the rulings settles it."
---

`end-event` breaks or moves several of one player's assets inside one transaction that already holds the
festivity's plan row. Make War's join takes `LockAssetsByOwner … ORDER BY id FOR UPDATE` on the joiner's
assets with no plan lock. A cycle needs the join to hold one of a player's assets while `end-event` holds a
later one and waits for the first.

Judged not reachable, not proved. The join checks its window (`mwJoinWindowOpen`: the row state must be the
cost of battle, which outranks a resolving plan in `ComputeRowState`) before it calls `LockAssetsByOwner`, so a
festivity that is resolving with no cost owed refuses the join before it locks anything. The only way in is a
battle cost owed while a festivity is resolving, which the normal flow does not produce (costs are paid before a
plan starts). The join also takes the war row, which no festivity route touches. If the cycle did form, Postgres
fails one side with a 500 rather than hanging.

**Not checked:** the order in which `end-event` updates a player's assets (it breaks the abandoned peers, moves
claimed drafts and settles drafts; nothing sorts them by id, and I did not read the order). Nor was a deadlock
forced.

**Decision for the owner:** leave it on the window argument, or ask for the end-event to touch a player's assets in
id order (cheap, and it closes the cycle even if the window argument is wrong).
