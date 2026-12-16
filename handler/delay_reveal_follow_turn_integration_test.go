//go:build integration

// handler/delay_reveal_follow_turn_integration_test.go — a delay reveal opened on
// a turn that follows a resolved plan.
//
// Make War and Clandestinely Liaise land by a simultaneous reveal, so the plan has
// no row and the preparer's turn is held open until the faces are in. On a turn
// that follows a resolved plan the follow-scene gate is also live, and it once
// answered post_scene_action over the reveal: nobody got the face picker and every
// action was refused. The reveal tests all prepared on fresh rows, so none saw it.

package handler

import (
	"context"
	"net/http"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// delayPlanTypes are the plans whose landing row a simultaneous reveal sets.
var delayPlanTypes = []model.PlanType{model.PlanMakeWar, model.PlanClandestinelyLiaise}

// tableRoute is the path of a table-scoped route.
func tableRoute(h *planLifecycle, route string) string {
	return "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/" + route
}

// playTurnScene sets and ends the focus player's scene through the real routes, and
// leaves the turn at its step-5 action.
func playTurnScene(t *testing.T, h *planLifecycle) int {
	t.Helper()
	focus := h.focusPlayerIdx()
	h.assertWaitees("a scene is owed", model.RowStateSceneSetting, h.tg.Players[focus].ID)
	code, body := h.post(focus, tableRoute(h, "scenes"), map[string]any{
		"location_custom": "the harbour steps", "time_elapsed": "hours",
		"situation": "Word of the newcomer is going round.",
	})
	require.Equalf(t, http.StatusCreated, code, "set the scene: %v", body)
	code, body = h.post(focus, tableRoute(h, "end-scene"), map[string]any{"record_line": "They met on the steps."})
	require.Equalf(t, http.StatusOK, code, "end the scene: %v", body)
	h.assertWaitees("scene over", model.RowStatePostSceneAction, h.tg.Players[focus].ID)
	return focus
}

// resolveAPlanOnThisRow takes a Make Introductions from preparation to completion,
// so the row it lands on has a resolved plan and the focus player owes its
// follow-scene. Returns the resolved plan.
func resolveAPlanOnThisRow(t *testing.T, h *planLifecycle) dbgen.Plan {
	t.Helper()
	plan, prep, drafts := miAtArrivals(t, h, 1)
	code, body := h.post(prep, miPath(plan.ID, "introductions-arrival"), arrivalBody(drafts[0]))
	require.Equalf(t, http.StatusCreated, code, "arrive: %v", body)
	// The last arrival closes the plan.
	h.requireEnded(plan.ID)
	return mustGetPlan(t, h, plan.ID)
}

// startFollowingTurn brings a fresh game to the step-5 action of the turn that
// follows a resolved plan, and returns the focus player's index.
func startFollowingTurn(t *testing.T, h *planLifecycle) int {
	t.Helper()
	resolveAPlanOnThisRow(t, h)
	return playTurnScene(t, h)
}

// delayDeclaration is a war or a liaison prepared by the focus player against the
// next seat, and the two seats that owe a face.
type delayDeclaration struct {
	plan     dbgen.Plan
	revealID int64
	prep     int
	other    int
}

// declareDelayPlan prepares planType through the real route as the focus player.
// The liaison's two peers are seeded here; seed them once per player.
func declareDelayPlan(t *testing.T, h *planLifecycle, planType model.PlanType) delayDeclaration {
	t.Helper()
	prep := h.focusPlayerIdx()
	other := (prep + 1) % len(h.tg.Players)
	notes := "declared on a following turn"
	req := PreparePlanRequest{PlanType: planType, PreparationNotes: &notes}
	if planType == model.PlanMakeWar {
		req.EnemyPlayerIDs = []int64{h.tg.Players[other].ID}
	} else {
		mine := h.seedPeer(prep, "Confidant of the preparer")
		theirs := h.seedPeer(other, "Confidant of the partner")
		req.TargetPlayerID = &h.tg.Players[other].ID
		req.PreparerPeerID, req.PartnerPeerID = &mine, &theirs
	}
	plan := h.prepare(req)
	require.Nil(t, plan.RowNumber, "no row until the reveal closes")

	rd := loadResolutionData(plan.ResolutionData)
	var revealID *int64
	if planType == model.PlanMakeWar {
		revealID = rd.EnsureMakeWar().DelayRevealID
	} else {
		revealID = rd.EnsureLiaise().DelayRevealID
	}
	require.NotNil(t, revealID)
	return delayDeclaration{plan: plan, revealID: *revealID, prep: prep, other: other}
}

// requireRevealHoldsTheTable asserts the table is on the reveal, waiting on
// exactly the seats that still owe a face, and that no turn action gets through.
func requireRevealHoldsTheTable(t *testing.T, h *planLifecycle, d delayDeclaration, owing ...int) {
	t.Helper()
	ids := make([]int64, 0, len(owing))
	for _, idx := range owing {
		ids = append(ids, h.tg.Players[idx].ID)
	}
	h.assertWaitees("reveal open", model.RowStateAwaitDelayReveal, ids...)
	rs := h.rowState()
	require.NotNil(t, rs.PlanID)
	assert.Equal(t, d.plan.ID, *rs.PlanID, "the row state names the plan the reveal is for")
	assert.False(t, rs.MainCharacterSwapOpen, "no swap during a reveal, as on a fresh row")
}

// turnOutcome is what a turn that declared a delay plan looks like once the last
// face is in, said in terms two tables can be compared on.
type turnOutcome struct {
	planStatus  model.PlanStatus
	rowsAhead   int16 // how far past the declaring row the plan landed; 0 if it fell through
	kind        model.RowStateKind
	seatsPassed int // how many seats the marker moved on
	rowsGone    int16
}

// declareAndReveal declares planType from the step-5 action, submits face from
// both seats, and reports what the table does.
func declareAndReveal(t *testing.T, h *planLifecycle, planType model.PlanType, face int16) turnOutcome {
	t.Helper()
	ctx := context.Background()
	before, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)

	d := declareDelayPlan(t, h, planType)
	requireRevealHoldsTheTable(t, h, d, d.prep, d.other)
	clSubmitReveal(t, h, d.revealID, d.other, face)
	requireRevealHoldsTheTable(t, h, d, d.prep)
	clSubmitReveal(t, h, d.revealID, d.prep, face)

	after, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	plan := mustGetPlan(t, h, d.plan.ID)
	out := turnOutcome{
		planStatus:  plan.Status,
		kind:        h.rowState().Kind,
		seatsPassed: (h.focusPlayerIdx() - d.prep + len(h.tg.Players)) % len(h.tg.Players),
		rowsGone:    after.CurrentRow - before.CurrentRow,
	}
	if plan.RowNumber != nil {
		out.rowsAhead = *plan.RowNumber - before.CurrentRow
	}
	return out
}

