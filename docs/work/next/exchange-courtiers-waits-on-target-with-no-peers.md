---
title: "Exchange Courtiers waits on the target to propose a trade even when the preparer has no peers"
order: 166
---

Found by the plan-step labels session ([#95](https://github.com/sam-fletcher/uneasy/pull/95)).

In the opening step the Waiting On bar names the target ("Waiting on bob — propose a fair trade") while no offer
has been made. But when the preparer has no peers there is nothing to trade for: the server lets the preparer
decline and roll (`handler/plan_exchange_courtiers.go`, the accept/decline route counts the preparer's peers),
and the panel gives the preparer that button and the target nothing to do. `ecHandler.ResolvingWaitees`
blocks on the target whenever `FairTradeAssetID` is nil, without the peer count.

Done when, with a peerless preparer, `ResolvingWaitees` and `frontend/src/lib/waitingOn.ts` name the preparer
(or the Make Demands stand-in who acts for them) for that step, with an integration test for each case.
