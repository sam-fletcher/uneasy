//go:build integration

package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

// The demand's own narration, before its roll (RULINGS, Make Demands, 2026-12-03). "Narration",
// not "pre-roll": in Make Demands' code the latter means the leverage and keep-or-change windows on
// the TARGET plan's roll.

const demandNarrationText = "The ledgers were always mine; I am taking the inquiry back."

func demandNarratePath(planID int64) string { return "/api/plans/" + itoa(planID) + "/demand-narrate" }

// narrationPosts counts the demander's scene posts that carry text.
func narrationPosts(t *testing.T, h *planLifecycle, text string) int {
	t.Helper()
	posts, err := h.q.ListGamePosts(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	n := 0
	for _, p := range posts {
		if strings.Contains(p.Body, text) {
			n++
		}
	}
	return n
}

// demandParkedAtNarration prepares a demand against someone else's plan, brings the table to its
// row and starts it. The demand parks with no roll, waiting on its narration.
func demandParkedAtNarration(
	t *testing.T,
	h *planLifecycle,
) (target, demand dbgen.Plan, demanderIdx, targetPrepIdx, thirdIdx int) {
	t.Helper()
	target, demand, demanderIdx, targetPrepIdx, thirdIdx = mdPrepared(t, h)
	h.jumpToRow(*demand.RowNumber)
	require.Nil(t, h.resolve(demand.ID), "the demand opens its narration, not its roll")
	return target, demand, demanderIdx, targetPrepIdx, thirdIdx
}

func TestMakeDemandsNarration_ParksWithNoRollAndWaitsOnTheDemanderAlone(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	_, demand, demanderIdx, _, _ := demandParkedAtNarration(t, h)

	_, err := h.q.GetDiceRollByPlanID(context.Background(), &demand.ID)
	require.Error(t, err, "no roll exists until the narration is posted")
	h.assertWaitees("the narration", model.RowStatePlanResolving, h.tg.Players[demanderIdx].ID)
	rd := loadResolutionData(mustPlan(t, h, demand.ID).ResolutionData)
	assert.False(t, rd.MakeDemands != nil && rd.MakeDemands.NarrationDone)
}

func TestMakeDemandsNarration_OnlyTheDemanderMayPostIt(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	_, demand, demanderIdx, targetPrepIdx, thirdIdx := demandParkedAtNarration(t, h)

	for _, who := range []int{targetPrepIdx, thirdIdx} {
		code, body := h.post(who, demandNarratePath(demand.ID), map[string]any{"narration": demandNarrationText})
		assert.Equalf(t, http.StatusForbidden, code, "player %d: %v", who, body)
	}
	code, _ := h.post(demanderIdx, demandNarratePath(demand.ID), map[string]any{"narration": "   "})
	assert.Equal(t, http.StatusBadRequest, code, "the words are the step")
	assert.Zero(t, narrationPosts(t, h, demandNarrationText))
}

func TestMakeDemandsNarration_PostsForTheTableThenOpensTheRoll(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	_, demand, demanderIdx, _, _ := demandParkedAtNarration(t, h)

	code, body := h.post(demanderIdx, demandNarratePath(demand.ID), map[string]any{"narration": demandNarrationText})
	require.Equalf(t, http.StatusOK, code, "narrate: %v", body)
	require.NotNil(t, body["roll"], "the roll opens with the narration")

	assert.Equal(t, 1, narrationPosts(t, h, demandNarrationText), "the narration is on the record, once")

	// It is the demander's own scene post in the plan's thread (like every other plan's
	// narration), not a system log line: the words are stored exactly as typed, with no
	// curly marks or fences (log_quotes.go wraps a player's words in a LOG body only).
	posts, err := h.q.ListGamePosts(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	var posted *dbgen.ScenePost
	for i := range posts {
		if strings.Contains(posts[i].Body, "taking the inquiry back") {
			posted = &posts[i]
		}
	}
	require.NotNil(t, posted)
	assert.Equal(t, demandNarrationText, posted.Body)
	require.NotNil(t, posted.AuthorID)
	assert.Equal(t, h.tg.Players[demanderIdx].ID, *posted.AuthorID)
	assert.NotNil(t, posted.PlanID)
	roll, err := h.q.GetDiceRollByPlanID(context.Background(), &demand.ID)
	require.NoError(t, err)
	assert.Equal(t, h.tg.Players[demanderIdx].ID, roll.ActorID)
	assert.True(t, loadResolutionData(mustPlan(t, h, demand.ID).ResolutionData).MakeDemands.NarrationDone)
	assert.Equal(t, model.RowStateAwaitDiceRoll, h.rowState().Kind, "the table is on the roll now")

	// A second narration is refused, and posts nothing.
	code, _ = h.post(demanderIdx, demandNarratePath(demand.ID), map[string]any{"narration": "Again, again."})
	assert.Equal(t, http.StatusConflict, code)
	assert.Zero(t, narrationPosts(t, h, "Again, again."))
}

// A double tap sends two requests at once. Both pass the "still open" read before either has
// written; the plan lock makes the second find it closed, so the words are posted once and the
// plan has one roll.
func TestMakeDemandsNarration_ConcurrentTapsPostOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	_, demand, demanderIdx, _, _ := demandParkedAtNarration(t, h)

	const taps = 6
	codes := make([]int, taps)
	var wg sync.WaitGroup
	for i := range taps {
		wg.Go(func() {
			buf, _ := json.Marshal(map[string]any{"narration": demandNarrationText})
			req := httptest.NewRequest(http.MethodPost, demandNarratePath(demand.ID), bytes.NewReader(buf))
			req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[demanderIdx]})
			req.Header.Set("Content-Type", "application/json")
			rec := httptest.NewRecorder()
			h.router.ServeHTTP(rec, req)
			codes[i] = rec.Code
		})
	}
	wg.Wait()

	ok, conflict := 0, 0
	for _, c := range codes {
		switch c {
		case http.StatusOK:
			ok++
		case http.StatusConflict:
			conflict++
		}
	}
	assert.Equalf(t, 1, ok, "exactly one tap narrates: %v", codes)
	assert.Equalf(t, taps-1, conflict, "the rest are refused as already done: %v", codes)
	assert.Equal(t, 1, narrationPosts(t, h, demandNarrationText))
}

