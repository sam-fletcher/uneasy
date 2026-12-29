---
title: "A read ahead that answers after the hand-off has let go is written without the ended-war check"
order: 343
---

**Rare:** needs a read of the wars still out when the hand-off lets go (its 3s cap, or a resync), then a later
move whose frame reads ahead, with the old read answering first, and a war just over.

Found reviewing #506. `waitFor` in `lib/handOff.ts` writes such an answer at once, so the screen gets the wars
it was promised. The write the page hands it (`useReadAhead` in `MainEventView.svelte`) calls `landRead` with no
`endsWar` and no `war` flag, so a list that finds a war over is applied ahead of the frame now held, and can
take the war's panel away under a row state that still names it. If the newer read has answered first,
`inSendOrder` drops the old one. Reads that answer before the cap are not affected: their writes wait for each
other.

The cap is within reach: one war's list is 24 database round trips and two wars' is 56 (measured 2026-12-29),
against about 25ms a trip on the live site.

Likely fix: have the late write wait behind a held frame, as `refreshWars`'s does (`war: true`). The page's
resync makes the same write itself, and can do so while a frame is held: queueing that one would draw the
resync's row state over the old list, so the fix has to tell the two apart.
