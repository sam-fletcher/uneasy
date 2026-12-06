//go:build integration

// handler/plan_lifecycle_examples_test.go — example tests that exercise the
// planLifecycle harness end-to-end. They double as regression guards for
// the two simplest plan paths: Spread Propaganda's full happy path, and
// Exchange Courtiers' messy-break preparer-asset restriction.
//
// Tests for the other 10 plans should follow the same pattern: instantiate
// newPlanLifecycle, call run() for the common shape, then layer plan-specific
// route calls via post() for any sub-flows (drafts, bouts, multi-guest rolls).

package handler

import (
	"context"
	"net/http"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

// TestPlanLifecycle_SpreadPropaganda_Make exercises the make path step by step
// (prepare → resolve → roll → make-choice → create-artifact → complete) and
// asserts the rules-mandated make effect: the preparer authors an artifact
// representing the societal shift. The artifact is created ALREADY NAMED in a
// single transaction — no placeholder ever exists — and completion is blocked
// until it does, mirroring Propose Decree's enact-law. It also proves the make
// path requires a name.
func TestPlanLifecycle_SpreadPropaganda_Make(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()

	notes := "test propaganda"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanSpreadPropaganda,
		PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)
	h.jumpToRow(*plan.RowNumber)
	roll := h.resolveAndCast(plan.ID)
	require.NotNil(t, roll, "SP creates its roll on resolve")
	h.forceRoll(roll.ID, "make", 0)

	// The seed gives each player one artifact, so count rather than assert zero:
	// make-choice must not mint a (placeholder) artifact of its own.
	artifactsBefore := countArtifacts(t, h, ctx)
	// A made Spread Propaganda has one option, so it applies itself with the dice.
	h.requireAutoApplied(plan.ID, "make", "create_artifact")

	preparerIdx := h.preparerIdxFor(plan.ID)

	planAfterChoice, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	// make-choice opens the authoring sub-flow but creates no asset (no placeholder).
	rd := loadResolutionData(planAfterChoice.ResolutionData)
	require.NotNil(t, rd.SpreadPropaganda)
	assert.True(t, rd.SpreadPropaganda.ArtifactRequired, "make should require an artifact")
	require.Nil(t, rd.SpreadPropaganda.ArtifactID, "no artifact exists until the preparer authors it")
	assert.Equal(t, artifactsBefore, countArtifacts(t, h, ctx),
		"make-choice must not create a placeholder artifact")

	// Completion is blocked until the artifact is authored.
	completePath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/complete"
	code, body := h.post(preparerIdx, completePath, nil)
	require.Equalf(t, http.StatusConflict, code, "complete should be blocked: %v", body)

	createPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/create-artifact"

	// A non-preparer cannot author the artifact.
	otherIdx := (preparerIdx + 1) % 3
	code, body = h.post(
		otherIdx,
		createPath,
		map[string]any{"narration": "The old order crumbles.", "name": "Hijack", "marginalia": []string{"a trait"}},
	)
	require.Equalf(t, http.StatusForbidden, code, "only the preparer may author: %v", body)

	// The make path requires a name.
	code, body = h.post(
		preparerIdx,
		createPath,
		map[string]any{"narration": "The old order crumbles.", "name": "", "marginalia": []string{"a trait"}},
	)
	require.Equalf(t, http.StatusBadRequest, code, "authoring needs a name: %v", body)

	// The make path requires exactly one marginalia.
	code, body = h.post(
		preparerIdx,
		createPath,
		map[string]any{"narration": "The old order crumbles.", "name": "The New Orthodoxy", "marginalia": []string{}},
	)
	require.Equalf(t, http.StatusBadRequest, code, "authoring needs one marginalia: %v", body)
	code, body = h.post(preparerIdx, createPath, map[string]any{"narration": "The old order crumbles.",
		"name": "The New Orthodoxy", "marginalia": []string{"first", "second"},
	})
	require.Equalf(t, http.StatusBadRequest, code, "authoring rejects two marginalia: %v", body)

	// The preparer authors the artifact with a name and one marginalia —
	// created already named, with its marginalia, in one transaction.
	code, body = h.post(preparerIdx, createPath, map[string]any{"narration": "The old order crumbles.",
		"name": "The New Orthodoxy", "marginalia": []string{"Born of a lie"},
	})
	require.Equalf(t, http.StatusOK, code, "create-artifact: %v", body)

	planAfterCreate, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	rd = loadResolutionData(planAfterCreate.ResolutionData)
	require.NotNil(t, rd.SpreadPropaganda.ArtifactID, "create-artifact records the asset id")
	artifact, err := h.q.GetAssetByID(ctx, *rd.SpreadPropaganda.ArtifactID)
	require.NoError(t, err)
	assert.Equal(t, model.AssetArtifact, model.AssetType(artifact.AssetType))
	assert.Equal(t, plan.PreparerID, artifact.OwnerID)
	assert.Equal(t, "The New Orthodoxy", artifact.Name, "artifact is created already named")
	assert.Equal(t, artifactsBefore+1, countArtifacts(t, h, ctx),
		"exactly one artifact is minted, by create-artifact")

	margs, err := h.q.ListMarginaliaByAsset(ctx, artifact.ID)
	require.NoError(t, err)
	require.Len(t, margs, 1, "the artifact is created with exactly one marginalia")
	assert.EqualValues(t, 1, margs[0].Position)
	assert.Equal(t, "Born of a lie", margs[0].Text)

	// The artifact was the last step, so the plan resolved itself — no Complete click.
	resolved, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	require.NotNil(t, resolved.Result)
	assert.Equal(t, "make", *resolved.Result)
	assert.Equal(t, model.PlanResolved, resolved.Status)
}

