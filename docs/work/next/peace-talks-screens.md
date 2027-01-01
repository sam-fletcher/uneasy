---
title: "Peace talks, screens: the price rows, the players' tabs and the final offer"
order: 60
after: next/peace-talks-server.md
---

Build [Peace talks](../../decisions/screen-anatomy/peace-talks.md) on the server piece, in the order set by
[The war's screens](../../decisions/screen-anatomy/the-wars-screens.md) (the war screens are already built in that order;
`war/WarOpening.svelte` is the top of each).

Boards to build from, on the canvas linked there. Where two differ on the top of the screen, `PT7` wins.

- **Offering:** `PT7-v-A-offer` (shut), `PT3-q-offer-open` and `-give` (a row open), `PT3-q-brk-row` and `-rownamed` (a break).
- **Answering:** `PT7-v-A-ans`; the main button's three wordings, `PT5-s-ans-first`, `-agree`, `-change`.
- **The final offer:** `PT7-v-A-fin`, `PT5-s-fin-alice`, `-open`, `-own`; five players, `PT5-s-five`; a joiner, `PT5-s-join-bob`.
- **The last answer:** `PT7-v-A-last`.
- **Not drawn:** the proposer editing the written terms in the final offer, and the last answer saying they changed and what they were.

Before building the tabs, look at the two the app has (`PaneTabs.svelte`, and `MentionMenu.svelte`, which the boards copy).
Keep a half-written offer or answer through a reload, as the terms are kept today (`useSavedText`). "What can happen?"
(`WAR_BUFFET`) and Help describe the old vote: check their words.
