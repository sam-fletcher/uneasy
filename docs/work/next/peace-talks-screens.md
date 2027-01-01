---
title: "Peace talks, screens: the price rows, the players' tabs and the final offer"
order: 60
after: next/peace-talks-after-the-peace.md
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

## From the server piece

- The moves are `propose-peace` (terms, prices), `answer-peace` (the offer's number, accept, changes with the whole list of
  prices, or refuse), `final-peace` and `withdraw-peace` (`handler/plan_make_war_peace.go`). A price is `game.PeacePrice`.
- A war's state carries the offer's `step`, `offer` number, `first` and `final` offers, each player's `answers` with the
  prices they stand for, `waiting_on`, and the war's `peace_barred`.
- Today's page still accepts and refuses through `vote-peace`, which can't accept an offer with prices, and reads the
  `awaiting` field. Delete both, and `waitsOnOlder` in `PeaceFlow.svelte`: no offer can be open behind an older war that owes.
- A refusal's log line says "refused"; today's button says "Reject".
- Today's page says what shuts a player out, and the new screens must keep saying it: under "Propose peace"
  (`war/BattleCostForm.svelte`), with the chip shut for a barred player; above Withdraw (`war/WithdrawPeace.svelte`); and
  in place of the payment form while spoils are untaken (`waitsOnSpoils`, `war/CostOfBattle.svelte`).
- The step's label (`peaceVoteLabel`, `frontend/src/lib/war/warGate.ts`) says "vote on the peace proposal" at every step of
  the talks, which is wrong for a proposer writing the final offer.
