//go:build integration

package handler

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/model"
)

// On a Chronicle Histories mar every player submits one mar-choice, so several
// requests are in flight together. Each read the plan's resolution_data, applied its
// effect (a tear, an invocation) and saved the whole blob, so two at once left both
// effects applied but only one choice recorded — and the gate waited on a player who
// had chosen. These tests fire the choices at once, a fresh game per round.

// seedChronicleMar prepares a Chronicle Histories plan on a three-player game, invokes
// one artifact (three marginalia, so two tears do not destroy it) and forces a mar.
// Returns the plan, the artifact and its marginalia.
func seedChronicleMar(t *testing.T, h *planLifecycle) (planID, artifactID int64, margIDs []int64) {
	t.Helper()
	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanChronicleHistories,
		PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)
	preparerIdx := h.preparerIdxFor(plan.ID)
	saPinKnowledgeRank(t, h, plan.PreparerID, 3)
	artifactID, margIDs = chSeedArtifact(t, h, (preparerIdx+1)%len(h.tg.Players), "ancient codex", 3)

	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))
	roll := chCastRoll(t, h, plan.ID, artifactID)
	require.NotNil(t, roll)
	h.forceRoll(roll.ID, "mar", roll.Difficulty-1)
	return plan.ID, artifactID, margIDs
}

func marChoiceCall(h *planLifecycle, idx int, planID int64, payload map[string]any) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		return postConcurrently(h, idx, "/api/plans/"+strconv.FormatInt(planID, 10)+"/mar-choice", payload)
	}
}

func tornCount(t *testing.T, h *planLifecycle, margIDs []int64) int {
	t.Helper()
	n := 0
	for _, id := range margIDs {
		m, err := h.q.GetMarginaliaByID(context.Background(), id)
		require.NoError(t, err)
		if m.IsTorn {
			n++
		}
	}
	return n
}

// Two players choose in the same instant, each tearing a different marginalia. Both
// choices must be recorded with their steps, both tears must stand, and the gate must
// then wait for the third player alone — before the fix one choice was lost while its
// tear stayed applied, so the table waited on a player who had chosen.
func TestChronicleHistories_Mar_TwoChoicesAtOnce_BothRecorded(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		planID, artifactID, margIDs := seedChronicleMar(t, h)

		res := fireTogether(
			marChoiceCall(h, 0, planID, map[string]any{
				"choice": "break_artifact", "asset_id": artifactID, "marginalia_id": margIDs[0]}),
			marChoiceCall(h, 1, planID, map[string]any{
				"choice": "break_artifact", "asset_id": artifactID, "marginalia_id": margIDs[1]}),
		)
		require.Equalf(t, http.StatusOK, res[0].code, "round %d, first: %v", round, res[0].body)
		require.Equalf(t, http.StatusOK, res[1].code, "round %d, second: %v", round, res[1].body)

		resData := loadResolutionData(planOf(t, h, planID).ResolutionData)
		chosen := map[int64]bool{}
		for _, c := range resData.MakeMarChoices {
			require.NotNil(t, c.PlayerID)
			chosen[*c.PlayerID] = true
		}
		assert.Lenf(t, resData.MakeMarChoices, 2, "round %d: both choices recorded", round)
		assert.Truef(t, chosen[h.tg.Players[0].ID] && chosen[h.tg.Players[1].ID],
			"round %d: one choice per player", round)
		assert.Lenf(t, resData.ChronicleHistories.Steps, 2, "round %d: both steps recorded", round)
		assert.Equalf(t, 2, tornCount(t, h, margIDs), "round %d: both tears stand", round)
		assert.EqualValuesf(t, 2, chDistinctMarChoosers(&resData), "round %d: the gate counts both", round)

		breaks := 0
		for _, p := range chronicleLog(t, h) {
			if strings.Contains(p, "torn marginalia read") {
				breaks++
			}
		}
		assert.Equalf(t, 2, breaks, "round %d: each break is in the action log once", round)

		// The gate now waits on the third player alone, then on the wrap-up.
		h.assertWaitees("two chose", model.RowStateAwaitChronicleChoices, h.tg.Players[2].ID)
		code, body := h.post(2, "/api/plans/"+strconv.FormatInt(planID, 10)+"/mar-choice",
			map[string]any{"choice": "echo_present"})
		require.Equalf(t, http.StatusOK, code, "round %d, third: %v", round, body)
		h.assertWaitees("all chose", model.RowStatePlanResolving, h.tg.Players[h.preparerIdxFor(planID)].ID)
	}
}

// One player double-submits at once with different tears. One choice lands and its tear
// stands; the other is refused and must tear nothing (before the fix both passed the
// "already chosen" check on the same read and both tore).
func TestChronicleHistories_Mar_SamePlayerTwiceAtOnce_OneTear(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		planID, artifactID, margIDs := seedChronicleMar(t, h)

		res := fireTogether(
			marChoiceCall(h, 0, planID, map[string]any{
				"choice": "break_artifact", "asset_id": artifactID, "marginalia_id": margIDs[0]}),
			marChoiceCall(h, 0, planID, map[string]any{
				"choice": "break_artifact", "asset_id": artifactID, "marginalia_id": margIDs[1]}),
		)
		assert.ElementsMatchf(t, []int{http.StatusOK, http.StatusConflict}, []int{res[0].code, res[1].code},
			"round %d: one lands, the other is refused (%v, %v)", round, res[0].body, res[1].body)
		resData := loadResolutionData(planOf(t, h, planID).ResolutionData)
		assert.Lenf(t, resData.MakeMarChoices, 1, "round %d: one choice", round)
		assert.Equalf(t, 1, tornCount(t, h, margIDs), "round %d: the refused choice tore nothing", round)
	}
}

// chronicleLog returns the bodies of the game's plan.chronicle_histories posts.
func chronicleLog(t *testing.T, h *planLifecycle) []string {
	t.Helper()
	posts, err := h.q.ListGamePosts(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	var out []string
	for _, p := range posts {
		if p.SystemCode != nil && *p.SystemCode == "plan.chronicle_histories" {
			out = append(out, p.Body)
		}
	}
	return out
}
