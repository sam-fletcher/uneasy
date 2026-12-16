---
title: "A Make Demands leverage leaves other screens showing the assets unleveraged, and unreadies nobody"
order: 352
---

`mdSettleLeverage` ([handler/plan_make_demands_leverage.go](../../../handler/plan_make_demands_leverage.go))
puts the preparer's assets on the roll without the two things the roll's own leverage route does after a die
(`commitDie`, [handler/rolls_stage.go](../../../handler/rolls_stage.go)):

- it sends no `asset.leveraged`, and `demand.leverage_set` makes a page reread the roll and the plan but not the
  assets, so the other players' boards show those assets as ready to spend until something else reads them;
- it runs no `runAutoUnreadySweep`, so an interferer who had already readied is not asked to answer the new
  dice, and the roll can resolve without them. The roll panel says "Opposing leverages will unready you."

Both were so before the move was locked. The sweep belongs before `mdReleaseRoll`'s ready sweep, after the
commit.
