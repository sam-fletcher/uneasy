//go:build integration

package handler

// PR 2b of the close-in-the-move item: the three closes that were still a step of their own after
// the move that earned them (Complete, Make Introductions' two routes, Spread Rumors' lapse). As in
// close_in_one_transaction_integration_test.go, each test stops the server at a statement and shows
// the plan whole or untouched, and says which button the player is left with.

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

// ── Complete ─────────────────────────────────────────────────────────────────

// chReadyToWrap is a Chronicle Histories make whose five steps are spent, so the only thing left is
// "Wrap the scene" (Complete). standIn puts a Make Demands winner in the preparer's place.
func chReadyToWrap(t *testing.T, h *planLifecycle, standIn bool) (planID int64, preparerIdx, wrapperIdx int) {
	t.Helper()
	plan, preparerIdx, _ := chPrepareToRoll(t, h, "make", 2)
	wrapperIdx = preparerIdx
	if standIn {
		wrapperIdx = (preparerIdx + 1) % len(h.tg.Players)
		h.seedMadeDemand(wrapperIdx, plan.ID, game.DemandOptionWinners{
			game.DemandOptionPerformSteps: h.tg.Players[wrapperIdx].ID,
		})
	}
	for i := range 5 {
		code, body := h.post(wrapperIdx, planPath(plan.ID, "make-step"), map[string]any{"option": "echo_present"})
		require.Equalf(t, http.StatusOK, code, "make-step %d: %v", i+1, body)
	}
	return plan.ID, preparerIdx, wrapperIdx
}

// A Complete stopped at any statement leaves the plan as it was and the player's button where it was.
// Before, the wrap line was a step after the close, so a stop at it (or the line failing) left the plan
// closed and the line lost for good.
func TestCloseInOneTransaction_ACompleteAndItsWrapLineAreOneMove(t *testing.T) {
	for _, tc := range []struct {
		name  string
		query string
		pass  int32 // matching statements let through first
	}{
		{"the result is stored", "SetPlanResultIfResolving", 0},
		{"the resolved line", "CreateSystemPost", 0},
		{"the wrap line, after the resolved line", "CreateSystemPost", chWrapLinePosition},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			planID, preparerIdx, wrapperIdx := chReadyToWrap(t, h, true)
			path := planPath(planID, "complete")
			wrapText := demandedBy(h, wrapperIdx, preparerIdx) + " wrapped the scene."

			stop := newStopAt(h, tc.query, true, true)
			stop.poison = true
			stop.pass.Store(tc.pass)
			stop.armed.Store(true)
			code, _ := postVia(t, h, stoppedRouter(h, stop), wrapperIdx, path, nil)
			require.Positive(t, stop.hits.Load(), "the move reached %s and was stopped there", tc.query)
			require.Equal(t, http.StatusInternalServerError, code)

			plan := mustGetPlan(t, h, planID)
			assert.Equal(t, model.PlanResolving, plan.Status, "the plan is not closed")
			assert.Nil(t, plan.Result, "and has no result")
			assert.Zero(t, systemPosts(t, h, "plan.resolved.make"), "nothing was announced")
			assert.Zero(t, countLine(logBodiesInOrder(t, h), wrapText), "the wrap line is not kept without the close")
			h.assertWaitees(
				"the stand-in still has the button",
				model.RowStatePlanResolving,
				h.tg.Players[wrapperIdx].ID,
			)
			code, _ = h.post(preparerIdx, path, nil)
			assert.Equal(t, http.StatusForbidden, code, "the preparer is still locked out")

			stop.armed.Store(false)
			code, body := postVia(t, h, stoppedRouter(h, stop), wrapperIdx, path, nil)
			require.Equalf(t, http.StatusOK, code, "the retry: %v", body)
			assert.Equal(t, model.PlanResolved, mustGetPlan(t, h, planID).Status)
			assert.Equal(t, 1, systemPosts(t, h, "plan.resolved.make"), "resolved once")
			lines := logBodiesInOrder(t, h)
			require.Equal(t, 1, countLine(lines, wrapText), "the stand-in's line, once: %v", lines)
			assert.Less(t, indexOfLine(lines, "Chronicle Histories succeeded."), indexOfLine(lines, wrapText),
				"the wrap line keeps its place, after the plan's resolved line")
		})
	}
}

