//go:build integration

package handler

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

// Propose Duel's setup has two simultaneous steps: both duellists elect a champion
// and both commit stakes, in the same minutes. Each route read the plan's
// resolution_data, changed its own part and saved the whole blob back, so two
// requests at once could lose a write — and two commits could each count the stake
// rows before the other's were visible, leaving the duel stuck in setup with both
// sides committed. These tests fire both duellists' requests at once (a fresh game
// per round, see plan_write_races_integration_test.go for the harness pieces).

// seedDuelInSetup prepares a duel from the focus player against the next seat, with
// the target's esteem pinned so both may stake, and resolves it to its setup phase.
func seedDuelInSetup(t *testing.T, h *planLifecycle) (planID int64, prepIdx, targIdx int) {
	t.Helper()
	prepIdx = h.focusPlayerIdx()
	targIdx = (prepIdx + 1) % len(h.tg.Players)
	targetID := h.tg.Players[targIdx].ID
	notes := "Courtyard duel at dawn"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanProposeDuel,
		TargetPlayerID:   &targetID,
		DuelType:         "arms",
		PreparationNotes: &notes,
	})
	pinEsteemRank(t, h, targetID, 5)
	pinEsteemRank(t, h, h.tg.Players[prepIdx].ID, 1)
	require.NotNil(t, plan.RowNumber)
	h.jumpToRow(*plan.RowNumber)
	h.resolve(plan.ID)
	require.Equal(t, game.DuelPhaseSetup, game.LoadDuelData(planOf(t, h, plan.ID).ResolutionData).Phase)
	return plan.ID, prepIdx, targIdx
}

func electCall(h *planLifecycle, idx int, planID int64, assetID *int64) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		return postConcurrently(h, idx, duelRoute(planID, "elect-champion"), map[string]any{"asset_id": assetID})
	}
}

func stakesCall(h *planLifecycle, idx int, planID int64, assetIDs ...int64) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		return postConcurrently(h, idx, duelRoute(planID, "select-stakes"), map[string]any{"asset_ids": assetIDs})
	}
}

// Both duellists elect a champion in the same instant. Both elections must stand:
// before the fix the second save put back the first duellist's old copy, erasing
// their champion (and the flag that says they have acted).
func TestProposeDuel_TwoElectionsAtOnce_BothRecorded(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 5)
		planID, prepIdx, targIdx := seedDuelInSetup(t, h)
		prepChamp := h.seedPeer(prepIdx, "Preparer champion")
		targChamp := h.seedPeer(targIdx, "Target champion")

		res := fireTogether(electCall(h, prepIdx, planID, &prepChamp), electCall(h, targIdx, planID, &targChamp))
		require.Equalf(t, http.StatusOK, res[0].code, "round %d, preparer: %v", round, res[0].body)
		require.Equalf(t, http.StatusOK, res[1].code, "round %d, target: %v", round, res[1].body)

		state := game.LoadDuelData(planOf(t, h, planID).ResolutionData)
		require.NotNilf(t, state.PreparerChampionID, "round %d: the preparer's champion was lost", round)
		require.NotNilf(t, state.TargetChampionID, "round %d: the target's champion was lost", round)
		assert.Equalf(t, prepChamp, *state.PreparerChampionID, "round %d", round)
		assert.Equalf(t, targChamp, *state.TargetChampionID, "round %d", round)
		assert.Truef(t, state.PreparerChampionDeclared && state.TargetChampionDeclared,
			"round %d: both duellists are recorded as having elected", round)
		posts := duelSystemPosts(t, h.q, h.tg.Game.ID)
		_, loggedPrep := duelPostWith(posts, "Preparer champion")
		_, loggedTarg := duelPostWith(posts, "Target champion")
		assert.Truef(t, loggedPrep && loggedTarg, "round %d: each election is in the action log", round)
	}
}

// Both duellists commit their stakes in the same instant. The duel must reach its
// bouts every round, with each side's stakes recorded once and the reveal narrated
// once per side. Before the fix each request counted stake rows before the other's
// insert was visible, so neither advanced the duel.
func TestProposeDuel_TwoStakeCommitsAtOnce_ReachBouts(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 5)
		planID, prepIdx, targIdx := seedDuelInSetup(t, h)
		prepStake := h.seedPeer(prepIdx, "Preparer stake")
		targStake := h.seedPeer(targIdx, "Target stake")

		res := fireTogether(stakesCall(h, prepIdx, planID, prepStake), stakesCall(h, targIdx, planID, targStake))
		require.Equalf(t, http.StatusOK, res[0].code, "round %d, preparer: %v", round, res[0].body)
		require.Equalf(t, http.StatusOK, res[1].code, "round %d, target: %v", round, res[1].body)

		state := game.LoadDuelData(planOf(t, h, planID).ResolutionData)
		assert.Equalf(
			t,
			game.DuelPhaseBouts,
			state.Phase,
			"round %d: both sides committed, so the duel is in its bouts",
			round,
		)
		assert.EqualValuesf(t, 1, state.PreparerStakeCount, "round %d", round)
		assert.EqualValuesf(t, 1, state.TargetStakeCount, "round %d", round)
		for _, idx := range []int{prepIdx, targIdx} {
			stakes, err := h.q.ListDuelStakesByPlanPlayer(
				context.Background(),
				dbgenStakeParams(planID, h.tg.Players[idx].ID),
			)
			require.NoError(t, err)
			assert.Lenf(t, stakes, 1, "round %d: seat %d staked once", round, idx)
		}
		lays := 0
		for _, p := range duelSystemPosts(t, h.q, h.tg.Game.ID) {
			if strings.Contains(p, "on the line") {
				lays++
			}
		}
		assert.Equalf(t, 2, lays, "round %d: the reveal is narrated once for each side", round)
	}
}

// One duellist double-commits at once. One request stakes; the other is refused and
// leaves nothing behind (no second set of stake rows).
func TestProposeDuel_SameSeatCommitsTwiceAtOnce_StakesOnce(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 5)
		planID, prepIdx, _ := seedDuelInSetup(t, h)
		a1 := h.seedPeer(prepIdx, "Stake one")
		a2 := h.seedPeer(prepIdx, "Stake two")

		res := fireTogether(stakesCall(h, prepIdx, planID, a1), stakesCall(h, prepIdx, planID, a2))
		assert.ElementsMatchf(t, []int{http.StatusOK, http.StatusConflict}, []int{res[0].code, res[1].code},
			"round %d: one commit lands, the other is refused (%v, %v)", round, res[0].body, res[1].body)
		stakes, err := h.q.ListDuelStakesByPlanPlayer(
			context.Background(),
			dbgenStakeParams(planID, h.tg.Players[prepIdx].ID),
		)
		require.NoError(t, err)
		assert.Lenf(t, stakes, 1, "round %d: one stake, not two", round)
		assert.Equalf(t, game.DuelPhaseSetup, game.LoadDuelData(planOf(t, h, planID).ResolutionData).Phase,
			"round %d: only one side is in, so the duel waits for the other", round)
	}
}

func dbgenStakeParams(planID, playerID int64) dbgen.ListDuelStakesByPlanPlayerParams {
	return dbgen.ListDuelStakesByPlanPlayerParams{PlanID: planID, PlayerID: playerID}
}
