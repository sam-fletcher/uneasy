---
title: "A page can stick on a mix of two resyncs when the newer one's reads fail"
order: 348
---

Found reviewing #518 (`lib/resyncOrder.ts`), and the same on `main`. The older of two resyncs can start its
second stage LAST: its first answer lands late, so it reaches `startResync` (`ws-handlers.ts`, the plans
and the scene) and `syncActiveRoll` after the newer one has, and takes the plans, the scene and the roll
(`planListApplied = sent`, `resyncGen`: the newest SENT wins, not the newest landed). If one of its reads
then fails, the newer resync's answers have been dropped too, and nothing is read again. The reviewer saw the
page show "The scene" with no scene 14 s later.

Checked against the code: both guards compare with the newest sent. `if (!newest) return true;` after the
first round's `landRound` in `loadGameState` fixed the one case tried (a newer resync that lands, and an older
one that then fails), but not a newer one that is a phase-change load which fails, which nothing covers.

Likely fix: the plans, scene and roll take their tickets the way `resyncOrder` does (the newest to have
LANDED wins), or a resync that fails after dropping the newer one's answers asks again.
