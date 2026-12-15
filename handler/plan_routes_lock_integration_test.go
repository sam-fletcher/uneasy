//go:build integration

package handler

// One player's own requests on a plan used to overlap: each read resolution_data
// with no lock, changed its own field and saved the whole blob, so the later save
// dropped the other's step (and a double tap spent twice). These tests park every
// request at the plan row (holdPlanLock) and release them together, so they
// overlap whatever the scheduler does, and then read what the table is left with.

import (
	"context"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// raceHeld sends calls one at a time while a test-held lock parks each at the
// plan row, waits until every one is parked, releases the lock, and returns
// their results in call order.
func raceHeld(t *testing.T, h *planLifecycle, planID int64, calls ...func() (int, map[string]any)) []raceResult {
	t.Helper()
	release := holdPlanLock(t, h, planID)
	order := make([]chan raceResult, len(calls))
	for i, call := range calls {
		order[i] = make(chan raceResult, 1)
		go func() {
			code, body := call()
			order[i] <- raceResult{code, body}
		}()
		waitForBlockedWriters(t, h, i+1) // this one is parked before the next is sent
	}
	release()
	out := make([]raceResult, len(calls))
	for i := range calls {
		out[i] = <-order[i]
	}
	return out
}

func srCall(h *planLifecycle, playerIdx int, planID int64, route string, body any) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		return postConcurrently(h, playerIdx, "/api/plans/"+itoa(planID)+"/"+route, body)
	}
}

// srMarWithBothSteps is a Spread Rumors mar whose actor picked "break the preparer's
// main character" and "hide yourself as the source", with two marginalia on that
// character and a peer of the actor's to shelter the secret.
func srMarWithBothSteps(
	t *testing.T,
	h *planLifecycle,
) (planID int64, actorIdx int, marginalia []int64, shelter int64) {
	t.Helper()
	ctx := context.Background()
	plan, prepIdx, actorIdx, _, _ := srMar(t, h)
	mc := h.mainCharacterID(prepIdx)
	for i, text := range []string{"a spotless name", "a loyal house"} {
		m, err := h.q.CreateMarginalia(
			ctx,
			dbgen.CreateMarginaliaParams{AssetID: mc, Position: int16(i + 1), Text: text},
		)
		require.NoError(t, err)
		marginalia = append(marginalia, m.ID)
	}
	h.post(actorIdx, srPath(plan.ID, "sr-counter-rumor"),
		map[string]any{"text": "Her accuser keeps a second set of books."})
	h.makeChoiceAs(actorIdx, plan.ID, marOutcome, []string{"break_target", "hide_source"})
	return plan.ID, actorIdx, marginalia, h.seedPeer(actorIdx, "Cassius")
}

// The reported case (spread_rumors.spec.ts "mar: break and hide land…"): the actor
// taps Tear and Hide at once. Both steps must be on the record, or the plan never
// reads as finished.
func TestRoutesLock_SpreadRumors_BreakAndHideTogether_BothLand(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, actorIdx, margs, shelter := srMarWithBothSteps(t, h)

	res := raceHeld(t, h, planID,
		srCall(h, actorIdx, planID, "break-target", map[string]any{"marginalia_id": margs[0]}),
		srCall(h, actorIdx, planID, "hide-source", map[string]any{"secret_asset_id": shelter}),
	)

	require.Equalf(t, http.StatusOK, res[0].code, "break-target: %v", res[0].body)
	require.Equalf(t, http.StatusOK, res[1].code, "hide-source: %v", res[1].body)
	sr := h.resolutionData(planID).SpreadRumors
	require.NotNil(t, sr)
	assert.Equal(t, 1, sr.BreakTargetDone, "the break is on the record")
	assert.Equal(t, 1, sr.HideSourceDone, "the hide is on the record")
	plan := planOf(t, h, planID)
	rd := loadResolutionData(plan.ResolutionData)
	assert.NoError(t, (srHandler{}).CanComplete(plan, &rd), "nothing is owed, so the plan can finish")
}

// A double tap on Tear: one break lands, the other is refused and tears nothing.
func TestRoutesLock_SpreadRumors_BreakTwiceAtOnce_TearsOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, actorIdx, margs, _ := srMarWithBothSteps(t, h)

	res := raceHeld(t, h, planID,
		srCall(h, actorIdx, planID, "break-target", map[string]any{"marginalia_id": margs[0]}),
		srCall(h, actorIdx, planID, "break-target", map[string]any{"marginalia_id": margs[1]}),
	)

	succeeded, refused := countCodes(res[0].code, res[1].code)
	assert.Equalf(t, 1, succeeded, "one break lands: %v", res)
	assert.Equalf(t, 1, refused, "the other is refused: %v", res)
	torn := h.count(`SELECT count(*) FROM marginalia WHERE id = ANY($1) AND is_torn`, margs)
	assert.Equal(t, 1, torn, "one marginalia torn")
}

