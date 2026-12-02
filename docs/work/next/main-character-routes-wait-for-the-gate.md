---
title: "A player with no main character replaces it only at the replacement gate: refuse conscript and promote before it"
order: 75
---

The owner ruled (2026-12-01) that a player left with no main character keeps playing without one until the
plan, the row's cost of battle or the phase is over. That is when the replacement gate
(`RowStateAwaitMainCharacterChoice`, from `mainCharacterChoiceGate` in `handler/row_state.go`) opens.
The gate's placement already does this. What's missing is that the server lets both routes run early:

- **Conscript.** `ReplaceMainCharacterWithNewPeer` (`handler/assets.go`) runs at any time.
  `ensureOwesConscription` checks only that the player has no live peer, never the row state.
- **Free promotion.** `applyMainCharacterChange` (`handler/assets_main_character.go`) checks the swap
  window only `if oldMC != nil`. So a player with no main character can promote another peer mid-plan,
  and in the Shake-Up.

No screen offers either route outside the gate, but the server accepts both. A player could time a
promotion to dodge or absorb a festivity "break yourself", which is a hidden power.

**Do:**

- Both routes respond 409 unless `ComputeRowState` returns `RowStateAwaitMainCharacterChoice`. That one
  check covers the Shake-Up too, where the owner ruled that no replacement happens at all. A player left
  without a main character there stays without one to the end.
- Write the message for the player who has no main character, in the house voice. For example: "You'll
  choose a new main character once this plan is over." In the Shake-Up, say it won't happen this game.
- Leave the swap window (`mainCharacterSwapOpenStates`) alone. It governs replacing a main character
  who is still there.
- Check that the retinue never offers the promote or conscript action outside the gate, including in the
  Shake-Up. Grep `MainCharacterChoicePanel.svelte` and the retinue's promote control.
- Integration tests, one per case:
  - mid-resolution: both routes refused;
  - at the gate: both routes succeed;
  - in the Shake-Up: both routes refused.

**Verify:** take a player's only peer in a dev game (Exchange Courtiers' make is the shortest route).
Using the drive-plan skill, check at 375px:

- the peerless player during the rest of the plan: no conscript panel, and the route is refused;
- every player once the plan ends: the gate, with the conscript panel for the peerless player.

**Model:** Haiku. Every decision is made, and the change is two guard clauses plus tests.