// TestPlanLifecycle_SpreadPropaganda_PerformStepsWinnerResolves proves a Make
// Demands perform_steps win TRANSFERS the resolution to the demander: the
// preparer is locked out of both make-choice and the create-artifact make step,
// the demander drives them in the preparer's stead, and the keep_assets win
// routes the authored artifact to the demander. The preparer still completes
// (the established hand-back — completion is preparer-owned).
func TestPlanLifecycle_SpreadPropaganda_PerformStepsWinnerResolves(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()

	preparerIdx := h.focusPlayerIdx()
	demanderIdx := (preparerIdx + 1) % 3

	notes := "test propaganda"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanSpreadPropaganda,
		PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)
	h.jumpToRow(*plan.RowNumber)
	roll := h.resolveAndCast(plan.ID)
	require.NotNil(t, roll, "SP creates its roll on resolve")
	h.forceRoll(roll.ID, "make", 0)

	// A resolved, made demand hands perform_steps + keep_assets to the demander.
	h.seedMadeDemand(demanderIdx, plan.ID, game.DemandOptionWinners{
		game.DemandOptionPerformSteps: h.tg.Players[demanderIdx].ID,
		game.DemandOptionKeepAssets:   h.tg.Players[demanderIdx].ID,
	})

	// The make's only option applied itself with the dice, so there is no make-choice
	// left for the demander to drive — the bar names them for the artifact instead.
	h.requireAutoAppliedAs(demanderIdx, plan.ID, "make", "create_artifact")
	createPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/create-artifact"

	// The preparer is locked out of the create-artifact make step too.
	code, body := h.post(preparerIdx, createPath, map[string]any{"narration": "The old order crumbles.",
		"name": "Preparer's orthodoxy", "marginalia": []string{"a trait"},
	})
	require.Equalf(t, http.StatusForbidden, code, "preparer must be locked out of create-artifact: %v", body)

	// The demander authors the artifact; keep_assets routes it to them.
	code, body = h.post(demanderIdx, createPath, map[string]any{"narration": "The old order crumbles.",
		"name": "The Demander's Orthodoxy", "marginalia": []string{"a trait"},
	})
	require.Equalf(t, http.StatusOK, code, "perform_steps winner should drive create-artifact: %v", body)

	planAfter, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	rd := loadResolutionData(planAfter.ResolutionData)
	require.NotNil(t, rd.SpreadPropaganda.ArtifactID, "create-artifact records the asset id")
	artifact, err := h.q.GetAssetByID(ctx, *rd.SpreadPropaganda.ArtifactID)
	require.NoError(t, err)
	assert.Equal(t, h.tg.Players[demanderIdx].ID, artifact.OwnerID,
		"keep_assets winner owns the authored artifact")

	// The authored artifact was the last step: the plan resolves itself.
	resolved, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	assert.Equal(t, model.PlanResolved, resolved.Status)
}

