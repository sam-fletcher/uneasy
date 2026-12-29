//go:build integration

// handler/plan_chronicle_histories_integration_test.go — mechanical-effect
// coverage for Chronicle Histories. Guards the rules-correct behaviour added
// after the audit:
//
//   - make budget cap: "choose options equal to your result", enforced by the
//     make-step route (MakeBudget / MakeChoicesDone), one option at a time.
//   - make-step break_artifact uses breakMarginalia (auto-destroy on the last).
//   - mar: every player present must submit one choice before completion;
//     a mar break_artifact tears its marginalia atomically in the mar-choice.

package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// chSeedArtifact creates an artifact owned by players[ownerIdx] with `margs`
// intact marginalia and returns the asset id plus the marginalia ids in order.
func chSeedArtifact(t *testing.T, h *planLifecycle, ownerIdx int, name string, margs int) (int64, []int64) {
	t.Helper()
	ctx := context.Background()
	a, err := h.q.CreateAsset(ctx, dbgen.CreateAssetParams{
		GameID:    h.tg.Game.ID,
		OwnerID:   h.tg.Players[ownerIdx].ID,
		CreatorID: h.tg.Players[ownerIdx].ID,
		AssetType: model.AssetArtifact,
		Name:      name,
	})
	require.NoError(t, err)
	ids := make([]int64, margs)
	for i := range margs {
		m, err := h.q.CreateMarginalia(ctx, dbgen.CreateMarginaliaParams{
			AssetID: a.ID, Position: int16(i + 1), Text: "note",
		})
		require.NoError(t, err)
		ids[i] = m.ID
	}
	return a.ID, ids
}

// chMakeStep drives POST /api/plans/{planId}/make-step as the preparer, posting
// one make option (with optional target ids) and returning the status + body so
// callers can assert success or a budget-cap rejection.
func chMakeStep(h *planLifecycle, planID int64, option string, assetID, marginaliaID int64) (int, map[string]any) {
	path := "/api/plans/" + strconv.FormatInt(planID, 10) + "/make-step"
	payload := map[string]any{"option": option}
	if assetID != 0 {
		payload["asset_id"] = assetID
	}
	if marginaliaID != 0 {
		payload["marginalia_id"] = marginaliaID
	}
	return h.post(h.preparerIdxFor(planID), path, payload)
}

// chCastRoll drives POST /api/plans/{planId}/cast-roll as the preparer: it
// invokes the given artifacts (all at once), closes the pre-roll phase, and
// creates the dice roll. Asserts 200 and returns the roll.
func chCastRoll(t *testing.T, h *planLifecycle, planID int64, artifactIDs ...int64) *dbgen.DiceRoll {
	t.Helper()
	path := "/api/plans/" + strconv.FormatInt(planID, 10) + "/cast-roll"
	code, body := h.post(h.preparerIdxFor(planID), path, map[string]any{"artifact_ids": artifactIDs})
	require.Equalf(t, http.StatusOK, code, "cast-roll: %v", body)
	rollBlob, _ := json.Marshal(body["roll"])
	var roll dbgen.DiceRoll
	require.NoError(t, json.Unmarshal(rollBlob, &roll))
	return &roll
}

// chPrepareToRoll drives a Chronicle Histories plan to a forced roll and
// returns the plan and the preparer's index. Difficulty is pinned via the
// preparer's knowledge rank so make/mar deltas are deterministic. The plan is
// left pre make-choice.
func chPrepareToRoll(
	t *testing.T,
	h *planLifecycle,
	outcome string,
	resultDelta int16,
) (dbgen.Plan, int, *dbgen.DiceRoll) {
	t.Helper()
	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanChronicleHistories,
		PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)

	// Pin knowledge rank to 3 so difficulty = max(rank, #invoked) = 3 (no
	// pre-roll invocations here). Difficulty is computed at cast-roll time.
	saPinKnowledgeRank(t, h, plan.PreparerID, 3)

	h.jumpToRow(*plan.RowNumber)
	// OnResolve opens the invoke phase without a roll; the preparer casts it.
	require.Nil(t, h.resolve(plan.ID), "Chronicle Histories opens the invoke phase with no roll")
	roll := chCastRoll(t, h, plan.ID)
	require.Equal(t, int16(3), roll.Difficulty, "pinned knowledge rank should set difficulty")

	var result int16
	if outcome == "make" {
		result = roll.Difficulty + resultDelta
	} else {
		result = roll.Difficulty - resultDelta
	}
	h.forceRoll(roll.ID, outcome, result)
	return plan, h.preparerIdxFor(plan.ID), roll
}

