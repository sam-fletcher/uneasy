---
title: "Peace talks, afterwards: leverage and unnamed breaks, the picks left open, and the treaty's lines"
order: 55
---

Built before the offer screens, so that every price works from the day players see one. The rules are in
[RULINGS, Make War](../../rulings/plans/make-war.md), "Peace is one price per player", the look in
[Peace talks](../../decisions/screen-anatomy/peace-talks.md).

## Server

- **Lift the two refusals** in `mwResolvePrices` (`handler/plan_make_war_terms.go`): leverage, never more than that player
  has unleveraged (checked in the offer, a suggestion and the final offer), and a break with no marginalia named, a blank
  asset included.
- **Lifting them in `mwResolvePrices` alone is not enough.** Also:
  - `game.PeacePrice` has no count of assets to leverage, so `CanonicalPrices` and `SamePrices` would store no number and
    call "leverage 1" and "leverage 3" the same offer.
  - `mwRefusalBody` reads every price that isn't a gift as a tear: a leverage price would print an empty one.
  - An unnamed break has no marginalia: `mwRefusalBody` would look up marginalia 0, so refusing it would fail.
  - `mwPay` reads a price with no marginalia as a gift, so nothing left to a pick may reach it.
- **Never pick for a player,** even when only one pick looks possible. An owner can add a marginalia in the middle of talks
  (`handler/assets_marginalia.go`), and a gift in the same peace can give the player leveraging another unleveraged asset.
  Either turns "only one outcome" into a real choice, and a rule that assumed it would then fail every accept.
- **Waits on the owner:** may a leverage pick use an asset gained in the same peace?
  ([the question](../questions/peace-pick-gained-asset.md))
- **State:** a table of open picks and a row state for the step, "Pay the price of peace", for everyone with a pick, all at
  once. The picks hold the row after the war has ended, as spoils do (`await_surrender_claim`). They rank above the cost of
  battle in `ComputeRowState` (`handler/row_state.go`) and `rowAdvanceBlockFromReads` (`handler/turn.go`), and until every
  pick is made no war pays, offers peace or is joined.
- **An ended war with open picks must still be drawn,** or the row waits on a pick nobody can see. Each of these knows only
  spoils as the reason to keep an ended war: `ListActiveOrClaimedWarsByGame` (`db/queries/wars.sql`), and `WAR_GATE_KINDS`,
  `warsDraw`, `warGatePlans` and `warPanelHidden` (`frontend/src/lib/war/warGate.ts`). Also `handler/plan_aftermath.go`,
  the cost-of-battle line a player with no main character is told (`ensureMainCharacterChoiceGate`,
  `handler/assets_main_character.go`) and `waitingOn.ts`.
- **A price must still be payable when it falls due.** No price takes an asset from a player who pays by leverage, so the
  number still fits at the pick. If a check fails anyway (a bug), let the player make as many picks as they can, and go on.
- **A pick can leave a player with nothing:** run `mwWithdrawEmptied` after each, which needs every war locked
  (`LockWarsByGame`) ahead of the assets.

## Screens

- **The picks:** `PT7-v-A-after` (which assets to leverage), `PT3-q-after-tear` (which marginalia to tear). The war has
  ended, so "What can happen?" is gone; the line under the button says the row goes on once every pick is made.
- **The treaty** on the Laws tab lists what each player paid under the written terms (`PT1-n-laws`), with a pick still to
  come worded as in [Public Record and Chat](../../decisions/screen-anatomy/public-record-and-chat.md). The prices agreed
  are stored on the accepted proposal (`final_prices`, or `prices` when there was no final offer).

No screen can ask for leverage or an unnamed break until `peace-talks-screens` lands, so a pick built here is reached only
by a hand-written request until then.