// Before the narration the demand has nothing to choose, draft or complete, and nothing a stale tab
// could send gets past it: each is refused with a 4xx (never a 500, which a tab would show as a
// failure with no way on) and changes nothing.
func TestMakeDemandsNarration_NothingAfterItWorksBeforeIt(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	_, demand, demanderIdx, targetPrepIdx, _ := demandParkedAtNarration(t, h)
	before := mustPlan(t, h, demand.ID)

	attempts := []struct {
		who  int
		path string
		body any
	}{
		{demanderIdx, "make-choice", map[string]any{"result": "make", "choices": []string{}}},
		{demanderIdx, "draft-choice", map[string]any{"option": "keep_assets"}},
		{targetPrepIdx, "draft-choice", map[string]any{"option": "keep_assets"}},
		{targetPrepIdx, "counter-demand", map[string]any{"defer": true}},
		{demanderIdx, "complete", nil},
	}
	for _, a := range attempts {
		code, body := h.post(a.who, "/api/plans/"+itoa(demand.ID)+"/"+a.path, a.body)
		assert.GreaterOrEqualf(t, code, 400, "%s before the narration: %v", a.path, body)
		assert.Lessf(t, code, 500, "%s before the narration is a refusal, not a failure: %v", a.path, body)
	}
	after := mustPlan(t, h, demand.ID)
	assert.Equal(t, before.Status, after.Status)
	assert.Equal(t, before.ResolutionData, after.ResolutionData)
	h.assertWaitees("still the narration", model.RowStatePlanResolving, h.tg.Players[demanderIdx].ID)
}

