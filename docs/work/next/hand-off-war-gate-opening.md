---
title: "A war's hold on a row may open over an empty column"
order: 75
---

The hand-off gate (`frontend/src/lib/handOff.ts`) keeps a step on screen until
the row state says what replaces it. This is the other direction: a row state
that opens a war's hold (`await_battle_cost`, `await_surrender_claim`) draws
the panel only once the wars it names are on the page, and they are fetched
apart (`refreshWars` in `MainEventView.svelte`, `refreshWar` in
`MakeWarPanel.svelte`).

Read from the code, **not reproduced**: when the hold opens, the heading may
stand over nothing, or over the ordinary play area, for a request or two. Start
with a frame check in `frontend/tests/e2e/step_handoff.spec.ts` that records a
row advance into a cost of battle (`warAtCostRow` shows the setup), on time and
with `late`.

Also never checked in a browser: what `reveal.complete` does to a delay vote's
panel ahead of its row state.
