//go:build integration

package handler

import (
	"context"
	"net/http"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// The raw-API half of two row-state gates. The UI never calls either route out
// of turn, so these tests make the HTTP call themselves, in a state the table
// is not waiting on, and assert the server refuses it. A test that only checked
// the UI would not notice the gate go missing.

func (h *planLifecycle) setPlanStatus(planID int64, status model.PlanStatus) {
	h.t.Helper()
	require.NoError(h.t, h.q.SetPlanStatus(context.Background(), dbgen.SetPlanStatusParams{
		ID: planID, Status: status,
	}))
}

// pendingPlanOnRow inserts a pending plan on the current row at the given
// row_order, so the order the table resolves them in is explicit.
func (h *planLifecycle) pendingPlanOnRow(playerIdx int, planType model.PlanType, order int16) dbgen.Plan {
	h.t.Helper()
	row := h.tg.Game.CurrentRow
	p, err := h.q.CreatePlan(context.Background(), dbgen.CreatePlanParams{
		GameID:        h.tg.Game.ID,
		PlanType:      planType,
		Category:      model.CategoryKnowledge,
		PreparerID:    h.tg.Players[playerIdx].ID,
		RowNumber:     &row,
		RowOrder:      order,
		PreparedAtRow: row,
	})
	require.NoError(h.t, err)
	return p
}

func (h *planLifecycle) requirePlanStatus(planID int64, want model.PlanStatus) {
	h.t.Helper()
	p, err := h.q.GetPlanByID(context.Background(), planID)
	require.NoError(h.t, err)
	require.Equal(h.t, want, p.Status)
}

func (h *planLifecycle) resolvePath(planID int64) string {
	return "/api/plans/" + strconv.FormatInt(planID, 10) + "/resolve"
}

// A second plan must not start while another on the row is resolving. This is
// the hole behind a duel's waiting take: the duel's roll is already resolved, so
// the one-open-roll guard does not stop the second kickoff.
func TestResolvePlan_RefusedWhileAnotherPlanResolving(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	first := h.pendingPlanOnRow(0, model.PlanProposeDuel, 0)
	second := h.pendingPlanOnRow(1, model.PlanSeekAnswers, 1)
	h.setPlanStatus(first.ID, model.PlanResolving)
	h.assertWaitees("another plan resolving", model.RowStatePlanResolving, h.tg.Players[0].ID)

	code, body := h.post(1, h.resolvePath(second.ID), nil)
	require.Equalf(t, http.StatusConflict, code, "resolve must be refused: %v", body)
	h.requirePlanStatus(second.ID, model.PlanPending)
}

// The gate lets the one plan the table is waiting on through: a prepared plan on
// its row, with nothing ahead of it, starts.
func TestResolvePlan_AllowedForTheNextPendingPlan(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	notes := "researching the archives"
	plan := h.prepare(PreparePlanRequest{PlanType: model.PlanSeekAnswers, PreparationNotes: &notes})
	require.NotNil(t, plan.RowNumber)
	h.jumpToRow(*plan.RowNumber)
	h.assertWaitees("next pending", model.RowStatePlanPending, h.tg.Players[h.preparerIdxFor(plan.ID)].ID)

	h.resolve(plan.ID) // asserts 200
	h.requirePlanStatus(plan.ID, model.PlanResolving)
}

// Plans resolve in row order: a later plan cannot jump the queue.
func TestResolvePlan_RefusedOutOfOrder(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	first := h.pendingPlanOnRow(0, model.PlanProposeDuel, 0)
	second := h.pendingPlanOnRow(1, model.PlanSeekAnswers, 1)

	code, body := h.post(1, h.resolvePath(second.ID), nil)
	require.Equalf(t, http.StatusConflict, code, "the second plan is not next: %v", body)
	h.requirePlanStatus(second.ID, model.PlanPending)
	h.requirePlanStatus(first.ID, model.PlanPending)
}

// Between two plans on a row the focus player owes the first one's follow-scene
// turn, so nothing else may kick off until they have passed.
func TestResolvePlan_RefusedWhileFollowSceneOwed(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	row := h.tg.Game.CurrentRow
	createResolvedPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[0],
		model.PlanProposeDecree, model.CategoryEsteem, row)
	pending := h.pendingPlanOnRow(1, model.PlanSeekAnswers, 1)
	h.assertWaitees("follow-scene owed", model.RowStateSceneSetting, h.tg.Players[0].ID)

	code, body := h.post(1, h.resolvePath(pending.ID), nil)
	require.Equalf(t, http.StatusConflict, code, "resolve must wait for the follow-scene: %v", body)
	h.requirePlanStatus(pending.ID, model.PlanPending)
}

