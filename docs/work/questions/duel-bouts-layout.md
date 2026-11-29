---
title: "Propose Duel: a cleaner layout for the bouts (a design board of its own)"
checked: "The private decisions file's 2026-11-29 block, which ruled the call, the tray's dice and the won dice and moved the layout here; the Play-tab ruling on whose die an edge shows. None settles the layout."
---

The bouts screen (`plans/duel/BoutsPhase.svelte`) lines up every die in rows: each side's stakes, the
"Set aside" tray, and each side's dice won for pool and for interference. The owner finds it confusing
with so many dice in a line. Ideas to try: two columns, one per duellist; the dice still in play apart
from the ones already used; or something else.

Already ruled (2026-11-29), as a starting point the board may revisit: the call is plain step text, a
tied die in the tray is solid, and a won die keeps the colour of the player who rolled it.

It was never mocked up from a live game. Reach it with `cmd/plandriver setup propose_duel` and the
`drive-plan` skill; a tied bout takes forcing the dice.