// countArtifacts returns how many artifact assets exist in the test game.
func countArtifacts(t *testing.T, h *planLifecycle, ctx context.Context) int {
	t.Helper()
	assets, err := h.q.ListAssetsByGame(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	n := 0
	for _, a := range assets {
		if model.AssetType(a.AssetType) == model.AssetArtifact {
			n++
		}
	}
	return n
}

// TestPlanLifecycle_ExchangeCourtiers_MessyBreakRestricted regression-guards
// the fix that scopes EC's messy-break to the preparer's own assets. Drives
// the lifecycle step-by-step because EC pauses for fair-trade before the
// dice roll, and the messy-break post-condition runs between make-choice
// and complete.
func TestPlanLifecycle_ExchangeCourtiers_MessyBreakRestricted(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()

	// Seed: P1 (preparer/focus) has a peer; P2 (target) has a peer EC will
	// steal; P3 (uninvolved) has a peer with marginalia — the test will try
	// to break that one and expect a 403, then break a P1 peer and succeed.
	preparerPeer := h.seedPeer(0, "P1 peer")
	targetPeer := h.seedPeer(1, "P2 target peer")
	uninvolvedPeer := h.seedPeer(2, "P3 peer")

	// Add marginalia to both candidate-break peers so messy-break has
	// something to tear.
	mPreparer, err := h.q.CreateMarginalia(ctx, dbgen.CreateMarginaliaParams{
		AssetID: preparerPeer, Position: 1, Text: "on P1 peer",
	})
	require.NoError(t, err)
	mUninvolved, err := h.q.CreateMarginalia(ctx, dbgen.CreateMarginaliaParams{
		AssetID: uninvolvedPeer, Position: 1, Text: "on P3 peer",
	})
	require.NoError(t, err)

	ecNotes := "test exchange"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanExchangeCourtiers,
		TargetPlayerID:   &h.tg.Players[1].ID,
		TargetAssetID:    &targetPeer,
		PreparationNotes: &ecNotes,
	})
	h.jumpToRow(*plan.RowNumber)
	// EC starts with fair-trade phase; the harness's resolve() returns
	// roll=nil for EC. Decline immediately to fall through to the dice roll.
	roll := h.resolveAndCast(plan.ID)
	assert.Nil(t, roll, "EC defers its roll behind the fair-trade step")

	// The target (P2) must name one of the preparer's peers before the preparer
	// can decline and roll (the rules' pre-roll step).
	ftPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/fair-trade"
	code, body := h.post(1, ftPath, map[string]any{"action": "offer", "offered_asset_id": preparerPeer})
	require.Equalf(t, http.StatusOK, code, "offer: %v", body)
	code, body = h.post(0, ftPath, map[string]any{"action": "decline"})
	require.Equalf(t, http.StatusOK, code, "decline: %v", body)
	// fair-trade decline returns the freshly-created dice roll.
	rollMap, _ := body["roll"].(map[string]any)
	require.NotNil(t, rollMap, "decline should create a roll")
	rollID := int64(rollMap["id"].(float64))

	h.forceRoll(rollID, "make", 0)
	h.makeChoice(plan.ID, "make", []string{"messy"})

	// Attempt messy-break against P3's (uninvolved) peer — must 403 now
	// that the handler restricts the target to the preparer's assets.
	mbPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/messy-break"
	code, body = h.post(1, mbPath, map[string]any{"marginalia_id": mUninvolved.ID})
	assert.Equalf(t, http.StatusForbidden, code,
		"messy-break on non-preparer asset should 403, got %d: %v", code, body)

	// Now break a preparer peer's marginalia — should succeed. The messy break is
	// the final step, so the plan auto-completes (no separate Complete call).
	code, body = h.post(1, mbPath, map[string]any{"marginalia_id": mPreparer.ID})
	require.Equalf(t, http.StatusOK, code, "messy-break on preparer asset: %v", body)
	assert.Equal(t, true, body["resolved"], "messy break should auto-resolve the plan")

	refreshed, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	assert.Equal(t, model.PlanResolved, refreshed.Status)
	require.NotNil(t, refreshed.Result)
	assert.Equal(t, "make", *refreshed.Result)

	// And the target peer should now belong to the preparer.
	stolen, err := h.q.GetAssetByID(ctx, targetPeer)
	require.NoError(t, err)
	assert.Equal(t, h.tg.Players[0].ID, stolen.OwnerID)
}

