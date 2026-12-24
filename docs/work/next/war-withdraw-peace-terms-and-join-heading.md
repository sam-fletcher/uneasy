---
title: "Make War: a proposer can withdraw peace terms, can't pay while they are open, and joining is headed \"Join a side\""
order: 345
---

Three rulings of 2026-12-24 (RULINGS, Make War; DECISIONS, Several players acting, "Joining a war is headed"):

- **Withdraw.** The proposer of open peace terms gets a "Withdraw" button (a secondary: nobody is waiting on them) until
  the vote closes.
  - *Where:* a proposer has already voted, so they are watching a voter's copy. The button is their own optional move
    below it, under "While you wait", in the `.own-moves` block of `plans/MakeWarPanel.svelte`. That block is drawn only
    for `viewerMayJoin` today; decide the new case beside it in `warViewerView` (`lib/warViewer.ts`). Not in
    `war/PeaceFlow.svelte`: that is inside the copy, where nothing can be pressed.
  - *What it does:* closes the proposal, and the step goes back to paying the cost, lowest power first. That is usually
    the proposer, who pays or proposes again. The log says they withdrew their terms and the cost still has to be paid.
  - *The server:* it takes the lock the vote takes (`LockWarForPayment`), then checks that the proposal is still open.
    Test a withdrawal racing the last vote: the terms end up agreed or withdrawn, never both.
  - Today the server takes a "reject" from the proposer and logs "bob rejected bob's peace terms" (`mwVotePeaceInTx`,
    `handler/plan_make_war_peace.go`): the proposer's own reject must stop reading that way.
- **No paying while your own terms are open.** `mwPayBattleCostInTx` (`handler/plan_make_war_payments.go`) never looks
  for an open proposal. Tried on 2026-12-24: the proposer's payment answered 200, and the proposal stayed open. Refuse it
  with a 409, surrender included, under the war's lock, with a message that says to withdraw first. An outsider joining
  and paying while terms are open is still accepted (`plan_make_war_join.go`), and the surrender forced on a player by
  losing everything in another war (`plan_make_war_emptied.go`) is not a payment here and stays.
- **Not ruled: a payment from someone other than the proposer while terms are open**
  ([the question](../questions/war-another-player-pays-while-terms-are-open.md)). Get the owner's answer before changing
  it; the rest doesn't wait.
- **Not ruled: withdrawing while an older war still owes.** The vote is refused then (`mwRefuseWhileOlderWarOwes`). As read
  on 2026-12-24, play can't reach it: terms open only once the older war is settled, and a settled war can't be joined
  (`mwJoinWindowOpen`). The test for the vote writes its proposal straight to the database
  (`TestMakeWarHTTP_TwoWars_YoungerProposalWaits`). Say in the PR what the server does there, and ask the owner if you
  find a way into it.
- **The join's heading is "Join a side"** in the delay vote and in the cost of battle: `warJoinStepLabel` in
  `plans/stepLabels/make_war.ts`. Its comment argues for the old words, so rewrite it.
