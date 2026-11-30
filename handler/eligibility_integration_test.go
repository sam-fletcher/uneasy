//go:build integration

package handler

// handler/eligibility_integration_test.go — integration coverage for the
// DB-backed eligibility/ranking helpers (checkPlanEligible, playerHasPeers,
// hasEsteemLockout). Relocated from game/ alongside the functions themselves
// when they moved into the imperative shell; assertions are unchanged.

import (
	"context"
	"encoding/json"
	"fmt"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// makePlanWithToken creates a Plan plus a matching plan_token in one go.
// Together these represent "this player has prepared a plan of this
// type/category" — the eligibility checks read the tokens on the shield,
// but plan_tokens.plan_id is NOT NULL so we can't insert a token without
// a real plan to point at.
func makePlanWithToken(
	t *testing.T,
	q *dbgen.Queries,
	game *dbgen.Game,
	preparer *dbgen.Player,
	planType model.PlanType,
	category model.RankingCategory,
) {
	t.Helper()
	ctx := context.Background()
	plan, err := q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID:        game.ID,
		PlanType:      planType,
		Category:      category,
		PreparerID:    preparer.ID,
		RowNumber:     &game.CurrentRow,
		RowOrder:      0,
		PreparedAtRow: game.CurrentRow,
	})
	require.NoError(t, err)
	_, err = q.CreatePlanToken(ctx, dbgen.CreatePlanTokenParams{
		GameID:   game.ID,
		PlanType: planType,
		PlayerID: preparer.ID,
		PlanID:   plan.ID,
	})
	require.NoError(t, err)
}

// boardFor loads the eligibility snapshot the prep grid reads from, fresh —
// tests mutate the board between calls.
func boardFor(t *testing.T, q *dbgen.Queries, gameID int64) *eligibilityBoard {
	t.Helper()
	board, err := loadEligibilityBoard(context.Background(), q, gameID)
	require.NoError(t, err)
	return board
}

// checkPlanEligible is the one-shot form of eligibilityBoard.checkPlanEligible
// for tests that ask about a single plan type; request handlers load the
// board once and ask it directly.
func checkPlanEligible(
	ctx context.Context,
	q *dbgen.Queries,
	gameID, playerID int64,
	currentRow int16,
	planType model.PlanType,
	category model.RankingCategory,
) (bool, string, error) {
	board, err := loadEligibilityBoard(ctx, q, gameID)
	if err != nil {
		return false, "", err
	}
	why := board.checkPlanEligible(playerID, currentRow, planType, category)
	return !why.ineligible(), why.Reason, nil
}

// hasEsteemLockout is the one-shot form of eligibilityBoard.hasEsteemLockout.
func hasEsteemLockout(
	ctx context.Context,
	q *dbgen.Queries,
	gameID, playerID int64,
) (bool, error) {
	board, err := loadEligibilityBoard(ctx, q, gameID)
	if err != nil {
		return false, err
	}
	return board.hasEsteemLockout(playerID), nil
}

// ─ checkPlanEligible Tests ─────────────────────────────────────────────────

func TestCheckPlanEligible_AlreadyHasToken(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 3)
	ctx := context.Background()

	// Player 0 (rank 1 = highest) prepares Make Demands (Power category)
	makePlanWithToken(t, q, &tg.Game, &tg.Players[0],
		model.PlanMakeDemands, model.CategoryPower)

	// Player 0 tries to prepare another Make Demands plan → should be rejected
	eligible, msg, err := checkPlanEligible(ctx, q, tg.Game.ID, tg.Players[0].ID,
		tg.Game.CurrentRow, model.PlanMakeDemands, model.CategoryPower)

	require.NoError(t, err)
	assert.False(t, eligible)
	assert.Contains(t, msg, "already have this plan prepared")
}

func TestCheckPlanEligible_HigherRankedPlayerHasToken(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 3)
	ctx := context.Background()

	// Player 0 (rank 1 = highest) has token on Make Demands
	makePlanWithToken(t, q, &tg.Game, &tg.Players[0],
		model.PlanMakeDemands, model.CategoryPower)

	// Player 1 (rank 2) tries to prepare Make Demands → should be rejected
	// because a higher-ranked (lower rank number) player has the token
	eligible, msg, err := checkPlanEligible(ctx, q, tg.Game.ID, tg.Players[1].ID,
		tg.Game.CurrentRow, model.PlanMakeDemands, model.CategoryPower)

	require.NoError(t, err)
	assert.False(t, eligible)
	assert.Contains(t, msg, "higher-ranked player")
}