// TestPlanLifecycle_MakeIntroductions_NamingThenRoll exercises MI's pre-roll
// peer-naming step and the make step's arrivals: prepare → resolve (no roll
// yet) → /create-peer ×N → /finalize-peers → roll → make-choice →
// /introductions-arrival ×N → complete. Regression-guards the deferred-roll
// behavior added when the missing peer-naming UI was filled in, and the
// draft-peer rule that naming creates nothing (D4) — the assets appear only as
// each peer is described.
func TestPlanLifecycle_MakeIntroductions_NamingThenRoll(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()

	notes := "test introductions"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanMakeIntroductions,
		PeerCount:        2,
		PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)
	h.jumpToRow(*plan.RowNumber)
	// MI now defers its roll: resolve must return roll=nil so the focus
	// player can name peers first.
	roll := h.resolveAndCast(plan.ID)
	assert.Nil(t, roll, "MI should not create the roll on kickoff")

	// Name the two peers.
	createPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/create-peer"
	for i, name := range []string{"Alice", "Bob"} {
		code, body := h.post(0, createPath, map[string]any{"narration": "The old order crumbles.", "name": name})
		require.Equalf(t, http.StatusCreated, code, "create-peer[%d]: %v", i, body)
	}

	// Trying a third peer should 409 (peer_count exceeded).
	code, _ := h.post(0, createPath, map[string]any{"narration": "The old order crumbles.", "name": "Carol"})
	assert.Equal(t, http.StatusConflict, code, "third create-peer should 409")

	// Finalize → roll is created.
	finalizePath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/finalize-peers"
	code, body := h.post(0, finalizePath, nil)
	require.Equalf(t, http.StatusCreated, code, "finalize-peers: %v", body)
	rollMap, _ := body["roll"].(map[string]any)
	require.NotNil(t, rollMap, "finalize-peers should return a roll")
	rollID := int64(rollMap["id"].(float64))

	h.forceRoll(rollID, "make", 0)
	// The make's single option applies itself with the dice; the arrival forms are next.
	h.requireAutoApplied(plan.ID, "make", "peers_arrive")

	// Naming created drafts, not assets: nothing is in a retinue yet.
	assert.Zero(t, miNamedAssetCount(t, h), "no assets row should exist before arrival")

	// Completion is blocked until each newcomer has been described.
	completePath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/complete"
	code, body = h.post(0, completePath, nil)
	require.Equalf(t, http.StatusConflict, code, "complete before arrivals should 409: %v", body)

	// The arrival form pays the rule's "add marginalia to each", one at a time.
	arrivalPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/introductions-arrival"
	drafts := miPlanDrafts(t, h, plan.ID)
	for i, d := range drafts {
		code, body = h.post(0, arrivalPath, map[string]any{
			"draft_id": d.ID, "name": d.Name, "marginalia": "arrived with " + d.Name,
		})
		require.Equalf(t, http.StatusCreated, code, "arrival for %s: %v", d.Name, body)
		if i < len(drafts)-1 {
			mid, mErr := h.q.GetPlanByID(ctx, plan.ID)
			require.NoError(t, mErr)
			require.Equal(t, model.PlanResolving, mid.Status, "plan stays open until the last newcomer arrives")
		}
	}
	// The last arrival ends the plan — there is no Complete step to click.

	refreshed, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	assert.Equal(t, model.PlanResolved, refreshed.Status)
	require.NotNil(t, refreshed.Result)
	assert.Equal(t, "make", *refreshed.Result)

	// Both peers should exist, owned by the preparer, each carrying the
	// marginalia their arrival demanded.
	allAssets, err := h.q.ListAssetsByGame(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	mi := 0
	for _, a := range allAssets {
		if a.Name == "Alice" || a.Name == "Bob" {
			mi++
			assert.Equal(t, h.tg.Players[0].ID, a.OwnerID)
			margs, mErr := h.q.ListMarginaliaByAsset(ctx, a.ID)
			require.NoError(t, mErr)
			assert.Lenf(t, margs, 1, "%s should have arrived with one marginalia", a.Name)
		}
	}
	assert.Equal(t, 2, mi, "both named peers should exist in the game")
}

// miPlanDrafts returns a Make Introductions plan's recorded drafts, in naming
// order.
func miPlanDrafts(t *testing.T, h *planLifecycle, planID int64) []game.DraftPeer {
	t.Helper()
	plan, err := h.q.GetPlanByID(context.Background(), planID)
	require.NoError(t, err)
	rd := loadResolutionData(plan.ResolutionData)
	require.NotNil(t, rd.MakeIntroductions)
	return rd.MakeIntroductions.Drafts
}

// miNamedAssetCount counts the assets named after this test's two peers — the
// direct check for "the draft has no row behind it yet".
func miNamedAssetCount(t *testing.T, h *planLifecycle) int {
	t.Helper()
	assets, err := h.q.ListAssetsByGame(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	n := 0
	for _, a := range assets {
		if a.Name == "Alice" || a.Name == "Bob" {
			n++
		}
	}
	return n
}