// saMakeWithPicks is a Seek Answers make whose preparer picked `picks`, with two
// resources of another player's (two marginalia each) to break or learn from.
func saMakeWithPicks(
	t *testing.T,
	h *planLifecycle,
	picks ...string,
) (planID int64, prepIdx int, res []int64, margs [][]int64) {
	t.Helper()
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 3)
	otherIdx := (prepIdx + 1) % len(h.tg.Players)
	for _, name := range []string{"tome A", "tome B"} {
		id, ms := saSeedResource(t, h, otherIdx, name, 2)
		res = append(res, id)
		margs = append(margs, ms)
	}
	h.makeChoice(plan.ID, "make", picks)
	return plan.ID, prepIdx, res, margs
}

// Break a resource and learn a secret at once: both picks must be on the record.
func TestRoutesLock_SeekAnswers_BreakAndRevealTogether_BothLand(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, prepIdx, res, margs := saMakeWithPicks(t, h, "break_resource", "reveal_secret")

	out := raceHeld(t, h, planID,
		srCall(h, prepIdx, planID, "break-resource", map[string]any{"asset_id": res[0], "marginalia_id": margs[0][0]}),
		srCall(h, prepIdx, planID, "reveal-secret", map[string]any{"asset_id": res[1]}),
	)

	require.Equalf(t, http.StatusOK, out[0].code, "break-resource: %v", out[0].body)
	require.Equalf(t, http.StatusOK, out[1].code, "reveal-secret: %v", out[1].body)
	sa := h.resolutionData(planID).SeekAnswers
	require.NotNil(t, sa)
	assert.Equal(t, int16(1), sa.BreakResourceDone, "the break is on the record")
	assert.Equal(t, int16(1), sa.RevealSecretDone, "the reveal is on the record")
}

// A double tap on Tear with one break picked: one lands, the other is refused.
func TestRoutesLock_SeekAnswers_BreakTwiceAtOnce_BreaksOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, prepIdx, res, margs := saMakeWithPicks(t, h, "break_resource")

	out := raceHeld(t, h, planID,
		srCall(h, prepIdx, planID, "break-resource", map[string]any{"asset_id": res[0], "marginalia_id": margs[0][0]}),
		srCall(h, prepIdx, planID, "break-resource", map[string]any{"asset_id": res[1], "marginalia_id": margs[1][0]}),
	)

	succeeded, refused := countCodes(out[0].code, out[1].code)
	assert.Equalf(t, 1, succeeded, "one break lands: %v", out)
	assert.Equalf(t, 1, refused, "the other is refused: %v", out)
	torn := h.count(`SELECT count(*) FROM marginalia WHERE id = ANY($1) AND is_torn`, append(margs[0], margs[1]...))
	assert.Equal(t, 1, torn, "one marginalia torn")
}

// A double tap on Reveal with one reveal picked: one lands and shows one asset.
func TestRoutesLock_SeekAnswers_RevealTwiceAtOnce_RevealsOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, prepIdx, res, _ := saMakeWithPicks(t, h, "reveal_secret")

	out := raceHeld(t, h, planID,
		srCall(h, prepIdx, planID, "reveal-secret", map[string]any{"asset_id": res[0]}),
		srCall(h, prepIdx, planID, "reveal-secret", map[string]any{"asset_id": res[1]}),
	)

	succeeded, refused := countCodes(out[0].code, out[1].code)
	assert.Equalf(t, 1, succeeded, "one reveal lands: %v", out)
	assert.Equalf(t, 1, refused, "the other is refused: %v", out)
	sa := h.resolutionData(planID).SeekAnswers
	require.NotNil(t, sa)
	assert.Len(t, sa.RevealedAssetIDs, 1, "one asset revealed")
}