// TestChronicleHistories_Make_EnforcesOptionBudget proves make-choice caps the
// number of options at the dice result.
func TestChronicleHistories_Make_EnforcesOptionBudget(t *testing.T) {
	h := newPlanLifecycle(t, 3)

	// Consistent make: result = difficulty + 0 = 3, so the budget is 3.
	plan, preparerIdx, _ := chPrepareToRoll(t, h, "make", 0)
	path := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/make-choice"

	// Four options exceeds the budget of 3.
	code, body := h.post(preparerIdx, path, map[string]any{
		"result": "make",
		"choices": []string{
			"echo_present", "echo_present", "echo_present", "echo_present",
		},
	})
	assert.Equalf(t, http.StatusUnprocessableEntity, code, "over-budget should 422: %v", body)

	// Exactly 3 is accepted.
	code, body = h.post(preparerIdx, path, map[string]any{
		"result":  "make",
		"choices": []string{"echo_present", "echo_present", "echo_present"},
	})
	require.Equalf(t, http.StatusOK, code, "within budget should succeed: %v", body)
}

// The pre-roll's invocations set the difficulty but used to leave no trace in
// the log: only an artifact invoked later, mid-scene, was ever announced. The
// cast now says which artifacts the preparer invoked.
func TestChronicleHistories_CastRoll_LogsTheInvokedArtifacts(t *testing.T) {
	h := newPlanLifecycle(t, 3)

	notes := "what led to the war"
	plan := h.prepare(PreparePlanRequest{PlanType: model.PlanChronicleHistories, PreparationNotes: &notes})
	h.jumpToRow(*plan.RowNumber)
	h.resolve(plan.ID)
	crown, _ := chSeedArtifact(t, h, 1, "The Old Crown", 1)
	ledger, _ := chSeedArtifact(t, h, 2, "The Ledger", 1)
	chCastRoll(t, h, plan.ID, crown, ledger)

	invoked := h.logBodies("plan.chronicle_histories")
	require.Len(t, invoked, 1, "one line for the whole pre-roll, not one per artifact")
	assert.Contains(t, invoked[0], h.mark(h.preparerIdxFor(plan.ID)), "names who invoked them")
	assert.Contains(t, invoked[0], "invoked")
	assert.Contains(t, invoked[0], "**The Old Crown**")
	assert.Contains(t, invoked[0], "**The Ledger**")
}

// Invoking nothing is a valid pre-roll (difficulty falls back to the preparer's
// rank), and there is nothing to announce.
func TestChronicleHistories_CastRoll_NothingInvokedPostsNoInvocationLine(t *testing.T) {
	h := newPlanLifecycle(t, 3)

	notes := "what led to the war"
	plan := h.prepare(PreparePlanRequest{PlanType: model.PlanChronicleHistories, PreparationNotes: &notes})
	h.jumpToRow(*plan.RowNumber)
	h.resolve(plan.ID)
	chCastRoll(t, h, plan.ID)

	assert.Empty(t, h.logBodies("plan.chronicle_histories"), "no invocations, no line")
}

// A cast's roll.created carries the dice and participants as GET /api/rolls/{id}
// answers them, so a page draws the roll with the frame, and no votes at all
// (createPlanRoll).
func TestCastRoll_AnnouncesDiceAndParticipants(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{PlanType: model.PlanChronicleHistories, PreparationNotes: &notes})
	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))

	frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[1])
	roll := chCastRoll(t, h, plan.ID)
	code, read := h.get(1, "/api/rolls/"+strconv.FormatInt(roll.ID, 10))
	require.Equalf(t, http.StatusOK, code, "read the roll: %v", read)

	var carried map[string]any
	for _, f := range frames() {
		var msg struct {
			Type    string         `json:"type"`
			Payload map[string]any `json:"payload"`
		}
		require.NoError(t, json.Unmarshal([]byte(f), &msg))
		if msg.Type == model.EventRollCreated {
			carried = msg.Payload
		}
	}
	require.NotNil(t, carried, "the cast announced no roll")
	assert.Len(t, carried["dice"], 2)
	assert.NotEmpty(t, carried["participants"])
	assert.Equal(t, read["dice"], carried["dice"])
	assert.Equal(t, read["participants"], carried["participants"])
	assert.NotContains(t, carried, "votes")
}

