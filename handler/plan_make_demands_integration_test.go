//go:build integration

// TEST_DATABASE_URL stored in .env

package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// ── Rejection tests ───────────────────────────────────────────────────────────

// mustListPlans is the plans snapshot the prep grid hands CheckPrepEligibility.
func mustListPlans(t *testing.T, q *dbgen.Queries, gameID int64) []dbgen.Plan {
	t.Helper()
	plans, err := q.ListPlansByGame(context.Background(), gameID)
	require.NoError(t, err)
	return plans
}

func TestMakeDemands_RejectMakeWarTarget(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 3)
	ctx := context.Background()

	// Target is a Make War plan prepared by a different player.
	target := createPlanOnRow(t, q, &tg.Game, &tg.Players[1],
		model.PlanMakeWar, model.CategoryPower, 5)

	vc := &ValidationContext{
		Q:            q,
		Game:         &tg.Game,
		Player:       &tg.Players[0],
		TargetPlanID: &target.ID,
	}
	_, errMsg := mdHandler{}.ValidatePreparation(ctx, vc)
	assert.NotEmpty(t, errMsg, "expected rejection")
	assert.Contains(t, errMsg, "Make War")
}

func TestMakeDemands_RejectAlreadyDemanded(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 3)
	ctx := context.Background()

	// P2 prepares a Propose Decree (legitimate demand target) on row 5.
	target := createPlanOnRow(t, q, &tg.Game, &tg.Players[1],
		model.PlanProposeDecree, model.CategoryPower, 5)

	// P3 has already demanded against it — unresolved.
	existingDemand := createPlanOnRow(t, q, &tg.Game, &tg.Players[2],
		model.PlanMakeDemands, model.CategoryPower, 4)
	require.NoError(t, q.SetPlanTargetedPlan(ctx, dbgen.SetPlanTargetedPlanParams{
		ID:             existingDemand.ID,
		TargetedPlanID: &target.ID,
	}))

	// P1 tries to demand against the same target — should reject.
	vc := &ValidationContext{
		Q:            q,
		Game:         &tg.Game,
		Player:       &tg.Players[0],
		TargetPlanID: &target.ID,
	}
	_, errMsg := mdHandler{}.ValidatePreparation(ctx, vc)
	assert.NotEmpty(t, errMsg)
	assert.Contains(t, errMsg, "another demand already targets")
}

// TestMakeDemands_RejectAlreadyDemanded_EvenWhenResolved: audit D4. A demand
// that has already resolved still holds its target's one demand slot. Two plans
// on a row have a full focus-player turn between them, so without this a third
// player could prepare a second demand on the same still-pending target during
// that turn; both would end up resolved+made, and DemandWinnersForTargetPlan —
// first match in id order — would honour the older one, quietly throwing away
// the second pair's four draft picks.
//
// Also guards the DB backstop: migration 053's uq_one_demand_per_target must
// reject the insert even if the Go check is bypassed.
func TestMakeDemands_RejectAlreadyDemanded_EvenWhenResolved(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 3)
	ctx := context.Background()

	target := createPlanOnRow(t, q, &tg.Game, &tg.Players[1],
		model.PlanProposeDecree, model.CategoryPower, 5)

	// P3's demand against it has already resolved.
	spent := createPlanOnRow(t, q, &tg.Game, &tg.Players[2],
		model.PlanMakeDemands, model.CategoryPower, 5)
	require.NoError(t, q.SetPlanTargetedPlan(ctx, dbgen.SetPlanTargetedPlanParams{
		ID: spent.ID, TargetedPlanID: &target.ID,
	}))
	res := makeOutcome
	require.NoError(t, q.SetPlanResult(ctx, dbgen.SetPlanResultParams{
		ID: spent.ID, Result: &res,
	}))

	vc := &ValidationContext{
		Q: q, Game: &tg.Game, Player: &tg.Players[0], TargetPlanID: &target.ID,
	}
	_, errMsg := mdHandler{}.ValidatePreparation(ctx, vc)
	assert.Contains(t, errMsg, "another demand already targets")

	// The prep grid must agree, or the card offers a target that submit rejects.
	eligible := !mdHandler{}.CheckPrepEligibility(mustListPlans(t, q, tg.Game.ID), tg.Players[0].ID).ineligible()
	assert.False(t, eligible, "a spent target is not an eligible demand target")

	// DB backstop: a second demand row pointing at the same target is refused.
	second := createPlanOnRow(t, q, &tg.Game, &tg.Players[0],
		model.PlanMakeDemands, model.CategoryPower, 5)
	err := q.SetPlanTargetedPlan(ctx, dbgen.SetPlanTargetedPlanParams{
		ID: second.ID, TargetedPlanID: &target.ID,
	})
	require.Error(t, err, "uq_one_demand_per_target must reject the second demand")
}