// srMarWithSkippableBreak is a Spread Rumors mar whose actor picked two breaks and a
// hide on a main character with one marginalia. The first break destroys it, so the
// second break has no target: Skip (sr-forfeit-step) and Hide are then both on screen.
func srMarWithSkippableBreak(t *testing.T, h *planLifecycle) (planID int64, actorIdx int, shelter int64) {
	t.Helper()
	ctx := context.Background()
	plan, prepIdx, actorIdx, _, _ := srMar(t, h)
	m, err := h.q.CreateMarginalia(ctx, dbgen.CreateMarginaliaParams{
		AssetID: h.mainCharacterID(prepIdx), Position: 1, Text: "a spotless name",
	})
	require.NoError(t, err)
	h.post(actorIdx, srPath(plan.ID, "sr-counter-rumor"),
		map[string]any{"text": "Her accuser keeps a second set of books."})
	h.makeChoiceAs(actorIdx, plan.ID, marOutcome, []string{"break_target", "break_target", "hide_source"})
	code, body := h.post(actorIdx, srPath(plan.ID, "break-target"), map[string]any{"marginalia_id": m.ID})
	require.Equalf(t, http.StatusOK, code, "the first break: %v", body)
	return plan.ID, actorIdx, h.seedPeer(actorIdx, "Cassius")
}

// Hide beside Skip (both on screen with separate busy flags): both land, the plan closes
// once, and the secret is stored once. Skip used to save its stale copy over Hide's step.
func TestRoutesLock_SpreadRumors_HideBesideSkip_BothLand(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, actorIdx, shelter := srMarWithSkippableBreak(t, h)

	res := raceHeld(t, h, planID,
		srCall(h, actorIdx, planID, "hide-source", map[string]any{"secret_asset_id": shelter}),
		srCall(h, actorIdx, planID, "sr-forfeit-step", map[string]any{"step": "break_target"}),
	)

	require.Equalf(t, http.StatusOK, res[0].code, "hide-source: %v", res[0].body)
	require.Equalf(t, http.StatusOK, res[1].code, "sr-forfeit-step: %v", res[1].body)
	sr := h.resolutionData(planID).SpreadRumors
	require.NotNil(t, sr)
	assert.Equal(t, 1, sr.HideSourceDone, "the hide is on the record")
	assert.Equal(t, 2, sr.BreakTargetDone, "the skipped break is on the record")
	assert.Equal(t, 1, h.count(`SELECT count(*) FROM secrets WHERE asset_id = $1`, shelter), "one secret stored")
}

// Hide twice with one hide picked: one secret, the other refused.
func TestRoutesLock_SpreadRumors_HideTwiceAtOnce_StoresOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, actorIdx, _, shelter := srMarWithBothSteps(t, h)
	other := h.seedPeer(actorIdx, "Livia")

	res := raceHeld(t, h, planID,
		srCall(h, actorIdx, planID, "hide-source", map[string]any{"secret_asset_id": shelter}),
		srCall(h, actorIdx, planID, "hide-source", map[string]any{"secret_asset_id": other}),
	)

	succeeded, refused := countCodes(res[0].code, res[1].code)
	assert.Equalf(t, 1, succeeded, "one hide lands: %v", res)
	assert.Equalf(t, 1, refused, "the other is refused: %v", res)
	stored := h.count(`SELECT count(*) FROM secrets WHERE asset_id = ANY($1)`, []int64{shelter, other})
	assert.Equal(t, 1, stored, "one secret stored")
	assert.Equal(t, 1, h.resolutionData(planID).SpreadRumors.HideSourceDone)
}

// Seek Answers' Skip tapped twice: one forfeit, one refusal, and one line.
func TestRoutesLock_SeekAnswers_ForfeitTwiceAtOnce_ForfeitsOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 3)
	saDestroyAllResources(t, h)
	h.makeChoice(plan.ID, "make", []string{"break_resource", "reveal_secret"})

	forfeit := srCall(h, prepIdx, plan.ID, "seek-forfeit-step", map[string]any{"step": "break_resource"})
	res := raceHeld(t, h, plan.ID, forfeit, forfeit)

	succeeded, refused := countCodes(res[0].code, res[1].code)
	assert.Equalf(t, 1, succeeded, "one forfeit lands: %v", res)
	assert.Equalf(t, 1, refused, "the other is refused: %v", res)
	assert.Equal(t, int16(1), h.resolutionData(plan.ID).SeekAnswers.BreakResourceDone, "forfeited once")
	assert.Equal(t, 1, h.count(`SELECT count(*) FROM scene_posts WHERE body LIKE '%forfeited.'`), "one line")
}