// A demand parked mid-resolution on the code before this step existed has no flag and is past the
// point: its roll exists, or its roll resolved and recorded an outcome, or it is mid-draft. None
// of them is pulled back into a narration, whatever the flag says.
func TestMakeDemandsNarration_ADemandAlreadyPastItIsNeverPulledBack(t *testing.T) {
	ctx := context.Background()
	cases := []struct {
		name  string
		state func(t *testing.T, h *planLifecycle, demand dbgen.Plan)
	}{
		{"its roll is open", func(t *testing.T, h *planLifecycle, demand dbgen.Plan) {
			_, err := createPlanRoll(ctx, h.q, h.manager, &h.tg.Game, &demand, 3, demand.PreparerID)
			require.NoError(t, err)
		}},
		{"its roll resolved and recorded an outcome", func(t *testing.T, h *planLifecycle, demand dbgen.Plan) {
			roll, err := createPlanRoll(ctx, h.q, h.manager, &h.tg.Game, &demand, 3, demand.PreparerID)
			require.NoError(t, err)
			h.forceRoll(roll.ID, makeOutcome, 3)
		}},
		{"mid-draft with no roll on the table", func(t *testing.T, h *planLifecycle, demand dbgen.Plan) {
			rd := loadResolutionData(demand.ResolutionData)
			rd.EnsureMakeDemands().DraftChoices = []game.DraftChoice{
				{Option: game.DemandOptionKeepAssets, PlayerID: demand.PreparerID},
			}
			require.NoError(t, saveResolutionData(ctx, h.q, demand.ID, rd))
		}},
		{"a counter-demand placed", func(t *testing.T, h *planLifecycle, demand dbgen.Plan) {
			rd := loadResolutionData(demand.ResolutionData)
			rd.EnsureMakeDemands().CounterDemandPlaced = true
			require.NoError(t, saveResolutionData(ctx, h.q, demand.ID, rd))
		}},
		{"an outcome recorded and no roll row", func(t *testing.T, h *planLifecycle, demand dbgen.Plan) {
			rd := loadResolutionData(demand.ResolutionData)
			rd.EnsureMakeDemands().Outcome = makeOutcome
			require.NoError(t, saveResolutionData(ctx, h.q, demand.ID, rd))
		}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			_, demand, demanderIdx, _, _ := demandParkedAtNarration(t, h)
			c.state(t, h, demand)
			demand = mustPlan(t, h, demand.ID)

			rd := loadResolutionData(demand.ResolutionData)
			assert.False(t, mdNarrationOpen(ctx, h.q, &demand, &rd), "past the narration")
			code, body := h.post(
				demanderIdx,
				demandNarratePath(demand.ID),
				map[string]any{"narration": demandNarrationText},
			)
			assert.Equalf(t, http.StatusConflict, code, "a narration now is refused: %v", body)
			assert.Zero(t, narrationPosts(t, h, demandNarrationText))
			if rs, owed := (mdHandler{}).ResolvingWaitees(ctx, h.q, &demand); owed {
				assert.NotEqual(t, model.RowStatePlanResolving, rs.Kind,
					"the narration is not named as the wait: %v", rs)
			}
		})
	}
}

// A demand paused for a re-aim has not rolled and does not narrate yet: it waits on the re-aim, and
// once the demander has re-aimed it, it carries on from the top, into its narration.
func TestMakeDemandsNarration_AReAimedDemandNarratesNext(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	target, demand, demanderIdx, _, thirdIdx := mdPrepared(t, h)
	other := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[thirdIdx],
		model.PlanSeekAnswers, model.CategoryEsteem, *demand.RowNumber)
	require.NoError(t, h.q.SetPlanStatus(ctx, dbgen.SetPlanStatusParams{ID: target.ID, Status: model.PlanCancelled}))
	h.jumpToRow(*demand.RowNumber)
	require.Nil(t, h.resolve(demand.ID))

	h.assertWaitees("paused for the re-aim", model.RowStateAwaitPlanReAim, h.tg.Players[demanderIdx].ID)
	code, _ := h.post(demanderIdx, demandNarratePath(demand.ID), map[string]any{"narration": demandNarrationText})
	assert.Equal(t, http.StatusConflict, code, "no narration while the re-aim is owed")

	code, body := h.post(demanderIdx, reaimPath(demand.ID), map[string]any{"target_plan_id": other.ID})
	require.Equalf(t, http.StatusOK, code, "re-aim: %v", body)
	assert.Nil(t, body["roll"], "the re-aimed demand narrates before it rolls")
	h.assertWaitees("the narration, after the re-aim", model.RowStatePlanResolving, h.tg.Players[demanderIdx].ID)

	code, body = h.post(demanderIdx, demandNarratePath(demand.ID), map[string]any{"narration": demandNarrationText})
	require.Equalf(t, http.StatusOK, code, "narrate: %v", body)
	require.NotNil(t, body["roll"])
}

