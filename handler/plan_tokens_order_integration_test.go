//go:build integration

package handler

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/model"
)

// "Prepared by" names preparers in placement order, so the list must come back
// in token-id order. Without an ORDER BY a scan returns rows in the order they
// sit in the table, so the tokens are put back in the table out of id order.
func TestListPlanTokensByGame_PlacementOrder(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	makePlanWithToken(t, h.q, &h.tg.Game, &h.tg.Players[2], model.PlanMakeWar, model.CategoryPower)
	makePlanWithToken(t, h.q, &h.tg.Game, &h.tg.Players[0], model.PlanSeekAnswers, model.CategoryKnowledge)
	makePlanWithToken(t, h.q, &h.tg.Game, &h.tg.Players[1], model.PlanHostFestivity, model.CategoryEsteem)
	orig, err := h.q.ListPlanTokensByGame(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	require.Len(t, orig, 3)

	_, err = h.pool.Exec(ctx, `DELETE FROM plan_tokens WHERE game_id = $1`, h.tg.Game.ID)
	require.NoError(t, err)
	for _, i := range []int{2, 0, 1} { // re-inserted as 3rd, 1st, 2nd
		_, err = h.pool.Exec(ctx,
			`INSERT INTO plan_tokens (id, game_id, plan_type, player_id, plan_id) VALUES ($1, $2, $3, $4, $5)`,
			orig[i].ID, orig[i].GameID, orig[i].PlanType, orig[i].PlayerID, orig[i].PlanID)
		require.NoError(t, err)
	}

	tokens, err := h.q.ListPlanTokensByGame(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	require.Len(t, tokens, 3)
	for i := 1; i < len(tokens); i++ {
		assert.Less(t, tokens[i-1].ID, tokens[i].ID, "placement order, whatever order the rows sit in")
	}
}
