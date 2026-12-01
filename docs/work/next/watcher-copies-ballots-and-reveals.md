---
title: "Watcher copies: the delay-reveal and war takeovers the page draws outside a plan"
order: 66
after: next/watcher-copies-1to1.md
---

`watcher-copies-1to1` made every plan's resolution step a copy of the first waiting player's own screen (the
plan panels are drawn as them, `lib/plans/copyContext.ts`). That covers what is drawn inside a `PlanPanel`,
including Make War's in-plan panel and Liaise's "When will I see you again". The page also draws a few
screens itself, outside any plan's context, and they still have a watcher-only screen:

- **The delay-reveal takeover** (`phases/MainEventView` for `await_delay_reveal`, then `plans/war/DelayReveal`,
  `plans/liaise/DelayReveal`, the shared `SimultaneousRevealInput`). The face input is drawn only for a
  participant (`amParticipant`); a bystander gets no input and the "N of M have submitted" line. A bystander
  should see the first waiting participant's own ballot, greyed. Care: the faces are hidden until the reveal,
  so the copy must show the empty ballot, never the actor's pick.
- **The war takeovers** (`war/CostOfBattle`, `war/WarStatus` "is choosing one of…", the surrender claims): a
  payer's form versus everyone else's line.

A finished player's own settled part ("You've staked 1 asset", "You've committed your secret", Chronicle's
and Decree's lines) is now drawn from the viewer beside the copy (`plans/shared/OwnSettled.svelte`), everywhere
`main` already had a line. Where a step had none, none was added.

**Test for each:** set a watcher's copy beside the first waitee's own screen; the only differences allowed are
the grey look, buttons drawn greyed out, and what the viewer may not see.
