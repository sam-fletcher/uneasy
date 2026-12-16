//go:build integration

package handler

// A check that reads a failed read as "no" lets the write it guards through. Each
// case here breaks that one read, lets the others succeed, and shows that the
// request answers 500 and nothing is written. The same request with the read
// working is refused (or, for a stand-in's own step, records it rightly), so the
// case is testing the check and not some other refusal.

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

// postFailing is post with one read broken: the nth run of query, or every run of
// it when nth is 0. It requires that the broken run happened.
func (h *planLifecycle) postFailing(playerIdx int, query string, nth int, path string, body any) {
	h.t.Helper()
	rec := h.postFailingAnyBody(playerIdx, query, nth, path, body)
	assert.JSONEq(h.t, failedReadBody, rec.Body.String())
}

// postFailingAnyBody is postFailing for a route whose 500 says words of its own
// (respondInternalErr's "could not apply consented choices") rather than the
// server's: it checks the status, and that the failed read's text is nowhere in
// the body.
func (h *planLifecycle) postFailingAnyBody(
	playerIdx int, query string, nth int, path string, body any,
) *httptest.ResponseRecorder {
	h.t.Helper()
	requireMounted(h.t, h.router, http.MethodPost, path)
	broken := &failingQuery{pool: h.pool, name: query, nth: nth}
	router := mountedRouter(&db.Store{Pool: h.pool, Q: dbgen.New(broken)}, h.manager)

	var rdr io.Reader
	if body != nil {
		buf, err := json.Marshal(body)
		require.NoError(h.t, err)
		rdr = strings.NewReader(string(buf))
	}
	req := httptest.NewRequestWithContext(h.t.Context(), http.MethodPost, path, rdr)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[playerIdx]})
	rec := httptest.NewRecorder()
	serveGuarded(h.t, router, rec, req)

	require.Truef(h.t, broken.ran, "%s never failed, so this tests nothing: %s", query, rec.Body)
	assert.Equalf(h.t, http.StatusInternalServerError, rec.Code, "%s failed: %s", query, rec.Body)
	assert.NotContains(h.t, rec.Body.String(), errReadFailed.Error(), "a 500 never carries the error's text")
	return rec
}

// postFailingInMove is postFailingAnyBody for a read a move makes inside its
// transaction, under the plan's lock: the first run of query there after `pass` of
// them fails.
func (h *planLifecycle) postFailingInMove(playerIdx int, query string, pass int32, path string, body any) {
	h.t.Helper()
	s := newStopAt(h, query, true, false)
	s.pass.Store(pass)
	s.armed.Store(true)
	code, resp := postVia(h.t, h, stoppedRouter(h, s), playerIdx, path, body)
	require.Positivef(h.t, s.hits.Load(), "%s never failed in the move, so this tests nothing: %v", query, resp)
	assert.Equalf(h.t, http.StatusInternalServerError, code, "%s failed: %v", query, resp)
}

// count is the number a `SELECT count(*)` answers.
func (h *planLifecycle) count(sql string, args ...any) int {
	h.t.Helper()
	var n int
	require.NoError(h.t, h.pool.QueryRow(context.Background(), sql, args...).Scan(&n))
	return n
}

func (h *planLifecycle) rollCount(planID int64) int {
	h.t.Helper()
	return h.count(`SELECT count(*) FROM dice_rolls WHERE plan_id = $1`, planID)
}

func (h *planLifecycle) resolutionData(planID int64) ResolutionData {
	h.t.Helper()
	plan, err := h.q.GetPlanByID(context.Background(), planID)
	require.NoError(h.t, err)
	return loadResolutionData(plan.ResolutionData)
}

// preparedAndResolving prepares a plan as the focus player, moves to its row and
// starts it. The roll is nil for a plan that rolls later.
func preparedAndResolving(
	t *testing.T, h *planLifecycle, req PreparePlanRequest,
) (plan dbgen.Plan, prepIdx int, roll *dbgen.DiceRoll) {
	t.Helper()
	prepIdx = h.focusPlayerIdx()
	plan = h.prepare(req)
	require.NotNil(t, plan.RowNumber)
	h.jumpToRow(*plan.RowNumber)
	return plan, prepIdx, h.resolveAndCast(plan.ID)
}

