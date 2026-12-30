//go:build integration

package handler

// war.battle_cost_due goes out when the row advances onto a cost of battle, from
// either end of the advance: a focus pass, and the endgame vote's deferred one.

import (
	"context"
	"net/http"
	"strconv"
	"testing"

	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// payRowByHand records both sides' cost of battle for row, so the row can advance.
func payRowByHand(t *testing.T, h *planLifecycle, planID int64, a, b int, row int16) {
	t.Helper()
	ctx := context.Background()
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	for _, pair := range [][2]int{{a, b}, {b, a}} {
		_, err = h.q.CreateBattleCost(ctx, dbgen.CreateBattleCostParams{
			WarID: war.ID, RowNumber: row, Choice: gamepkg.WarCostLeverageTwo,
			PayerID: h.tg.Players[pair[0]].ID, OpponentID: h.tg.Players[pair[1]].ID,
		})
		require.NoError(t, err)
	}
}

func passFocusOnce(t *testing.T, h *planLifecycle) {
	t.Helper()
	idx := h.focusPlayerIdx()
	h.finishTurnScene(idx)
	code, body := h.post(idx, "/api/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+"/pass-focus", nil)
	require.Equalf(t, http.StatusOK, code, "pass focus: %v", body)
}

func TestWarCostsDue_AnnouncedWhenAPassAdvancesTheRow(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	h.jumpToRow(warRow + 1)
	payRowByHand(t, h, planID, prepIdx, enemyIdx, warRow+1)
	frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[0])

	passFocusOnce(t, h)

	require.Contains(t, eventTypes(t, frames()), model.EventWarBattleCostDue, "the new row owes the cost of battle")
}

func TestWarCostsDue_AnnouncedWhenTheEndingVoteAdvancesTheRow(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, prepIdx, enemyIdx, _ := seedActiveWar(t, h)
	h.jumpToRow(endgameVoteRow)
	payRowByHand(t, h, planID, prepIdx, enemyIdx, endgameVoteRow)
	passFocusOnce(t, h) // opens the vote and holds the row
	frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[0])

	for i := range h.tg.Players {
		code, body := h.post(i, "/api/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+"/ending-vote",
			map[string]any{"mode": EndingModeExplosiveFinale})
		require.Equalf(t, http.StatusOK, code, "vote: %v", body)
	}

	require.Contains(t, eventTypes(t, frames()), model.EventWarBattleCostDue, "row 8 owes the cost of battle")
}