// chWrapLinePosition is how many "create a system post" statements a Complete makes before the wrap
// line: the plan's own resolved line and its scene's end.
const chWrapLinePosition = 2

func countLine(lines []string, text string) int {
	n := 0
	for _, l := range lines {
		if l == text {
			n++
		}
	}
	return n
}

// A read that fails inside Complete is the move's failure, answered 500 and rolled back, and never "no roll":
// before, a failed read of the roll read as no outcome (a 409 "no roll outcome and no stored result", logged
// nowhere), and a failed stand-in read named no stand-in, so the plan could close without its wrap line. The
// player keeps the Complete they pressed, and the retry works. poison is what a real database error does to a
// transaction (every later statement fails until the rollback); without it the statement alone fails.
func TestCloseInOneTransaction_AFailedReadBeforeTheCloseIsNotNoRoll(t *testing.T) {
	for _, tc := range []struct {
		name, query string
		poison      bool
	}{
		{"the roll's read", "GetDiceRollByPlanID", false},
		{"the roll's read, the transaction aborted", "GetDiceRollByPlanID", true},
		{"the stand-in's read", "GetPlansTargeting", false},
		{"the stand-in's read, the transaction aborted", "GetPlansTargeting", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			planID, preparerIdx, wrapperIdx := chReadyToWrap(t, h, true)
			path := planPath(planID, "complete")
			wrapText := demandedBy(h, wrapperIdx, preparerIdx) + " wrapped the scene."

			stop := newStopAt(h, tc.query, true, false) // the move's transaction only, not the early checks
			stop.poison = tc.poison
			stop.armed.Store(true)
			code, body := postVia(t, h, stoppedRouter(h, stop), wrapperIdx, path, nil)
			require.Positive(t, stop.hits.Load(), "the move reached %s and was stopped there", tc.query)
			assert.Equalf(t, http.StatusInternalServerError, code, "a failed read is a 500, not a refusal: %v", body)

			assert.Equal(t, model.PlanResolving, mustGetPlan(t, h, planID).Status, "the plan is open")
			assert.Zero(t, systemPosts(t, h, "plan.resolved.make"))
			assert.Zero(t, countLine(logBodiesInOrder(t, h), wrapText))

			stop.armed.Store(false)
			code, body = postVia(t, h, stoppedRouter(h, stop), wrapperIdx, path, nil)
			require.Equalf(t, http.StatusOK, code, "the retry: %v", body)
			assert.Equal(t, 1, countLine(logBodiesInOrder(t, h), wrapText), "the stand-in's line, once")
		})
	}
}

// A plan whose handler does not opt in to closing itself (AutoCompleter) stays open after a locked move that
// leaves nothing owed: Complete is how it is finished. The opt-in is the one test Complete skips and a move's
// close never does, so a locked move on a Chronicle plan with every step spent must not close it.
func TestCloseInOneTransaction_AHandlerThatDoesNotOptInStaysOpenAfterALockedMove(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, _, _ := chReadyToWrap(t, h, false)
	require.Equal(t, model.PlanResolving, mustGetPlan(t, h, planID).Status)
	h2, ok := GetHandler(model.PlanChronicleHistories)
	require.True(t, ok)
	_, isAuto := h2.(AutoCompleter)
	require.False(t, isAuto, "the premise: Chronicle Histories does not close itself")

	deps := &PlanDeps{Store: h.store, Manager: h.manager}
	closed, err := updatePlanLockedClosing(t.Context(), deps, planID,
		func(*PlanDeps, *dbgen.Plan, *ResolutionData) error { return nil })

	require.NoError(t, err)
	assert.Nil(t, closed, "the move closed nothing")
	assert.Equal(t, model.PlanResolving, mustGetPlan(t, h, planID).Status, "and the plan waits for its Complete")
	assert.Zero(t, systemPosts(t, h, "plan.resolved.make"))
}

