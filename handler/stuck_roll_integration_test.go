//go:build integration

package handler

// A roll whose last "ready" saved and whose settling then failed or was stopped is left open with
// everyone ready: nobody is waited on and nobody has a button, because the roll settles only when a
// ready arrives. The way out is the server's own: a repeated ready finds everyone ready and settles
// the roll (the page offers it as "Try the roll again"). These tests stop the settling at each
// statement a move can fail on, and show the retry settles the roll, from another player too.

import (
	"context"
	"net/http"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
)

// readyBody is a player's "ready" tap, which is also what the page sends to try a roll again.
var readyBody = map[string]any{"is_ready": true}

// everyoneReadyRoll is a Spread Propaganda roll in its leverage stage with every participant ready
// and its difficulty at 0, so it makes and its one option applies itself: the state a roll is left
// in when the request that would have settled it failed.
func everyoneReadyRoll(t *testing.T, h *planLifecycle) (plan dbgen.Plan, actorIdx int, roll dbgen.DiceRoll) {
	t.Helper()
	plan, actorIdx, rollPtr := spResolving(t, h)
	code, body := h.post(actorIdx, rollPath(rollPtr.ID, "skip-vote"), nil)
	require.Equalf(t, http.StatusOK, code, "skip-vote: %v", body)
	zero := int16(0)
	require.NoError(t, h.q.SetDiceRollAdjustedDifficulty(context.Background(),
		dbgen.SetDiceRollAdjustedDifficultyParams{ID: rollPtr.ID, AdjustedDifficulty: &zero}))
	require.NoError(t, h.q.SetAllParticipantsReady(context.Background(), rollPtr.ID))
	roll, err := h.q.GetDiceRollByID(context.Background(), rollPtr.ID)
	require.NoError(t, err)
	require.Equal(t, stageLeverage, roll.Stage)
	return plan, actorIdx, roll
}

// requireStuck checks the roll is as a failed settling leaves it: open, nothing said, everyone ready.
func requireStuck(t *testing.T, h *planLifecycle, rollID int64) {
	t.Helper()
	got, err := h.q.GetDiceRollByID(context.Background(), rollID)
	require.NoError(t, err)
	assert.Equal(t, stageLeverage, got.Stage, "the roll is still in leverage")
	assert.False(t, got.ResolvedAt.Valid)
	assert.Nil(t, got.Outcome)
	assert.Zero(t, systemPosts(t, h, "roll.resolved"), "nothing was said about it")
	parts, err := h.q.ListParticipantsByRoll(context.Background(), rollID)
	require.NoError(t, err)
	require.NotEmpty(t, parts)
	for _, p := range parts {
		assert.True(t, p.IsReady, "everyone stays ready, so the roll waits on nobody")
	}
}

// What a player who opens the page after the stop is sent: the open roll with every participant ready.
func requireStuckOnTheirPage(t *testing.T, h *planLifecycle, viewerIdx int) {
	t.Helper()
	code, body := h.get(viewerIdx, "/api/tables/"+itoa(h.tg.Game.ID)+"/rolls/active")
	require.Equalf(t, http.StatusOK, code, "active roll: %v", body)
	assert.Equal(t, stageLeverage, asMap(t, body, "roll")["stage"])
	parts, ok := body["participants"].([]any)
	require.True(t, ok)
	require.NotEmpty(t, parts)
	for _, p := range parts {
		assert.Equal(t, true, p.(map[string]any)["is_ready"], "every participant reads as ready")
	}
}

