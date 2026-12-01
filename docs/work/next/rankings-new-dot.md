---
title: "Rankings: a blue dot on the podium when the ranks update"
order: 83
after: next/rankings-sheet.md
---

**Ruled 2026-12-01** on the private canvas, page `r15`, board `R15-51-dot`; the private decisions
file, "Screen anatomy" → "Rankings".

- The podium button (from `rankings-sheet`) carries the blue "new since you looked" dot on its
  corner (`shared/NewDot`, the corner placement the Marks work uses) once the ranks have changed
  since the player last opened the Rankings sheet: at the Prologue's end and after the updates at
  rows 4, 8 and 12.
- Opening the sheet clears it, on either chip.
- Shake-Up bumps don't light it: the Shake-Up screen shows them as they land.
- Store it like Laws and Rumors: a fourth per-player marker read by `GET /tables/{id}/seen` and moved
  by a new `PUT /tables/{id}/seen/rankings`, so the dot agrees across devices by the same
  catch-up-on-return rule (`onForeground`). The marker can be the last update the player has seen
  (0 for the Prologue's, then 4, 8, 12).

Suggested model: Sonnet (a migration and a server marker). Done looks like: at 375px, the update after
row 4 lands and every player sees the dot on the podium; opening the sheet clears it for that player
only, and a second device of that player loses it on return.