// spResolving is a Spread Propaganda with its roll open.
func spResolving(t *testing.T, h *planLifecycle) (dbgen.Plan, int, *dbgen.DiceRoll) {
	t.Helper()
	notes := "a new creed"
	return preparedAndResolving(t, h, PreparePlanRequest{
		PlanType: model.PlanSpreadPropaganda, PreparationNotes: &notes,
	})
}

func TestFailedRead_AResolvedRollIsNotCastAgain(t *testing.T) {
	rumorSubject := func(h *planLifecycle) *int64 {
		subject := h.seedPeer((h.focusPlayerIdx()+1)%len(h.tg.Players), "the Duchess")
		return &subject
	}
	notes := "what they say"
	cases := []struct {
		route string
		body  map[string]any
		req   func(*planLifecycle) PreparePlanRequest
	}{
		{
			"sp-cast-roll",
			map[string]any{"narration": "Once more."},
			func(*planLifecycle) PreparePlanRequest {
				return PreparePlanRequest{PlanType: model.PlanSpreadPropaganda, PreparationNotes: &notes}
			},
		},
		{
			"sr-cast-roll",
			map[string]any{"rumor": "Once more.", "how": "Again."},
			func(h *planLifecycle) PreparePlanRequest {
				return PreparePlanRequest{
					PlanType: model.PlanSpreadRumors, TargetAssetID: rumorSubject(h), PreparationNotes: &notes,
				}
			},
		},
	}
	for _, c := range cases {
		t.Run(c.route, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			plan, prepIdx, roll := preparedAndResolving(t, h, c.req(h))
			require.NotNil(t, roll)
			h.forceRoll(roll.ID, makeOutcome, 12)
			path := "/api/plans/" + itoa(plan.ID) + "/" + c.route
			code, body := h.post(prepIdx, path, c.body)
			require.Equalf(t, http.StatusConflict, code, "the dice are cast: %v", body)
			posts := h.playerPosts()

			h.postFailing(prepIdx, "GetDiceRollByPlanID", 0, path, c.body)

			assert.Equal(t, 1, h.rollCount(plan.ID), "no second roll")
			assert.Equal(t, posts, h.playerPosts(), "no narration posted")
		})
	}
}

func TestFailedRead_PeersAreNotFinalizedTwice(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, prepIdx, _ := miToMar(t, h, 1) // names a peer, finalizes, and resolves the roll
	path := "/api/plans/" + itoa(planID) + "/finalize-peers"
	code, body := h.post(prepIdx, path, miNames("Another"))
	require.Equalf(t, http.StatusConflict, code, "the plan has its roll: %v", body)

	h.postFailing(prepIdx, "GetDiceRollByPlanID", 0, path, miNames("Another"))

	assert.Equal(t, 1, h.rollCount(planID), "no second roll")
}

func TestFailedRead_NoSceneIsSetOutOfTurn(t *testing.T) {
	sceneBody := map[string]any{"location_custom": "the hall", "time_note": "later", "situation": "A quiet word."}
	// A plan resolved on this row, and its follow-scene set and ended.
	followSceneDone := func(t *testing.T, h *planLifecycle, focus int, path string) {
		plan := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[focus],
			model.PlanProposeDecree, model.CategoryPower, h.currentRow())
		h.setPlanStatus(plan.ID, model.PlanResolved)
		code, body := h.post(focus, path, sceneBody)
		require.Equalf(t, http.StatusCreated, code, "the follow-scene: %v", body)
		_, err := h.pool.Exec(context.Background(),
			`UPDATE scenes SET ended_at = now() WHERE game_id = $1`, h.tg.Game.ID)
		require.NoError(t, err)
	}
	cases := []struct {
		name, query string
		arrange     func(t *testing.T, h *planLifecycle, focus int, path string)
	}{
		{
			"while a plan resolves", "GetResolvingPlanForGame",
			func(t *testing.T, h *planLifecycle, focus int, _ string) {
				plan := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[focus],
					model.PlanProposeDecree, model.CategoryPower, h.currentRow())
				h.setPlanStatus(plan.ID, model.PlanResolving)
			},
		},
		{"a second follow-scene, plan unread", "GetMostRecentResolvedPlanOnRow", followSceneDone},
		{"a second follow-scene, scenes unread", "ListScenesForRow", followSceneDone},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			focus := h.focusPlayerIdx()
			path := h.scenesPath()
			c.arrange(t, h, focus, path)
			code, body := h.post(focus, path, sceneBody)
			require.Equalf(t, http.StatusConflict, code, "out of turn: %v", body)
			scenes := func() int { return h.count(`SELECT count(*) FROM scenes WHERE game_id = $1`, h.tg.Game.ID) }
			before := scenes()

			h.postFailing(focus, c.query, 0, path, sceneBody)

			assert.Equal(t, before, scenes(), "no scene set")
		})
	}
}

