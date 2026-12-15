---
title: "Two rare ways a step can still go before the next one is known"
order: 76
---

Both are in the hand-off gate (`frontend/src/lib/handOff.ts`). Both were read
from the code in review and neither was reproduced.

- **A row state that was already on its way can release a held read early.**
  `releases()` lets go on any row state that doesn't name what the read takes
  away. An `await_dice_roll` (it carries only `roll_id`), or an
  `await_surrender_claim` naming a different claim, sent before the change the
  read saw, names nothing of it, so the read applies and the blank returns until
  the real row state lands. It needs two actions inside one socket lag.
- **A war list that fails to load empties `wars` at once**, even while that war
  holds the row (`refreshWars` in `MainEventView.svelte`), so the war's panel
  goes with nothing to replace it. Emptying on failure is deliberate for the war
  band and its sheet (`keepOpenWar` in `lib/warGate.ts`; `make_war.spec.ts`
  pins it), so a fix has to keep that.
