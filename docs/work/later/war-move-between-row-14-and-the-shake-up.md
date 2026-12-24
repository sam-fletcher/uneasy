---
title: "Make War: a move sent between row 14 and the Shake-Up's phase change is still taken"
order: 367
---

The war moves are refused by the game's phase (`warMovesClosed`, `handler/plan_make_war.go`), and `join-war` by its
window, which needs the phase to read `main_event` (`mwJoinWindowOpen`). The hand-off to the Shake-Up is not one step:
`advanceRowFromReadThen` moves the record to row 14, then `BeginShakeUp` makes several writes of its own before it sets
the phase. Between the two the game reads `main_event` on row 14, where a war still running has nothing paid: a cost of
battle or peace terms would be taken, and an outsider could join, paying their way in.

The join was tried on 2026-12-24, with the row set by hand, and answered 200; the rest is read in the code. It needs a
tap from a stale screen inside those milliseconds. A fix would make the row and the phase change together, or refuse
war moves and joins past the record's last row.