// TestChronicleHistories_PreRollInvoke_RaisesDifficulty proves cast-roll invokes
// the chosen artifacts and that invoking more than the preparer's knowledge rank
// raises the difficulty to the number invoked (difficulty = max(rank, #invoked)).
func TestChronicleHistories_PreRollInvoke_RaisesDifficulty(t *testing.T) {
	h := newPlanLifecycle(t, 3)

	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanChronicleHistories,
		PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)
	preparerIdx := h.preparerIdxFor(plan.ID)

	// Pin knowledge rank low so the #invoked artifacts dominates.
	saPinKnowledgeRank(t, h, plan.PreparerID, 2)

	// Three artifacts owned by another player, to be invoked in the pre-roll.
	otherIdx := (preparerIdx + 1) % len(h.tg.Players)
	a1, _ := chSeedArtifact(t, h, otherIdx, "first folio", 1)
	a2, _ := chSeedArtifact(t, h, otherIdx, "second folio", 1)
	a3, _ := chSeedArtifact(t, h, otherIdx, "third folio", 1)

	h.jumpToRow(*plan.RowNumber)
	// Resolve opens the invoke phase; no roll yet.
	require.Nil(t, h.resolve(plan.ID), "pre-roll invoke phase opens with no roll")

	// Invoke three artifacts in one cast.
	roll := chCastRoll(t, h, plan.ID, a1, a2, a3)
	require.NotNil(t, roll)
	assert.EqualValues(t, 3, roll.Difficulty,
		"difficulty = max(knowledge rank 2, 3 invoked) = 3")

	// cast-roll is idempotent-safe — a second cast is rejected.
	castPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/cast-roll"
	code, body := h.post(preparerIdx, castPath, nil)
	assert.Equalf(t, http.StatusConflict, code, "second cast should 409: %v", body)
}

// TestChronicleHistories_PreRoll_SceneLogged proves cast-roll posts the
// preparer's scene text as their own (player-authored) action-log entry, and
// that the old pre-roll system message is gone.
func TestChronicleHistories_PreRoll_SceneLogged(t *testing.T) {
	h := newPlanLifecycle(t, 3)

	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanChronicleHistories,
		PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)
	preparerIdx := h.preparerIdxFor(plan.ID)
	saPinKnowledgeRank(t, h, plan.PreparerID, 2)

	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))

	const scene = "Smoke still hung over the ruined hall as the council convened."
	path := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/cast-roll"
	code, body := h.post(preparerIdx, path, map[string]any{"scene": scene})
	require.Equalf(t, http.StatusOK, code, "cast-roll with scene: %v", body)

	posts, err := h.q.ListGamePosts(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	sceneLogged := false
	for _, p := range posts {
		if p.Body == scene && p.AuthorID != nil && *p.AuthorID == plan.PreparerID {
			sceneLogged = true
		}
		require.NotContains(t, p.Body, "invoke artifacts to shed light",
			"the old pre-roll system message must no longer be logged")
	}
	assert.True(t, sceneLogged, "the preparer's scene text should be logged as their post")
}

// TestChronicleHistories_Make_BreakInvokedArtifact_AutoDestroys invokes an
// artifact pre-roll, then breaks its single marginalia on the make path and
// asserts auto-destruction.
func TestChronicleHistories_Make_BreakInvokedArtifact_AutoDestroys(t *testing.T) {
	// 4 players so rank 1 is a real slot (the knowledge dummy sits at rank 3),
	// letting us pin difficulty — and therefore the make budget — to 1.
	h := newPlanLifecycle(t, 4)
	ctx := context.Background()

	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanChronicleHistories,
		PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)
	preparerIdx := h.preparerIdxFor(plan.ID)
	// Rank 1 so difficulty = max(rank 1, 1 invoked) = 1 and the make budget is one.
	saPinKnowledgeRank(t, h, plan.PreparerID, 1)

	otherIdx := (preparerIdx + 1) % len(h.tg.Players)
	artifactID, margIDs := chSeedArtifact(t, h, otherIdx, "brittle scroll", 1)

	// Resolve opens the invoke phase; invoke pre-roll via the real route, cast.
	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))
	roll := chCastRoll(t, h, plan.ID, artifactID)
	require.NotNil(t, roll)
	// difficulty = max(rank 1, 1 invoked) = 1; force a make with result 1 so the
	// budget is a single option.
	h.forceRoll(roll.ID, "make", roll.Difficulty)

	// One make-step breaks the invoked artifact's only marginalia (auto-destroy).
	code, body := chMakeStep(h, plan.ID, "break_artifact", artifactID, margIDs[0])
	require.Equalf(t, http.StatusOK, code, "make-step break_artifact: %v", body)

	destroyed, err := h.q.GetAssetByID(ctx, artifactID)
	require.NoError(t, err)
	assert.True(t, destroyed.IsDestroyed, "invoked artifact should be destroyed")

	h.complete(plan.ID)
}