// Both plan types, on a turn that follows a resolved plan, hold the table on the
// reveal; the last face then places the plan (or lets it fall through) and the
// turn ends (or stays open) exactly as it does on a fresh row.
func TestDelayReveal_OnAFollowingTurnBehavesAsOnAFreshRow(t *testing.T) {
	cases := []struct {
		name string
		row  int16 // the row the fresh table declares on
		face int16
		want turnOutcome
	}{
		{name: "lands on a row", row: 4, face: 2, want: turnOutcome{
			planStatus: model.PlanPending, rowsAhead: 2,
			kind: model.RowStateSceneSetting, seatsPassed: 1, rowsGone: 1,
		}},
		{name: "falls through past row 13", row: 10, face: 6, want: turnOutcome{
			planStatus: model.PlanCancelled,
			kind:       model.RowStatePostSceneAction, seatsPassed: 0, rowsGone: 0,
		}},
	}
	for _, planType := range delayPlanTypes {
		for _, tc := range cases {
			t.Run(string(planType)+" "+tc.name, func(t *testing.T) {
				fresh := newPlanLifecycle(t, 3)
				fresh.jumpToRow(tc.row)
				playTurnScene(t, fresh)
				onFresh := declareAndReveal(t, fresh, planType, tc.face)
				require.Equal(t, tc.want, onFresh, "what a fresh row does")

				following := newPlanLifecycle(t, 3)
				// Make Introductions lands a row or two on, so jump short of tc.row.
				following.jumpToRow(tc.row - 2)
				startFollowingTurn(t, following)
				assert.Equal(t, onFresh, declareAndReveal(t, following, planType, tc.face))
			})
		}
	}
}

// Two plans on the row, the first resolved: a reveal opened on the turn between
// them holds the second, which starts only after the last face.
func TestDelayReveal_HoldsTheRowsSecondPlan(t *testing.T) {
	for _, planType := range delayPlanTypes {
		t.Run(string(planType), func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			// The broadcast's auto-kickoff only runs for a table with a hub.
			h.manager.GetOrCreate(h.tg.Game.ID)
			resolveAPlanOnThisRow(t, h)
			game, err := h.q.GetGameByID(context.Background(), h.tg.Game.ID)
			require.NoError(t, err)
			second := createPlanOnRow(t, h.q, &game, &h.tg.Players[2],
				model.PlanSeekAnswers, model.CategoryKnowledge, game.CurrentRow)
			playTurnScene(t, h)

			d := declareDelayPlan(t, h, planType)
			requireRevealHoldsTheTable(t, h, d, d.prep, d.other)
			// The title stays on the plan whose turn this still is.
			rs := h.rowState()
			require.NotNil(t, rs.TitlePlanType)
			assert.Equal(t, model.PlanMakeIntroductions, *rs.TitlePlanType)
			assert.False(t, rs.TitleScene)
			assert.Equal(t, model.PlanPending, mustGetPlan(t, h, second.ID).Status, "the second plan waits")
			code, body := h.post(2, "/api/plans/"+strconv.FormatInt(second.ID, 10)+"/resolve", nil)
			assert.Equalf(t, http.StatusConflict, code, "nor can it be started by hand: %v", body)

			clSubmitReveal(t, h, d.revealID, d.prep, 2)
			requireRevealHoldsTheTable(t, h, d, d.other)
			assert.Equal(t, model.PlanPending, mustGetPlan(t, h, second.ID).Status)
			clSubmitReveal(t, h, d.revealID, d.other, 2)

			assert.Equal(t, model.PlanResolving, mustGetPlan(t, h, second.ID).Status, "then it starts")
			after, err := h.q.GetGameByID(context.Background(), h.tg.Game.ID)
			require.NoError(t, err)
			assert.Equal(t, game.CurrentRow, after.CurrentRow, "on the same row")
		})
	}
}

