---
title: "The single-actor plan routes still read, change and save resolution_data with no lock"
order: 160
---

Found by the plan-write-races session ([#233](https://github.com/sam-fletcher/uneasy/pull/233)).

The races fixed there were routes two *different* players can run at once. Every other route that calls
`saveResolutionData` has one legitimate actor at a time (the preparer, or the player the table waits on:
Seek Answers, Spread Rumors, Spread Propaganda, Make Introductions apart from `introductions-marginalia` (filed on its own), Exchange Courtiers, Make Demands, the
rest of Propose Decree and Propose Duel, `MakeChoice`, the re-aim helpers), so two players cannot collide.
The same goes for writes already inside a transaction that takes no plan lock: `createPlanInTx`, the saves in
`introductionsArrivalHandler`, `scheduleDelayedArrival`, `spCreateArtifactHandler` and `clKeepSecretHandler`'s
secret insert.
The same player can: a double tap, or a retry after a slow response, sends two requests that read the same
blob and both pass the guard ("this step has not run yet"), so a step can apply twice or one request's
write is lost. Whether any of them does harm depends on the route's side effects (an asset broken or
leveraged before the save, a die minted); none has been reproduced.

**Locked since:** Seek Answers' `seek-cast-roll`, `declare-truth`, `ask-question`, `answer-question` and
`veto-question` (`saUpdateLocked`), because each truth is now a row of its own (migration 083). Its
`break-resource`, `reveal-secret` and forfeit routes are still unlocked: one of them racing a declare could save
over the plan's copy of the truth, leaving it on the Rumors tab while the plan counts the pick as unspent.

**The fix, if the owner wants it:** a small helper (`withLockedPlan(ctx, deps, planID, func(q, locked) error)`
over `deps.InTx` and `LockPlanForUpdate`) so each route is a few lines to convert, and a static test beside
`TestPlanStateSavedThroughOnePath` that fails a `saveResolutionData` call outside such a transaction unless
the route is listed as safe. Convert the routes that spend something (assets, dice) before the narrative ones.
