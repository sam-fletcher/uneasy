//go:build integration

package handler

// plan_make_war_join_delay_races_integration_test.go — a free player joining a war while
// its delay vote is open, against the faces being counted. The join adds a participant
// and a reveal entry; the last face counts "submitted" against "total" under the plan's
// row lock. The join takes the same lock, so the two run one after the other: the join
// lands first and the reveal waits for the joiner's face, or the face lands first and
// the join is refused. Never a closed reveal with a pending entry, nor a joiner counted
// in nothing. Each round is a fresh game.

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// joinDelayScene is a Make War in its delay vote with the preparer's face in. The
// enemy's face is the last one the two seats owe; everyone else is an outsider.
type joinDelayScene struct {
	delayScene
	warID int64
}

func newJoinDelayScene(t *testing.T, h *planLifecycle) joinDelayScene {
	t.Helper()
	s := newDelayScene(t, h, delayCases[1]) // make_war
	war, err := h.q.GetWarByOriginPlan(context.Background(), s.plan.ID)
	require.NoError(t, err)
	code, body := h.post(s.prepIdx, revealSubmitPath(s.revealID), map[string]any{"face": 2})
	require.Equalf(t, http.StatusOK, code, "preparer's face: %v", body)
	return joinDelayScene{delayScene: s, warID: war.ID}
}

// outsider is the nth seat outside the war (0 is the first one past the enemy).
func (s joinDelayScene) outsider(h *planLifecycle, n int) int {
	return (s.prepIdx + 2 + n) % len(h.tg.Players)
}

func joinDelayCall(h *planLifecycle, idx int, planID int64) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		return postConcurrently(h, idx, warRoute(planID, "join-war"), joinBody(game.WarSideEnemy))
	}
}

// entryState reads the reveal's entries: who has one and how many have shown a face.
func entryState(t *testing.T, h *planLifecycle, revealID int64) (entries map[int64]bool, submitted int) {
	t.Helper()
	list, err := h.q.ListRevealEntries(context.Background(), revealID)
	require.NoError(t, err)
	entries = map[int64]bool{}
	for _, e := range list {
		entries[e.PlayerID] = e.RevealedAt.Valid
		if e.RevealedAt.Valid {
			submitted++
		}
	}
	return entries, submitted
}

// assertVoteConsistent is the invariant the lock buys: the reveal is complete iff every
// entry has a face, and a joiner is a participant iff they have an entry.
func assertVoteConsistent(t *testing.T, h *planLifecycle, round int, s joinDelayScene, joiners ...int) {
	t.Helper()
	ctx := context.Background()
	reveal, err := h.q.GetSimultaneousReveal(ctx, s.revealID)
	require.NoError(t, err)
	entries, submitted := entryState(t, h, s.revealID)
	if reveal.IsComplete {
		assert.Equalf(t, len(entries), submitted,
			"round %d: a completed reveal must have no entry still pending", round)
	}
	for _, idx := range joiners {
		id := h.tg.Players[idx].ID
		_, in := warParticipantSide(t, h, s.warID, id)
		_, hasEntry := entries[id]
		assert.Equalf(t, in, hasEntry, "round %d: seat %d is a participant iff they have an entry", round, idx)
	}
}

// A join and the last face at once. Whichever lands first, the result is consistent:
// if the join landed, the reveal is still open and waits for the joiner (who then
// shows a face and closes it); if the face landed first, the reveal closed over the
// two voters and the join was refused.
func TestMakeWarJoin_DelayVote_JoinAndLastFaceAtOnce(t *testing.T) {
	sawJoinFirst, sawFaceFirst := false, false
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		s := newJoinDelayScene(t, h)
		joiner := s.outsider(h, 0)
		joinerID := h.tg.Players[joiner].ID

		res := fireTogether(
			delaySubmitCall(h, s.otherIdx, s.revealID, 2),
			joinDelayCall(h, joiner, s.plan.ID),
		)
		require.Equalf(t, http.StatusOK, res[0].code, "round %d, last face: %v", round, res[0].body)
		assertVoteConsistent(t, h, round, s, joiner)

		reveal, err := h.q.GetSimultaneousReveal(context.Background(), s.revealID)
		require.NoError(t, err)
		switch res[1].code {
		case http.StatusOK:
			sawJoinFirst = true
			assert.Falsef(t, reveal.IsComplete, "round %d: the joiner joined, so the reveal waits for their face", round)
			entries, _ := entryState(t, h, s.revealID)
			require.Containsf(t, entries, joinerID, "round %d: the joiner has an entry", round)
			code, body := h.post(joiner, revealSubmitPath(s.revealID), map[string]any{"face": 2})
			require.Equalf(t, http.StatusOK, code, "round %d, joiner's face: %v", round, body)
			assertLandedOnce(t, h, round, s.delayScene, 2)
		case http.StatusConflict:
			sawFaceFirst = true
			assert.Truef(t, reveal.IsComplete, "round %d: the join was refused because the reveal closed", round)
			_, in := warParticipantSide(t, h, s.warID, joinerID)
			assert.Falsef(t, in, "round %d: a refused joiner is not a participant", round)
			assertLandedOnce(t, h, round, s.delayScene, 2)
		default:
			t.Fatalf("round %d: join answered %d %v", round, res[1].code, res[1].body)
		}
	}
	t.Logf("join first in some round: %v; face first in some round: %v", sawJoinFirst, sawFaceFirst)
}

