---
title: "A stand-in's picks are judged from the preparer's seat on every plan, and the reveal list marks what the preparer already reads"
order: 118
---

Build from design principle 9, "Who a step may be aimed at" (owner, 2026-12-19), and the two rulings that
point to it (RULINGS, Make Demands and Seek Answers). The rule: a step is read with the preparer's character
as the one acting, so a Make Demands winner who performs the steps may pick themselves wherever the preparer
could pick them, and may not pick the preparer where the preparer couldn't pick themselves. A list trimmed so
a player doesn't waste their own pick is a courtesy, and the stand-in gets the full legal list.

**Today, Seek Answers** (the plan the question was found on) already follows the rule:

- Asking refuses the preparer as the one asked, whoever sends it (`handler/plan_seek_answers_routes.go:709`),
  and the page offers every other player (`questionTargets`, `seek/shared.ts`). So the stand-in can be asked.
- The reveal list leaves out the preparer's own assets. For the preparer it also leaves out assets they
  already read in full; for anyone else, a stand-in included, it lists every asset with a secret
  (`revealableAssets`, `seek/shared.ts:182`). So the stand-in already has the full list, with no marks.

**What to build.**

- **A sweep of the other nine plans a demand can reach.** For every step after the roll where a stand-in picks
  a player or an asset, read which seat the server's check and the page's list use. Fix any that judge from the
  stand-in's seat. Each plan gets two integration cases: the stand-in picks themselves where the preparer could
  pick them (accepted), and picks the preparer where the preparer couldn't pick themselves (refused). List in
  the PR what each plan's steps do, including the ones that needed no change.
- **The keep-or-change draw.** By the same rule its winner may aim the preparer's duel, exchange, rumor or
  liaison at themselves. Check this: the retarget route is `mdDemandRetargetHandler`
  (`handler/plan_make_demands_leverage.go:329`), and its candidate list was not read for this item. A liaison
  re-aimed at the winner makes them the partner too, which principle 9 and the demand block already cover (two
  seats, taken one at a time).
- **Marks on the stand-in's reveal list.** Each asset the preparer already reads in full carries the mark
  Clandestinely Liaise's look uses for the same case (`liaise/ThingsWeShare.svelte`, `getLiaiseLookMarks`;
  "mark, don't filter", owner, 2026-12-08). Only the stand-in's own screen gets the marks, as in Liaise: the
  server says which, per asset, to the player acting for the preparer's seat, and sends no secret's text. A
  watcher's copy of the list stays unmarked, as Liaise's does.
- **Correct the comment in `seek/shared.ts`** above `revealableAssets`, which calls which secrets the preparer
  knows confidential. Only a secret's text is hidden (principle 5; the owner again on 2026-12-19), and every
  grant is already broadcast with its asset and player, as the comment in `liaise/ThingsWeShare.svelte` says.
- **The preparer's own list is unchanged.**

**Where a rule is missing, file a question; don't guess.** The principle's tiebreak (does it make sense for
the preparer's character to do this, under pressure?) is the owner's to apply to a case no ruling names.

**Files other items edit.** `next/step-sentences-you-is-the-reader.md` may edit a sentence in
`seek/shared.ts`. Whichever lands second rebases.

**Look at**, at 375px: the stand-in's reveal list with one marked asset, and the preparer's list beside it.

**Done when** every plan's stand-in picks are listed against the rule with the two cases passing, and a
stand-in can see which reveals the preparer already has.