func TestMakeDemands_RejectDemandTarget(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 3)
	ctx := context.Background()

	// Target is another player's (unresolved) Make Demands plan. Demand-on-
	// demand is rejected: the Stage-4 winner routes can't service it.
	target := createPlanOnRow(t, q, &tg.Game, &tg.Players[1],
		model.PlanMakeDemands, model.CategoryPower, 5)

	vc := &ValidationContext{
		Q:            q,
		Game:         &tg.Game,
		Player:       &tg.Players[0],
		TargetPlanID: &target.ID,
	}
	_, errMsg := mdHandler{}.ValidatePreparation(ctx, vc)
	assert.NotEmpty(t, errMsg, "expected rejection")
	assert.Contains(t, errMsg, "another demand")
}

func TestMakeDemands_CounterDemand_RejectDemandTarget(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 3)
	ctx := context.Background()

	// P1 (the original demander) has an unresolved Make Demands plan; P0 tries
	// to aim their counter-demand at it. The synthesis path must apply the same
	// restriction as ValidatePreparation.
	target := createPlanOnRow(t, q, &tg.Game, &tg.Players[1],
		model.PlanMakeDemands, model.CategoryPower, 5)

	_, err := checkCounterTarget(ctx, q, tg.Game.ID, tg.Players[0].ID, tg.Players[1].ID, target.ID)
	require.ErrorContains(t, err, "another demand")
	assertHTTPStatus(t, err, http.StatusBadRequest)
}

// TestMakeDemands_CounterDemand_RejectThirdPartyTarget: the rules put the
// counter on "one of YOUR plans" — the original demander's. A plan belonging to
// an uninvolved player is not a legal counter target (audit D3); the server used
// to accept it, leaving the rule to the client's picker filter alone.
func TestMakeDemands_CounterDemand_RejectThirdPartyTarget(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 4)
	ctx := context.Background()

	// P2 is uninvolved: not the demander (P1), not the counterer (P0).
	thirdParty := createPlanOnRow(t, q, &tg.Game, &tg.Players[2],
		model.PlanProposeDecree, model.CategoryPower, 5)

	_, err := checkCounterTarget(ctx, q, tg.Game.ID, tg.Players[0].ID, tg.Players[1].ID, thirdParty.ID)
	require.ErrorContains(t, err, "may only target a plan prepared by")
	assertHTTPStatus(t, err, http.StatusBadRequest)

	// The same call against the demander's own plan is accepted.
	demanderPlan := createPlanOnRow(t, q, &tg.Game, &tg.Players[1],
		model.PlanProposeDecree, model.CategoryPower, 6)
	got, err := checkCounterTarget(ctx, q, tg.Game.ID, tg.Players[0].ID, tg.Players[1].ID, demanderPlan.ID)
	require.NoError(t, err, "the demander's own plan is a legal counter target")
	assert.Equal(t, demanderPlan.ID, got.ID)
}

// assertHTTPStatus asserts err is the answer a route gives with this status.
func assertHTTPStatus(t *testing.T, err error, status int) {
	t.Helper()
	he, ok := errors.AsType[*httpError](err)
	require.Truef(t, ok, "not an HTTP answer: %v", err)
	assert.Equal(t, status, he.Status)
}

// ── CheckPrepEligibility (PrepEligibilityChecker hook) ────────────────────────

func TestMakeDemands_CheckPrepEligibility_NoPlansOnRecord(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 3)

	why := mdHandler{}.CheckPrepEligibility(mustListPlans(t, q, tg.Game.ID), tg.Players[0].ID)
	eligible, reason := !why.ineligible(), why.Reason
	assert.False(t, eligible, "empty public record → nothing to demand against")
	assert.Contains(t, reason, "demanded against")
}

func TestMakeDemands_CheckPrepEligibility_TargetExists(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 3)

	// Another player's pending plan with a row → demandable.
	createPlanOnRow(t, q, &tg.Game, &tg.Players[1],
		model.PlanProposeDecree, model.CategoryPower, 5)

	why := mdHandler{}.CheckPrepEligibility(mustListPlans(t, q, tg.Game.ID), tg.Players[0].ID)
	eligible, reason := !why.ineligible(), why.Reason
	assert.True(t, eligible, "expected eligible; reason: %s", reason)
}

