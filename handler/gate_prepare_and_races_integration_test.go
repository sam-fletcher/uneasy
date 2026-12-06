//go:build integration

package handler

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/model"
)

// The raw-API half of two more row-state gates, and the races left over from
// gating /resolve and /pass-focus. Prepare-plan and refresh-assets both end the
// focus player's turn (they pass the marker for them), so a raw call from a state
// the table is not waiting on reached the same row advance /pass-focus closed.
// The UI offers neither button outside post_scene_action; these tests make the
// call anyway.

func stepFivePath(h *planLifecycle, route string) string {
	return "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/" + route
}

// turnEndingCalls are the two step-5 routes, each with a body that would succeed
// from post_scene_action (the control test proves it), so a 409 here can only be
// the gate.
var turnEndingCalls = []struct {
	name  string
	route string
	body  any
}{
	{
		"prepare-plan",
		"prepare-plan",
		map[string]any{"plan_type": model.PlanSeekAnswers, "preparation_notes": "archives"},
	},
	{"refresh-assets", "refresh-assets", map[string]any{"asset_ids": []int64{}}},
}

func (h *planLifecycle) planCount() int {
	h.t.Helper()
	plans, err := h.q.ListPlansByGame(context.Background(), h.tg.Game.ID)
	require.NoError(h.t, err)
	return len(plans)
}

func (h *planLifecycle) focusHolder() int64 {
	h.t.Helper()
	g, err := h.q.GetGameByID(context.Background(), h.tg.Game.ID)
	require.NoError(h.t, err)
	require.NotNil(h.t, g.FocusPlayerID)
	return *g.FocusPlayerID
}

// Neither route may end a turn out of turn. Each case is a state the table is
// waiting on something else in; the call comes from the focus player, so only the
// gate can refuse it.
func TestStepFiveRoutes_RefusedOutsideAllowedRowStates(t *testing.T) {
	states := []struct {
		name  string
		setup func(h *planLifecycle)
		kind  model.RowStateKind
	}{
		{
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
	}
	for _, st := range states {
		for _, call := range turnEndingCalls {
			t.Run(call.name+"/"+st.name, func(t *testing.T) {
				h := newPlanLifecycle(t, 2)
				h.setFocus(0)
				st.setup(h)
				h.assertWaitees(st.name, st.kind, h.rowState().ActingPlayerIDs...)
				startRow, startPlans := h.tg.Game.CurrentRow, h.planCount()

				code, body := h.post(0, stepFivePath(h, call.route), call.body)
				require.Equalf(t, http.StatusConflict, code, "%s must be refused: %v", call.name, body)

				g, err := h.q.GetGameByID(context.Background(), h.tg.Game.ID)
				require.NoError(t, err)
				assert.Equal(t, startRow, g.CurrentRow, "the row must not move")
				assert.Equal(t, h.tg.Players[0].ID, h.focusHolder(), "the marker must not move")
				assert.Equal(t, startPlans, h.planCount(), "no plan may be created")
			})
		}
	}
}

// The one state both routes open from still works: the scene is over and the
// focus player owes the step-5 action.
func TestStepFiveRoutes_AllowedAfterScene(t *testing.T) {
	for _, call := range turnEndingCalls {
		t.Run(call.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 2)
			h.setFocus(0)
			scene := startTurnScene(t, h.q, &h.tg.Game, &h.tg.Players[0])
			require.NoError(t, h.q.EndScene(context.Background(), scene.ID))
			h.assertWaitees("scene over", model.RowStatePostSceneAction, h.tg.Players[0].ID)

			code, body := h.post(0, stepFivePath(h, call.route), call.body)
			require.Containsf(
				t,
				[]int{http.StatusOK, http.StatusCreated},
				code,
				"%s after the scene: %v",
				call.name,
				body,
			)
			assert.Equal(t, h.tg.Players[1].ID, h.focusHolder(), "the turn ends: the marker moves on")
		})
	}
}

// ── the kickoff's status flip is pending-only ────────────────────────────────

// Two callers that both read the plan as pending must start it once. The
// deterministic half: the second kickoff of one plan is refused and runs nothing,
// so OnResolve and the "resolving" line happen once.
func TestKickoff_SecondStartIsRefused(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	ctx := context.Background()
	p := h.pendingPlanOnRow(1, model.PlanSeekAnswers, 0)

	stale1, stale2 := p, p // both read it while it was pending
	_, err := startPlanResolution(ctx, h.q, h.manager, &stale1)
	require.NoError(t, err)
	_, err = startPlanResolution(ctx, h.q, h.manager, &stale2)
	require.ErrorIs(t, err, errPlanAlreadyStarted, "a plan that is already resolving must not start again")
	// The auto-kickoff's entry treats the same loss as nothing to do, not a failure.
	stale3 := p
	roll, err := kickoffPlanResolution(ctx, h.q, h.manager, &stale3)
	require.NoError(t, err)
	require.Nil(t, roll)

	h.requirePlanStatus(p.ID, model.PlanResolving)
	assert.Len(t, postsWithCode(t, h.q, h.tg.Game.ID, "plan.resolving"), 1, "the start is announced once")
}

