---
title: "May a player with no peers conscript a new main character while a plan is still resolving?"
checked: "RULINGS 'Assets and main characters' read: the replacement gate waits for the plan to end (the invariant note), and replacing with a conscript is self-service with a stated cost, but nothing says when the conscript route may be used. DECISIONS 'Out-of-turn actions' read: no ruling on conscription's timing. Code read: ReplaceMainCharacterWithNewPeer and ensureOwesConscription in handler/assets.go check only the player's own assets, not whether a plan is resolving."
---

A player who loses their main character with no other peer to promote must conscript
a new one, and conscripting leverages every asset they own. The game doesn't make them
do it until the resolving plan ends: the replacement gate waits for that.

The conscript route itself doesn't wait. A player can conscript in the middle of a
plan's resolution. Their assets then become leveraged while that plan may still want
them (a stake, a die, a joiner's asset).

Which should it be?

- **Allowed any time,** as now. It's the player's own choice with a stated cost.
- **Refused until the plan ends,** matching the gate. The route returns "wait for the
  plan to finish" mid-resolution.

The answer also bounds `next/no-peers-peer-pickers.md`. If conscription must wait, a
player can be peerless for a whole resolution's remaining steps.