func TestMakeDemands_CheckPrepEligibility_ExcludedTargets(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 3)
	ctx := context.Background()

	// Own plan: not demandable.
	createPlanOnRow(t, q, &tg.Game, &tg.Players[0],
		model.PlanProposeDecree, model.CategoryPower, 5)
	// Make War: never demandable.
	createPlanOnRow(t, q, &tg.Game, &tg.Players[1],
		model.PlanMakeWar, model.CategoryPower, 6)
	// Another demand: not demandable (demand-on-demand unsupported).
	createPlanOnRow(t, q, &tg.Game, &tg.Players[1],
		model.PlanMakeDemands, model.CategoryPower, 7)
	// Resolving plan: a demand can't slot in before it anymore.
	resolving := createPlanOnRow(t, q, &tg.Game, &tg.Players[1],
		model.PlanSpreadRumors, model.CategoryEsteem, 8)
	require.NoError(t, q.SetPlanStatus(ctx, dbgen.SetPlanStatusParams{
		ID: resolving.ID, Status: model.PlanResolving,
	}))
	// Already targeted by an unresolved demand: taken.
	taken := createPlanOnRow(t, q, &tg.Game, &tg.Players[1],
		model.PlanChronicleHistories, model.CategoryKnowledge, 9)
	demand := createPlanOnRow(t, q, &tg.Game, &tg.Players[2],
		model.PlanMakeDemands, model.CategoryPower, 9)
	require.NoError(t, q.SetPlanTargetedPlan(ctx, dbgen.SetPlanTargetedPlanParams{
		ID: demand.ID, TargetedPlanID: &taken.ID,
	}))

	why := mdHandler{}.CheckPrepEligibility(mustListPlans(t, q, tg.Game.ID), tg.Players[0].ID)
	eligible, reason := !why.ineligible(), why.Reason
	assert.False(t, eligible, "every plan on the record is excluded")
	assert.Contains(t, reason, "demanded against")
}

// ── Happy-path: asset recipient transfers on made demand ──────────────────────

// The target plan's preparer is P2 (power rank 2). The demander P3 (rank 3)
// wins all 4 drafts, which means P3 is keep_assets winner. After drafts are
// complete, AssetRecipientForPlan on the target should return P3's ID rather
// than the target's own preparer.
func TestMakeDemands_HappyPath_AssetRecipientTransfers(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 3)
	ctx := context.Background()

	target := createPlanOnRow(t, q, &tg.Game, &tg.Players[1],
		model.PlanProposeDecree, model.CategoryPower, 5)

	demand := createPlanOnRow(t, q, &tg.Game, &tg.Players[2],
		model.PlanMakeDemands, model.CategoryPower, 4)
	require.NoError(t, q.SetPlanTargetedPlan(ctx, dbgen.SetPlanTargetedPlanParams{
		ID: demand.ID, TargetedPlanID: &target.ID,
	}))

	// Simulate a made, resolved demand with P3 sweeping all four option wins.
	winners := game.DemandOptionWinners{
		game.DemandOptionControlLeverage:    tg.Players[2].ID,
		game.DemandOptionKeepOrChangeTarget: tg.Players[2].ID,
		game.DemandOptionKeepAssets:         tg.Players[2].ID,
		game.DemandOptionPerformSteps:       tg.Players[2].ID,
	}
	raw, err := json.Marshal(winners)
	require.NoError(t, err)
	require.NoError(t, q.SetDemandOptionWinners(ctx, dbgen.SetDemandOptionWinnersParams{
		ID: demand.ID, DemandOptionWinners: raw,
	}))
	madeResult := "make"
	require.NoError(t, q.SetPlanResult(ctx, dbgen.SetPlanResultParams{
		ID: demand.ID, Result: &madeResult,
	}))

	reloaded, err := q.GetPlanByID(ctx, target.ID)
	require.NoError(t, err)
	recipient, err := AssetRecipientForPlan(ctx, q, &reloaded)
	require.NoError(t, err)
	assert.Equal(t, tg.Players[2].ID, recipient,
		"asset recipient should be the keep_assets winner (demander)")
}

// ── HTTP-level tests for draft-choice and counter-demand ──────────────────────
//
// These exercise the actual HTTP handlers, not just the helpers underneath.
// They regression-guard a real bug that survived for a while: the old
// handlers gated on plan.Result, which is only written by SetPlanResult
// (atomically transitioning status → 'resolved'). Combined with the
// status==resolving check, both gates were unreachable and every call to
// /draft-choice and /counter-demand 409'd. The fix routes both through
// mdRollOutcome (dice-roll outcome lookup), so the tests below send a real
// HTTP request to confirm a 200 is returned end-to-end.