// Two Completes at once (a double tap, or the preparer's and their stand-in's own tabs): one closes the
// plan and says so once; the other is told what it always was.
func TestCloseInOneTransaction_TwoCompletesCloseOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, preparerIdx, wrapperIdx := chReadyToWrap(t, h, true)
	tap := srCall(h, wrapperIdx, planID, "complete", nil)

	res := raceHeld(t, h, planID, tap, tap)

	winner := requireOneWins(t, res)
	assert.Equal(t, "plan is not in resolving status", res[1-winner].body["error"], "the loser's words are unchanged")
	assert.Equal(t, model.PlanResolved, mustGetPlan(t, h, planID).Status)
	assert.Equal(t, 1, systemPosts(t, h, "plan.resolved.make"), "resolved once")
	assert.Equal(t, 1, countLine(logBodiesInOrder(t, h), demandedBy(h, wrapperIdx, preparerIdx)+" wrapped the scene."),
		"and wrapped once")
}

// A Complete and a sub-step that can finish the same plan, at once: the plan is closed once, by whichever
// the lock lets in first. Seek Answers' last truth closes the plan itself; a Complete that reaches it
// first is told the step is still owed, and one that reaches it after is told the plan is closed.
func TestCloseInOneTransaction_ACompleteAndTheLastSubStepCloseOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, preparerIdx, _ := saPrepareToRoll(t, h, "make", 1)
	h.makeChoice(plan.ID, "make", []string{"declare_truth"})

	res := raceHeld(t, h, plan.ID,
		srCall(h, preparerIdx, plan.ID, "declare-truth", map[string]any{"text": "The crown is bankrupt."}),
		srCall(h, preparerIdx, plan.ID, "complete", nil),
	)

	require.Equalf(t, http.StatusOK, res[0].code, "the last step lands: %v", res[0].body)
	require.Contains(t, []int{http.StatusOK, http.StatusConflict}, res[1].code, "%v", res[1].body)
	assert.Equal(t, model.PlanResolved, mustGetPlan(t, h, plan.ID).Status)
	assert.Equal(t, 1, systemPosts(t, h, "plan.resolved.make"), "the plan is announced once")
}

// A plan the old code stranded (everything done, still resolving) is closed by its Complete, as it was.
func TestCloseInOneTransaction_AStrandedPlanIsStillCompleted(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, preparerIdx, _ := chReadyToWrap(t, h, false)
	code, body := h.post(preparerIdx, planPath(planID, "complete"), nil)
	require.Equalf(t, http.StatusOK, code, "%v", body)
	_, err := h.pool.Exec(t.Context(),
		`UPDATE plans SET status = 'resolving', result = NULL, resolved_at = NULL WHERE id = $1`, planID)
	require.NoError(t, err)

	code, body = h.post(preparerIdx, planPath(planID, "complete"), nil)
	require.Equalf(t, http.StatusOK, code, "the Complete the player still sees: %v", body)
	assert.Equal(t, model.PlanResolved, mustGetPlan(t, h, planID).Status)
}

// What Complete decides, it decides on the row as the lock returns it: the plan's outcome is read
// after the lock is held, not before. A Complete that waited behind a request that changed what it
// needs (here the roll's outcome, which sits on a row of its own so the test can change it while the
// lock is held) is refused with the words it always had, and the plan stays open.
func TestCloseInOneTransaction_ACompleteRechecksTheOutcomeUnderTheLock(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, preparerIdx, _ := chReadyToWrap(t, h, false)
	release := holdPlanLock(t, h, planID)
	done := make(chan raceResult, 1)
	go func() {
		code, body := srCall(h, preparerIdx, planID, "complete", nil)()
		done <- raceResult{code, body}
	}()
	waitForBlockedWriters(t, h, 1)
	_, err := h.pool.Exec(t.Context(), `UPDATE dice_rolls SET outcome = NULL WHERE plan_id = $1`, planID)
	require.NoError(t, err)
	release()

	res := <-done
	require.Equalf(t, http.StatusConflict, res.code, "refused on the outcome as it now stands: %v", res.body)
	assert.Equal(t, "cannot complete plan: no roll outcome and no stored result", res.body["error"])
	assert.Equal(t, model.PlanResolving, mustGetPlan(t, h, planID).Status)
	assert.Zero(t, systemPosts(t, h, "plan.resolved.make"))
}

