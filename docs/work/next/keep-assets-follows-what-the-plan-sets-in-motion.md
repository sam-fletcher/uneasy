---
title: "Keep-assets follows the plan's consequences: a festival duel's stakes and a delayed newcomer"
order: 119
---

Ruled by the owner, 2026-12-22. A demand's "keep assets" draw also takes:

1. stakes the Host Festivity host wins in a duel at their event, whether the host challenged or was challenged by a
   guest;
2. a Make Introductions newcomer who was delayed, when they arrive. (One due past the last row never arrives.)

**Today.** Neither is redirected, because each happens on a plan of its own that the demand is not on: the duel is a
Propose Duel prepared during the festivity, and the late arrival is the plan `scheduleDelayedArrival` makes. Two
integration tests in `handler/demand_asset_gains_integration_test.go` pin this and change with the build:
`TestDemandAssetGains_Festivity_AHostsDuelStakesAreNotRedirected` and
`TestDemandAssetGains_Introductions_DelayedArrivalStaysWithThePreparer`.

**Build.** The server carries the keep-assets winner to the nested duel and to the delayed arrival. The red demand
hand on `host_festivity/make/challenge_duel` and `make_introductions/mar/delayed` arrives in the same PR: flip both
entries in `frontend/src/lib/components/plans/demand/assetGains.ts`, and record the ruling in
[docs/rulings/plans/make-demands.md](../../rulings/plans/make-demands.md).
