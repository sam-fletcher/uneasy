//go:build integration

package handler

// The pieces every locked move shares: the order assets and their notes are locked in, a
// close whose read of the roll fails, and a move that names its own outcome.

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// A move takes the asset and then its note. A break that took the note first and the
// asset after (to destroy it on the last note) deadlocked against it, and Postgres
// failed one of the two.
func TestAssetLocks_ALastNoteBreakDoesNotDeadlockAgainstAnAssetFirstMove(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	assetID, margID := h.seedPeerWithMarginalia(1, "a peer with one note")
	asset, err := h.q.GetAssetByID(ctx, assetID)
	require.NoError(t, err)
	m, err := h.q.GetMarginaliaByID(ctx, margID)
	require.NoError(t, err)

	move, err := h.pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = move.Rollback(ctx) }()
	mq := dbgen.New(move)
	_, err = mq.LockAssetsByIDs(ctx, []int64{assetID})
	require.NoError(t, err)

	broke := make(chan error, 1)
	go func() {
		broke <- (&PlanDeps{Store: h.store, Manager: h.manager}).InTx(ctx, func(tx *PlanDeps) error {
			_, err := breakAssetWrites(ctx, tx.Q, &asset, &m, ownBreak(h.tg.Players[0].ID))
			return err
		})
	}()
	waitForBlockedWriters(t, h, 1)

	_, err = mq.TearMarginalia(ctx, dbgen.TearMarginaliaParams{ID: margID, TornByID: &h.tg.Players[2].ID})
	require.NoError(t, err, "the move that holds the asset tears its note")
	require.NoError(t, move.Commit(ctx))
	require.NoError(t, <-broke, "and the break that waited for it goes through")
}

// The wind-down breaks abandoned peers in the order they fell out, which need not be id
// order. It takes all their locks in id order first: locking each as it broke it deadlocked
// against a move that locks both by id.
func TestAssetLocks_TheWindDownDoesNotDeadlockAgainstAMoveLockingTheSamePeers(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan, hostIdx := hfPrepareToSocializing(t, h)
	g1, g2 := (hostIdx+1)%3, (hostIdx+2)%3
	// The second guest's peer is made first, so it has the lower id and falls out last.
	low := h.seedPeer(g2, "Made First")
	high := h.seedPeer(g1, "Made Second")
	for _, id := range []int64{low, high} {
		for i := range 2 {
			_, err := h.q.CreateMarginalia(ctx, dbgen.CreateMarginaliaParams{
				AssetID: id, Position: int16(i + 1), Text: "note"})
			require.NoError(t, err)
		}
	}
	hfGuestRoll(t, h, plan.ID, g1, "mar", "disagreement", map[string]any{"asset_id": high})
	hfGuestRoll(t, h, plan.ID, g2, "mar", "disagreement", map[string]any{"asset_id": low})
	for i := range 3 { // hosting, and one more for each guest's mar
		code, body := h.post(hostIdx, hfPath(plan.ID, "host-choice"), map[string]any{
			"choice": "introduce_peer", "peer_name": "Guest", "peer_marginalia": []string{"a trait"},
		})
		require.Equalf(t, http.StatusOK, code, "host make %d: %v", i, body)
	}

	move, err := h.pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = move.Rollback(ctx) }()
	mq := dbgen.New(move)
	_, err = mq.LockAssetsByIDs(ctx, []int64{low})
	require.NoError(t, err)

	ended := make(chan raceResult, 1)
	go func() {
		code, body := postConcurrently(h, hostIdx, hfPath(plan.ID, "end-event"), nil)
		ended <- raceResult{code, body}
	}()
	waitForBlockedWriters(t, h, 1)

	_, err = mq.LockAssetsByIDs(ctx, []int64{high})
	require.NoError(t, err, "the move that holds the lower peer takes the higher")
	require.NoError(t, move.Commit(ctx))
	res := <-ended
	require.Equalf(t, http.StatusOK, res.code, "and the event ends after it: %v", res.body)

	var rejoined []string
	for _, l := range logBodiesInOrder(t, h) {
		if strings.Contains(l, "rejoined") {
			rejoined = append(rejoined, l)
		}
	}
	require.Len(t, rejoined, 2, "each abandoned peer rejoins")
	assert.Contains(t, rejoined[0], "Made Second", "in the order they fell out")
	assert.Contains(t, rejoined[1], "Made First")
}

// The close reads the roll to store the plan's outcome. A read that fails fails the move:
// read as "no roll" it would save the last step and leave the plan open.
func TestCloseIfDone_AFailedReadOfTheRollFailsTheMove(t *testing.T) {
	for _, poison := range []bool{false, true} {
		h := newPlanLifecycle(t, 3)
		plan, preparerIdx, _ := saPrepareToRoll(t, h, "make", 2)
		h.makeChoice(plan.ID, "make", []string{"declare_truth", "declare_truth"})
		code, body := h.post(preparerIdx, planPath(plan.ID, "declare-truth"), map[string]any{"text": "One."})
		require.Equalf(t, http.StatusOK, code, "%v", body)
		before := h.planStateText(plan.ID)

		stop := newStopAt(h, "GetDiceRollByPlanID", true, true)
		stop.poison = poison
		stop.armed.Store(true)
		code, body = postVia(t, h, stoppedRouter(h, stop), preparerIdx, planPath(plan.ID, "declare-truth"),
			map[string]any{"text": "Two."})

		require.Positive(t, stop.hits.Load(), "the last step read the roll")
		require.Equalf(t, http.StatusInternalServerError, code, "%v", body)
		assert.Equal(t, before, h.planStateText(plan.ID), "nothing is kept")
		assert.Equal(t, model.PlanResolving, mustGetPlan(t, h, plan.ID).Status)
	}
}

// A move that names its own outcome closes the plan in its transaction, with no roll and
// nothing chosen: a make is stored, a fizzle stores no result.
func TestLockAndUpdatePlan_ClosesWithTheOutcomeTheMoveNames(t *testing.T) {
	for _, tc := range []struct {
		result string
		stored *string
		line   string
	}{
		{makeOutcome, new(makeOutcome), "Exchange Courtiers succeeded."},
		{fizzledOutcome, nil, "Exchange Courtiers closed with no effect."},
	} {
		t.Run(tc.result, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			planID := resolvingCourtiers(t, h)
			deps := &PlanDeps{Store: h.store, Manager: h.manager}

			closed, err := lockAndUpdatePlan(context.Background(), deps, planID, closeRule{outcome: tc.result},
				func(*PlanDeps, *dbgen.Plan, *ResolutionData) error { return nil })

			require.NoError(t, err)
			require.NotNil(t, closed)
			plan := mustGetPlan(t, h, planID)
			assert.Equal(t, model.PlanResolved, plan.Status)
			assert.Equal(t, tc.stored, plan.Result)
			assert.GreaterOrEqual(t, indexOfLine(logBodiesInOrder(t, h), tc.line), 0)
		})
	}
}

// resolvingCourtiers is a resolving plan with no roll and nothing chosen.
func resolvingCourtiers(t *testing.T, h *planLifecycle) int64 {
	t.Helper()
	target := (h.focusPlayerIdx() + 1) % len(h.tg.Players)
	peer := h.seedPeer(target, "coveted peer")
	notes := "exchange"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanExchangeCourtiers,
		TargetPlayerID:   &h.tg.Players[target].ID,
		TargetAssetID:    &peer,
		PreparationNotes: &notes,
	})
	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))
	return plan.ID
}