// TestChronicleHistories_Make_StepCapsAtBudget proves the make path is
// server-capped at MakeBudget (the dice result): a stale client re-prompted
// after a refresh can't submit an extra option (and so can't tear an extra
// marginalia).
func TestChronicleHistories_Make_StepCapsAtBudget(t *testing.T) {
	// 4 players so rank 1 is a real slot (the knowledge dummy sits at rank 3),
	// letting us pin difficulty — and therefore the make budget — to 1.
	h := newPlanLifecycle(t, 4)
	ctx := context.Background()

	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanChronicleHistories,
		PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)
	preparerIdx := h.preparerIdxFor(plan.ID)
	// Rank 1 so difficulty = 1 and the make budget is a single option.
	saPinKnowledgeRank(t, h, plan.PreparerID, 1)

	otherIdx := (preparerIdx + 1) % len(h.tg.Players)
	// Two marginalia so the first break doesn't destroy the artifact.
	artifactID, margIDs := chSeedArtifact(t, h, otherIdx, "sturdy codex", 2)

	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))
	roll := chCastRoll(t, h, plan.ID, artifactID)
	require.NotNil(t, roll)
	h.forceRoll(roll.ID, "make", roll.Difficulty)

	// First (only budgeted) step breaks one marginalia.
	code, body := chMakeStep(h, plan.ID, "break_artifact", artifactID, margIDs[0])
	require.Equalf(t, http.StatusOK, code, "first (only) make-step: %v", body)

	// A second step exceeds the budget and is rejected.
	code, body = chMakeStep(h, plan.ID, "break_artifact", artifactID, margIDs[1])
	require.Equalf(t, http.StatusConflict, code, "make-step beyond the budget must be rejected: %v", body)
	intact, err := h.q.GetMarginaliaByID(ctx, margIDs[1])
	require.NoError(t, err)
	assert.False(t, intact.IsTorn, "the rejected step must not tear a marginalia")
}

// TestChronicleHistories_Make_OptionsAreRepeatable pins the owner's ruling
// (2026-11-01): the make options may be chosen more than once. The best result
// is 6, so six picks have to fit among four options; the same must hold for a
// mar with up to five players choosing once each. Here a result of 6 is spent as
// a repeated tear, a repeated invocation-free narrative option and a mix, then a
// seventh pick is refused by the budget (not by a "used already" rule).
func TestChronicleHistories_Make_OptionsAreRepeatable(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	ctx := context.Background()

	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanChronicleHistories,
		PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)
	preparerIdx := h.preparerIdxFor(plan.ID)
	saPinKnowledgeRank(t, h, plan.PreparerID, 1)

	otherIdx := (preparerIdx + 1) % len(h.tg.Players)
	// Three marginalia, so two tears of the same artifact leave it standing.
	artifactID, margIDs := chSeedArtifact(t, h, otherIdx, "sturdy codex", 3)

	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))
	roll := chCastRoll(t, h, plan.ID, artifactID)
	require.NotNil(t, roll)
	h.forceRoll(roll.ID, "make", 6)

	picks := []struct {
		option         string
		asset, margina int64
	}{
		{"break_artifact", artifactID, margIDs[0]},
		{"break_artifact", artifactID, margIDs[1]},
		{"echo_present", 0, 0},
		{"echo_present", 0, 0},
		{"total_control", 0, 0},
		{"total_control", 0, 0},
	}
	for i, p := range picks {
		code, body := chMakeStep(h, plan.ID, p.option, p.asset, p.margina)
		require.Equalf(t, http.StatusOK, code, "pick %d (%s) must be allowed: %v", i+1, p.option, body)
	}
	code, body := chMakeStep(h, plan.ID, "echo_present", 0, 0)
	require.Equalf(t, http.StatusConflict, code, "a seventh pick exceeds the budget of 6: %v", body)

	for _, id := range margIDs[:2] {
		m, err := h.q.GetMarginaliaByID(ctx, id)
		require.NoError(t, err)
		assert.True(t, m.IsTorn, "both repeated tears landed")
	}
}

// TestChronicleHistories_Mar_SameOptionAcrossPlayers pins the
// ruling's motivating case (2026-11-01): on a mar every player picks once, so
// with three players at least two may pick the same option. Neither the
// per-option bookkeeping nor chDistinctMarChoosers may treat a shared option as
// a duplicate (a second pick by the same player is refused, as before).
func TestChronicleHistories_Mar_SameOptionAcrossPlayers(t *testing.T) {
	h := newPlanLifecycle(t, 3)

	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanChronicleHistories,
		PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)
	preparerIdx := h.preparerIdxFor(plan.ID)
	saPinKnowledgeRank(t, h, plan.PreparerID, 3)
	artifactID, _ := chSeedArtifact(t, h, (preparerIdx+1)%len(h.tg.Players), "ancient codex", 2)

	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))
	roll := chCastRoll(t, h, plan.ID, artifactID)
	require.NotNil(t, roll)
	h.forceRoll(roll.ID, "mar", roll.Difficulty-1)

	marPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/mar-choice"
	for i := range 3 {
		code, body := h.post(i, marPath, map[string]any{"choice": "echo_present"})
		require.Equalf(t, http.StatusOK, code, "player %d picks the shared option: %v", i, body)
	}
	h.assertWaitees("all three chose the same option",
		model.RowStatePlanResolving, plan.PreparerID)
}