func TestCheckPlanEligible_LowerRankedPlayerHasToken(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 3)
	ctx := context.Background()

	// Player 2 (rank 3 = lowest) has token on Make Demands
	makePlanWithToken(t, q, &tg.Game, &tg.Players[2],
		model.PlanMakeDemands, model.CategoryPower)

	// Player 0 (rank 1 = highest) should be eligible because rank 3 is lower
	eligible, msg, err := checkPlanEligible(ctx, q, tg.Game.ID, tg.Players[0].ID,
		tg.Game.CurrentRow, model.PlanMakeDemands, model.CategoryPower)

	require.NoError(t, err)
	assert.True(t, eligible, "Player 0 should be eligible despite Player 2 having token; msg: %s", msg)
}

// ─ planIneligibilityReason Tests ───────────────────────────────────────────
//
// The eligibility endpoint's per-plan pipeline. These guard the fix for the
// old Delay == -1 fast path, which skipped the token/rank checks for Make
// War / Clandestinely Liaise / Make Demands so the prep grid showed them as
// selectable and the dead end only surfaced as a 403 on submit.

func TestPlanIneligibilityReason_VariableDelayTokenChecked(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 3)

	// Player 0 already holds a Make War token (variable-delay plan).
	makePlanWithToken(t, q, &tg.Game, &tg.Players[0],
		model.PlanMakeWar, model.CategoryPower)

	h, ok := GetHandler(model.PlanMakeWar)
	require.True(t, ok)
	why, _, _ := planIneligibilityReason(boardFor(t, q, tg.Game.ID), &tg.Game, tg.Players[0].ID,
		model.PlanMakeWar, h, false)
	assert.Equal(t, ineligiblePrepared, why.Code)
	assert.Contains(t, why.Reason, "already have this plan prepared")
}

func TestPlanIneligibilityReason_EsteemLockout(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 3)

	h, ok := GetHandler(model.PlanSpreadRumors)
	require.True(t, ok)
	why, _, _ := planIneligibilityReason(boardFor(t, q, tg.Game.ID), &tg.Game, tg.Players[0].ID,
		model.PlanSpreadRumors, h, true)
	assert.Equal(t, ineligibleCensured, why.Code)
	assert.Contains(t, why.Reason, "esteem lockout")

	// The lockout only blocks esteem plans.
	h, ok = GetHandler(model.PlanProposeDecree)
	require.True(t, ok)
	why, _, _ = planIneligibilityReason(boardFor(t, q, tg.Game.ID), &tg.Game, tg.Players[0].ID,
		model.PlanProposeDecree, h, true)
	assert.False(t, why.ineligible(), "non-esteem plan should ignore the lockout")
}

func TestPlanIneligibilityReason_MakeDemandsHook(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 3)

	h, ok := GetHandler(model.PlanMakeDemands)
	require.True(t, ok)

	// Empty public record → the PrepEligibilityChecker hook reports no
	// demandable plan.
	why, _, _ := planIneligibilityReason(boardFor(t, q, tg.Game.ID), &tg.Game, tg.Players[0].ID,
		model.PlanMakeDemands, h, false)
	assert.Equal(t, ineligibleNoTarget, why.Code)
	assert.Contains(t, why.Reason, "demanded against")

	// A demandable plan appears → eligible, with the variable-delay
	// target-row sentinel.
	createPlanOnRow(t, q, &tg.Game, &tg.Players[1],
		model.PlanProposeDecree, model.CategoryPower, 5)
	why, targetRow, _ := planIneligibilityReason(boardFor(t, q, tg.Game.ID), &tg.Game, tg.Players[0].ID,
		model.PlanMakeDemands, h, false)
	assert.False(t, why.ineligible())
	assert.Equal(t, int16(-1), targetRow)
}

// ─ playerHasPeers Tests ────────────────────────────────────────────────────

func TestPlayerHasPeers_NoPeers(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 2)
	ctx := context.Background()

	// Clear the seeded main-character peer so player 0 genuinely has no peers.
	destroyPlayerAssets(t, q, tg.Players[0].ID)

	has, err := playerHasPeers(ctx, q, tg.Game.ID, tg.Players[0].ID)
	require.NoError(t, err)
	assert.False(t, has)
}

