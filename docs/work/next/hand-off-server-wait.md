---
title: "A turn's end waits up to 1.7s on the server's own work before the next step"
order: 74
---

A step is drawn when `row_state.changed` arrives, and the server does all of a
request's database work first. With about 25ms added to each database round
trip (roughly production's), the wait from a hand-off's first message to its row
state was 0.07–0.14s when a scene ends, 0.3–0.4s when a plan resolves, 0.4–0.75s
when a turn ends, and 1.7s when the turn advances the row across a ranking
update (5 players). In the last, about seven chat lines are written one by one
between the focus passing and the row state (`finishFocusPass`,
`advanceRowFromRead` in `handler/turn.go`).

The screen no longer goes blank in that time (`frontend/src/lib/handOff.ts`
keeps the old step up), but the next step is no quicker. Measure against
production before changing anything: the numbers above are simulated.