// The join takes the plan lock the faces take. A join that is parked on the lock while
// the last face closes the reveal must be refused when it gets in, not add an entry to
// a reveal that has already closed. Deterministic: the lock is held by the test, the
// reveal is closed behind the join's back, then the lock is let go. (Before the fix the
// join took no lock, answered at once and added its entry to the closed reveal.)
func TestMakeWarJoin_DelayVote_JoinParkedOnTheLockIsRefusedWhenTheRevealClosed(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	s := newJoinDelayScene(t, h)
	joiner := s.outsider(h, 0)
	joinerID := h.tg.Players[joiner].ID

	release := holdPlanLock(t, h, s.plan.ID)
	var wg sync.WaitGroup
	var code int
	var body map[string]any
	wg.Add(1)
	go func() {
		defer wg.Done()
		code, body = joinDelayCall(h, joiner, s.plan.ID)()
	}()
	waitForBlockedWriters(t, h, 1) // the join is waiting on the plan row

	// The last face lands while the join waits.
	delay := int16(2)
	require.NoError(t, h.q.SetRevealEntryFace(ctx, dbgen.SetRevealEntryFaceParams{
		RevealID: s.revealID, PlayerID: h.tg.Players[s.otherIdx].ID, Face: &delay,
	}))
	require.NoError(t, h.q.SetRevealComplete(ctx, dbgen.SetRevealCompleteParams{
		ID: s.revealID, ResultDelay: &delay,
	}))
	release()
	wg.Wait()

	require.Equalf(t, http.StatusConflict, code, "the join after the close: %v", body)
	entries, _ := entryState(t, h, s.revealID)
	require.NotContains(t, entries, joinerID, "no entry on a closed reveal")
	_, in := warParticipantSide(t, h, s.warID, joinerID)
	require.False(t, in, "no participant")
}

// The other order, forced: a join that holds the lock first adds its entry, so the
// enemy's face, which waits behind it, finds three entries and two faces and leaves the
// reveal open for the joiner.
func TestMakeWarJoin_DelayVote_JoinBeforeTheLastFace_RevealWaitsForTheJoiner(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	s := newJoinDelayScene(t, h)
	joiner := s.outsider(h, 0)
	joinerID := h.tg.Players[joiner].ID

	release := holdPlanLock(t, h, s.plan.ID)
	var wg sync.WaitGroup
	var joinCode int
	wg.Add(1)
	go func() {
		defer wg.Done()
		joinCode, _ = joinDelayCall(h, joiner, s.plan.ID)()
	}()
	waitForBlockedWriters(t, h, 1)
	release()
	wg.Wait()
	require.Equal(t, http.StatusOK, joinCode)

	code, body := h.post(s.otherIdx, revealSubmitPath(s.revealID), map[string]any{"face": 2})
	require.Equalf(t, http.StatusOK, code, "enemy's face: %v", body)
	require.NotEqual(t, true, body["is_complete"], "two faces of three: the reveal stays open")
	assertVoteConsistent(t, h, 0, s, joiner)
	require.Nil(t, planOf(t, h, s.plan.ID).RowNumber, "the plan waits for the joiner's face")

	code, body = h.post(joiner, revealSubmitPath(s.revealID), map[string]any{"face": 2})
	require.Equalf(t, http.StatusOK, code, "joiner's face: %v", body)
	assertLandedOnce(t, h, 0, s.delayScene, 2)
	_, in := warParticipantSide(t, h, s.warID, joinerID)
	require.True(t, in)
}

// Two joiners at once: both are in, each with an entry, and the reveal waits for both.
func TestMakeWarJoin_DelayVote_TwoJoinersAtOnce(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 5)
		s := newJoinDelayScene(t, h)
		a, b := s.outsider(h, 0), s.outsider(h, 1)

		res := fireTogether(joinDelayCall(h, a, s.plan.ID), joinDelayCall(h, b, s.plan.ID))
		require.Equalf(t, http.StatusOK, res[0].code, "round %d, first joiner: %v", round, res[0].body)
		require.Equalf(t, http.StatusOK, res[1].code, "round %d, second joiner: %v", round, res[1].body)
		entries, submitted := entryState(t, h, s.revealID)
		assert.Lenf(t, entries, 4, "round %d: preparer, enemy and both joiners vote", round)
		assert.Equalf(t, 1, submitted, "round %d: only the preparer has shown a face", round)
		assertVoteConsistent(t, h, round, s, a, b)
	}
}