// mdHTTPHarness wires up the same middleware + plan routes as the real
// server, scoped to what these tests need.
type mdHTTPHarness struct {
	tg     testGame
	q      *dbgen.Queries
	router http.Handler
	tokens []string
}

func newMDHTTPHarness(t *testing.T, n int) *mdHTTPHarness {
	t.Helper()
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, n)
	store := db.NewStore(pool)
	manager := hub.NewManager()

	tokens := make([]string, n)
	for i, p := range tg.Players {
		tok, err := db.NewCookieToken()
		require.NoError(t, err)
		_, err = q.CreateSession(context.Background(), dbgen.CreateSessionParams{
			Token: tok, AccountID: p.AccountID,
		})
		require.NoError(t, err)
		tokens[i] = tok
	}

	r := mountedRouter(store, manager)
	return &mdHTTPHarness{tg: tg, q: q, router: r, tokens: tokens}
}

func (h *mdHTTPHarness) post(t *testing.T, playerIdx int, path string, body any) (int, map[string]any) {
	t.Helper()
	var rdr io.Reader
	if body != nil {
		buf, err := json.Marshal(body)
		require.NoError(t, err)
		rdr = bytes.NewReader(buf)
	}
	req := httptest.NewRequest(http.MethodPost, path, rdr)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[playerIdx]})
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	serveGuarded(t, h.router, rec, req)
	var out map[string]any
	if rec.Body.Len() > 0 {
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
	}
	return rec.Code, out
}

// seedResolvingDemand creates a demand-with-target pair and a resolved
// dice roll with the given outcome, ready for draft-choice/counter-demand
// to be exercised. Returns (target, demand).
func seedResolvingDemand(
	t *testing.T,
	q *dbgen.Queries,
	tg *testGame,
	demanderIdx, targetPreparerIdx int,
	outcome string,
) (dbgen.Plan, dbgen.Plan) {
	t.Helper()
	ctx := context.Background()

	// Ranks are required because mdDraftPickers consults the power-rank
	// table to pick the first drafter.
	pinRank(t, q, tg.Game.ID, tg.Players[demanderIdx].ID, model.CategoryPower, 1)
	pinRank(t, q, tg.Game.ID, tg.Players[targetPreparerIdx].ID, model.CategoryPower, 2)

	target := createPlanOnRow(t, q, &tg.Game, &tg.Players[targetPreparerIdx],
		model.PlanProposeDecree, model.CategoryPower, tg.Game.CurrentRow)
	demand := createPlanOnRow(t, q, &tg.Game, &tg.Players[demanderIdx],
		model.PlanMakeDemands, model.CategoryPower, tg.Game.CurrentRow)
	require.NoError(t, q.SetPlanTargetedPlan(ctx, dbgen.SetPlanTargetedPlanParams{
		ID: demand.ID, TargetedPlanID: &target.ID,
	}))
	require.NoError(t, q.SetPlanStatus(ctx, dbgen.SetPlanStatusParams{
		ID: demand.ID, Status: model.PlanResolving,
	}))

	roll, err := q.CreateDiceRoll(ctx, dbgen.CreateDiceRollParams{
		GameID: tg.Game.ID, PlanID: &demand.ID, RowNumber: &tg.Game.CurrentRow,
		ActorID: tg.Players[demanderIdx].ID, Difficulty: 4, Stage: "resolved",
	})
	require.NoError(t, err)
	res := int16(10)
	require.NoError(t, q.ResolveDiceRoll(ctx, dbgen.ResolveDiceRollParams{
		ID: roll.ID, Result: &res, Outcome: &outcome,
	}))

	// Stand in for finalizeRoll's tail. Resolving the roll row directly skips it,
	// but in real play every roll passes through applyAutoChoiceOnRoll, which is
	// what records the outcome on the demand (mdHandler.AutoApplyChoiceOnRoll) —
	// and that recorded outcome is what CanComplete gates on. Seeding without it
	// would leave these tests exercising a state the server never produces.
	resolvedRoll, err := q.GetDiceRollByPlanID(ctx, &demand.ID)
	require.NoError(t, err)
	require.NoError(t, applyAutoChoiceOnRollQ(ctx, q, hub.NewManager(), &resolvedRoll))

	// Re-fetch the demand so callers see the updated status/targeted_plan_id.
	reloaded, err := q.GetPlanByID(ctx, demand.ID)
	require.NoError(t, err)
	return target, reloaded
}