// A question asked while a make-list request waits for the lock still stops it: the
// pause is checked on the locked row, not only before the wait.
func TestRoutesLock_SeekAnswers_QuestionBesideBreakOrReveal_StopsThem(t *testing.T) {
	for _, tc := range []struct {
		name, route string
		body        func(res int64, marg int64) map[string]any
	}{
		{"break", "break-resource", func(res, marg int64) map[string]any {
			return map[string]any{"asset_id": res, "marginalia_id": marg}
		}},
		{"reveal", "reveal-secret", func(res, _ int64) map[string]any { return map[string]any{"asset_id": res} }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			planID, prepIdx, res, margs := saMakeWithPicks(t, h, "break_resource", "reveal_secret", "ask_question")
			targetID := h.tg.Players[(prepIdx+1)%len(h.tg.Players)].ID

			out := raceHeld(t, h, planID,
				srCall(h, prepIdx, planID, "ask-question",
					map[string]any{"target_id": targetID, "question": "Who paid the garrison?"}),
				srCall(h, prepIdx, planID, tc.route, tc.body(res[0], margs[0][0])),
			)

			require.Equalf(t, http.StatusOK, out[0].code, "ask-question: %v", out[0].body)
			assert.Equalf(
				t,
				http.StatusConflict,
				out[1].code,
				"%s while the question is out: %v",
				tc.route,
				out[1].body,
			)
			sa := h.resolutionData(planID).SeekAnswers
			assert.Zero(t, sa.BreakResourceDone+sa.RevealSecretDone, "nothing was spent")
			assert.Zero(
				t,
				h.count(`SELECT count(*) FROM marginalia WHERE id = ANY($1) AND is_torn`, margs[0]),
				"nothing torn",
			)
		})
	}
}

// The plan closes once however many requests reach for it: the second finds it already
// resolved, says so, and announces nothing.
func TestFinalizePlanResolution_SecondCloseAnnouncesNothing(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, actorIdx, margs, shelter := srMarWithBothSteps(t, h)
	for _, c := range []struct {
		route string
		body  map[string]any
	}{
		{"break-target", map[string]any{"marginalia_id": margs[0]}},
		{"hide-source", map[string]any{"secret_asset_id": shelter}},
	} {
		code, body := h.post(actorIdx, srPath(planID, c.route), c.body)
		require.Equalf(t, http.StatusOK, code, "%s: %v", c.route, body)
	}
	// The routes' own auto-complete has already closed it; a late second one must not
	// announce again.
	plan := planOf(t, h, planID)
	require.Equal(t, model.PlanResolved, plan.Status)
	closed, err := finalizePlanResolution(context.Background(), h.q, h.manager, plan, marOutcome)
	require.NoError(t, err)
	assert.False(t, closed, "already resolved: not closed again")
	require.NoError(t, autoCompleteIfDone(context.Background(), h.q, h.manager, planID))
	assert.Len(t, h.logBodies("plan.resolved.mar"), 1, "announced once")
}

// The close is one store: the conditional update commits the result, and what follows
// (the reload, the festivity refresh, the log line) cannot undo it. So a close whose
// later reads fail still announces, once, and a retry (which finds the plan resolved)
// announces nothing more. The plain SetPlanResult must not be written a second time:
// were it to fail, the plan would be resolved and nobody told.
func TestFinalizePlanResolution_LaterQueriesFailStillAnnounces(t *testing.T) {
	for _, query := range []string{"GetPlanByID", "SetPlanResult"} {
		t.Run(query, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			planID, actorIdx, margs, _ := srMarWithBothSteps(t, h)
			code, body := h.post(actorIdx, srPath(planID, "break-target"), map[string]any{"marginalia_id": margs[0]})
			require.Equalf(t, http.StatusOK, code, "break-target: %v", body)
			plan := planOf(t, h, planID)
			require.Equal(t, model.PlanResolving, plan.Status, "hide-source is still owed")
			broken := dbgen.New(&failingQuery{pool: h.pool, name: query})

			closed, err := finalizePlanResolution(context.Background(), broken, h.manager, plan, marOutcome)

			require.NoError(t, err)
			assert.True(t, closed)
			assert.Equal(t, model.PlanResolved, planOf(t, h, planID).Status, "stored")
			assert.Len(t, h.logBodies("plan.resolved.mar"), 1, "announced once")
			closed, err = finalizePlanResolution(context.Background(), h.q, h.manager, plan, marOutcome)
			require.NoError(t, err)
			assert.False(t, closed, "a retry finds it resolved")
			assert.Len(t, h.logBodies("plan.resolved.mar"), 1, "and announces nothing more")
		})
	}
}
