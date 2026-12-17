---
title: "A late read-ahead answer is written without the ended-war check while a newer wait holds"
order: 343
---

**Rare:** needs the older of two read-aheads to answer while the newer wait still holds, with a war just over.

Found reviewing #506. `waitFor` in `lib/handOff.ts` writes a read ahead's answer even after the
hand-off has let go or moved to a newer wait (so the screen gets the wars it was promised), and the
write the page hands it (`useReadAhead` in `MainEventView.svelte`) calls `landRead({ apply })` with no
`endsWar`. A list that finds a war over is therefore applied at once, where a read through
`refreshWars` would have waited for the row state (`leftBy`, `endsWar`). With a newer wait
holding, the older answer can take the war's panel away under a row state that still names it.

Checked against the code: the `land` closure in `waitFor` calls `write?.()` whatever `mine ===
waitingFor`, and the write built in `useReadAhead` carries only `apply`. The fault needs the OLDER
read-ahead to answer FIRST, while the newer wait is still holding: its list is then applied at once,
without the ended-war check. If it answers last, `inSendOrder` drops it, as the newer one's answer is
already on the page (the reviewer ran this as a unit test, and an earlier version of this item had the
order backwards). Narrow: it needs two read-aheads in one hand-off. A unit test in `handOff.test.ts`
("a newer row state that needs its own read waits for that one") covers the flush, not this write.

Likely fix: the read ahead's write goes through `refreshWars`'s `gone`/`holding` test too.