// The focus marker moves only from the states the loop passes it in. Each case
// is a state the table is waiting on something else in; the call comes from the
// focus player, so only the gate can refuse it.
func TestPassFocus_RefusedOutsideAllowedRowStates(t *testing.T) {
	cases := []struct {
		name  string
		setup func(h *planLifecycle)
		kind  model.RowStateKind
	}{
		{
			// The hole itself: the only plan on the row is resolving, so nothing is
			// pending, and the old check let the row advance under it.
			name: "a plan still resolving",
			setup: func(h *planLifecycle) {
				p := h.pendingPlanOnRow(1, model.PlanProposeDuel, 0)
				h.setPlanStatus(p.ID, model.PlanResolving)
			},
			kind: model.RowStatePlanResolving,
		},
		{
			name:  "no scene set yet",
			setup: func(*planLifecycle) {},
			kind:  model.RowStateSceneSetting,
		},
		{
			name: "scene still running",
			setup: func(h *planLifecycle) {
				startTurnScene(t, h.q, &h.tg.Game, &h.tg.Players[0])
			},
			kind: model.RowStateSceneActive,
		},
		{
			name: "a plan waiting to start",
			setup: func(h *planLifecycle) {
				h.pendingPlanOnRow(1, model.PlanSeekAnswers, 0)
			},
			kind: model.RowStatePlanPending,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 2)
			h.setFocus(0)
			tc.setup(h)
			h.assertWaitees(tc.name, tc.kind, h.rowState().ActingPlayerIDs...)
			startRow := h.tg.Game.CurrentRow

			code, body := h.post(0, "/api/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+"/pass-focus", nil)
			require.Equalf(t, http.StatusConflict, code, "pass-focus must be refused: %v", body)

			g, err := h.q.GetGameByID(context.Background(), h.tg.Game.ID)
			require.NoError(t, err)
			assert.Equal(t, startRow, g.CurrentRow, "the row must not move")
			require.NotNil(t, g.FocusPlayerID)
			assert.Equal(t, h.tg.Players[0].ID, *g.FocusPlayerID, "the marker must not move")
		})
	}
}

// The one state the route opens from still works: the scene is over and the
// focus player owes only the pass.
func TestPassFocus_AllowedAfterScene(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	h.setFocus(0)
	scene := startTurnScene(t, h.q, &h.tg.Game, &h.tg.Players[0])
	require.NoError(t, h.q.EndScene(context.Background(), scene.ID))
	h.assertWaitees("scene over", model.RowStatePostSceneAction, h.tg.Players[0].ID)

	code, body := h.post(0, "/api/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+"/pass-focus", nil)
	require.Equalf(t, http.StatusOK, code, "pass-focus after the scene: %v", body)
}

// rowAdvanceBlockReason is shared by PassFocus, autoPassFocus and the finale's
// own advance, so it refuses on a resolving plan itself rather than leaning on
// whichever gate happens to run before it.
func TestRowAdvanceBlockReason_ResolvingPlanHoldsTheRow(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	game, err := h.q.GetGameByID(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	require.Empty(t, rowAdvanceBlockReason(context.Background(), h.q, h.manager, &game), "a clear row advances")

	p := h.pendingPlanOnRow(1, model.PlanProposeDuel, 0)
	h.setPlanStatus(p.ID, model.PlanResolving)
	require.NotEmpty(t, rowAdvanceBlockReason(context.Background(), h.q, h.manager, &game),
		"a plan still resolving holds the row")
}