// TestMakeDemandsHTTP_CompleteAfterDraft walks the full made-demand lifecycle to
// a RESOLVED plan: roll → four draft picks → /complete.
//
// This is the regression guard for audit D1. CanComplete used to gate on
// plan.Result, which the server only ever writes in the same statement that sets
// status='resolved' — so it was nil for every plan CompletePlan could be called
// on, /complete always 409'd, and a demand sat in 'resolving' forever with the
// row behind it frozen. It shipped because no test called /complete for this
// plan type; the file's other HTTP tests stop at the sub-flow route.
func TestMakeDemandsHTTP_CompleteAfterDraft(t *testing.T) {
	h := newMDHTTPHarness(t, 3)
	ctx := context.Background()
	_, demand := seedResolvingDemand(t, h.q, &h.tg, 0, 1, "make")

	// The outcome is recorded the moment the dice land, before any draft pick.
	seeded, err := h.q.GetPlanByID(ctx, demand.ID)
	require.NoError(t, err)
	assert.Equal(t, makeOutcome, loadResolutionData(seeded.ResolutionData).MakeDemands.Outcome,
		"AutoApplyChoiceOnRoll should record the outcome on the plan")

	completePath := "/api/plans/" + itoa(demand.ID) + "/complete"

	// Mid-draft the plan is not completable yet.
	status, body := h.post(t, 0, completePath, nil)
	assert.Equal(t, http.StatusConflict, status)
	assert.Contains(t, body["error"], "draft incomplete")

	draftPath := "/api/plans/" + itoa(demand.ID) + "/draft-choice"
	for _, p := range []struct {
		idx    int
		option string
	}{
		{0, game.DemandOptionControlLeverage},
		{1, game.DemandOptionKeepOrChangeTarget},
		{0, game.DemandOptionKeepAssets},
		{1, game.DemandOptionPerformSteps},
	} {
		st, b := h.post(t, p.idx, draftPath, map[string]any{"option": p.option})
		require.Equal(t, http.StatusOK, st, "draft pick failed: %v", b)
	}

	// The fourth pick is still the second drafter's to make (the last card is
	// shown to them, never dealt behind their back); the finished draft then ended
	// the demand: there is no "Complete plan" click for the demander.
	resolved, err := h.q.GetPlanByID(ctx, demand.ID)
	require.NoError(t, err)
	assert.Equal(t, model.PlanResolved, resolved.Status, "the demand must leave 'resolving'")
	require.NotNil(t, resolved.Result)
	assert.Equal(t, makeOutcome, *resolved.Result)
	md := loadResolutionData(resolved.ResolutionData).MakeDemands
	require.Len(t, md.DraftChoices, 4)
	assert.Equal(t, game.DraftChoice{PlayerID: h.tg.Players[1].ID, Option: game.DemandOptionPerformSteps},
		md.DraftChoices[3], "the last option is the second drafter's pick")
}

// TestMakeDemandsHTTP_CompleteAfterCounter is D1's marred half: the demand
// completes once the target has placed or deferred their counter, and not before.
func TestMakeDemandsHTTP_CompleteAfterCounter(t *testing.T) {
	h := newMDHTTPHarness(t, 3)
	ctx := context.Background()
	_, demand := seedResolvingDemand(t, h.q, &h.tg, 0, 1, "mar")

	completePath := "/api/plans/" + itoa(demand.ID) + "/complete"
	status, body := h.post(t, 0, completePath, nil)
	assert.Equal(t, http.StatusConflict, status, "no counter placed yet")
	assert.Contains(t, body["error"], "counter-demand")

	st, b := h.post(t, 1, "/api/plans/"+itoa(demand.ID)+"/counter-demand",
		map[string]any{"target_plan_id": nil})
	require.Equal(t, http.StatusOK, st, "deferring the counter: %v", b)

	// The deferred counter was the last thing the demand waited on, so it resolved
	// itself: the rebuffed demander is not asked to click "Complete plan".
	resolved, err := h.q.GetPlanByID(ctx, demand.ID)
	require.NoError(t, err)
	assert.Equal(t, model.PlanResolved, resolved.Status)
	require.NotNil(t, resolved.Result)
	assert.Equal(t, marOutcome, *resolved.Result)
}

