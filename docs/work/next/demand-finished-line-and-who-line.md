---
title: "A demanded plan: the demand as one finished line, and \"demanded from ravi\" in the who-line"
order: 120
---

Build from [A demand on someone else's plan](../../decisions/screen-anatomy/a-demand-on-someone-elses-plan.md),
its bullets on the finished line, the who-line and red, and the boards on the canvas it names: `ST2-00` to `ST2-03` (the line shut and open,
and its wording for each kind of demand), `ST3-00` and `ST2-10` (the who-line).

**Today.** `plans/demand/TargetPlanDemandOverlay.svelte` mounts `DemandBanner.svelte` in each of the ten plan
panels that can be demanded, so the demand is a block of prose inside every step, repeated, and some of it goes
stale as the plan moves on. The who-line (`shared/StepHeading.svelte`) names who the step waits on and nothing
about the demand.

**What to build.**

- **One finished line for the demand**, after the preparation line and before the roll's line, marked with the
  demand's hand (`LogMark`, family `demand`) in red. Shut, it reads as on `ST2-03`, and a pair the board didn't draw follows the block's joining rule. Open, it lists the four
  draws with who holds each; a draw that does nothing on this plan reads "N/A". It is a record, so it is third
  person on every screen (design principle 10).
- **The prose block goes** from every step: `DemandBanner.svelte` only. `RetargetForm.svelte` and
  `LeverageForm.svelte`, which the same overlay mounts, are steps and stay. The banner's ", and the roll waits
  until they say" and ", and the plan waits until they say" go with it; the who-line says it instead (the
  open-roll bullet below). Anything else in the
  banner that a step still needs and that isn't one of the four rows is a finding to report, not something to
  keep quietly.
- **The who-line's red words**: a red hand and "demanded from <preparer>" after the names, "demanded from you"
  on the preparer's own screen, whenever the player the step waits on is acting under the demand and not in a
  seat of their own. On "Your move" and "Waiting on" alike, and with "· also …". When the step waits on two players the words
  follow the name they apply to. When the line doesn't fit 375px it wraps, and "☞ demanded from ravi" (the
  hand, the two words and the preparer's name) moves to the second line as one piece, never split. Measure it with 20-character names (the cap) and say in
  the PR which combinations wrap: the block's figure is an estimate.
- **On an open roll, the player who still owes the demand's target or leverage choice is named first**, with
  the red words after their name: "Waiting on sol ☞ demanded from ravi, kit and others", and for a player who
  hasn't pressed Ready either, "Your move · also sol ☞ demanded from ravi". Today the open roll's state comes
  first and lists everyone not ready in the roll's own order (`diceRollGate` and `diceRollActingPlayerIDs` in
  `handler/row_state.go`; `frontend/src/lib/waitingOn.ts` takes the names from the row state's
  `acting_player_ids`), so sol can fall under
  "and others". Once sol has chosen, the words go and sol takes the ordinary place. Before a plan's first step
  (Propose Duel, Clandestinely Liaise) the row already waits on sol alone and needs only the words. The copy a
  watcher sees is the first-named player's screen (`copyOf` in `frontend/src/lib/stepHeading.ts`), so a ready
  player is then shown sol's: drive it and show that screen in the PR, since the board only read the code.
- **Two more lines lean on the banner and change here.**
  - `ClandestinelyLiaisePanel.svelte` and `ProposeDuelPanel.svelte` say "sol, the Make Demands winner, is
    settling who ravi meets. The liaison begins once they have." (and the duel's twin). That choice comes before
    the plan's first step, the row waits on sol alone, and the who-line then reads "Waiting on sol ☞ demanded
    from ravi" over the step's label, so the sentence goes.
  - `DiceRollPanel.svelte` tells the Make Demands winner "The roll waits for your Make Demands choice: …. Make
    it in the Demand section; Ready comes after." The "Demand" heading it points at is the banner's. Proposed,
    not ruled: each form opens with its own step label as a sub-heading, and the notice names that label. Show
    it in the PR's screenshots. `DiceRollPanel.test.ts` (the `heldDecisions` case) tests the notice.
- **The hand is red in the Events log too**, as war's helmet is. The ruling is "red wherever the hand
  appears", so it stays red on an important line, whose other marks turn gold (`.log.important .log-mark` in
  `ChatPanel.svelte`).
- **Docs this makes stale**, to update in the same PR: `docs/style/components/log-marks.md` (the hand's
  colour), `docs/style/colour.md` (red's jobs) and any style page that describes the demand's prose block.

**Order with two older items that edit the same files.**
- `next/exchange-courtiers-waits-on-target-with-no-peers.md` changes who Exchange Courtiers' opening step waits
  on (`ResolvingWaitees`, `frontend/src/lib/waitingOn.ts`), and names the Make Demands stand-in there. It goes
  first, whatever its `order` says. If it has not merged when this starts, do it here, and delete its file: the who-line's red words then
  have the right player to follow.
- `next/plan-reads-another-plans-roll-as-none.md` changes which roll a plan's panel and step heading read
  (`PlanPanel.svelte`, `lib/plans/stepLabel.ts`). The finished line sits between the preparation line and the
  roll's line, and the who-line is that step heading, so the two would edit the same code. Don't run them at
  once.

**Look at** every seat at 375px. The draft is between the Make Demands winner and the plan's preparer, two
options each, so the choices and the assets each sit with one of those two: there is never a stand-in and a
separate keeper who isn't the preparer. The splits to shoot are the Make Demands winner holding the choices
alone, the assets alone, and both; and one with only the leverage or the target. For each: the preparer (their
own step, and locked out while the other chooses), the Make Demands winner, the plan's target or partner, and
a player with no part in it. The `drive-plan` skill reaches the states. (`plans/standInFixture.ts` seats a
keeper apart from the stand-in by default, for unit tests; its header says which options give the real splits.)

**Done when** no step of a demanded plan carries the demand's prose, the line and the who-line read as the
boards do from every seat above, and the copy a watcher sees is unchanged apart from the prose that left it.
