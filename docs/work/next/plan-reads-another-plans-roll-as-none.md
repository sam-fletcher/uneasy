---
title: "A plan whose row's roll belongs to another plan reads as not rolled, so its heading and panel show the wrong step"
order: 165
---

Found in review of the plan-step labels ([#95](https://github.com/sam-fletcher/uneasy/pull/95)), not fixed there.

The page keeps one roll per row. While a plan is on screen, `PlanPanel.svelte` hands it only its own roll
(`rollOwnedBy`, around line 207), and the step labels do the same (`ownRoll` in `lib/plans/stepLabel.ts`). That
stops a duel reading a festivity guest's roll as its own result. But when the row's one roll is another plan's, a
plan that has already rolled sees no roll at all. Two cases from the review:

- Spread Rumors on a mar shows "choose the options" before the counter-rumor is written.
- Exchange Courtiers' roll phase reads "the next step".

The panel reads the same filtered roll, so it is not only the heading: the panel shows the same wrong step.
**Reproduce it before fixing anything.** It was found on 2026-11-15 by reading the code. Since 2026-12-01 the game waits
on one step at a time (#188), so another plan's roll may no longer be able to take the row while this one still has
steps left, outside a festivity's duel and a counter-propaganda. If neither case can be reached, delete this file and
say so in the PR. The plumbing above is unchanged as of 2026-12-24.

Done when a plan reaches its own roll whatever roll the row currently holds (the server's plan or roll data
carries it, or the page keeps rolls per plan), with a test that puts another plan's roll on the row.
