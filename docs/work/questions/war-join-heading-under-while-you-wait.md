---
title: "What should the war join's heading say under \"While you wait\"?"
checked: "private DECISIONS, Several players acting (the optional move's heading: \"the move's own step heading, as it would read if the game were waiting on you\") and Make War's join rulings, which name the join's controls and button but no step heading. waitingOn.ts never waits on a joiner (an outsider is never a waitee), so the only labels the war has are its two step labels, the delay reveal and pay the cost of battle. Nothing settles which one, or a third, heads the join."
---

Below a watcher's copy of a war, an outsider's way in (Join otto, Join Wren, Stay out) now opens with
"While you wait" and then a step heading. The join has no heading of its own, so #286 uses the step
it belongs to:

- before the war has a row (the delay vote): **"The delay reveal"**;
- from the cost of battle on: **"Pay the cost of battle"**.

The second is accurate: joining then is paying the cost, and the main button says so. The first is
not: "The delay reveal" over a join control reads as if the player's move is the delay vote, which
they are not in.

Options: keep the two step labels, use "Join a side" for both, or "Join a side" in the delay vote and
"Pay the cost of battle" in the cost of battle. It is one string in
`frontend/src/lib/plans/stepLabels/make_war.ts` (`warJoinStepLabel`).
