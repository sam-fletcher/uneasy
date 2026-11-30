//go:build integration

package handler

// handler/plan_eligibility_projection_integration_test.go — the rank marks and
// the projected board on GET /plan-eligibility are the next ranking update run
// early. The tests hold them to the real thing: what the response says would
// happen is what runRankingUpdate then does.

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

type eligibilityResponse struct {
	Eligible []struct {
		PlanType  model.PlanType `json:"plan_type"`
		RankMark  string         `json:"rank_mark"`
		RankShift int16          `json:"rank_shift"`
	} `json:"eligible"`
	Projection *struct {
		AfterRow int16           `json:"after_row"`
		Rankings []dbgen.Ranking `json:"rankings"`
	} `json:"projection"`
}

func getEligibility(t *testing.T, h *planLifecycle, asker int) eligibilityResponse {
	t.Helper()
	code, body := h.get(asker, eligibilityPath(h))
	require.Equal(t, http.StatusOK, code)
	blob, _ := json.Marshal(body)
	var out eligibilityResponse
	require.NoError(t, json.Unmarshal(blob, &out))
	return out
}

func ranksOf(rankings []dbgen.Ranking) map[model.RankingCategory]map[int16]int64 {
	out := map[model.RankingCategory]map[int16]int64{}
	for _, r := range rankings {
		if out[r.Category] == nil {
			out[r.Category] = map[int16]int64{}
		}
		if r.PlayerID != nil {
			out[r.Category][r.Rank] = *r.PlayerID
		}
	}
	return out
}

// The projected board is what the update then produces, from the same tokens.
func TestPlanEligibility_ProjectionMatchesTheRealUpdate(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	h.jumpToRow(2)
	ctx := context.Background()
	// A few tokens across two tracks held by the lower-ranked seats, so the
	// update really moves people.
	makePlanWithToken(t, h.q, &h.tg.Game, &h.tg.Players[3], model.PlanMakeWar, model.CategoryPower)
	makePlanWithToken(t, h.q, &h.tg.Game, &h.tg.Players[2], model.PlanProposeDecree, model.CategoryPower)
	makePlanWithToken(t, h.q, &h.tg.Game, &h.tg.Players[3], model.PlanSeekAnswers, model.CategoryKnowledge)

	before := ranksOf(mustRankings(t, h))
	got := getEligibility(t, h, 0)
	require.NotNil(t, got.Projection)
	assert.EqualValues(t, 4, got.Projection.AfterRow, "the update after row 4 is the next one from row 2")
	projected := ranksOf(got.Projection.Rankings)

	final, _, err := runRankingUpdate(ctx, h.q, h.tg.Game.ID)
	require.NoError(t, err)
	assert.Equal(t, ranksOf(final), projected, "the Projected rankings board is the update, run early")
	assert.NotEqual(t, before, projected,
		"the tokens move people, so the projection differs from the board as it was")
}

func mustRankings(t *testing.T, h *planLifecycle) []dbgen.Ranking {
	t.Helper()
	r, err := h.q.ListRankingsByGame(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	return r
}

// A climbing mark is a climb that then happens.
func TestPlanEligibility_ClimbingMarkHappens(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(2)
	ctx := context.Background()
	me := h.tg.Players[2] // the lowest seat has places to climb
	h.setFocus(2)

	start, err := playerRankInCategory(ctx, h.q, h.tg.Game.ID, me.ID, model.CategoryPower)
	require.NoError(t, err)

	var plan model.PlanType
	var shift int16
	for _, e := range getEligibility(t, h, 2).Eligible {
		if e.PlanType == model.PlanMakeWar && e.RankMark == "up" {
			plan, shift = e.PlanType, e.RankShift
		}
	}
	require.NotEmpty(t, plan, "an unprepared board lets the lowest seat climb on Make War")

	makePlanWithToken(t, h.q, &h.tg.Game, &me, plan, model.CategoryPower)
	_, _, err = runRankingUpdate(ctx, h.q, h.tg.Game.ID)
	require.NoError(t, err)
	end, err := playerRankInCategory(ctx, h.q, h.tg.Game.ID, me.ID, model.CategoryPower)
	require.NoError(t, err)
	assert.Equal(t, start-shift, end, "the mark said climb %d", shift)
}

// Once no update is ahead there is nothing to project and nothing to mark.
func TestPlanEligibility_NoProjectionAtRow13(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(13)
	setEndingMode(t, h, EndingModeExplosiveFinale)

	got := getEligibility(t, h, 0)
	assert.Nil(t, got.Projection)
	for _, e := range got.Eligible {
		assert.Empty(t, e.RankMark, string(e.PlanType))
	}
}

// A watcher sees the focus player's marks, not marks for their own seat.
func TestPlanEligibility_WatcherSeesTheFocusPlayersMarks(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(2)
	h.setFocus(2) // lowest seat: something to climb

	focus := getEligibility(t, h, 2)
	watcher := getEligibility(t, h, 0)                                 // the top seat has nowhere to climb
	marksOf := func(r eligibilityResponse) map[model.PlanType]string { // the list's order is a map's
		m := map[model.PlanType]string{}
		for _, e := range r.Eligible {
			m[e.PlanType] = e.RankMark
		}
		return m
	}
	assert.Equal(t, marksOf(focus), marksOf(watcher))
	assert.Equal(t, focus.Projection, watcher.Projection)
	marked := 0
	for _, e := range focus.Eligible {
		if e.RankMark != "" {
			marked++
		}
	}
	assert.Positive(t, marked, "the focus player has marks, so the comparison means something")
}