// TestChronicleHistories_Make_NarrationFoldedIntoLog proves the optional
// per-option narration is folded into the single make-step action-log entry.
func TestChronicleHistories_Make_NarrationFoldedIntoLog(t *testing.T) {
	// 4 players so rank 1 is a real slot (the knowledge dummy sits at rank 3),
	// letting us pin difficulty — and therefore the make budget — to 1.
	h := newPlanLifecycle(t, 4)

	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanChronicleHistories,
		PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)
	saPinKnowledgeRank(t, h, plan.PreparerID, 1)

	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))
	roll := chCastRoll(t, h, plan.ID)
	require.NotNil(t, roll)
	h.forceRoll(roll.ID, "make", roll.Difficulty) // difficulty = rank 1 → budget 1

	const narration = "The river ran red beneath the old bridge."
	path := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/make-step"
	code, body := h.post(h.preparerIdxFor(plan.ID), path, map[string]any{
		"option": "echo_present", "narration": narration,
	})
	require.Equalf(t, http.StatusOK, code, "make-step echo_present: %v", body)

	posts, err := h.q.ListGamePosts(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	found := false
	for _, p := range posts {
		if p.SystemCode != nil && *p.SystemCode == "plan.chronicle_histories" &&
			strings.Contains(p.Body, narration) {
			found = true
		}
	}
	assert.True(t, found, "the make-step log entry should contain the folded narration")

	h.complete(plan.ID)
}

// TestChronicleHistories_Steps_RecordSpecificsForTier1 proves each committed
// choice records WHICH artifact it landed on and the chronicler's narration —
// the Tier-1 committed state the panel renders read-only to every viewer
// (ADR-006). Before this, resolution_data held only an option count, so a
// watcher saw "Break an invoked artifact × 1" with no way to tell which.
//
// Also pins that a narrative-only option records no target, even when a stale
// client sends one.
func TestChronicleHistories_Steps_RecordSpecificsForTier1(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	ctx := context.Background()

	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanChronicleHistories,
		PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)
	saPinKnowledgeRank(t, h, plan.PreparerID, 1)

	artifact, margs := chSeedArtifact(t, h, 0, "The Blackened Ledger", 2)

	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))
	// Invoking one artifact keeps difficulty at max(rank 1, 1) = 1 → budget 1.
	roll := chCastRoll(t, h, plan.ID, artifact)
	require.NotNil(t, roll)
	h.forceRoll(roll.ID, "make", roll.Difficulty)

	const narration = "The ink has been scraped away and rewritten."
	path := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/make-step"
	code, body := h.post(h.preparerIdxFor(plan.ID), path, map[string]any{
		"option": "break_artifact", "asset_id": artifact,
		"marginalia_id": margs[0], "narration": narration,
	})
	require.Equalf(t, http.StatusOK, code, "make-step break_artifact: %v", body)

	refreshed, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	rd := loadResolutionData(refreshed.ResolutionData)
	require.NotNil(t, rd.ChronicleHistories)
	require.Len(t, rd.ChronicleHistories.Steps, 1)

	step := rd.ChronicleHistories.Steps[0]
	assert.Equal(t, "break_artifact", step.Option)
	require.NotNil(t, step.AssetID, "a break must record the artifact it landed on")
	assert.Equal(t, artifact, *step.AssetID)
	assert.Equal(t, narration, step.Narration)
	assert.Nil(t, step.PlayerID, "make-path steps are the preparer's — player_id stays nil")

	// MakeMarChoices is untouched: it remains the completion gate and the
	// <ChoicesApplied> source, with Steps running alongside it.
	require.Len(t, rd.MakeMarChoices, 1)
	assert.Equal(t, "break_artifact", rd.MakeMarChoices[0].Option)

	h.complete(plan.ID)
}