// A player with no main character is still asked for one first, and the reveal is
// back once they have chosen.
func TestDelayReveal_OnAFollowingTurnWaitsBehindAMissingMainCharacter(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	startFollowingTurn(t, h)
	d := declareDelayPlan(t, h, model.PlanMakeWar)
	requireRevealHoldsTheTable(t, h, d, d.prep, d.other)

	bystander := (d.other + 1) % len(h.tg.Players)
	lost := h.mainCharacterID(bystander)
	require.NoError(t, h.q.TransferAsset(ctx, dbgen.TransferAssetParams{
		ID: lost, OwnerID: h.tg.Players[d.prep].ID,
	}))
	h.assertWaitees("a main character is owed",
		model.RowStateAwaitMainCharacterChoice, h.tg.Players[bystander].ID)

	require.NoError(t, h.q.TransferAsset(ctx, dbgen.TransferAssetParams{
		ID: lost, OwnerID: h.tg.Players[bystander].ID,
	}))
	require.NoError(t, h.q.SetMainCharacter(ctx, dbgen.SetMainCharacterParams{
		ID: lost, IsMainCharacter: true,
	}))
	requireRevealHoldsTheTable(t, h, d, d.prep, d.other)
}

// waitForLockWaiters blocks until n backends of this database are waiting on a
// lock, so a test can line requests up behind one it holds.
func (h *planLifecycle) waitForLockWaiters(n int) {
	h.t.Helper()
	require.Eventuallyf(h.t, func() bool {
		var waiting int
		err := h.pool.QueryRow(context.Background(),
			`SELECT count(*) FROM pg_stat_activity
			  WHERE datname = current_database() AND wait_event_type = 'Lock'`).Scan(&waiting)
		return err == nil && waiting >= n
	}, 10*time.Second, 10*time.Millisecond, "%d requests waiting on the game's lock", n)
}

// A war and another step-5 call sent together on a following turn: both pass the
// route's row-state gate before either writes, and the war commits first. The
// second is re-checked under the game's lock, finds the reveal open and is
// refused, so the turn buys one action.
func TestDelayReveal_OnAFollowingTurnRefusesASecondStepFiveSentWithIt(t *testing.T) {
	cases := []struct {
		name  string
		route string
		body  func(t *testing.T) []byte
	}{
		{name: "another preparation", route: "prepare-plan", body: func(t *testing.T) []byte {
			return prepareBody(t, PreparePlanRequest{
				PlanType: model.PlanSeekAnswers, PreparationNotes: new("archives"),
			})
		}},
		{name: "a refresh", route: "refresh-assets", body: func(*testing.T) []byte {
			return []byte(`{"asset_ids": []}`)
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			ctx := context.Background()
			prep := startFollowingTurn(t, h)
			war := prepareBody(t, PreparePlanRequest{
				PlanType:         model.PlanMakeWar,
				EnemyPlayerIDs:   []int64{h.tg.Players[(prep+1)%3].ID},
				PreparationNotes: new("The realm shall burn"),
			})
			before := h.planCount()

			tx, err := h.pool.Begin(ctx)
			require.NoError(t, err)
			defer func() { _ = tx.Rollback(ctx) }()
			_, err = h.q.WithTx(tx).LockGameForTurnEnd(ctx, h.tg.Game.ID)
			require.NoError(t, err)

			first, second := make(chan int, 1), make(chan int, 1)
			go func() { first <- h.racePost(prep, tableRoute(h, "prepare-plan"), war) }()
			h.waitForLockWaiters(1)
			body := tc.body(t)
			go func() { second <- h.racePost(prep, tableRoute(h, tc.route), body) }()
			h.waitForLockWaiters(2)
			require.NoError(t, tx.Rollback(ctx))

			assert.Equal(t, http.StatusCreated, <-first, "the war lands")
			assert.Equal(t, http.StatusConflict, <-second, "the second action is refused")
			assert.Equal(t, before+1, h.planCount())
			assert.Equal(t, prep, h.focusPlayerIdx(), "the war holds the turn open")
		})
	}
}
