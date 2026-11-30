---
title: "Propose Duel: the roll panel makes the preparer the make's winner, so a stand-in can't claim"
order: 88
---

`plans/duel/RollPhase.svelte` (lines 48-56) sets `winnerID` to `plan.preparer_id` on a make, and
`amWinner` from it. The server (`plan_propose_duel.go`, the make branch) gives the take to
`AssetRecipientForPlan`, and the rulings give a perform-steps winner the choice of which staked
assets a make takes. So with a Make Demands stand-in:

- the stand-in sees no claim form (`amWinner` is false) and the preparer sees one the server refuses;
- "X takes N stakes" names the preparer where a keep-assets winner receives them.

Fix with `planActors` (`plans/shared.ts`): the decider owns the claim form on a make, and the
recipient is who "takes" in the line. A mar is unchanged (the target wins). Render it from every
seat with `plans/standInFixture.ts`. Found while building `planActors` (#165), which left the file
alone because another session was editing it.

**Model:** Sonnet.
