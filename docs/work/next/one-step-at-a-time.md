---
title: "The game waits on one step at a time: sequence the five places that run two steps at once"
order: 64
---

**Ruled 2026-11-30** on the private canvas, page `r12` ("Round 12 · several players acting"). The
rulings are in the private rulings file: "Plans in general" (the rule) and each plan's own section;
the private decisions file has the screen side ("Screen anatomy" → "Several players acting").

**The rule:** several players may owe the same step, each their own part (a vote, a join, a mar
choice), but two players never owe different steps at once. Five places do today. Each becomes a
sequence, and `ResolvingWaitees` (or the war gate) names only the step in front:

- **Propose Decree: joiners decide only once the preparer has stated the decree.**
  `pdJoinCouncilHandler` and `pdDeclineCouncilHandler` refuse (409, saying why) until
  `DebateStarted`; `ResolvingWaitees` names the preparer alone before it and the pending deciders
  after it. In `ProposeDecreePanel.svelte` the join step appears only once the debate is open.
- **Seek Answers: a question pauses the plan until it's answered or vetoed.** Today only a second
  `ask-question` waits (`PendingQuestion`); `break-resource`, `reveal-secret` and `declare-truth`
  must refuse too, and the waitees drop the actor while a question is out. A declared truth can't
  contradict what the table knows, and an answer owed is about to be known.
- **Host Festivity: an insisted mar pauses the event until the host has chosen it,** as
  `PendingChallenge` already does (`hfBlockWhilePaused`). While it's owed, guests can't roll, opt
  out, insist or challenge, and the waitees name the host's slot alone (the Make Demands stand-in,
  if there is one).
- **Spread Propaganda: counter-propaganda comes after the preparer's other mar steps.** The child
  plan (`spCounterWaitees`, `OriginalPlanID`) opens only once the parent's own picks are performed
  or forfeited; until then the waitees name the parent's actor alone.
- **Make War: with two wars, the cost of battle is paid one war at a time, the older war first.**
  `warConflictGate` names one payer in all, not one per war, and `mwPayBattleCostHandler` refuses a
  payer in a later war until the earlier war's costs for the row are paid. An open peace proposal
  holds its own war's turn.

Moves nobody is owed are untouched: the Festivity host's earned makes, and an outsider joining a
war in the cost step.

Each sequence needs an integration test that the second step refuses while the first is owed, and
that Waiting On names only the first. Verify each with `drive-plan` at 375px, as the player owed the
first step and as the one owed the second. No migration. A game parked mid-way through one of these
when it deploys may switch to the new order mid-step: a Festivity guest's roll, for one, is refused at
once while an insisted mar is owed. Check each of the five against a game parked mid-step, and say in
the PR what each does.
