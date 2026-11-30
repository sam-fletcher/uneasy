---
title: "Make War: an outsider joins only in the cost of battle, and joins and pays in one go"
order: 63
---

**Build from** the private canvas, page `r13` ("Round 13 · out of turn"), row 1:
`R13-11-cost-step-join` (in the step) and `R13-10-cost-step-between` (outside it). `R13-12` to
`R13-14` lost. The rulings are in the private decisions file, "Screen anatomy" → "Out-of-turn
actions" (2026-11-30), and the private rulings file, Make War. Where the boards and the rulings
differ, the rulings win. **`R13-11`'s payment tiles are a stand-in:** build the payment with
`BattleCostForm`, the cost step's own picker, not the drawn tiles.

Today an outsider can join a war under way at any moment, then pay the entry whenever they like
(`pay-war-entry`), so they can sit "joining, entry to pay" for rows and spend a break when it suits
them, even in the middle of a duel.

- **The window is the cost of battle** (`RowStateAwaitBattleCost`) at the start of each row, an
  open peace proposal included. Joining in the delay vote is unchanged. `mwJoinHandler`
  (`handler/plan_make_war.go`) refuses a mid-war join outside it, with a 409 whose message says
  when.
- **Join and pay are one request.** The joiner picks a side and how to pay against each opponent;
  one button ("Join alice's side") joins and pays. Fold `mwPayWarEntryHandler`
  (`plan_make_war_payments.go`) into the join; the entry counts as this row's payment, as built.
  Opponents who already paid this row then pay once more, against the joiner, as built.
- **Delete the pending joiner:** the `pay-war-entry` route, the entry section in
  `MakeWarPanel.svelte` / `WarStatus.svelte`, and `entry_payment_complete` (a migration). A live
  game may hold a pending joiner when it deploys, in one of two cases: one who has paid nothing
  yet, and one who has paid against some opponents but not all (dropping them would lose breaks
  already made). The build decides each case, and the PR says what it chose.
- **Outsiders never hold the step.** The cost of battle still ends when its payers have paid; an
  outsider who hasn't joined by then waits for the next row.
- **A joiner during an open peace proposal becomes a voter** (peace voters are the active
  participants, so this should already hold: test it). Votes already cast stand.
- **Outside the window**, on the war sheet: Join chips faint, Stay out live, and one line naming
  the row: "You can join at the start of row 3, when the cost of battle is next paid. Joining then
  is that row's cost: one payment against each opponent."

Verify with `drive-plan` at 375px, as the joiner and as an opponent who already paid, including a
join during an open proposal.

**Model:** Sonnet: server, migration and UI in one.
