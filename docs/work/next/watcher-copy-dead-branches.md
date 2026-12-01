---
title: "Watcher copies: delete the watcher branches the copy made unreachable"
order: 67
after: next/watcher-copies-1to1.md
---

A resolving plan's copy is drawn as the first waitee, so a panel's "I am not the actor" branches no longer run
inside a `PlanPanel`. `watcher-copies-1to1` deleted the ones that drew a screen of their own (Decree's
stacked pickers, Fair Trade's note, the Make Demands board, Make Introductions' fates list, Liaise's
"is nominating on your behalf"). What is left is flags, not screens, and is safe but dead:

- the `readOnly` / `theirs` plumbing in `CardPicker`, `BreakPicker`, `PlayerChips`, `MakeMarPicker` (with its
  viewer-neutral `neutralDesc` twin the owner rejected) and the `resolve-mirror` fieldsets in the seek,
  rumors, propaganda and histories pickers: they only run with no heading (nobody to copy);
- `mirrorMatchers.ts` and the tests that pin those mirrors.

Do it as a mechanical pass once the owner is happy with the copies, with a before/after on one database so a
refactor that "changed nothing" is shown to.