func TestPlayerHasPeers_WithPeers(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 2)
	ctx := context.Background()

	// Player 0 creates a peer asset
	_, err := q.CreateAsset(ctx, dbgen.CreateAssetParams{
		GameID:          tg.Game.ID,
		OwnerID:         tg.Players[0].ID,
		CreatorID:       tg.Players[0].ID,
		AssetType:       model.AssetPeer,
		Name:            "Ally",
		IsMainCharacter: false,
	})
	require.NoError(t, err)

	// Now player 0 should have peers
	has, err := playerHasPeers(ctx, q, tg.Game.ID, tg.Players[0].ID)
	require.NoError(t, err)
	assert.True(t, has)
}

func TestPlayerHasPeers_DestroyedPeersDoNotCount(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 2)
	ctx := context.Background()

	// Clear the seeded main-character peer so only DeadAlly (below) exists.
	destroyPlayerAssets(t, q, tg.Players[0].ID)

	// Player 0 creates a peer asset
	asset, err := q.CreateAsset(ctx, dbgen.CreateAssetParams{
		GameID:          tg.Game.ID,
		OwnerID:         tg.Players[0].ID,
		CreatorID:       tg.Players[0].ID,
		AssetType:       model.AssetPeer,
		Name:            "DeadAlly",
		IsMainCharacter: false,
	})
	require.NoError(t, err)

	// Then destroy it
	err = q.DestroyAsset(ctx, asset.ID)
	require.NoError(t, err)

	// Destroyed peers should not count
	has, err := playerHasPeers(ctx, q, tg.Game.ID, tg.Players[0].ID)
	require.NoError(t, err)
	assert.False(t, has)
}

func TestPlayerHasPeers_MultiplePeers(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 2)
	ctx := context.Background()

	// Player 0 creates multiple peers
	for i := 0; i < 3; i++ {
		_, err := q.CreateAsset(ctx, dbgen.CreateAssetParams{
			GameID:          tg.Game.ID,
			OwnerID:         tg.Players[0].ID,
			CreatorID:       tg.Players[0].ID,
			AssetType:       model.AssetPeer,
			Name:            fmt.Sprintf("Ally%d", i),
			IsMainCharacter: false,
		})
		require.NoError(t, err)
	}

	has, err := playerHasPeers(ctx, q, tg.Game.ID, tg.Players[0].ID)
	require.NoError(t, err)
	assert.True(t, has)
}

// ─ hasEsteemLockout Tests ──────────────────────────────────────────────────

func TestHasEsteemLockout_NoPrevPlans(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 2)
	ctx := context.Background()

	// Player 0 has no plans prepared yet
	has, err := hasEsteemLockout(ctx, q, tg.Game.ID, tg.Players[0].ID)
	require.NoError(t, err)
	assert.False(t, has)
}

func TestHasEsteemLockout_NonEsteemPlan(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 2)
	ctx := context.Background()

	// Player 0 prepares a Power plan (Make Demands)
	_, err := q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID:        tg.Game.ID,
		PlanType:      model.PlanMakeDemands,
		Category:      model.CategoryPower,
		PreparerID:    tg.Players[0].ID,
		RowNumber:     new(int16(1)),
		RowOrder:      0,
		PreparedAtRow: tg.Game.CurrentRow,
	})
	require.NoError(t, err)

	// No lockout should be active
	has, err := hasEsteemLockout(ctx, q, tg.Game.ID, tg.Players[0].ID)
	require.NoError(t, err)
	assert.False(t, has)
}

func TestHasEsteemLockout_EsteemPlanWithoutLockout(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 2)
	ctx := context.Background()

	// Player 0 prepares a Spread Propaganda plan (Esteem category)
	// with no custom resolution data (default behavior)
	_, err := q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID:        tg.Game.ID,
		PlanType:      model.PlanSpreadPropaganda,
		Category:      model.CategoryEsteem,
		PreparerID:    tg.Players[0].ID,
		RowNumber:     new(int16(1)),
		RowOrder:      0,
		PreparedAtRow: tg.Game.CurrentRow,
	})
	require.NoError(t, err)

	// No lockout
	has, err := hasEsteemLockout(ctx, q, tg.Game.ID, tg.Players[0].ID)
	require.NoError(t, err)
	assert.False(t, has)
}

