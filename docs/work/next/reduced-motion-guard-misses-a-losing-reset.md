---
title: "The reduced-motion guard test can't see a reset that loses"
order: 331
---

`reducedMotionGuard.test.ts` asks that a file with motion has a
`prefers-reduced-motion` block. It can't ask whether the block wins. The
RetinueSheet reset went in with `.sheet` alone, specificity (0,1,0), against
`.scope:not(.hosted) .sheet` at (0,3,0), so the centred dialog kept its
`pop-in` under reduced motion and every check passed; a browser read of the
computed `animation-name` found it.

Each reset should be checked where it is seen: either a browser test per
component that reads the computed value, as `retinue_pieces.spec.ts` now does
for RetinueSheet, or a static check that, for each selector a reduced block
resets, finds no rule in the same stylesheet with a higher specificity (or the
same and later) that sets the same property. The static check is the cheaper
one to run on every PR; the browser read is what confirms it.
