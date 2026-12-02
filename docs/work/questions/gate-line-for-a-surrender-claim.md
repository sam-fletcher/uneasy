---
title: "What should a player with no main character hear while a surrender claim is open?"
checked: "RULINGS 'Assets and main characters' (2026-12-01): the gate waits for the plan, the row's cost of battle or the phase. A surrender claim is none of the three, and the ruling doesn't name it. The war sections of RULINGS and DECISIONS 'Out-of-turn actions' were not read for this: they cover joining a war and the cost step, not the surrender claim's line."
---

Found while mapping the gate's refusal lines in `ensureMainCharacterChoiceGate`.

The gate ranks below the war gates, so an open surrender claim (`RowStateAwaitSurrenderClaim`) can hold the
replacement gate shut. The helper gives that case the plan line, "You'll choose a new main character once this
plan is over.", which the ruling doesn't say. The cost-of-battle line applies only to `RowStateAwaitBattleCost`.

Is the line right for a surrender claim, and if not, what should it say, or should the surrender claim wait
for its own line?