// TestMakeDemandsHTTP_DraftChoice_AcceptedAfterMakeRoll: a made demand
// must accept /draft-choice (the first pick by the higher-ranked drafter).
// This regression-guards the unreachable-check bug.
func TestMakeDemandsHTTP_DraftChoice_AcceptedAfterMakeRoll(t *testing.T) {
	h := newMDHTTPHarness(t, 3)
	_, demand := seedResolvingDemand(t, h.q, &h.tg, 0, 1, "make")

	// C3 attribution: a made demand opens the alternating draft. The bar names
	// the higher-ranked drafter first (P0, power rank 1), through the real flow.
	rs, err := ComputeRowState(context.Background(), h.q, h.tg.Game.ID)
	require.NoError(t, err)
	assert.Equal(t, model.RowStateAwaitDemandDraftPick, rs.Kind, "made demand → draft")
	assert.Equal(t, []int64{h.tg.Players[0].ID}, rs.ActingPlayerIDs, "first pick = rank-1 demander")

	// Demander (P0, rank 1) picks first.
	status, body := h.post(t, 0,
		"/api/plans/"+itoa(demand.ID)+"/draft-choice",
		map[string]any{"option": game.DemandOptionControlLeverage})
	assert.Equal(t, http.StatusOK, status, "made demand should accept draft pick, got body=%v", body)
	assert.Equal(t, float64(1), body["picks_done"])

	// After the first pick the draft alternates to the lower-ranked drafter (the
	// target plan's preparer, P1) — the bar follows the turn.
	rs, err = ComputeRowState(context.Background(), h.q, h.tg.Game.ID)
	require.NoError(t, err)
	assert.Equal(t, []int64{h.tg.Players[1].ID}, rs.ActingPlayerIDs, "second pick = target preparer")
}

// TestMakeDemandsHTTP_DraftChoice_RejectedWithoutRoll: with no resolved
// roll, /draft-choice 409s with the "made demand" message. Guards the
// new mdRollOutcome path.
func TestMakeDemandsHTTP_DraftChoice_RejectedWithoutRoll(t *testing.T) {
	h := newMDHTTPHarness(t, 3)
	ctx := context.Background()

	// Set up just enough for the handler to reach the outcome check.
	target := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[1],
		model.PlanProposeDecree, model.CategoryPower, h.tg.Game.CurrentRow)
	demand := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[0],
		model.PlanMakeDemands, model.CategoryPower, h.tg.Game.CurrentRow)
	require.NoError(t, h.q.SetPlanTargetedPlan(ctx, dbgen.SetPlanTargetedPlanParams{
		ID: demand.ID, TargetedPlanID: &target.ID,
	}))
	require.NoError(t, h.q.SetPlanStatus(ctx, dbgen.SetPlanStatusParams{
		ID: demand.ID, Status: model.PlanResolving,
	}))

	status, body := h.post(t, 0,
		"/api/plans/"+itoa(demand.ID)+"/draft-choice",
		map[string]any{"option": game.DemandOptionControlLeverage})
	assert.Equal(t, http.StatusConflict, status)
	assert.Contains(t, body["error"], "made demand")
}

// TestMakeDemandsHTTP_CounterDemand_AcceptedAfterMarRoll: a marred demand
// must accept /counter-demand from the target plan's preparer (the demand
// target). Regression guard for the same bug class.
func TestMakeDemandsHTTP_CounterDemand_AcceptedAfterMarRoll(t *testing.T) {
	h := newMDHTTPHarness(t, 3)
	_, demand := seedResolvingDemand(t, h.q, &h.tg, 0, 1, "mar")

	// C3 attribution: a marred demand blocks on the TARGET plan's preparer (P1),
	// who decides whether to counter — not the demander, not the focus player.
	rs, err := ComputeRowState(context.Background(), h.q, h.tg.Game.ID)
	require.NoError(t, err)
	assert.Equal(t, model.RowStateAwaitDemandCounter, rs.Kind, "marred demand → counter window")
	assert.Equal(t, []int64{h.tg.Players[1].ID}, rs.ActingPlayerIDs, "counter actor = target preparer")

	// Target-plan preparer (P1) defers the counter — simplest valid body.
	status, body := h.post(t, 1,
		"/api/plans/"+itoa(demand.ID)+"/counter-demand",
		map[string]any{"target_plan_id": nil})
	assert.Equal(t, http.StatusOK, status, "marred demand should accept counter, got body=%v", body)
	assert.Equal(t, true, body["deferred"])

	// Counter placed → the demand has nothing left to wait on and resolves itself,
	// so the bar no longer names the counter window (or the demander, who would
	// otherwise have been asked to click "Complete plan").
	rs, err = ComputeRowState(context.Background(), h.q, h.tg.Game.ID)
	require.NoError(t, err)
	assert.NotEqual(t, model.RowStateAwaitDemandCounter, rs.Kind, "counter placed → window closed")
	resolved, err := h.q.GetPlanByID(context.Background(), demand.ID)
	require.NoError(t, err)
	assert.Equal(t, model.PlanResolved, resolved.Status)
}

