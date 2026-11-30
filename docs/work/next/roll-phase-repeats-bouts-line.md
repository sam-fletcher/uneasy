---
title: "Duel final roll: stop repeating what the bouts line now says"
order: 65
---

`components/plans/duel/RollPhase.svelte` (the "The final roll" group, around lines 130-147)
still writes the dice-pool sentence ("alice's 4 dice form the actor pool; bob's 2 form
interference") and the lost-on-a-tie sentence ("The final bout was a tie, so the 2 dice set
aside were won by nobody…"). `BoutsLine` now says the same facts once, in the step's finished
lines: "Bouts: hal won 2 dice, ivy won 4, 2 lost on a tie". By the rule that a fact is
drawn once and named in words anywhere else, trim the roll phase to what only it says (the
take and its pick), and re-check its tests and the e2e final-tie spec.
