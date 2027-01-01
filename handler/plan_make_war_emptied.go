package handler

// handler/plan_make_war_emptied.go — what follows when a war move leaves a player with
// nothing: a cost of battle, a spoils take or a peace (RULINGS, Make War, owner
// 2026-12-17). Losing the last asset to a plan is not this case: that player picks a new
// main character before the next row's costs fall due.

import (
	"context"
	"fmt"
	"slices"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// mwWithdrawEmptied takes a player a war move has left with no live asset out of every
// other active war they are in, and closes every untaken spoils claim against them for
// good. Without it their other war names them to pay what they can't, and a claim left
// open comes back to life with their new main character. It does nothing for a player who
// still has an asset. A join never empties its joiner (msgTooFewAssetsToJoin). The caller
// holds every war's lock (LockWarsByGame).
// plan is the move's own, which the line about lost spoils is logged against.
func mwWithdrawEmptied(
	ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, game dbgen.Game, playerID int64,
) error {
	q := deps.Q
	live, err := mwLiveAssets(ctx, q, playerID)
	if err != nil {
		return fmt.Errorf("count the player's assets: %w", err)
	}
	if len(live) > 0 {
		return nil
	}
	wars, err := q.ListActiveWarsByGame(ctx, game.ID)
	if err != nil {
		return fmt.Errorf("list wars: %w", err)
	}
	for _, war := range wars {
		snap, err := snapshotWar(ctx, q, war)
		if err != nil {
			return fmt.Errorf("load war participants: %w", err)
		}
		if _, in := snap.Sides[playerID]; !in || snap.Surrendered[playerID] {
			continue
		}
		other, err := q.GetPlanByID(ctx, war.OriginPlanID)
		if err != nil {
			return fmt.Errorf("load the war's plan: %w", err)
		}
		if err := mwApplySurrender(ctx, deps, &other, war, snap, playerID, game); err != nil {
			return fmt.Errorf("surrender the other war: %w", err)
		}
	}
	claimants, err := q.CloseSurrenderClaimsAgainst(ctx, playerID)
	if err != nil {
		return fmt.Errorf("close spoils claims: %w", err)
	}
	if len(claimants) == 0 {
		return nil
	}
	// A claim closed here may have had no surrender in this move to explain it.
	// One claimant holds claims from two wars only in a game from before spoils held every payment.
	slices.Sort(claimants)
	claimants = slices.Compact(claimants)
	lost := make([]string, len(claimants))
	for i, id := range claimants {
		lost[i] = playerDisplayName(ctx, q, id) + "'s"
	}
	mwLog(ctx, deps, plan, game, model.SeverityDefault, fmt.Sprintf(
		"%s has nothing left to seize; %s spoils are lost.",
		playerDisplayName(ctx, q, playerID), joinWithAnd(lost)))
	return nil
}
