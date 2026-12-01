//go:build integration

package handler

// handler/rankings_projected_integration_test.go — the Rankings sheet's After
// board reaches every seat, beside the current rankings, and follows the plans
// as they are prepared. Two routes carry it (GET /state and GET /rankings) and
// both must agree, because the client resyncs from one and refetches from the
// other.

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

type projectedResponse struct {
	// A pointer to a pointer would be needed to tell "null" from "absent";
	// rawProjected keeps the raw bytes so a test can say which it was.
	Projected *projectedBoard `json:"projected_rankings"`
}

// projectedFrom reads the board a route sent one seat, and says whether the
// key was present at all (a route that failed a read omits it).
func projectedFrom(t *testing.T, h *planLifecycle, seat int, route string) (board *projectedBoard, present bool) {
	t.Helper()
	path := "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + route
	code, body := h.get(seat, path)
	require.Equal(t, http.StatusOK, code, route)
	blob, err := json.Marshal(body)
	require.NoError(t, err)
	var raw map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(blob, &raw))
	_, present = raw["projected_rankings"]
	var out projectedResponse
	require.NoError(t, json.Unmarshal(blob, &out))
	return out.Projected, present
}

// Every seat gets the board, not only the focus player: the focus player's
// seat, a bystander and the preparer all read the same one, from both routes.
func TestProjectedRankings_ReachesEveryPlayer(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(2)
	h.setFocus(0)
	makePlanWithToken(t, h.q, &h.tg.Game, &h.tg.Players[2], model.PlanMakeWar, model.CategoryPower)

	var first *projectedBoard
	for seat := range h.tg.Players {
		for _, route := range []string{"/state", "/rankings"} {
			got, present := projectedFrom(t, h, seat, route)
			require.True(t, present, "seat %d %s", seat, route)
			require.NotNil(t, got, "seat %d %s: row 2 has an update ahead", seat, route)
			assert.EqualValues(t, 4, got.AfterRow)
			assert.Len(t, got.Rankings, 15, "all three tracks, dummies kept")
			if first == nil {
				first = got
			}
			assert.Equal(t, first, got, "seat %d %s reads the same board", seat, route)
		}
	}
	// The lowest seat climbs on Make War: the move is on the board for the others.
	assert.Contains(t, first.Moves, rankMove{
		PlayerID: h.tg.Players[2].ID, Category: model.CategoryPower, Mark: rankMarkUp, Shift: 1,
	})
}

// Preparing a plan changes the board a seat reads next: this is the read the
// client makes on plan.prepared.
func TestProjectedRankings_FollowsPlanPrepared(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(2)
	h.setFocus(2) // the lowest seat has places to climb

	before, _ := projectedFrom(t, h, 1, "/rankings")
	require.NotNil(t, before)
	require.Empty(t, before.Moves, "nothing prepared, nothing moves")

	notes := "the lowest seat strikes"
	h.prepare(PreparePlanRequest{
		PlanType:         model.PlanMakeWar,
		EnemyPlayerIDs:   []int64{h.tg.Players[0].ID},
		PreparationNotes: &notes,
	})

	after, _ := projectedFrom(t, h, 1, "/rankings") // a bystander
	require.NotNil(t, after)
	assert.NotEqual(t, before.Rankings, after.Rankings, "the board moved")
	assert.NotEmpty(t, after.Moves)
	viaState, _ := projectedFrom(t, h, 1, "/state")
	assert.Equal(t, after, viaState, "both routes agree")
}

// From row 13 no update is ahead: the key is there and null, so a client that
// holds a board from row 12 clears it.
func TestProjectedRankings_AbsentAtRow13(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(13)
	makePlanWithToken(t, h.q, &h.tg.Game, &h.tg.Players[2], model.PlanMakeWar, model.CategoryPower)

	for _, route := range []string{"/state", "/rankings"} {
		got, present := projectedFrom(t, h, 1, route)
		assert.True(t, present, route+": null, not omitted")
		assert.Nil(t, got, route)
	}
}

// In the Prologue, the closing included, there is no board to offer (the podium
// first appears when the main event begins), and the response says so with null.
func TestProjectedRankings_AbsentInTheWholePrologue(t *testing.T) {
	for _, step := range []string{"declare_power", "closing"} {
		h := newPlanLifecycle(t, 3)
		h.jumpToRow(2)
		require.NoError(t, h.q.SetGamePhase(context.Background(), dbgen.SetGamePhaseParams{
			ID: h.tg.Game.ID, Phase: model.PhasePrologue,
		}))
		require.NoError(t, h.q.SetPrologueRankingStep(context.Background(), dbgen.SetPrologueRankingStepParams{
			ID: h.tg.Game.ID, PrologueRankingStep: &step,
		}))

		for _, route := range []string{"/state", "/rankings"} {
			got, present := projectedFrom(t, h, 0, route)
			assert.True(t, present, step+" "+route)
			assert.Nil(t, got, step+" "+route)
		}
	}
}
