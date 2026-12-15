---
title: "An e2e absence check right after a page opens passes for nothing; wait for a landmark first"
order: 336
---

Found fixing the parting spec in `clandestinely_liaise.spec.ts` (this item's
PR): it asserted `toHaveCount(0)` on a section straight after `openAll`, before
the page had drawn anything. The assertion passed when it ran first and failed
about 1 run in 6 when the page was quicker, because the section is really there
(a bystander is shown the reveal as a watcher's copy). A check for something
being absent is true of a page that has not drawn yet, so it proves nothing
until something proves the page has.

**How many.** `git grep -n -E 'toHaveCount\(0\)|not\.toBeVisible\(|toBeHidden\(' -- frontend/tests/e2e`
finds 544 lines in 62 files (chat 39, make_war 36, host_festivity 35, make_demands 24,
asset_peek 23). Most follow a positive check on the same page and are fine; the
count is the upper bound, not the number at risk.

**Read, to show the difference.**
- `make_war.spec.ts` near line 735: after `openAll`, it waits for bob's page
  (`Spoils of war`) and then asserts alice's page has no "bob is choosing…"
  note. Nothing proves alice's page has drawn, so this one can pass early.
- `chronicle_histories.spec.ts` near line 606 and `chat.spec.ts` near line 350:
  a visible check on the same page comes first, so the absence means something.

**Suggested fix.** Make the landmark the helper's job: `openAll` and its
siblings (`helpers/clandestinely_liaise.ts`, `helpers/propose_duel.ts` and the
other `goto` loops) wait for something that is on every table page once drawn
(the step heading, or the player row) before returning, so no spec has to
remember. Then sample the 62 files for an absence check on a page the spec has
not otherwise waited for (a different player's page from the one just asserted
visible is the shape to look for), and add the missing wait there. A lint rule
can't see this; a read of each can.