// TestChronicleHistories_Steps_NarrativeOptionRecordsNoTarget proves a stale
// client can't attach a target to an option that never touches one.
func TestChronicleHistories_Steps_NarrativeOptionRecordsNoTarget(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	ctx := context.Background()

	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanChronicleHistories,
		PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)
	saPinKnowledgeRank(t, h, plan.PreparerID, 1)

	artifact, _ := chSeedArtifact(t, h, 0, "The Blackened Ledger", 2)

	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))
	roll := chCastRoll(t, h, plan.ID)
	require.NotNil(t, roll)
	h.forceRoll(roll.ID, "make", roll.Difficulty)

	// echo_present is narrative-only, but the client sends an asset_id anyway.
	path := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/make-step"
	code, body := h.post(h.preparerIdxFor(plan.ID), path, map[string]any{
		"option": "echo_present", "asset_id": artifact, "narration": "a bell tolls",
	})
	require.Equalf(t, http.StatusOK, code, "make-step echo_present: %v", body)

	refreshed, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	rd := loadResolutionData(refreshed.ResolutionData)
	require.NotNil(t, rd.ChronicleHistories)
	require.Len(t, rd.ChronicleHistories.Steps, 1)
	assert.Nil(t, rd.ChronicleHistories.Steps[0].AssetID,
		"a narrative option must not record a target it never touched")

	h.complete(plan.ID)
}

// TestChronicleHistories_Make_CompletionGatedByBudget proves the make path
// cannot complete until every budgeted option has been submitted.
func TestChronicleHistories_Make_CompletionGatedByBudget(t *testing.T) {
	h := newPlanLifecycle(t, 3)

	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanChronicleHistories,
		PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)
	// Rank 2, no invocations → difficulty = 2 → budget 2.
	saPinKnowledgeRank(t, h, plan.PreparerID, 2)

	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))
	roll := chCastRoll(t, h, plan.ID)
	require.NotNil(t, roll)
	require.EqualValues(t, 2, roll.Difficulty)
	h.forceRoll(roll.ID, "make", roll.Difficulty)

	// First of two options.
	code, body := chMakeStep(h, plan.ID, "echo_present", 0, 0)
	require.Equalf(t, http.StatusOK, code, "first make-step: %v", body)

	// Completion is blocked: one option still owed.
	completePath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/complete"
	code, body = h.post(h.preparerIdxFor(plan.ID), completePath, nil)
	require.Equalf(t, http.StatusConflict, code, "complete before budget met must 409: %v", body)

	// Second option; now completion succeeds.
	code, body = chMakeStep(h, plan.ID, "echo_present", 0, 0)
	require.Equalf(t, http.StatusOK, code, "second make-step: %v", body)
	h.complete(plan.ID)
}

