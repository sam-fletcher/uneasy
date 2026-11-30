//go:build integration

package handler

// handler/plan_eligibility_codes_integration_test.go — GET /plan-eligibility
// answers a CODE per reason a plan can't be picked, which the client words
// (owner's ruling, "Preparing a plan", 2026-11-29). One test per code, through
// the real route, so a reworded developer sentence can't silently move a plan
// to the wrong word on the grid.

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

func eligibilityPath(h *planLifecycle) string {
	return "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/plan-eligibility"
}

// ineligibleCodes asks plan-eligibility as players[asker] and returns the code
// of every plan the grid can't pick, keyed by plan type.
func ineligibleCodes(t *testing.T, h *planLifecycle, asker int) map[string]string {
	t.Helper()
	code, body := h.get(asker, eligibilityPath(h))
	require.Equal(t, http.StatusOK, code)
	out := map[string]string{}
	list, _ := body["ineligible"].([]any)
	for _, e := range list {
		m := e.(map[string]any)
		out[m["plan_type"].(string)], _ = m["code"].(string)
		assert.NotEmpty(t, m["reason"], "the developer sentence stays beside the code")
	}
	return out
}

func TestPlanEligibility_CodePrepared(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	makePlanWithToken(t, h.q, &h.tg.Game, &h.tg.Players[0], model.PlanProposeDecree, model.CategoryPower)

	got := ineligibleCodes(t, h, 0)
	assert.Equal(t, "prepared", got[string(model.PlanProposeDecree)])
}

func TestPlanEligibility_CodeBlocked(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	pinPowerRank(t, h, h.tg.Players[0].ID, 1)
	pinPowerRank(t, h, h.tg.Players[1].ID, 2)
	makePlanWithToken(t, h.q, &h.tg.Game, &h.tg.Players[0], model.PlanProposeDecree, model.CategoryPower)

	got := ineligibleCodes(t, h, 1)
	assert.Equal(t, "blocked", got[string(model.PlanProposeDecree)])
}

func TestPlanEligibility_CodeNoTarget(t *testing.T) {
	h := newPlanLifecycle(t, 3)

	got := ineligibleCodes(t, h, 0)
	assert.Equal(t, "no_target", got[string(model.PlanMakeDemands)], "an empty public record has nothing to demand against")
}

func TestPlanEligibility_CodeCensured(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan, err := h.q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID:        h.tg.Game.ID,
		PlanType:      model.PlanSpreadPropaganda,
		Category:      model.CategoryEsteem,
		PreparerID:    h.tg.Players[0].ID,
		RowNumber:     new(int16(1)),
		PreparedAtRow: h.tg.Game.CurrentRow,
	})
	require.NoError(t, err)
	blob, _ := json.Marshal(map[string]any{"spread_propaganda": map[string]any{"esteem_lockout": true}})
	rd := string(blob)
	require.NoError(t, h.q.SetPlanResolutionData(ctx, dbgen.SetPlanResolutionDataParams{
		ID: plan.ID, ResolutionData: &rd,
	}))

	got := ineligibleCodes(t, h, 0)
	for _, pt := range []model.PlanType{
		model.PlanSpreadPropaganda, model.PlanSpreadRumors, model.PlanProposeDuel, model.PlanHostFestivity,
	} {
		assert.Equal(t, "censured", got[string(pt)], string(pt))
	}
	assert.NotContains(t, got, string(model.PlanProposeDecree), "the lockout is Esteem only")
}

func TestPlanEligibility_CodeAttempted(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(9)
	setEndingMode(t, h, EndingModeSmoothLanding)
	declareWarOverflowing(t, h, 0, 2, 5) // 9 + 5 = 14 → falls through

	got := ineligibleCodes(t, h, 0)
	assert.Equal(t, "attempted", got[string(model.PlanMakeWar)])
}

func TestPlanEligibility_CodeNoPeers(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	_, err := h.pool.Exec(context.Background(),
		`UPDATE assets SET is_destroyed = true WHERE game_id = $1 AND owner_id = $2 AND asset_type = 'peer'`,
		h.tg.Game.ID, h.tg.Players[0].ID)
	require.NoError(t, err)

	got := ineligibleCodes(t, h, 0)
	assert.Len(t, got, 12, "a player with no peers can pick nothing")
	for pt, code := range got {
		assert.Equal(t, "no_peers", code, pt)
	}
}

func TestPlanEligibility_CodeUnranked(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	_, err := h.pool.Exec(context.Background(),
		`DELETE FROM rankings WHERE game_id = $1 AND player_id = $2 AND category = 'power'`,
		h.tg.Game.ID, h.tg.Players[0].ID)
	require.NoError(t, err)

	got := ineligibleCodes(t, h, 0)
	assert.Equal(t, "unranked", got[string(model.PlanProposeDecree)], "no ranking row on Power")
	assert.NotContains(t, got, string(model.PlanSeekAnswers), "Knowledge is unaffected")
}

func TestPlanEligibility_CodeCantFit(t *testing.T) {
	// Every way past row 13 that the ending mode refuses is one word.
	for name, setup := range map[string]func(t *testing.T, h *planLifecycle){
		"smooth landing": func(t *testing.T, h *planLifecycle) { setEndingMode(t, h, EndingModeSmoothLanding) },
		"finale slot spent": func(t *testing.T, h *planLifecycle) {
			setEndingMode(t, h, EndingModeExplosiveFinale)
			spendFinaleSlot(t, h, 0)
		},
		"vote unsettled": func(t *testing.T, h *planLifecycle) { setEndingMode(t, h, "") },
	} {
		t.Run(name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			h.jumpToRow(9)
			setup(t, h)
			got := ineligibleCodes(t, h, 0)
			assert.Equal(t, "cant_fit", got[string(model.PlanHostFestivity)], "delay 6 from row 9 lands on 15")
		})
	}
}
