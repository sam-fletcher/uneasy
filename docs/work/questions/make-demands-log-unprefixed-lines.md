---
title: "Should a roll-result line a Make Demands stand-in's step leads to also read \"At bob's demand, …\"?"
checked: "The 2026-12-06 ruling on the action log words a stand-in's steps as \"At bob's demand, alice …\" and gives no prefix to a third party acting in their own role. Principle 9 (What the demander knows) and the Make Demands entries in RULINGS say who reads and who receives, not how a result line is worded. None of them says whether a line that states how a roll or a plan landed, rather than a step someone took, counts as the stand-in's step."
---

The build prefixed every step a perform-steps winner takes in the preparer's place. Two lines
state a result rather than a step, and were left plain because nobody chose them:

- **Chronicle Histories' "Chronicle Histories succeeded — alice shapes the scene from history."**
  It follows the roll and names the preparer, whoever then takes the make steps.
- **Propose Decree's "The decree was enacted, signed by <signatory>: …".** It reports the
  outcome and names the signatory, who may be a stand-in's pick or a third party.

If you'd rather either carried the prefix when a stand-in's step caused it, each is one call to
`demandActor` in `handler/demand_log.go`. A result line has no single step to attribute, so a
prefix would have to name the winner of the perform-steps option in every such line.

(Decided by the ruling, not open: a victim's reply to a take and a veto stay plain, because
those players act in their own role.)
