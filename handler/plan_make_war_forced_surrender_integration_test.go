//go:build integration

package handler

// plan_make_war_forced_surrender_integration_test.go — a cost-of-battle payment that leaves
// the payer with nothing is a surrender (RULINGS, Make War, owner 2026-12-02): a break that
// destroys their last live asset must carry the surrender. Two taps on Pay pay once.

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// stripOwned destroys everything players[idx] owns, main character included: the board a
// plan earlier in the row can leave behind.
func (h *planLifecycle) stripOwned(idx int) {
	h.t.Helper()
	owned, err := h.q.ListAssetsByOwner(context.Background(), h.tg.Players[idx].ID)
	require.NoError(h.t, err)
	for _, a := range owned {
		require.NoError(h.t, h.q.DestroyAsset(context.Background(), a.ID))
	}
}

func (h *planLifecycle) payCost(idx int, planID int64, body map[string]any) (int, map[string]any) {
	return h.post(idx, warRoute(planID, "pay-battle-cost"), body)
}

// A break that destroys the payer's last asset is refused without the surrender, and nothing
// is written; with it, the payment lands, the asset is destroyed and the payer loses the war.
func TestMakeWarForcedSurrender_TheLastAssetBreaksOnlyWithSurrender(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	ctx := context.Background()
	prepID, enemyID := h.tg.Players[prepIdx].ID, h.tg.Players[enemyIdx].ID

	h.stripOwned(prepIdx)
	asset, marg := h.seedPeerWithMarginalia(prepIdx, "Last holding")
	h.jumpToRow(warRow + 1)

	code, body := h.payCost(prepIdx, planID, map[string]any{
		"opponent_id": enemyID, "choice": "break_asset", "marginalia_id": marg,
	})
	require.Equalf(t, http.StatusConflict, code, "the last asset can't be broken without surrender: %v", body)
	assert.Contains(t, body["error"], "your last asset")

	a, err := h.q.GetAssetByID(ctx, asset)
	require.NoError(t, err)
	require.False(t, a.IsDestroyed, "a refused payment breaks nothing")
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	costs, err := h.q.ListBattleCostsByPayerForRow(
		ctx,
		dbgen.ListBattleCostsByPayerForRowParams{WarID: war.ID, RowNumber: warRow + 1, PayerID: prepID},
	)
	require.NoError(t, err)
	require.Empty(t, costs, "…and records nothing")
	h.assertWaitees("still the payer's move", model.RowStateAwaitBattleCost, prepID)

	code, body = h.payCost(prepIdx, planID, map[string]any{
		"opponent_id": enemyID, "choice": "break_asset", "marginalia_id": marg, "surrender": true,
	})
	require.Equalf(t, http.StatusOK, code, "with the surrender it lands: %v", body)
	a, err = h.q.GetAssetByID(ctx, asset)
	require.NoError(t, err)
	require.True(t, a.IsDestroyed)
	war, err = h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	require.Equal(t, "ended", war.Status, "the payer's side is gone, so the war ends")
	require.True(t, anyContains(warSystemPosts(t, h.q, h.tg.Game.ID), "surrendered unconditionally"))
}

// A break that leaves the payer another live asset needs no surrender, and neither does a
// break of one of two notes on their only asset: the rule is about the last asset, not the
// last note on a board with more.
func TestMakeWarForcedSurrender_ABreakThatLeavesSomethingIsFree(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	enemyID := h.tg.Players[enemyIdx].ID

	h.stripOwned(prepIdx)
	asset, margOne := h.seedPeerWithMarginalia(prepIdx, "Two notes")
	_, err := h.q.CreateMarginalia(
		context.Background(),
		dbgen.CreateMarginaliaParams{AssetID: asset, Position: 2, Text: "another note"},
	)
	require.NoError(t, err)
	h.jumpToRow(warRow + 1)

	code, body := h.payCost(prepIdx, planID, map[string]any{
		"opponent_id": enemyID, "choice": "break_asset", "marginalia_id": margOne,
	})
	require.Equalf(t, http.StatusOK, code, "one note of two: %v", body)
	war, err := h.q.GetWarByOriginPlan(context.Background(), planID)
	require.NoError(t, err)
	require.Equal(t, "active", war.Status)
}

// Two taps on Pay pay once: the second waits for the first, then finds the pair paid. One
// asset is broken, one ledger row is written, and the loser is refused.
func TestMakeWarForcedSurrender_TwoTapsOnPayPayOnce(t *testing.T) {
	for round := range 4 {
		h := newPlanLifecycle(t, 5)
		planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
		prepID, enemyID := h.tg.Players[prepIdx].ID, h.tg.Players[enemyIdx].ID

		_, m1 := h.seedPeerWithMarginalia(prepIdx, "First holding")
		_, m2 := h.seedPeerWithMarginalia(prepIdx, "Second holding")
		h.jumpToRow(warRow + 1)

		fire := func(marg int64) func() int {
			raw, err := json.Marshal(map[string]any{
				"opponent_id": enemyID, "choice": "break_asset", "marginalia_id": marg,
			})
			require.NoError(t, err)
			return func() int { return h.racePost(prepIdx, warRoute(planID, "pay-battle-cost"), raw) }
		}
		c1, c2 := raceTwo(fire(m1), fire(m2))
		ok, refused := countCodes(c1, c2)
		require.Equalf(t, 1, ok, "round %d: one tap pays (%d, %d)", round, c1, c2)
		require.Equalf(t, 1, refused, "round %d: the other is refused (%d, %d)", round, c1, c2)

		war, err := h.q.GetWarByOriginPlan(context.Background(), planID)
		require.NoError(t, err)
		costs, err := h.q.ListBattleCostsByPayerForRow(
			context.Background(),
			dbgen.ListBattleCostsByPayerForRowParams{WarID: war.ID, RowNumber: warRow + 1, PayerID: prepID},
		)
		require.NoError(t, err)
		require.Lenf(t, costs, 1, "round %d: one ledger row", round)
		torn := 0
		for _, id := range []int64{m1, m2} {
			m, err := h.q.GetMarginaliaByID(context.Background(), id)
			require.NoError(t, err)
			if m.IsTorn {
				torn++
			}
		}
		require.Equalf(t, 1, torn, "round %d: one note torn, not two", round)
	}
}
