---
title: "The Shake-Up's rolls fall in the roll's sheet"
order: 343
---

Ruled in [The roll's sheet](../../decisions/screen-anatomy/the-rolls-sheet.md), "How the dice fall", last points
(owner, 2026-12-27; board `D4-15`, on a private canvas).

**Today a player never sees the dice they rolled:** the next player's roll, or the spending, opens in the same request
(`handler/shake_up_rolls.go`), so Play jumps straight to it.

- "Roll the dice" opens the sheet with the dice already shaking, with no second button. The next step is already open
  underneath: the next player's roll or, after a category's last roller, the spending.
- No difficulty and nothing against, so no empty spaces: "TOKENS", "One for each different face", then "YOUR DICE".
  Every number shows first, then a beat, then a new face goes up and a repeat stacks behind its twin. At the foot: "3 tokens", "for Esteem", "Next, bob rolls." and
  "Back to the table". A category's last roller hands over to the spending, not to another roll, so theirs reads
  "Next, the spending starts, with carol." (or "with you", and then the button is the spending step's heading).
- The sheet's title follows the plans' new one: the die mark and "The roll · Esteem".
- `currentRoll` returns only the open roll in the Shake-Up, so the sheet reads its own by id.
- The chat's line for these rolls is its own (`EmitShakeUpRolled`: "… rolled 4 dice → 3 distinct faces → …") and
  carries no roll id. To hide its result and open the sheet from it, as for a plan's roll, new posts need the id.
  Older ones stay plain. Add these rolls to the list of rolls a player hasn't seen (`db/queries/roll_seen.sql` leaves
  them out: it joins `plans`, and they have none), with a migration that marks every one resolved by then as seen.

**Drawn only from the roller's seat.** The ruling lets anyone looking at Play watch the dice land, and rolls come
quickly here. Look at a whole Shake-Up as a watcher before building, and ask the owner if a sheet for each roll is too
much. A player who comes back gets no sheet: no plan is being resolved.
