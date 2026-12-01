---
title: "Decree: the council list says which asset each joiner leveraged"
order: 67
---

Board `R12StepDone` draws a joiner's line in "The council" as `lyn · leveraged *The Salt Ledger*`, so a joiner's
own "done" state reads as their part joining what the step has settled. The council list as built
(`decree/CouncilRoster.svelte`) names only the player (and "signatory"): `propose_decree`'s resolution
data holds the council as player ids, with no record of which asset each joiner leveraged. The die the
asset became is public on the roll's pool, but only once the roll opens.

Needs a server change (record the leveraged asset id beside each council member, and mask nothing: it is
public), so it was not done in the display-only watcher-copies PR (#197). Then show it in the list.
