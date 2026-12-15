---
title: "Retinue sheet still scales in under reduced motion from 744px up"
order: 318
---

In `frontend/src/lib/components/RetinueSheet.svelte`, the reduced-motion block at
the end sets `.sheet { animation: none }`. The centred dialog's `pop-in` is set
by `.scope:not(.hosted) .sheet` inside `@media (min-width: 744px)`, which is more
specific, so the override should lose and the dialog should still scale and fade
in. The comment above the block says the two have the same specificity and that
source order settles it, which looks wrong.

This was read from the compiled CSS and not seen. First confirm it in a browser:
at 744px or wider, with reduced motion on, open a retinue that isn't hosted in a
column and read the sheet's computed `animation-name`. If it holds, match the
override's specificity, correct the comment, and check the phone-width bottom
sheet and the backdrop still arrive still.

`reducedMotionGuard.test.ts` can't catch this: it asks that a file has a guard,
not that the guard wins.
