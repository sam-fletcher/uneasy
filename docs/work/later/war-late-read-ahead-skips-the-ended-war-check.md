---
title: "A read ahead that answers after the hand-off has let go is written without the ended-war check"
order: 343
---

**Rare:** needs a read of the wars still out when the hand-off lets go (its 3s cap, or a resync), then a later
move whose frame reads ahead, with the old read answering first, and a war just over.

Found reviewing #506. `waitFor` in `lib/sync/handOff.ts` writes such an answer at once, so the screen gets the wars
it was promised. The write the page hands it (`useReadAhead` in `MainEventView.svelte`) calls `landRead` with no
`endsWar` and no `war` flag, so a list that finds a war over is applied ahead of the frame now held, and can
take the war's panel away under a row state that still names it. If the newer read has answered first,
`inSendOrder` drops the old one. Reads that answer before the cap are not affected: their writes wait for each
other. Since sam-fletcher/uneasy#701, a waking tab's read for a newly declared war vote is one more read
that can answer late this way; before it, that resync sent none.

When this was written, one war's list took 24 to 29 database round trips and two wars' took 56 (measured
2026-12-29), at about 25ms a trip on the live site, which brought the cap within reach. sam-fletcher/uneasy#668 cuts
the read to 3 trips.

Likely fix: have a late write wait behind a held frame, as `refreshWars`'s does. The hand-off already tells the
write it is late (`AheadWrite` in `lib/sync/handOff.ts`), so `war: late` in the write `useReadAhead` builds would do
it, with the resync's write in time left alone (not tried).