func TestFailedRead_APlanPausedForANewAimStaysPaused(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, targetIdx, _, doomed := ecPrepared(t, h)
	requested := h.seedPeer(prepIdx, "requested peer")
	h.destroyAssets(doomed)
	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolveAndCast(plan.ID))
	code, body := ecOffer(t, h, targetIdx, plan.ID, requested)
	require.Equalf(t, http.StatusConflict, code, "paused for a new target: %v", body)
	before := h.resolutionData(plan.ID)

	// The guard's own read is the request's first; the route's read succeeds.
	h.postFailing(targetIdx, "GetPlanByID", 1, "/api/plans/"+itoa(plan.ID)+"/fair-trade",
		map[string]any{"action": "offer", "offered_asset_id": requested})

	assert.Equal(t, before, h.resolutionData(plan.ID), "no offer recorded")
}

// A Make Demands winner holds the perform option against a resolving Spread
// Propaganda whose roll has landed.
func spWithStandIn(
	t *testing.T, h *planLifecycle, outcome string,
) (plan dbgen.Plan, prepIdx, standInIdx int) {
	t.Helper()
	plan, prepIdx, roll := spResolving(t, h)
	standInIdx = (prepIdx + 1) % len(h.tg.Players)
	h.seedMadeDemand(standInIdx, plan.ID, game.DemandOptionWinners{
		game.DemandOptionPerformSteps: h.tg.Players[standInIdx].ID,
	})
	h.forceRoll(roll.ID, outcome, 0)
	return plan, prepIdx, standInIdx
}

func TestFailedRead_ThePreparerDoesNotChooseInTheStandInsPlace(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _ := spWithStandIn(t, h, marOutcome)
	path := "/api/plans/" + itoa(plan.ID) + "/make-choice"
	choice := map[string]any{"choices": []string{spOptLayLow}, "result": marOutcome}
	code, body := h.post(prepIdx, path, choice)
	require.Equalf(t, http.StatusForbidden, code, "the stand-in chooses: %v", body)

	h.postFailing(prepIdx, "GetPlansTargeting", 0, path, choice)

	rd := h.resolutionData(plan.ID)
	assert.False(t, rd.ChoicesCommitted(), "no choice recorded")
}

func TestFailedRead_ThePreparerDoesNotActInTheStandInsPlace(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, prepIdx, drafts := miToMar(t, h, 1)
	standInIdx := (prepIdx + 1) % len(h.tg.Players)
	h.seedMadeDemand(standInIdx, planID, game.DemandOptionWinners{
		game.DemandOptionPerformSteps: h.tg.Players[standInIdx].ID,
	})
	// A delayed traveller turning up is the arrival form with no marginalia owed
	// to anyone else.
	rd := h.resolutionData(planID)
	rd.EnsureMakeIntroductions().DelayedArrival = true
	require.NoError(t, saveResolutionData(context.Background(), h.q, planID, rd))
	path := "/api/plans/" + itoa(planID) + "/introductions-arrival"
	arrival := map[string]any{"draft_id": drafts[0].ID, "marginalia": "travel-worn"}
	code, body := h.post(prepIdx, path, arrival)
	require.Equalf(t, http.StatusForbidden, code, "the stand-in brings them in: %v", body)
	assets := func() int { return h.count(`SELECT count(*) FROM assets WHERE game_id = $1`, h.tg.Game.ID) }
	before := assets()

	// The route reads the demands once, for who acts and who receives: a failure
	// lets nobody in and puts the peer in no retinue.
	h.postFailing(prepIdx, "GetPlansTargeting", 1, path, arrival)

	assert.Equal(t, before, assets(), "nobody arrived")
}

