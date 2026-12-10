---
title: "Held-broadcast cases for the transactional routes that have none"
order: 70
---

`handler/held_routes_guard_test.go` requires every function that opens a held transaction (`inTx` or
`deps.InTx`) to be in the held-broadcast table (`handler/broadcast_after_commit_integration_test.go`), exempt with
a reason, or on `heldSiteNotYetCovered`. That last list holds 26 sites that predate the guard and have no case:
Host Festivity (every route goes through `hfRunLocked`), Propose Decree and Propose Duel, Make War's delay-vote join
and surrender take, Chronicle Histories' mar choice, Liaise's keep-secret and advance, Make Demands' narration,
Spread Propaganda and Spread Rumors, the Prologue's closing, committed hearts and done routes, the four Shake-Up
routes, create and join table, and the turn's step five (Pass Focus and Refresh Assets).

Each needs a case: force the route to roll back after its effects have run, and record what it announces on commit.
Delete its line from `heldSiteNotYetCovered` and add it to `heldSiteCovered` as each lands; the list only shrinks
(`TestHeldRouteSites_LegacyListNeverGrows` pins its size).

Do the ones whose transaction announces the most first (a tear, a destruction, a secret grant, a transfer): Make
War's surrender take, Chronicle Histories' mar choice, Propose Duel's stakes.