// ── Make Introductions ───────────────────────────────────────────────────────

func miMarPath(planID int64, route string) string { return planPath(planID, route) }

// A peer's last outcome and the plan's close are one move. Stopped at the close, nothing of the outcome
// is kept (no asset, no record) and the preparer's own button, the same outcome, works again. Before,
// the outcome committed and the close was a step after it, so the retry was refused "already resolved"
// and the plan sat finished and resolving.
func TestCloseInOneTransaction_AMarOutcomeAndTheCloseAreOneMove(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, preparerIdx, drafts := miToMar(t, h, 1)
	req := map[string]any{
		"draft_id":     drafts[0].ID,
		"outcome":      "broken_journey",
		"text":         "who arrived",
		"journey_text": "the road",
	}
	path := miMarPath(planID, "introductions-mar")
	assetsBefore := h.count(`SELECT count(*) FROM assets WHERE game_id = $1`, h.tg.Game.ID)

	stop := newStopAt(h, "SetPlanResultIfResolving", true, true)
	stop.armed.Store(true)
	code, _ := postVia(t, h, stoppedRouter(h, stop), preparerIdx, path, req)
	require.Equal(t, int32(1), stop.hits.Load(), "the move reached the close")
	require.Equal(t, http.StatusInternalServerError, code)

	assert.Equal(t, model.PlanResolving, mustGetPlan(t, h, planID).Status)
	mi := loadResolutionData(mustGetPlan(t, h, planID).ResolutionData).MakeIntroductions
	assert.Empty(t, mi.MarOutcomes, "the outcome is not half kept")
	assert.Equal(t, assetsBefore, h.count(`SELECT count(*) FROM assets WHERE game_id = $1`, h.tg.Game.ID),
		"no peer arrived")

	stop.armed.Store(false)
	code, body := postVia(t, h, stoppedRouter(h, stop), preparerIdx, path, req)
	require.Equalf(t, http.StatusOK, code, "the retry: %v", body)
	h.requireResolved(planID, "mar")
	assert.Equal(t, 1, systemPosts(t, h, "plan.resolved.mar"))
}

// miToMarOwingAMarginalia is a one-peer mar whose peer goes to another player's retinue: the plan owes that
// player's marginalia. It returns the plan, the preparer, the author and the draft.
func miToMarOwingAMarginalia(
	t *testing.T,
	h *planLifecycle,
	peers int,
) (planID int64, prep, author int, drafts []game.DraftPeer) {
	t.Helper()
	planID, prep, drafts = miToMar(t, h, peers)
	author = (prep + 1) % len(h.tg.Players)
	for i := range drafts {
		code, body := h.post(prep, miMarPath(planID, "introductions-mar"), map[string]any{
			"draft_id": drafts[i].ID, "outcome": []string{"other_retinue", "broken_arrival"}[i%2],
			"target_player_id": h.tg.Players[author].ID,
		})
		require.Equalf(t, http.StatusOK, code, "outcome %d: %v", i, body)
	}
	require.Equal(t, model.PlanResolving, mustGetPlan(t, h, planID).Status, "the author's marginalia is still owed")
	return planID, prep, author, drafts
}

