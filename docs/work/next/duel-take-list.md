---
title: "Propose Duel: the take is the list of staked assets, with no take-or-spare layer"
order: 98
---

After the final roll, the winner who has a choice now sees two buttons first ("Take all 2 staked
assets" / "Spare alice"), or a picker with a second button beside it. The page is short now, so the
owner wants the list of the loser's staked assets shown at once, with one main button whose label
follows the pick (`plans/duel/RollPhase.svelte`).

The ruling on the count still holds: on a make the winner takes exactly the result's number of
staked assets, and must; on a mar the opponent takes exactly the difficulty, or spares the loser,
all or nothing. So the button reads:

- nothing picked, on a mar: "Spare alice";
- some picked but not the full count: disabled, saying how many more ("Pick 1 more");
- the full count picked: "Take 2 staked assets".

A make with no choice to make (it takes everything, or nothing) still settles itself with no
screen. A mar whose count is every staked asset gets the list too: pick them all to take them.

Start it after PR #164 merges (it edits the same file). Take `duel-roll-phase-stand-in` in the same
session: it fixes who owns this form on a make.

**Model:** Sonnet.
