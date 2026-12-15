---
title: "Guard the page's reads of the player's banked dice against answering out of order"
order: 322
---

The table page reads the viewer's unspent banked dice from three places, and
each writes the answer straight into `bankedDice` with nothing to say which
read is newest: `roll.leverage_added` (`ws-handlers.ts`, `RollLeverageAdded`),
`decree.council_joined` (`DecreeCouncilJoined`) and the page's resync
(`loadGameState` in `+page.svelte`). Two commits in quick succession send two
overlapping `listBankedDice` reads; if the older answer lands last, a spent die
reads as unspent again.

That is the same shape as the asset read found while diagnosing the roll
footer spec (`lib/assetReads.ts`):
the viewer's own row of the roll's list ("no dice left", `canAddDice` in
`rollFooter.ts`) and the grey copy a player with no dice left watches both read
`bankedDice`, so a late older answer would put back a die that is spent.

Not reproduced yet: it needs a player holding a banked die (Clandestinely
Liaise's leverage partner, or a decree council seat). Build the red check the
way `roll_held_reads.spec.ts` does (hold the `banked-dice` answer with
`route`), then apply the newest-started-wins rule that `lib/latestOnly.ts`
already holds, across all three writers. `DiceRollPanel.svelte` also writes
`bankedDice` itself after a spend; decide whether that write needs to count.
