---
title: "Every war screen in one order, with the two sides beside the casus belli"
order: 40
---

Build [The war's screens](../../decisions/screen-anatomy/the-wars-screens.md), which holds the order, the headings and the
reasons. Screens only: no server change, and nothing in it needs the peace talks, so it goes first. The boards
(canvas linked there) are `PT7-v-A-vote`, `-cost`, `-watch`, `-spoils`, `-sheet` and `-three`; leave out their peace-talks parts.
The decision also places the lines the boards don't show (the war is over, the older war pays first, who is choosing spoils,
"Accepted by").

Where it lives: `MakeWarPanel.svelte` sets the order; `war/WarStatus.svelte` holds the sides and "What can happen?";
`war/CostOfBattle.svelte` the payers list; `war/BattleCostForm.svelte` the order of the picks (the join form uses it too);
`war/SurrenderClaims.svelte` the "Spoils of war" heading; `war/PeaceFlow.svelte` the written terms, as a `QuotedText`;
`MainEventView.svelte` the two `WarName`s that go. Update the style files that describe these (`play-steps.md`, `war-band.md`).

Look at it with names long enough to wrap, four players against one, and a player who surrendered in a war that goes on.
