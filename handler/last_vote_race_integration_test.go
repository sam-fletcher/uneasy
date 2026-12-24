//go:build integration

package handler

// The last difficulty vote closes the ballot. Two votes can arrive at once: the last two
// voters', a changed vote, or the same vote sent twice. The table is told the result once,
// and what it is told is what is stored.

import (
	"context"
	"fmt"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// atLastVote is a plan's roll (difficulty 2) at its vote, the first `voted` of three
// seats having voted harder.
func atLastVote(t *testing.T, voted int) (h *planLifecycle, roll *dbgen.DiceRoll, path string) {
	t.Helper()
	h = newPlanLifecycle(t, 3)
	_, prepIdx, roll := spResolving(t, h)
	require.NotNil(t, roll)
	code, resp := h.post(prepIdx, rollPath(roll.ID, "call-vote"), nil)
	require.Equalf(t, http.StatusOK, code, "call-vote: %v", resp)
	path = rollPath(roll.ID, "vote")
	for seat := range voted {
		code, resp = h.post(seat, path, map[string]any{"vote": 1})
		require.Equalf(t, http.StatusOK, code, "vote %d: %v", seat, resp)
	}
	return h, roll, path
}

// raceOnRoll is raceHeld on a roll's row. FOR UPDATE, unlike the lock the route takes,
// also holds back the foreign-key check of a vote's insert, so a route that took no lock
// of its own would park here too, after its first reads. The calls take the row in the
// order they were sent.
func raceOnRoll(t *testing.T, h *planLifecycle, rollID int64, calls ...func() (int, map[string]any)) []raceResult {
	t.Helper()
	ctx := context.Background()
	tx, err := h.pool.Begin(ctx)
	require.NoError(t, err)
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	_, err = tx.Exec(ctx, "SELECT id FROM dice_rolls WHERE id = $1 FOR UPDATE", rollID)
	require.NoError(t, err)

	order := make([]chan raceResult, len(calls))
	for i, call := range calls {
		order[i] = make(chan raceResult, 1)
		go func() {
			code, body := call()
			order[i] <- raceResult{code, body}
		}()
		waitForBlockedWriters(t, h, i+1)
	}
	require.NoError(t, tx.Commit(ctx))
	out := make([]raceResult, len(calls))
	for i := range calls {
		out[i] = <-order[i]
	}
	return out
}

// Both of the last two voters are parked before either vote is saved, so neither has seen
// the other's when they are let go. Only the invariant is asserted: which of them closes
// the ballot is not.
func TestVote_TheLastTwoVotesAtOncePostTheResultOnce(t *testing.T) {
	h, roll, path := atLastVote(t, 1)
	watcher := connectTableWS(t, h, 0)
	sendMarker(h)
	watcher.typesUntilMarker(t)
	call := func(seat int) func() (int, map[string]any) {
		return func() (int, map[string]any) { return postConcurrently(h, seat, path, map[string]any{"vote": 1}) }
	}

	for _, got := range raceOnRoll(t, h, roll.ID, call(1), call(2)) {
		assert.Equalf(t, http.StatusOK, got.code, "both votes are taken: %v", got.body)
	}

	sendMarker(h)
	events := watcher.typesUntilMarker(t)
	assert.Equal(t, 1, countOf(events, model.EventRollVoteResolved), "one ballot event: %v", events)
	assert.Equal(t, 1, countOf(events, model.EventRollStageChanged), "one stage change: %v", events)
	assert.Len(t, h.logBodies("roll.vote_resolved"), 1, "one result line")
	got, err := h.q.GetDiceRollByID(t.Context(), roll.ID)
	require.NoError(t, err)
	assert.Equal(t, stageLeverage, got.Stage)
}

// Seats 0 and 1 have voted harder and seat 2 casts the last vote. Another vote queued
// with it counts if it arrived ahead, and is refused if it arrived behind.
func TestVote_AVoteMeetingTheLastOneCountsOnlyIfItArrivedFirst(t *testing.T) {
	type cast struct{ seat, vote int }
	for _, tc := range []struct {
		name          string
		first, second cast
		secondCode    int
		lowered       int // votes to lower in the ballot that is stored and announced
	}{
		{"a vote changed ahead of the last one is counted", cast{0, -1}, cast{2, 1}, http.StatusOK, 1},
		{"a vote changed behind the last one is refused", cast{2, 1}, cast{0, -1}, http.StatusConflict, 0},
		{"the last vote sent twice closes once", cast{2, 1}, cast{2, 1}, http.StatusConflict, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h, roll, path := atLastVote(t, 2)
			watcher := connectTableWS(t, h, 0)
			sendMarker(h)
			watcher.typesUntilMarker(t)
			call := func(c cast) func() (int, map[string]any) {
				return func() (int, map[string]any) {
					return postConcurrently(h, c.seat, path, map[string]any{"vote": c.vote})
				}
			}

			got := raceOnRoll(t, h, roll.ID, call(tc.first), call(tc.second))

			require.Equalf(t, http.StatusOK, got[0].code, "the first: %v", got[0].body)
			require.Equalf(t, tc.secondCode, got[1].code, "the second: %v", got[1].body)
			sendMarker(h)
			events := watcher.typesUntilMarker(t)
			accepted := 1
			if tc.secondCode == http.StatusOK {
				accepted = 2
			}
			assert.Equal(
				t,
				accepted,
				countOf(events, model.EventRollVoteCast),
				"a refused vote says nothing: %v",
				events,
			)
			assert.Equal(t, 1, countOf(events, model.EventRollVoteResolved), "one ballot event: %v", events)
			lines := h.logBodies("roll.vote_resolved")
			require.Len(t, lines, 1)
			assert.Contains(t, lines[0], fmt.Sprintf("%d to lower, %d to raise", tc.lowered, 3-tc.lowered))
			assert.Equal(t, tc.lowered, h.count(
				`SELECT count(*) FROM difficulty_votes WHERE roll_id = $1 AND vote = -1`, roll.ID),
				"the stored ballot is the one announced")
		})
	}
}

// A roll with no plan is judged from the struct the vote hands on, not read again. When
// nobody can commit a die it resolves in the same request. Voted up from 1 to 4, its two
// dice can only mar it (and against the unvoted 1 they could only make it).
func TestVote_ARollWithNoPlanResolvesAgainstTheVotedDifficulty(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	_, err := h.pool.Exec(t.Context(), `UPDATE assets SET is_leveraged = TRUE WHERE game_id = $1`, h.tg.Game.ID)
	require.NoError(t, err)
	code, resp := h.post(0, "/api/tables/"+itoa(h.tg.Game.ID)+"/rolls",
		map[string]any{"actor_id": h.tg.Players[0].ID, "difficulty": 1})
	require.Equalf(t, http.StatusCreated, code, "create the roll: %v", resp)
	rollID := asInt64(t, asMap(t, resp, "roll")["id"])
	code, resp = h.post(0, rollPath(rollID, "call-vote"), nil)
	require.Equalf(t, http.StatusOK, code, "call-vote: %v", resp)

	for seat := range 3 {
		code, resp = h.post(seat, rollPath(rollID, "vote"), map[string]any{"vote": 1})
		require.Equalf(t, http.StatusOK, code, "vote %d: %v", seat, resp)
	}

	got, err := h.q.GetDiceRollByID(t.Context(), rollID)
	require.NoError(t, err)
	require.Equal(t, stageResolved, got.Stage, "nobody can commit, so it resolved")
	require.NotNil(t, got.Outcome)
	assert.Equal(t, marOutcome, *got.Outcome)
}