// The concurrent half: many callers racing to start one plan, exactly one wins.
func TestKickoff_ConcurrentStartsRunOnce(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	p := h.pendingPlanOnRow(1, model.PlanSeekAnswers, 0)

	const callers = 8
	var wg sync.WaitGroup
	errs := make([]error, callers)
	start := make(chan struct{})
	for i := range callers {
		wg.Go(func() {
			plan := p
			<-start
			_, errs[i] = startPlanResolution(context.Background(), h.q, h.manager, &plan)
		})
	}
	close(start)
	wg.Wait()

	won := 0
	for _, err := range errs {
		if err == nil {
			won++
		}
	}
	assert.Equal(t, 1, won, "exactly one caller starts the plan")
	assert.Len(t, postsWithCode(t, h.q, h.tg.Game.ID, "plan.resolving"), 1, "the start is announced once")
}

// Several /resolve calls racing for one pending plan: exactly one starts it, the
// rest answer 409 (not a 500, and not a second start). They all pass the route's
// own checks, so only the kickoff's status flip separates them.
func TestResolvePlan_LosingTheKickoffRaceIs409(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	p := h.pendingPlanOnRow(1, model.PlanSeekAnswers, 0)
	h.assertWaitees("next pending", model.RowStatePlanPending, h.tg.Players[1].ID)

	const callers = 6
	var wg sync.WaitGroup
	codes := make([]int, callers)
	start := make(chan struct{})
	for i := range callers {
		wg.Go(func() {
			<-start
			req := httptest.NewRequest(http.MethodPost, h.resolvePath(p.ID), nil)
			req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[1]})
			rec := httptest.NewRecorder()
			h.router.ServeHTTP(rec, req)
			codes[i] = rec.Code
		})
	}
	close(start)
	wg.Wait()

	ok := 0
	for _, c := range codes {
		switch c {
		case http.StatusOK:
			ok++
		case http.StatusConflict:
		default:
			t.Errorf("a losing /resolve must be 409, got %d", c)
		}
	}
	assert.Equal(t, 1, ok, "exactly one /resolve starts the plan: %v", codes)
	assert.Len(t, postsWithCode(t, h.q, h.tg.Game.ID, "plan.resolving"), 1, "the start is announced once")
}

// ── the focus move is conditional on the holder ──────────────────────────────

// A pass made from a stale read of the holder must do nothing. autoPassFocus is
// handed a game whose focus has since moved on (what a concurrent pass leaves
// behind): it must not move the marker again, post a second pass, or advance
// the row a second time.
func TestAutoPassFocus_StaleHolderIsANoOp(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.setFocus(0)
	ctx := context.Background()
	stale, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	staleCopy := stale

	req := httptest.NewRequest(http.MethodPost, "/", nil)
	require.NoError(t, autoPassFocus(req, h.store, h.manager, &stale))
	after1, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	require.Equal(t, h.tg.Players[1].ID, *after1.FocusPlayerID)
	row1 := after1.CurrentRow

	// A second pass from the same stale read: the marker has moved, so this loses.
	require.NoError(t, autoPassFocus(req, h.store, h.manager, &staleCopy), "losing a pass is not an error")
	after2, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	assert.Equal(t, h.tg.Players[1].ID, *after2.FocusPlayerID, "the marker is not moved a second time")
	assert.Equal(t, row1, after2.CurrentRow, "the row is not advanced a second time")
	assert.Len(t, postsWithCode(t, h.q, h.tg.Game.ID, "scene.focus_passed"), 1, "one pass, one line")
}

// The route's half of the same: two concurrent /pass-focus calls from the one
// holder move the marker once; the loser is refused, not a second 200.
func TestPassFocus_ConcurrentCallsMoveTheMarkerOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.setFocus(0)
	scene := startTurnScene(t, h.q, &h.tg.Game, &h.tg.Players[0])
	require.NoError(t, h.q.EndScene(context.Background(), scene.ID))
	h.assertWaitees("scene over", model.RowStatePostSceneAction, h.tg.Players[0].ID)
	startRow := h.tg.Game.CurrentRow

	const callers = 6
	var wg sync.WaitGroup
	codes := make([]int, callers)
	start := make(chan struct{})
	for i := range callers {
		wg.Go(func() {
			<-start
			req := httptest.NewRequest(http.MethodPost, stepFivePath(h, "pass-focus"), nil)
			req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[0]})
			rec := httptest.NewRecorder()
			h.router.ServeHTTP(rec, req)
			codes[i] = rec.Code
		})
	}
	close(start)
	wg.Wait()

	ok := 0
	for _, c := range codes {
		if c == http.StatusOK {
			ok++
		} else {
			assert.Contains(t, []int{http.StatusConflict, http.StatusForbidden}, c, "a losing pass is refused")
		}
	}
	assert.Equal(t, 1, ok, "exactly one pass succeeds: %v", codes)
	assert.Len(t, postsWithCode(t, h.q, h.tg.Game.ID, "scene.focus_passed"), 1, "one pass, one line")
	g, err := h.q.GetGameByID(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	assert.Equal(t, startRow+1, g.CurrentRow, "the row advances once")
	var _ = g
}