// The author's marginalia that ends the plan and the close are one move: stopped at the close, the peer
// has not arrived and the author's own button, writing it, is still there.
func TestCloseInOneTransaction_AMarginaliaAndTheCloseAreOneMove(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, _, author, drafts := miToMarOwingAMarginalia(t, h, 1)
	req := map[string]any{"draft_id": drafts[0].ID, "text": "a note on the newcomer"}
	path := miMarPath(planID, "introductions-marginalia")
	assetsBefore := h.count(`SELECT count(*) FROM assets WHERE game_id = $1`, h.tg.Game.ID)

	stop := newStopAt(h, "SetPlanResultIfResolving", true, true)
	stop.armed.Store(true)
	code, _ := postVia(t, h, stoppedRouter(h, stop), author, path, req)
	require.Equal(t, int32(1), stop.hits.Load(), "the move reached the close")
	require.Equal(t, http.StatusInternalServerError, code)

	assert.Equal(t, model.PlanResolving, mustGetPlan(t, h, planID).Status)
	mi := loadResolutionData(mustGetPlan(t, h, planID).ResolutionData).MakeIntroductions
	require.Len(t, mi.MarOutcomes, 1)
	assert.False(t, mi.MarOutcomes[0].Done, "the marginalia is not marked written")
	assert.Equal(t, assetsBefore, h.count(`SELECT count(*) FROM assets WHERE game_id = $1`, h.tg.Game.ID),
		"the newcomer did not arrive")
	assert.Zero(t, logLines(t, h, "joined"), "and no line says they did")

	stop.armed.Store(false)
	code, body := postVia(t, h, stoppedRouter(h, stop), author, path, req)
	require.Equalf(t, http.StatusOK, code, "the retry: %v", body)
	h.requireResolved(planID, "mar")
	assert.Equal(t, 1, systemPosts(t, h, "plan.resolved.mar"))
	lines := logBodiesInOrder(t, h)
	assert.Less(t, indexOfLine(lines, "joined"), indexOfLine(lines, "Make Introductions marred."),
		"the arrival's line is still before the plan's resolved line: %v", lines)
}

// Two authors' marginalia (one author, two peers: a double tap on two forms), each of which could be the
// last: both land, and the plan is closed and announced once.
func TestCloseInOneTransaction_TwoMarginaliaAtOnceCloseOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, _, author, drafts := miToMarOwingAMarginalia(t, h, 2)

	res := raceHeld(
		t,
		h,
		planID,
		srCall(
			h,
			author,
			planID,
			"introductions-marginalia",
			map[string]any{"draft_id": drafts[0].ID, "text": "first"},
		),
		srCall(
			h,
			author,
			planID,
			"introductions-marginalia",
			map[string]any{"draft_id": drafts[1].ID, "text": "second"},
		),
	)

	for _, r := range res {
		require.Equalf(t, http.StatusOK, r.code, "both land: %v", r.body)
	}
	h.requireResolved(planID, "mar")
	assert.Equal(t, 1, systemPosts(t, h, "plan.resolved.mar"), "one close, one line")
}

// A plan stranded by the old code (every peer settled and written, still resolving) is still closed by
// a Complete, as a request: Make Introductions' panel has no Complete button, so this is the only way it
// closes, and nothing on the page sends it (the tracker item says so; no repair was built).
func TestCloseInOneTransaction_AStrandedMakeIntroductionsIsStillCompleted(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, prep, author, drafts := miToMarOwingAMarginalia(t, h, 1)
	code, body := h.post(author, miMarPath(planID, "introductions-marginalia"),
		map[string]any{"draft_id": drafts[0].ID, "text": "a note"})
	require.Equalf(t, http.StatusOK, code, "%v", body)
	_, err := h.pool.Exec(t.Context(),
		`UPDATE plans SET status = 'resolving', result = NULL, resolved_at = NULL WHERE id = $1`, planID)
	require.NoError(t, err)

	code, body = h.post(prep, planPath(planID, "complete"), nil)
	require.Equalf(t, http.StatusOK, code, "%v", body)
	h.requireResolved(planID, "mar")
}

// ── Spread Rumors' lapse ─────────────────────────────────────────────────────

// srLapsingStranded is the state a game could be in when this deployed: the plan's options chosen (so it
// owes nothing), and a take request still open, holding the row on the victim.
func srLapsingStranded(t *testing.T, h *planLifecycle) (planID int64, victim int) {
	t.Helper()
	plan, _, victim, _ := srTakeRequest(t, h)
	rd := h.resolutionData(plan.ID)
	rd.MakeMarChoices = []Choice{{Option: "take_asset"}}
	require.NoError(t, saveResolutionData(t.Context(), h.q, plan.ID, rd))
	return plan.ID, victim
}

