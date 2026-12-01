---
title: "Watchers: a copy of another player's screen is grey throughout, its buttons greyed out"
order: 64
---

**Ruled 2026-12-01** on the private canvas, page `r12`, row 10: board `R16GreyB` (the ruled look),
beside `R16LynOwn` (the same step from the actor's seat). The private decisions file has it under
"Screen anatomy" → "Several players acting". Where a board and the rulings differ, the rulings win.

A watcher sees a copy of another player's screen (which player is `watcher-copies-1to1`). This item
is how every copy looks, in every phase.

- **Every word of the open step is grey.** The step heading and main text take secondary
  (`--color-text-secondary`); secondary and faint text take faint. Names and shapes keep their player
  colours, so who's who still reads. Someone else's pick keeps its 2px border and tick, which are
  already secondary. Asset names stay italic. Marks that aren't words, such as the difficulty meter's
  fill, keep their colour, as on the board. Anything this doesn't settle (a warning's mark, say): ask.
- **Not part of the copy, and unchanged:** the finished lines above the open step, the player chips,
  and the who-line ("Waiting on ◆ lyn"), which is the viewer's own and says whose screen this is.
- **The actor's buttons are drawn, greyed out, and do nothing** (the disabled main-button look). This
  replaces "no main button" in the plan preparation page's copy. Anything that only reads still
  opens: a disclosure, an asset card's sheet.
- **The actor's own words, "you" included.** A copy gets no viewer-neutral wording of its own. The
  finished lines everyone sees keep their viewer-neutral wording, as before.
- **A typed answer in a copy** (scene setup's Where and When) is grey like every other word. A
  locked chip stays faint, a someone-else's-pick chip secondary, as today.

**Build it once.** A `watching` switch on the step's container that re-points the text tokens inside
it (main and deep gold to secondary, secondary to faint), rather than each panel restyling by hand.
Mind that `shared/*.css` class names are global. Add the recipe to `docs/STYLE_GUIDE.md`.

**Where copies already exist:** the plan preparation page's watcher copy, scene setup's copy, and
the resolution copies there are today (Make a Mar's list, Make Demands' draft picker, Make
Introductions' fates, the buffet plans' options). `watcher-copies-1to1` adds the rest.

**Verify** at 375px from the actor's and a watcher's seat, before and after (`design/two.cjs` in the
private folder shoots both): the preparation page, scene setup, and one resolution copy.

**Suggested model:** Sonnet. It's a scoped style switch plus a sweep; the look is fully ruled.
