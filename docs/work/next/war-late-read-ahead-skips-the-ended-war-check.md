---
title: "A late read-ahead answer is written without the ended-war check while a newer wait holds"
order: 343
---

Found reviewing #506. `waitFor` in `lib/handOff.ts` writes a read ahead's answer even after the
hand-off has let go or moved to a newer wait (so the screen gets the wars it was promised), and the
write the page hands it (`useReadAhead` in `MainEventView.svelte`) calls `landRead({ apply })` with no
`endsWar`. A list that finds a war over is therefore applied at once, where a read through
`refreshWars` would have waited for the row state (`leftBy`, `endsWar`). With a newer wait
holding, the older answer can take the war's panel away under a row state that still names it.

Checked against the code: the `land` closure in `waitFor` calls `write?.()` whatever `mine ===
waitingFor`, and the write built in `useReadAhead` carries only `apply`. Narrow: it needs two
read-aheads in one hand-off and the older answering last. A unit test in `handOff.test.ts`
("a newer row state that needs its own read waits for that one") covers the flush, not this write.

Likely fix: the read ahead's write goes through `refreshWars`'s `gone`/`holding` test too.