// Each statement the settling of a roll can fail on: the dice, the result, the outcome it applies, and
// the roll's line in the log (a real database error there aborts the transaction, so the roll is not
// settled either; on a clean refusal it would be, as before). The request that tapped answers 500 and
// the roll stays open; the retry, sent by ANOTHER player, settles it once.
func TestStuckRoll_ARepeatedReadySettlesWhereverTheSettlingFailed(t *testing.T) {
	for _, query := range []string{"ListDiceByRoll", "ResolveDiceRoll", "SetPlanResolutionData", "CreateSystemPost"} {
		t.Run(query, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			plan, actorIdx, roll := everyoneReadyRoll(t, h)
			other := (actorIdx + 1) % len(h.tg.Players)

			stop := newStopAt(h, query, true, false)
			stop.poison = true
			stop.armed.Store(true)
			code, body := postVia(t, h, stoppedRouter(h, stop), actorIdx, rollPath(roll.ID, "ready"), readyBody)
			require.Equalf(t, http.StatusInternalServerError, code, "the settling failed: %v", body)
			require.Equal(t, int32(1), stop.hits.Load())
			requireStuck(t, h, roll.ID)
			requireStuckOnTheirPage(t, h, other)
			assert.False(t, committed(h, plan.ID), "the plan is as it was")

			stop.armed.Store(false)
			code, body = h.post(other, rollPath(roll.ID, "ready"), readyBody)
			require.Equalf(t, http.StatusOK, code, "the retry: %v", body)
			got, err := h.q.GetDiceRollByID(context.Background(), roll.ID)
			require.NoError(t, err)
			require.NotNil(t, got.Outcome)
			assert.Equal(t, "make", *got.Outcome)
			assert.Equal(t, 1, systemPosts(t, h, "roll.resolved"), "said once")
			assert.True(t, h.resolutionData(plan.ID).ChoiceAutoApplied, "the outcome applied itself")
		})
	}
}

// Skipping the vote when nobody has a die to add readies everyone and settles the roll in the same
// request. A stop after the stage and the readies were saved leaves the roll in leverage with everyone
// ready; a ready from any participant settles it.
func TestStuckRoll_TheSkippedLeverageStageIsSettledByARepeatedReady(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, actorIdx, roll := spResolving(t, h)
	other := (actorIdx + 1) % len(h.tg.Players)
	// Nobody has anything left to add.
	_, err := h.pool.Exec(context.Background(),
		`UPDATE assets SET is_leveraged = true WHERE game_id = $1`, h.tg.Game.ID)
	require.NoError(t, err)
	zero := int16(0)
	require.NoError(t, h.q.SetDiceRollAdjustedDifficulty(context.Background(),
		dbgen.SetDiceRollAdjustedDifficultyParams{ID: roll.ID, AdjustedDifficulty: &zero}))

	stop := newStopAt(h, "ResolveDiceRoll", true, false)
	stop.poison = true
	stop.armed.Store(true)
	code, body := postVia(t, h, stoppedRouter(h, stop), actorIdx, rollPath(roll.ID, "skip-vote"), nil)
	require.Equalf(t, http.StatusInternalServerError, code, "the settling failed: %v", body)
	require.Equal(t, int32(1), stop.hits.Load())
	requireStuck(t, h, roll.ID)
	requireStuckOnTheirPage(t, h, other)
	assert.Equal(t, 1, systemPosts(t, h, "roll.skip_leverage"), "the skipped stage was said")

	stop.armed.Store(false)
	code, body = h.post(other, rollPath(roll.ID, "ready"), readyBody)
	require.Equalf(t, http.StatusOK, code, "the retry: %v", body)
	got, err := h.q.GetDiceRollByID(context.Background(), roll.ID)
	require.NoError(t, err)
	require.NotNil(t, got.Outcome)
	assert.Equal(t, 1, systemPosts(t, h, "roll.resolved"))
	assert.Equal(t, 1, systemPosts(t, h, "roll.skip_leverage"), "the skipped stage is not said again")
	assert.True(t, h.resolutionData(plan.ID).ChoiceAutoApplied)
}

// Two players who both try the roll again settle it once: the second finds it settled under the
// plan's lock, and answers as an ordinary late tap would.
func TestStuckRoll_TwoPlayersTryingAgainTogetherSettleItOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, actorIdx, roll := everyoneReadyRoll(t, h)
	other := (actorIdx + 1) % len(h.tg.Players)

	release := holdPlanLock(t, h, plan.ID)
	var wg sync.WaitGroup
	codes := make([]int, 2)
	for i, idx := range []int{actorIdx, other} {
		wg.Go(func() {
			codes[i], _ = h.post(idx, rollPath(roll.ID, "ready"), readyBody)
		})
		waitForBlockedWriters(t, h, i+1)
	}
	release()
	wg.Wait()

	assert.Equal(t, []int{http.StatusOK, http.StatusOK}, codes, "both taps answer well")
	assert.Equal(t, 1, systemPosts(t, h, "roll.resolved"), "the roll's line once")
	got, err := h.q.GetDiceRollByID(context.Background(), roll.ID)
	require.NoError(t, err)
	require.NotNil(t, got.Outcome)
	assert.Equal(t, "make", *got.Outcome)
}