// TestMakeDemandsHTTP_CounterDemand_RejectedAfterMakeRoll: a made demand
// must NOT accept /counter-demand. Guards the make/mar dispatch in
// mdRollOutcome's caller.
func TestMakeDemandsHTTP_CounterDemand_RejectedAfterMakeRoll(t *testing.T) {
	h := newMDHTTPHarness(t, 3)
	_, demand := seedResolvingDemand(t, h.q, &h.tg, 0, 1, "make")

	status, body := h.post(t, 1,
		"/api/plans/"+itoa(demand.ID)+"/counter-demand",
		map[string]any{"target_plan_id": nil})
	assert.Equal(t, http.StatusConflict, status)
	assert.Contains(t, body["error"], "marred demand")
}

func itoa(n int64) string {
	return strconv.FormatInt(n, 10)
}

// mdSystemPosts returns the bodies of all plan.make_demands action-log posts in
// the game, newest first per ListGamePosts ordering.
func mdSystemPosts(t *testing.T, q *dbgen.Queries, gameID int64) []string {
	t.Helper()
	posts, err := q.ListGamePosts(context.Background(), gameID)
	require.NoError(t, err)
	var out []string
	for _, p := range posts {
		if p.SystemCode != nil && *p.SystemCode == "plan.make_demands" {
			out = append(out, p.Body)
		}
	}
	return out
}

// TestMakeDemandsHTTP_DraftComplete_EmitsActionLog walks a full four-pick draft
// and asserts the draft-complete action-log entry lands with a winners summary.
func TestMakeDemandsHTTP_DraftComplete_EmitsActionLog(t *testing.T) {
	h := newMDHTTPHarness(t, 3)
	// P0 (rank 1) demands; P1 (rank 2) is the target preparer. P0 picks on the
	// even picks (1st, 3rd), P1 on the odd (2nd, 4th).
	_, demand := seedResolvingDemand(t, h.q, &h.tg, 0, 1, "make")
	path := "/api/plans/" + itoa(demand.ID) + "/draft-choice"

	picks := []struct {
		idx    int
		option string
	}{
		{0, game.DemandOptionControlLeverage},
		{1, game.DemandOptionKeepOrChangeTarget},
		{0, game.DemandOptionKeepAssets},
		{1, game.DemandOptionPerformSteps},
	}
	for i, p := range picks {
		status, body := h.post(t, p.idx, path, map[string]any{"option": p.option})
		require.Equalf(t, http.StatusOK, status, "pick %d: %v", i+1, body)
	}

	posts := mdSystemPosts(t, h.q, h.tg.Game.ID)
	var complete string
	for _, b := range posts {
		if strings.Contains(b, "draft complete") {
			complete = b
		}
	}
	require.NotEmptyf(t, complete, "expected a draft-complete action-log post; got %v", posts)
	// P0 took control_leverage + keep_assets; P1 took the other two.
	assert.Contains(t, complete, "leverage control")
	assert.Contains(t, complete, "perform make/mar steps")
}

// TestMakeDemandsHTTP_CounterDemand_EmitsActionLog asserts the deferred
// counter-demand path writes an action-log entry.
func TestMakeDemandsHTTP_CounterDemand_EmitsActionLog(t *testing.T) {
	h := newMDHTTPHarness(t, 3)
	_, demand := seedResolvingDemand(t, h.q, &h.tg, 0, 1, "mar")

	status, body := h.post(t, 1,
		"/api/plans/"+itoa(demand.ID)+"/counter-demand",
		map[string]any{"target_plan_id": nil})
	require.Equalf(t, http.StatusOK, status, "counter-demand: %v", body)

	posts := mdSystemPosts(t, h.q, h.tg.Game.ID)
	found := false
	for _, b := range posts {
		if strings.Contains(b, "deferred their counter-demand") {
			found = true
		}
	}
	assert.Truef(t, found, "expected a counter-demand action-log post; got %v", posts)
}