// Two joiners and the last face, all at once: every ordering is consistent.
func TestMakeWarJoin_DelayVote_TwoJoinersAndTheLastFaceAtOnce(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 5)
		s := newJoinDelayScene(t, h)
		a, b := s.outsider(h, 0), s.outsider(h, 1)

		res := fireTogether(
			delaySubmitCall(h, s.otherIdx, s.revealID, 2),
			joinDelayCall(h, a, s.plan.ID),
			joinDelayCall(h, b, s.plan.ID),
		)
		require.Equalf(t, http.StatusOK, res[0].code, "round %d, last face: %v", round, res[0].body)
		for i, r := range res[1:] {
			require.Containsf(t, []int{http.StatusOK, http.StatusConflict}, r.code,
				"round %d, joiner %d: %v", round, i, r.body)
		}
		assertVoteConsistent(t, h, round, s, a, b)
	}
}

// A join after the reveal has completed is the join of a war under way: refused here
// (it is a cost-of-battle join, which a free outsider can't pay mid-row), and nothing
// is written, charged or announced.
func TestMakeWarJoin_DelayVote_ARefusedJoinLeavesNothing(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	s := newJoinDelayScene(t, h)
	code, body := h.post(s.otherIdx, revealSubmitPath(s.revealID), map[string]any{"face": 2})
	require.Equalf(t, http.StatusOK, code, "last face: %v", body)
	assertLandedOnce(t, h, 0, s.delayScene, 2)
	joiner := s.outsider(h, 0)
	joinerID := h.tg.Players[joiner].ID

	hb := h.manager.GetOrCreate(h.tg.Game.ID)
	client := hub.NewClient(hb, nil, h.tg.Players[s.prepIdx], slog.Default())
	require.True(t, hb.Register(client))
	drain := func() string {
		var sb strings.Builder
		for {
			select {
			case msg := <-client.Outbox():
				sb.Write(msg)
			default:
				return sb.String()
			}
		}
	}
	drain()
	logsBefore := len(allLogBodies(t, h))
	entriesBefore, _ := entryState(t, h, s.revealID)

	code, body = h.post(joiner, warRoute(s.plan.ID, "join-war"), joinBody(game.WarSideEnemy))
	require.Equalf(t, http.StatusConflict, code, "join after the reveal completed: %v", body)

	_, in := warParticipantSide(t, h, s.warID, joinerID)
	require.False(t, in, "no participant")
	entriesAfter, _ := entryState(t, h, s.revealID)
	require.Equal(t, entriesBefore, entriesAfter, "no entry")
	costs, err := h.q.ListBattleCostsByPayerForRow(ctx, dbgen.ListBattleCostsByPayerForRowParams{
		WarID: s.warID, RowNumber: s.startRow + 2, PayerID: joinerID,
	})
	require.NoError(t, err)
	require.Empty(t, costs, "no charge")
	require.Len(t, allLogBodies(t, h), logsBefore, "no log line")
	require.NotContains(t, drain(), model.EventWarPlayerJoined, "no event")
}

// A join that fails after its writes (the transaction rolled back at the last moment)
// leaves no participant, no entry, no log line and announces nothing: the held Manager
// drops the event with the transaction.
func TestMakeWarJoin_DelayVote_ARolledBackJoinLeavesNothing(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	s := newJoinDelayScene(t, h)
	joiner := s.outsider(h, 0)
	joinerID := h.tg.Players[joiner].ID

	hb := h.manager.GetOrCreate(h.tg.Game.ID)
	client := hub.NewClient(hb, nil, h.tg.Players[s.prepIdx], slog.Default())
	require.True(t, hb.Register(client))
	drain := func() string {
		var sb strings.Builder
		for {
			select {
			case msg := <-client.Outbox():
				sb.Write(msg)
			default:
				return sb.String()
			}
		}
	}
	drain()
	logsBefore := len(allLogBodies(t, h))
	entriesBefore, _ := entryState(t, h, s.revealID)

	fail := func() error { return errForcedRollback }
	failTxAfterCallback.Store(&fail)
	t.Cleanup(func() { failTxAfterCallback.Store(nil) })
	code, body := h.post(joiner, warRoute(s.plan.ID, "join-war"), joinBody(game.WarSideEnemy))
	failTxAfterCallback.Store(nil)
	require.Equalf(t, http.StatusInternalServerError, code, "rolled back: %v", body)

	_, in := warParticipantSide(t, h, s.warID, joinerID)
	require.False(t, in, "no participant")
	entriesAfter, _ := entryState(t, h, s.revealID)
	require.Equal(t, entriesBefore, entriesAfter, "no entry")
	require.Len(t, allLogBodies(t, h), logsBefore, "no log line")
	require.NotContains(t, drain(), model.EventWarPlayerJoined, "no event")
}
