package handler

// handler/plan_make_war_emptied.go — what follows when a war move leaves a player with
// nothing: a cost of battle or a spoils take (RULINGS, Make War, owner
// 2026-12-17). Losing the last asset to a plan is not this case: that player picks a new
// main character before the next row's costs fall due.

import (
	"context"
	"fmt"

	dbgen "uneasy/db/gen"
)

// mwWithdrawEmptied takes a player a war move has left with no live asset out of every
// other active war they are in, and closes every untaken spoils claim against them for
// good. Without it their other war names them to pay what they can't, and a claim left
// open comes back to life with their new main character. It does nothing for a player who
// still has an asset. A join never empties its joiner (msgTooFewAssetsToJoin). The caller
// holds every war's lock (LockWarsByGame).
func mwWithdrawEmptied(ctx context.Context, deps *PlanDeps, game dbgen.Game, playerID int64) error {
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
		snap, err := mwSnapshotWar(ctx, q, war)
		if err != nil {
			return fmt.Errorf("load war participants: %w", err)
		}
		if _, in := snap.Sides[playerID]; !in || snap.Surrendered[playerID] {
			continue
		}
		plan, err := q.GetPlanByID(ctx, war.OriginPlanID)
		if err != nil {
			return fmt.Errorf("load the war's plan: %w", err)
		}
		if err := mwApplySurrender(ctx, deps, &plan, war, snap, playerID, game); err != nil {
			return fmt.Errorf("surrender the other war: %w", err)
		}
	}
	if err := q.CloseSurrenderClaimsAgainst(ctx, playerID); err != nil {
		return fmt.Errorf("close spoils claims: %w", err)
	}
	return nil
}

// mwAgreeIfNobodyLeftToVote agrees an open peace proposal whose last missing voter has
// just surrendered: every active participant has accepted, and there is no vote left that
// would say so. The treaty is read and announced inside the surrender's transaction, so
// its frame is held until the commit like the rest.
func mwAgreeIfNobodyLeftToVote(
	ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, game dbgen.Game, war dbgen.War,
) error {
	prop, err := deps.Q.GetOpenPeaceProposal(ctx, war.ID)
	if isNoRows(err) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("check for an open peace proposal: %w", err)
	}
	unanimous, _, err := mwPeaceTally(ctx, deps.Q, war.ID, prop.ID)
	if err != nil || !unanimous {
		return err
	}
	if err := mwAgreePeace(ctx, deps, plan, game, war, prop); err != nil {
		return fmt.Errorf("agree peace: %w", err)
	}
	broadcastTreaty(ctx, deps, war.GameID, prop.ID)
	return nil
}
