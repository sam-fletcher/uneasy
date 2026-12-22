//go:build integration

package handler

// The row state's words about a demand: who acts under it (RowState.DemandedPlayerIDs) and, on
// an open roll, the order of names while a Make Demands winner still owes a choice. The server
// decides both; the client draws them (RULINGS: Make Demands; design principle 9's seats).

import (
	"context"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/game"
	"uneasy/model"
)

// assertDemanded asserts who the row state says acts under the demand, and from whom.
func (h *planLifecycle) assertDemanded(msg string, from int64, want ...int64) {
	h.t.Helper()
	rs := h.rowState()
	assert.ElementsMatchf(h.t, want, rs.DemandedPlayerIDs, "%s: acting under the demand", msg)
	if len(want) == 0 {
		assert.Nilf(h.t, rs.DemandedFromID, "%s: no preparer named", msg)
		return
	}
	require.NotNilf(h.t, rs.DemandedFromID, "%s: the preparer the demand is from", msg)
	assert.Equalf(h.t, from, *rs.DemandedFromID, "%s: demanded from the preparer", msg)
}

// TestRowState_OpenRoll_DemandChooserFirstThenOrdinaryOrder: while the control_leverage winner
// still owes the leverage choice, the open roll names them first with the demand's words,
// whether the third player has pressed Ready or not; once they have chosen they return to the
// roll's own order with no words.
func TestRowState_OpenRoll_DemandChooserFirstThenOrdinaryOrder(t *testing.T) {
	for _, thirdReady := range []bool{true, false} {
		name := "unready third"
		if thirdReady {
			name = "ready third"
		}
		t.Run(name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			plan, roll, preparerIdx, winnerIdx, thirdIdx := setupDemandPreRollWindow(
				t,
				h,
				game.DemandOptionControlLeverage,
			)
			preparerID, winnerID, thirdID := h.tg.Players[preparerIdx].ID, h.tg.Players[winnerIdx].ID, h.tg.Players[thirdIdx].ID
			if !thirdReady {
				// Both others unready, so some name sorts ahead of the winner whatever the seating.
				for _, idx := range []int{preparerIdx, thirdIdx} {
					code, body := h.post(idx, rollPath(roll.ID, "ready"), map[string]any{"is_ready": false})
					require.Equalf(t, http.StatusOK, code, "unready: %v", body)
				}
			}

			rs := h.rowState()
			require.Equal(t, model.RowStateAwaitDiceRoll, rs.Kind)
			require.NotEmpty(t, rs.ActingPlayerIDs)
			assert.Equal(t, winnerID, rs.ActingPlayerIDs[0], "the player who owes the choice is named first")
			h.assertDemanded("before the choice", preparerID, winnerID)
			if !thirdReady {
				assert.ElementsMatch(t, []int64{winnerID, preparerID, thirdID}, rs.ActingPlayerIDs)
			}

			code, body := h.post(winnerIdx, demandLeveragePath(plan.ID), map[string]any{"asset_ids": []int64{}})
			require.Equalf(t, http.StatusOK, code, "demand-leverage: %v", body)

			if thirdReady {
				// The choice readies the winner and the roll resolves: the row moves on.
				assert.NotEqual(t, model.RowStateAwaitDiceRoll, h.rowState().Kind)
			} else {
				// The roll still waits on the others; the winner, having chosen, is no longer named.
				h.assertWaitees("after the choice", model.RowStateAwaitDiceRoll, preparerID, thirdID)
			}
			h.assertDemanded("after the choice", preparerID)
		})
	}
}

// TestRowState_Liaise_StandInIsDemandedOnlyInThePreparersSeat: a Make Demands winner holding the
// preparer's seat is acting under the demand; one who is also the partner is acting under it
// while the preparer's seat is owed, and not once only their own seat is.
func TestRowState_Liaise_StandInIsDemandedOnlyInThePreparersSeat(t *testing.T) {
	t.Run("a third player holds the preparer's seat beside the partner", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		preparerID, partnerID := h.tg.Players[0].ID, h.tg.Players[1].ID
		const winnerIdx = 2
		winnerID := h.tg.Players[winnerIdx].ID
		m := clPrepareAndResolve(t, h)
		h.seedMadeDemand(winnerIdx, m.plan.ID, game.DemandOptionWinners{game.DemandOptionPerformSteps: winnerID})
		clAdvanceAs(t, h, m.plan.ID, winnerIdx)

		// Two names: the words follow the stand-in's, not the partner's own.
		h.assertWaitees("both seats owed", model.RowStateLiaiseResolving, winnerID, partnerID)
		h.assertDemanded("both seats owed", preparerID, winnerID)
	})

	t.Run("the partner who won holds both seats", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		preparerID, partnerID := h.tg.Players[0].ID, h.tg.Players[1].ID
		const dualIdx = 1
		m := clPrepareAndResolve(t, h)
		h.seedMadeDemand(dualIdx, m.plan.ID, game.DemandOptionWinners{game.DemandOptionPerformSteps: partnerID})
		clAdvanceAs(t, h, m.plan.ID, dualIdx)
		keepPath := clPath(m.plan.ID, "keep-secret")

		h.assertWaitees("both seats owed", model.RowStateLiaiseResolving, partnerID)
		h.assertDemanded("both seats owed", preparerID, partnerID)

		// The preparer's seat first: only their own seat is left, so the demand's words go.
		code, body := h.post(dualIdx, keepPath, map[string]any{"asset_id": clMC(t, h, 0)})
		require.Equalf(t, http.StatusOK, code, "the preparer's seat: %v", body)
		h.assertWaitees("own seat left", model.RowStateLiaiseResolving, partnerID)
		h.assertDemanded("own seat left", preparerID)
	})
}

// TestRowState_OpenRoll_VotingStageIsNoDemandMoment: while players vote on the difficulty, what an
// unvoted Make Demands winner owes is a vote, so they are neither moved first nor marked.
func TestRowState_OpenRoll_VotingStageIsNoDemandMoment(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	_, roll, _, winnerIdx, _ := setupDemandPreRollWindow(t, h, game.DemandOptionControlLeverage)
	_, err := h.pool.Exec(context.Background(), `UPDATE dice_rolls SET stage = $2 WHERE id = $1`, roll.ID, stageVoting)
	require.NoError(t, err)

	rs := h.rowState()
	require.Equal(t, model.RowStateAwaitDiceRoll, rs.Kind)
	r, err := h.q.GetDiceRollByID(context.Background(), roll.ID)
	require.NoError(t, err)
	plain, err := diceRollActingPlayerIDs(context.Background(), h.q, &r)
	require.NoError(t, err)
	assert.Equal(t, plain, rs.ActingPlayerIDs, "the voters keep the roll's own order")
	assert.Contains(t, rs.ActingPlayerIDs, h.tg.Players[winnerIdx].ID)
	assert.Empty(t, rs.DemandedPlayerIDs, "what they owe is a vote")
	assert.Nil(t, rs.DemandedFromID)
}