// TestChronicleHistories_Mar_AllPlayersMustChoose proves a marred plan blocks
// completion until every player present submits one choice, and that a mar
// break_artifact tears its marginalia atomically.
func TestChronicleHistories_Mar_AllPlayersMustChoose(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()

	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanChronicleHistories,
		PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)
	preparerIdx := h.preparerIdxFor(plan.ID)
	saPinKnowledgeRank(t, h, plan.PreparerID, 3)

	// An invoked artifact with two marginalia so one mar break won't destroy it.
	otherIdx := (preparerIdx + 1) % len(h.tg.Players)
	artifactID, margIDs := chSeedArtifact(t, h, otherIdx, "ancient codex", 2)

	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))
	roll := chCastRoll(t, h, plan.ID, artifactID)
	require.NotNil(t, roll)
	h.forceRoll(roll.ID, "mar", roll.Difficulty-1) // consistent mar

	marPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/mar-choice"
	completePath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/complete"

	p0, p1, p2 := h.tg.Players[0].ID, h.tg.Players[1].ID, h.tg.Players[2].ID

	// C3 attribution: a marred CH blocks on EVERY present player until each has
	// submitted a choice — the bar names all three, then narrows as they submit.
	h.assertWaitees("mar, no one has chosen", model.RowStateAwaitChronicleChoices, p0, p1, p2)

	// Player 0 chooses echo_present.
	code, body := h.post(0, marPath, map[string]any{"choice": "echo_present"})
	require.Equalf(t, http.StatusOK, code, "p0 mar-choice: %v", body)
	assert.EqualValues(t, 3, body["required_choices"], "gate target = player count")
	h.assertWaitees("p0 chose", model.RowStateAwaitChronicleChoices, p1, p2)

	// Re-submitting is rejected (one choice per player).
	code, body = h.post(0, marPath, map[string]any{"choice": "total_control"})
	assert.Equalf(t, http.StatusConflict, code, "double mar-choice should 409: %v", body)

	// Completion blocked with only 1 of 3 submitted.
	code, body = h.post(preparerIdx, completePath, nil)
	require.Equalf(t, http.StatusConflict, code, "complete should block at 1/3: %v", body)

	// Player 1 breaks the invoked artifact atomically.
	code, body = h.post(1, marPath, map[string]any{
		"choice": "break_artifact", "asset_id": artifactID, "marginalia_id": margIDs[0],
	})
	require.Equalf(t, http.StatusOK, code, "p1 mar break: %v", body)
	torn, err := h.q.GetMarginaliaByID(ctx, margIDs[0])
	require.NoError(t, err)
	assert.True(t, torn.IsTorn, "mar break_artifact should tear the marginalia in-call")
	h.assertWaitees("p1 chose (via break)", model.RowStateAwaitChronicleChoices, p2)

	// Still blocked at 2/3.
	code, body = h.post(preparerIdx, completePath, nil)
	require.Equalf(t, http.StatusConflict, code, "complete should block at 2/3: %v", body)

	// Player 2 (the preparer) chooses the final option.
	code, body = h.post(2, marPath, map[string]any{"choice": "total_control"})
	require.Equalf(t, http.StatusOK, code, "p2 mar-choice: %v", body)

	// All present have chosen → the row rides the generic resolution case,
	// naming the preparer who completes (never lingering on "all players").
	h.assertWaitees("all chose, preparer completes",
		model.RowStatePlanResolving, plan.PreparerID)

	// Tier-1 (ADR-006): each mar choice records its author AND its target, so
	// the panel can render "Bea: broke ancient codex" rather than a bare count.
	refreshed, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	rd := loadResolutionData(refreshed.ResolutionData)
	require.NotNil(t, rd.ChronicleHistories)
	require.Len(t, rd.ChronicleHistories.Steps, 3, "one step per mar chooser")
	byPlayer := map[int64]ChronicleStep{}
	for _, s := range rd.ChronicleHistories.Steps {
		require.NotNil(t, s.PlayerID, "mar steps must be attributed to their chooser")
		byPlayer[*s.PlayerID] = s
	}
	assert.Equal(t, "echo_present", byPlayer[p0].Option)
	assert.Nil(t, byPlayer[p0].AssetID, "a narrative choice records no target")
	assert.Equal(t, "break_artifact", byPlayer[p1].Option)
	require.NotNil(t, byPlayer[p1].AssetID, "a mar break must record which artifact it hit")
	assert.Equal(t, artifactID, *byPlayer[p1].AssetID)
	assert.Equal(t, "total_control", byPlayer[p2].Option)

	// The narrative options read as prose in the log, not as a raw option key —
	// the table should never see `carol chose "total_control"`.
	posts, err := h.q.ListGamePosts(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	var narrativeLog string
	for _, p := range posts {
		if p.SystemCode != nil && *p.SystemCode == "plan.chronicle_histories" &&
			strings.Contains(p.Body, "narrative control") {
			narrativeLog = p.Body
		}
	}
	require.NotEmpty(t, narrativeLog, "total_control should log as prose")
	assert.NotContains(t, narrativeLog, "total_control", "raw option keys must not reach the log")

	// Now completion succeeds.
	h.complete(plan.ID)
}

// TestChronicleHistories_MakeChoice_RefusedBeforeDiceCast proves make-choice answers
// 409 while the plan is still in its invoke phase with no roll cast.
func TestChronicleHistories_MakeChoice_RefusedBeforeDiceCast(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{PlanType: model.PlanChronicleHistories, PreparationNotes: &notes})
	require.NotNil(t, plan.RowNumber)
	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))

	path := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/make-choice"
	for _, result := range []string{"make", "mar"} {
		code, body := h.post(h.preparerIdxFor(plan.ID), path,
			map[string]any{"result": result, "choices": []string{}})
		require.Equalf(t, http.StatusConflict, code, "%s before the cast: %v", result, body)
	}
}

// A destroyed artifact is a corpse: the UI hides it from the picker, but a
// stale client or direct call must be refused by the server too.
func TestChronicleHistories_Make_InvokeAnother_RefusesDestroyedArtifact(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	ctx := context.Background()

	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanChronicleHistories,
		PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)
	preparerIdx := h.preparerIdxFor(plan.ID)
	saPinKnowledgeRank(t, h, plan.PreparerID, 1)

	otherIdx := (preparerIdx + 1) % len(h.tg.Players)
	artifactID, _ := chSeedArtifact(t, h, otherIdx, "burnt ledger", 1)

	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))
	roll := chCastRoll(t, h, plan.ID)
	h.forceRoll(roll.ID, "make", 6)

	require.NoError(t, h.q.DestroyAsset(ctx, artifactID))

	code, body := chMakeStep(h, plan.ID, "invoke_another", artifactID, 0)
	assert.Equalf(t, http.StatusConflict, code, "invoking a destroyed artifact: %v", body)
}