func TestFailedRead_AStandInsBreakIsNotWrittenAsTheirOwn(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, standInIdx := spWithStandIn(t, h, marOutcome)
	asset, marginalia := h.seedPeerWithMarginalia(prepIdx, "the herald")
	h.makeChoiceAs(standInIdx, plan.ID, marOutcome, []string{spOptBreakSelf})
	torn := func() int {
		return h.count(`SELECT count(*) FROM marginalia WHERE id = $1 AND is_torn`, marginalia)
	}

	// The route's first read of the demand lets the stand-in in; the second says
	// whose break it is.
	h.postFailingInMove(standInIdx, "GetPlansTargeting", 1, "/api/plans/"+itoa(plan.ID)+"/break-self",
		map[string]any{"asset_id": asset, "marginalia_id": marginalia})

	assert.Zero(t, torn(), "nothing torn")
}

func TestFailedRead_ADemandedPreparerDoesNotLeverage(t *testing.T) {
	for _, query := range []string{"GetPlanByID", "GetPlansTargeting"} {
		t.Run(query, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			plan, prepIdx, roll := spResolving(t, h)
			winnerIdx := (prepIdx + 1) % len(h.tg.Players)
			h.seedMadeDemand(winnerIdx, plan.ID, game.DemandOptionWinners{
				game.DemandOptionControlLeverage: h.tg.Players[winnerIdx].ID,
			})
			_, err := h.pool.Exec(context.Background(),
				`UPDATE dice_rolls SET stage = 'leverage' WHERE id = $1`, roll.ID)
			require.NoError(t, err)
			asset := h.seedPeer(prepIdx, "the herald")
			path := "/api/rolls/" + itoa(roll.ID) + "/leverage"
			body := map[string]any{"asset_id": asset}
			code, resp := h.post(prepIdx, path, body)
			require.Equalf(t, http.StatusForbidden, code, "the winner leverages: %v", resp)

			h.postFailing(prepIdx, query, 0, path, body)

			assert.Zero(t, h.count(`SELECT count(*) FROM assets WHERE id = $1 AND is_leveraged`, asset))
			assert.Zero(t, h.count(
				`SELECT count(*) FROM dice_roll_dice WHERE leveraged_asset_id = $1`, asset))
		})
	}
}

func TestFailedRead_ADecreesResolvedRollIsNotCalledAgain(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	focus := h.focusPlayerIdx()
	plan := pdPrepareAndResolve(t, h, focus)
	pdDeclineRemaining(t, h, plan.ID)
	roll := pdCallRoll(t, h, plan.ID, focus)
	h.forceRoll(roll.ID, makeOutcome, 12)
	path := "/api/plans/" + itoa(plan.ID) + "/call-roll"
	code, body := h.post(focus, path, nil)
	require.Equalf(t, http.StatusConflict, code, "the roll is called: %v", body)

	h.postFailing(focus, "GetDiceRollByPlanID", 0, path, nil)

	assert.Equal(t, 1, h.rollCount(plan.ID), "no second roll")
}

// The consented take is one transaction (srCommitTakeConsent), so a failure anywhere in it, after
// every one of its effects has run, leaves nothing: no rumor, no asset moved, the request still
// pending. The retry then writes the rumor once. (A failed read inside the transaction cannot be
// injected here: failingQuery wraps the pool, and the transaction's own queries bypass it. The
// rollback after the last effect is the strongest failure there is.)
func TestConsentedTake_AFailureAfterItsEffectsLeavesNothingAndTheRetryWritesTheRumorOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, _, victimIdx, loot := srTakeRequest(t, h)
	path := planPath(plan.ID, "respond-take-consent")
	agree := map[string]any{"agree": true}
	rumors := func() int { return h.count(`SELECT count(*) FROM rumors WHERE game_id = $1`, h.tg.Game.ID) }
	before := rumors()

	fail := func() error { return errForcedRollback }
	failTxAfterCallback.Store(&fail)
	code, _ := h.post(victimIdx, path, agree)
	failTxAfterCallback.Store(nil)
	require.Equal(t, http.StatusInternalServerError, code, "the failure is reported")

	assert.Equal(t, before, rumors(), "no rumor written")
	asset, err := h.q.GetAssetByID(context.Background(), loot)
	require.NoError(t, err)
	assert.Equal(t, h.tg.Players[victimIdx].ID, asset.OwnerID, "nothing taken")
	assert.NotNil(t, h.resolutionData(plan.ID).SpreadRumors.PendingTakeConsent, "the request is still pending")

	code, body := h.post(victimIdx, path, agree)
	require.Equalf(t, http.StatusOK, code, "the retry: %v", body)
	assert.Equal(t, before+1, rumors(), "the retry writes the rumor once")
}