// preparedSent lists the plan.prepared frames in order, as plan id and row_order.
func preparedSent(t *testing.T, frames []string) (sent [][2]int64) {
	t.Helper()
	for _, f := range frames {
		var msg struct {
			Type    string `json:"type"`
			Payload struct {
				Plan dbgen.Plan `json:"plan"`
			} `json:"payload"`
		}
		require.NoError(t, json.Unmarshal([]byte(f), &msg))
		if msg.Type == model.EventPlanPrepared {
			sent = append(sent, [2]int64{msg.Payload.Plan.ID, int64(msg.Payload.Plan.RowOrder)})
		}
	}
	return sent
}

func rowPlanIDs(t *testing.T, h *planLifecycle, row int16) (ids []int64) {
	t.Helper()
	onRow, err := h.q.ListPlansByRow(context.Background(),
		dbgen.ListPlansByRowParams{GameID: h.tg.Game.ID, RowNumber: &row})
	require.NoError(t, err)
	for _, p := range onRow {
		ids = append(ids, p.ID)
	}
	return ids
}

// assertCopiesCarried checks that plan.updated carried each moved plan as GET /api/plans/:id serves it, at
// its new place. Noting them is what gives this request a ticket for each (hub/plan_order.go): without it
// another request's older copy could land after and put the old row order back.
func assertCopiesCarried(t *testing.T, h *planLifecycle, frames []string, ids ...int64) {
	t.Helper()
	carried := map[int64]any{}
	for _, f := range frames {
		var msg struct {
			Type    string `json:"type"`
			Payload struct {
				PlanID int64 `json:"plan_id"`
				Plan   any   `json:"plan"`
			} `json:"payload"`
		}
		require.NoError(t, json.Unmarshal([]byte(f), &msg))
		if msg.Type == model.EventPlanUpdated {
			carried[msg.Payload.PlanID] = msg.Payload.Plan
		}
	}
	for _, id := range ids {
		code, body := h.get(0, planPath(id, ""))
		require.Equalf(t, http.StatusOK, code, "get plan %d: %v", id, body)
		assert.Equalf(t, body["plan"], carried[id], "plan %d as plan.updated carried it", id)
	}
}

// A counter-demand placed at once takes its target's place on the row, moving the target
// and every later plan down one. Each is sent again, the last on the row first: a page
// told only of the counter holds two plans at one place and lists the counter after its
// target.
func TestCounterDemandPlaced_SendsEveryPlanItMovesDown(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	row := h.tg.Game.CurrentRow + 2
	add := func(player int) dbgen.Plan {
		return createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[player],
			model.PlanProposeDecree, model.CategoryPower, row)
	}
	_, demand := seedResolvingDemand(t, h.q, &h.tg, 0, 1, marOutcome)
	earlier, target, later := add(2), add(0), add(2)
	frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[2])
	before := len(frames())

	code, body := h.post(1, planPath(demand.ID, "counter-demand"), map[string]any{"target_plan_id": target.ID})
	require.Equalf(t, http.StatusOK, code, "counter-demand: %v", body)
	counterID := int64(body["counter_plan_id"].(float64))

	assert.Equal(t, [][2]int64{
		{later.ID, int64(later.RowOrder) + 1},
		{target.ID, int64(target.RowOrder) + 1},
		{counterID, int64(target.RowOrder)},
	}, preparedSent(t, frames()[before:]))
	assert.Equal(t, []int64{earlier.ID, counterID, target.ID, later.ID}, rowPlanIDs(t, h, row))
	assertCopiesCarried(t, h, frames()[before:], later.ID, target.ID)
}

// Preparing a Make Demands moves its target, and every later plan on the row, down the
// same way, and sends them again the same way.
func TestDemandPrepared_SendsEveryPlanItMovesDown(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	focus := h.focusPlayerIdx()
	other := (focus + 1) % 3
	row := h.tg.Game.CurrentRow + 2
	add := func(player int) dbgen.Plan {
		return createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[player],
			model.PlanProposeDecree, model.CategoryPower, row)
	}
	earlier, target, later := add(other), add(other), add(other)
	frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[other])
	before := len(frames())

	notes := "hand it over"
	demand := h.prepare(PreparePlanRequest{
		PlanType: model.PlanMakeDemands, TargetPlanID: &target.ID, PreparationNotes: &notes,
	})

	assert.Equal(t, [][2]int64{
		{later.ID, int64(later.RowOrder) + 1},
		{target.ID, int64(target.RowOrder) + 1},
		{demand.ID, int64(target.RowOrder)},
	}, preparedSent(t, frames()[before:]))
	assert.Equal(t, []int64{earlier.ID, demand.ID, target.ID, later.ID}, rowPlanIDs(t, h, row))
	assertCopiesCarried(t, h, frames()[before:], later.ID, target.ID)
}