// The victim's Agree lapses the request, and the lapse itself closes a plan that owes nothing, in the same
// transaction. Stopped at the close, the request is still open and the victim's Agree still works; before,
// the lapse committed and the close was a step after it, so the victim's retry found no request.
func TestCloseInOneTransaction_ALapseAndTheCloseAreOneMove(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, victim := srLapsingStranded(t, h)
	path := srPath(planID, "respond-take-consent")
	agree := map[string]any{"agree": true}

	stop := newStopAt(h, "SetPlanResultIfResolving", true, true)
	stop.armed.Store(true)
	code, _ := postVia(t, h, stoppedRouter(h, stop), victim, path, agree)
	require.Equal(t, int32(1), stop.hits.Load(), "the lapse reached the close")
	require.Equal(t, http.StatusInternalServerError, code)

	assert.Equal(t, model.PlanResolving, mustGetPlan(t, h, planID).Status)
	assert.NotNil(t, h.resolutionData(planID).SpreadRumors.PendingTakeConsent, "the request is still open")
	h.assertWaitees("the victim still has the answer", model.RowStateAwaitTakeConsent, h.tg.Players[victim].ID)

	stop.armed.Store(false)
	code, body := postVia(t, h, stoppedRouter(h, stop), victim, path, agree)
	assert.Equalf(t, http.StatusConflict, code, "the lapse is answered as it always was: %v", body)
	assert.Contains(t, body["error"], "already chosen")
	assert.Nil(t, h.resolutionData(planID).SpreadRumors.PendingTakeConsent, "the request is gone")
	assert.Equal(t, model.PlanResolved, mustGetPlan(t, h, planID).Status, "and the plan closed with it")
	assert.Equal(t, 1, systemPosts(t, h, "plan.resolved.make"), "once")
}

// The wrap line is part of the Complete, so it reads before whatever the row state starts next. Only an
// Explosive Finale's row 13 starts a plan straight off the close of the one before (every other row owes
// a follow scene first), so that is where the order can be seen: the next plan's opening lines come after
// "wrapped the scene.", where they used to come before it (the line was posted after the row state had
// already started the next plan).
func TestCloseInOneTransaction_TheWrapLineReadsBeforeTheNextPlansOpening(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := t.Context()
	h.jumpToRow(publicRecordRowCount)
	setEndingMode(t, h, EndingModeExplosiveFinale)
	wrapperIdx, preparerIdx := 1, 0
	chronicle := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[preparerIdx],
		model.PlanChronicleHistories, model.CategoryKnowledge, publicRecordRowCount)
	require.NoError(t, h.q.SetPlanFinaleBonus(ctx, chronicle.ID))
	next := queueRow13Plan(t, h, 2, 5)
	saPinKnowledgeRank(t, h, chronicle.PreparerID, 3)
	h.seedMadeDemand(wrapperIdx, chronicle.ID, game.DemandOptionWinners{
		game.DemandOptionPerformSteps: h.tg.Players[wrapperIdx].ID,
	})
	broadcastRowState(ctx, h.q, h.manager, h.tg.Game.ID) // row 13 opens: the Chronicle starts
	require.Equal(t, model.PlanResolving, mustGetPlan(t, h, chronicle.ID).Status)

	roll := chCastRoll(t, h, chronicle.ID)
	require.NotNil(t, roll)
	h.forceRoll(roll.ID, "make", roll.Difficulty+2)
	for i := range 5 {
		code, body := h.post(wrapperIdx, planPath(chronicle.ID, "make-step"), map[string]any{"option": "echo_present"})
		require.Equalf(t, http.StatusOK, code, "make-step %d: %v", i+1, body)
	}
	require.Equal(t, model.PlanPending, mustGetPlan(t, h, next).Status, "the next plan has not started")

	code, body := h.post(wrapperIdx, planPath(chronicle.ID, "complete"), nil)
	require.Equalf(t, http.StatusOK, code, "%v", body)

	require.Equal(t, model.PlanResolving, mustGetPlan(t, h, next).Status, "the Complete started the next plan")
	lines := logBodiesInOrder(t, h)
	wrap := indexOfLine(lines, demandedBy(h, wrapperIdx, preparerIdx)+" wrapped the scene.")
	opening := indexOfLine(lines, "Spread Propaganda is resolving.")
	require.GreaterOrEqual(t, wrap, 0, "%v", lines)
	require.GreaterOrEqual(t, opening, 0, "%v", lines)
	assert.Less(t, wrap, opening, "the wrap line comes first: %v", lines)
}