func TestHasEsteemLockout_ActiveLockout(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 2)
	ctx := context.Background()

	// Player 0 prepares Spread Propaganda
	plan, err := q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID:        tg.Game.ID,
		PlanType:      model.PlanSpreadPropaganda,
		Category:      model.CategoryEsteem,
		PreparerID:    tg.Players[0].ID,
		RowNumber:     new(int16(1)),
		RowOrder:      0,
		PreparedAtRow: tg.Game.CurrentRow,
	})
	require.NoError(t, err)

	// Set resolution data with EsteemLockout = true
	resData := map[string]interface{}{"spread_propaganda": map[string]interface{}{"esteem_lockout": true}}
	resDataBytes, _ := json.Marshal(resData)
	resDataStr := string(resDataBytes)
	err = q.SetPlanResolutionData(ctx, dbgen.SetPlanResolutionDataParams{
		ID:             plan.ID,
		ResolutionData: &resDataStr,
	})
	require.NoError(t, err)

	// Lockout should be active
	has, err := hasEsteemLockout(ctx, q, tg.Game.ID, tg.Players[0].ID)
	require.NoError(t, err)
	assert.True(t, has)
}

func TestHasEsteemLockout_ClearedByNonEsteemPlan(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 2)
	ctx := context.Background()

	// Player 0 prepares Spread Propaganda with EsteemLockout = true
	plan1, err := q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID:        tg.Game.ID,
		PlanType:      model.PlanSpreadPropaganda,
		Category:      model.CategoryEsteem,
		PreparerID:    tg.Players[0].ID,
		RowNumber:     new(int16(1)),
		RowOrder:      0,
		PreparedAtRow: tg.Game.CurrentRow,
	})
	require.NoError(t, err)

	resData1 := map[string]interface{}{"spread_propaganda": map[string]interface{}{"esteem_lockout": true}}
	resDataBytes1, _ := json.Marshal(resData1)
	resDataStr1 := string(resDataBytes1)
	err = q.SetPlanResolutionData(ctx, dbgen.SetPlanResolutionDataParams{
		ID:             plan1.ID,
		ResolutionData: &resDataStr1,
	})
	require.NoError(t, err)

	// Lockout is active
	has, err := hasEsteemLockout(ctx, q, tg.Game.ID, tg.Players[0].ID)
	require.NoError(t, err)
	assert.True(t, has)

	// Player 0 then prepares a non-esteem plan (Power)
	_, err = q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID:        tg.Game.ID,
		PlanType:      model.PlanMakeDemands,
		Category:      model.CategoryPower,
		PreparerID:    tg.Players[0].ID,
		RowNumber:     new(int16(2)),
		RowOrder:      0,
		PreparedAtRow: tg.Game.CurrentRow,
	})
	require.NoError(t, err)

	// Now the lockout should be cleared
	has, err = hasEsteemLockout(ctx, q, tg.Game.ID, tg.Players[0].ID)
	require.NoError(t, err)
	assert.False(t, has)
}

func TestHasEsteemLockout_MultipleEsteemPlans(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 2)
	ctx := context.Background()

	// Player 0 prepares two Spread Propaganda plans with lockout
	for i := 0; i < 2; i++ {
		plan, err := q.CreatePlan(ctx, dbgen.CreatePlanParams{
			GameID:        tg.Game.ID,
			PlanType:      model.PlanSpreadPropaganda,
			Category:      model.CategoryEsteem,
			PreparerID:    tg.Players[0].ID,
			RowNumber:     new(int16(i + 1)),
			RowOrder:      0,
			PreparedAtRow: tg.Game.CurrentRow,
		})
		require.NoError(t, err)

		resData := map[string]interface{}{"spread_propaganda": map[string]interface{}{"esteem_lockout": true}}
		resDataBytes, _ := json.Marshal(resData)
		resDataStr := string(resDataBytes)
		err = q.SetPlanResolutionData(ctx, dbgen.SetPlanResolutionDataParams{
			ID:             plan.ID,
			ResolutionData: &resDataStr,
		})
		require.NoError(t, err)
	}

	// Lockout should be active from the most recent plan
	has, err := hasEsteemLockout(ctx, q, tg.Game.ID, tg.Players[0].ID)
	require.NoError(t, err)
	assert.True(t, has)
}
