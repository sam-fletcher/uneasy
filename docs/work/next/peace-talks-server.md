---
title: "Peace talks, server: a price per player, answers, a final offer, and picks after the peace"
order: 50
after: next/war-joined-only-in-its-turn.md
---

Build the rules in [RULINGS, Make War](../../rulings/plans/make-war.md), "Peace is one price per player", and the chat lines in
[Peace talks](../../decisions/screen-anatomy/peace-talks.md). The largest piece.

- **State:** each proposal needs its prices and its words (the first and the final: a changed word means no earlier answer
  matches), which step it is at, the row it was made on (so a proposer refused on a row can be told to pay; the table has no
  row today), and each player's one answer (accept, changed prices, refuse); after a peace, each open pick. Today: `war_peace_proposals` and its votes,
  `handler/plan_make_war_peace.go`.
- **Who must act:** the others while answering, the proposer for the final offer, whoever's answer doesn't match it, then
  whoever owes a pick. The picks hold the row after the war has ended, as spoils do (`await_surrender_claim`). Check
  `row_state.go`, `battleCostWaitees`, `waitingOn.ts`, the table title and the reminders.
- **An ended war with open picks must still be drawn,** or the row waits on a pick nobody can see. Each of these knows only
  spoils as the reason to keep an ended war: `ListActiveOrClaimedWarsByGame` (`db/queries/wars.sql`), and `WAR_GATE_KINDS`,
  `warsDraw`, `warGatePlans` and `warPanelHidden` (`frontend/src/lib/war/warGate.ts`). Also add the picks to
  `rowAdvanceBlockFromReads` (`handler/turn.go`), `handler/plan_aftermath.go`, and the cost-of-battle line a player with no main
  character is told (`ensureMainCharacterChoiceGate`, `handler/assets_main_character.go`).
- **Carrying it out:** reuse the effects for taking, breaking and leveraging, so the crown, a main character and a destroyed
  asset follow as elsewhere. Apply every price first, and only then look at who has nothing ("A war that leaves a player with
  nothing takes them out of every war"): if alice gives away their last asset and carol gives one to alice, checking in between
  would surrender alice from every other war for good. That step (`mwWithdrawEmptied`) needs every war locked
  (`LockWarsByGame`) ahead of the assets; today's vote locks only its own. A pick can leave a player with nothing too.
- **A price must still be payable when it falls due,** so close each way an asset can change first:
  - *Joining a younger war* and paying with a promised asset: closed: a newer war is joined only in its own turn (`warJoinWindow`).
  - *Spoils.* Nothing refuses an offer while spoils are untaken, so a player who surrendered in another war could lose a
    promised asset to them. Refuse the offer until they are taken: the row state already puts spoils first.
    With that, nobody in open talks can lose their last asset, so `mwAgreeIfNobodyLeftToVote` and the younger war's vote that
    waits on an older one (`mwVotePeaceInTx`, `waitsOnOlder` in `PeaceFlow.svelte`) may have no case left. If so, delete them;
    `TestMakeWarEmptied_AProposalWithNobodyLeftToVoteIsAgreed` offers peace with spoils untaken, and becomes a refusal.
    `TestMakeWarHTTP_TwoWars_YoungerProposalWaits` covers the same wait, for a game parked before the older war paid first: see
    Merge danger.
  - *Between the peace and an open pick.* Payments and offers in another war look only for an older war that *owes*, and this
    one has ended. Refuse them, and joining, until every pick is made, and put the picks above the cost of battle in the row state.
  - *Leverage:* refuse a number above what that player has unleveraged, in the offer, a suggestion and the final offer. No
    price takes an asset from a player who pays by leverage, so the number still fits at the pick.
  - Traced and closed already: refreshing, changing main character, plans and rolls can't happen in this step. An owner can
    still reword a promised asset or marginalia, or add one; the price follows the asset or marginalia, not its words.
- **If a check still fails** (a bug, not a case of the game), refuse the accept whole and change nothing, and log the fault.
  The player can still refuse, so the row isn't stuck. At a pick, let the player make as many as they can, and go on.
- **Joining mid-talks:** the three cases in the ruling.
- **It can land before the screens:** to today's screen, an offer with every price at nothing that is accepted by all, or
  refused by one, plays as now, bar that a proposer who is refused, or withdraws, can't propose again that row. Say so on that screen in this piece.
- **Merge danger:** a migration, and tables with an offer open when it deploys. Suggested, not ruled on: an open offer becomes a
  first offer with every price at nothing, and its accepts become answers, so nobody votes again. An open offer in a war with an
  older active war beside it is closed instead, and its proposer may offer again on that row: that is the one parked
  state the deleted wait was for. Count both in production first; if a game would lose its offer, tell the owner.