// The pre-roll invoke takes the same line as invoke_another: a destroyed
// artifact is refused (409) before anything is saved, while a live one on the
// same path is accepted.
func TestChronicleHistories_PreRollInvoke_RefusesDestroyedArtifact(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	ctx := context.Background()

	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanChronicleHistories,
		PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)
	preparerIdx := h.preparerIdxFor(plan.ID)
	saPinKnowledgeRank(t, h, plan.PreparerID, 1)

	otherIdx := (preparerIdx + 1) % len(h.tg.Players)
	liveID, _ := chSeedArtifact(t, h, otherIdx, "kept ledger", 1)
	deadID, _ := chSeedArtifact(t, h, otherIdx, "burnt ledger", 1)
	require.NoError(t, h.q.DestroyAsset(ctx, deadID))

	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))

	castPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/cast-roll"
	code, body := h.post(preparerIdx, castPath, map[string]any{"artifact_ids": []int64{liveID, deadID}})
	assert.Equalf(t, http.StatusConflict, code, "destroyed artifact in the pre-roll invoke: %v", body)

	// Nothing was saved: the phase is still open, so a live-only cast works.
	roll := chCastRoll(t, h, plan.ID, liveID)
	require.NotNil(t, roll)
}

// ── Dice landing: the opening lines ──────────────────────────────────────────

// A marred roll announces itself the moment the dice land, as a made roll does:
// one line that says the dice marred and that every player now chooses one option.
// Nobody shapes the scene on a mar, so the make's "shapes the scene" is absent.
func TestChronicleHistories_Mar_PostsItsOpeningLineWhenTheDiceLand(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	chPrepareToRoll(t, h, "mar", 1)

	lines := h.logBodies("plan.chronicle_histories")
	require.Len(t, lines, 1, "one opening line when the dice mar")
	assert.Contains(t, lines[0], "Chronicle Histories marred")
	assert.Contains(t, lines[0], "every player now chooses one option")
	assert.NotContains(t, lines[0], "shapes the scene")
}

// The dice-landing path can run twice (a retry, a double tap). The second landing
// must not post the mar's line again: the ApplyChoice guard that makes the make's
// line once-only covers the mar too.
func TestChronicleHistories_Mar_OpeningLineIsPostedOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	_, _, roll := chPrepareToRoll(t, h, "mar", 1)

	ctx := context.Background()
	resolved, err := h.q.GetDiceRollByID(ctx, roll.ID)
	require.NoError(t, err)
	require.NoError(t, applyAutoChoiceOnRollQ(ctx, h.q, h.manager, &resolved), "the dice land again")

	assert.Len(t, h.logBodies("plan.chronicle_histories"), 1, "the mar line is posted once")
}

// The make's opening line is unchanged by the mar's: it still names the success
// and the preparer, and says nothing of a mar.
func TestChronicleHistories_Make_OpeningLineUnchanged(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	chPrepareToRoll(t, h, "make", 1)

	lines := h.logBodies("plan.chronicle_histories")
	require.Len(t, lines, 1, "one opening line when the dice make")
	assert.Contains(t, lines[0], "Chronicle Histories succeeded")
	assert.Contains(t, lines[0], "shapes the scene from history")
	assert.NotContains(t, lines[0], "marred")
}

// The dice landing, run as a request, passes the board log guard: the mar's opening
// line is the post that accounts for the roll's change.
func TestChronicleHistories_Mar_DiceLandingPassesBoardGuard(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{PlanType: model.PlanChronicleHistories, PreparationNotes: &notes})
	saPinKnowledgeRank(t, h, plan.PreparerID, 3)
	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))
	roll := chCastRoll(t, h, plan.ID)

	// Land a mar the way finalizeRoll does, inside a request the guard watches.
	landDice := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		outcome, result := "mar", roll.Difficulty-1
		if err := h.q.ResolveDiceRoll(ctx, dbgen.ResolveDiceRollParams{
			ID: roll.ID, Result: &result, Outcome: &outcome,
		}); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		resolved, err := h.q.GetDiceRollByID(ctx, roll.ID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if err := applyAutoChoiceOnRollQ(ctx, h.q, h.manager, &resolved); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusOK)
	})
	rec := httptest.NewRecorder()
	serveGuarded(h.t, landDice, rec, httptest.NewRequest(http.MethodPost, "/test/land-dice", nil))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	assert.Len(t, h.logBodies("plan.chronicle_histories"), 1, "the mar's line is posted")
}