// The target was checked when the demand started, but the roll and its difficulty are built when the
// demand is narrated, possibly much later. A target lost while the demand waits sends the demand to the
// re-aim path under the narration's own lock: nothing is posted, no roll opens, and the demander is
// asked for a new target.
func TestMakeDemandsNarration_ATargetLostWhileWaitingSendsItToReAim(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	target, demand, demanderIdx, _, thirdIdx := demandParkedAtNarration(t, h)
	other := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[thirdIdx],
		model.PlanSeekAnswers, model.CategoryEsteem, *demand.RowNumber)
	h.assertWaitees("the narration", model.RowStatePlanResolving, h.tg.Players[demanderIdx].ID)

	// The target is lost while the demand waits (cancelled: see the re-aim tests for why not resolved).
	require.NoError(t, h.q.SetPlanStatus(ctx, dbgen.SetPlanStatusParams{ID: target.ID, Status: model.PlanCancelled}))

	code, body := h.post(demanderIdx, demandNarratePath(demand.ID), map[string]any{"narration": demandNarrationText})
	assert.Equalf(t, http.StatusConflict, code, "no narration against a lost target: %v", body)
	assert.Zero(t, narrationPosts(t, h, demandNarrationText), "nothing is posted")
	_, err := h.q.GetDiceRollByPlanID(ctx, &demand.ID)
	require.Error(t, err, "and no roll opens")
	owed, reason := h.reaimOwed(demand.ID)
	require.True(t, owed, "the demand is paused for a re-aim")
	assert.Contains(t, reason, "no longer waiting to resolve")
	h.assertWaitees("re-aim owed", model.RowStateAwaitPlanReAim, h.tg.Players[demanderIdx].ID)
	assert.False(t, mdNarrationDone(h, demand.ID), "the step is still open")

	// Re-aimed, the demand narrates against the new target, as at kickoff.
	code, body = h.post(demanderIdx, reaimPath(demand.ID), map[string]any{"target_plan_id": other.ID})
	require.Equalf(t, http.StatusOK, code, "re-aim: %v", body)
	code, body = h.post(demanderIdx, demandNarratePath(demand.ID), map[string]any{"narration": demandNarrationText})
	require.Equalf(t, http.StatusOK, code, "narrate: %v", body)
	require.NotNil(t, body["roll"])
	assert.Equal(t, 1, narrationPosts(t, h, demandNarrationText))
}

// Nothing left to aim at: the demand closes with no effect, says why, and still posts no narration
// and opens no roll.
func TestMakeDemandsNarration_ATargetLostWithNothingElseClosesTheDemand(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	target, demand, demanderIdx, _, _ := demandParkedAtNarration(t, h)
	require.NoError(t, h.q.SetPlanStatus(ctx, dbgen.SetPlanStatusParams{ID: target.ID, Status: model.PlanCancelled}))

	code, body := h.post(demanderIdx, demandNarratePath(demand.ID), map[string]any{"narration": demandNarrationText})
	assert.Equalf(t, http.StatusConflict, code, "%v", body)
	assert.Zero(t, narrationPosts(t, h, demandNarrationText))
	_, err := h.q.GetDiceRollByPlanID(ctx, &demand.ID)
	require.Error(t, err)
	assert.Equal(t, model.PlanResolved, mustPlan(t, h, demand.ID).Status)
	assert.True(t, anyContains(h.logBodies("plan.make_demands"), "has nothing left to act on"))
}

func mdNarrationDone(h *planLifecycle, planID int64) bool {
	md := loadResolutionData(mustPlan(h.t, h, planID).ResolutionData).MakeDemands
	return md != nil && md.NarrationDone
}

// After the narration the roll and the draft run as before: the demander rolls, and a made demand
// opens the four-pick draft with its first picker named.
func TestMakeDemandsNarration_ThenTheRollAndTheDraftRunAsBefore(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	_, demand, _, _, _ := demandParkedAtNarration(t, h)

	roll := h.castPreRoll(demand.ID)
	require.NotNil(t, roll)
	h.forceRoll(roll.ID, makeOutcome, 3)
	rs := h.rowState()
	assert.Equal(t, model.RowStateAwaitDemandDraftPick, rs.Kind)
	assert.Len(t, rs.ActingPlayerIDs, 1, "one picker at a time")
}
