//go:build integration

package handler

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// The row advance at the tail of a pass is made from a row read BEFORE the pass's
// transaction committed. It must advance that row, not whatever row the database
// holds by the time the tail runs.

// A pass whose tail runs after the row has already moved must not advance it a
// second time. finishFocusPass is handed a game read at the old row (what a pass
// holds across its commit); the row moves in between, as the dev advance-row route
// can make it; the tail must change nothing. Before the advance was conditional it
// added one to the new row, skipping a row whose plans never resolved.
func TestFinishFocusPass_RowMovedSinceTheReadIsNotAdvancedAgain(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.setFocus(0)
	ctx := context.Background()
	stale, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	startRow := stale.CurrentRow
	next := h.tg.Players[1]

	// The pass's own commit: the marker has moved to next.
	moved, err := h.q.MoveFocusPlayer(ctx, dbgen.MoveFocusPlayerParams{
		ID: stale.ID, FromPlayerID: stale.FocusPlayerID, ToPlayerID: &next.ID,
	})
	require.NoError(t, err)
	require.EqualValues(t, 1, moved)
	// The gap: someone else advances the row.
	_, err = h.q.AdvanceRow(ctx, stale.ID)
	require.NoError(t, err)

	watcher := connectTableWS(t, h, 2)

	req := httptest.NewRequest(http.MethodPost, "/", nil)
	require.NoError(t, finishFocusPass(req, h.store, h.manager, &stale, &next, nil))
	sendMarker(h)
	sent := watcher.typesUntilMarker(t)

	after, err := h.q.GetGameByID(ctx, stale.ID)
	require.NoError(t, err)
	assert.Equal(t, startRow+1, after.CurrentRow, "the row advanced once, by the someone else, not again by the tail")
	assert.Empty(t, postsWithCode(t, h.q, stale.ID, "row.advanced"),
		"the tail posts no row start: the row it checked is not the row now")
	assert.NotContains(t, sent, model.EventRowAdvanced, "and announces no row change")
	// The lost tail has sent focus.changed, so it recomputes the row state: if the
	// mover's own broadcast went out before this pass's marker move committed,
	// clients would otherwise be left naming the old holder.
	assert.Contains(t, sent, model.EventRowStateChanged, "a lost tail still sends the row state")
}

// Two passes finishing together read the same row and both pass their checks.
// The row must advance once and its "Row N begins" line be posted once.
func TestFinishFocusPass_ConcurrentTailsAdvanceTheRowOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.setFocus(0)
	ctx := context.Background()
	stale, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	startRow := stale.CurrentRow
	next := h.tg.Players[1]
	moved, err := h.q.MoveFocusPlayer(ctx, dbgen.MoveFocusPlayerParams{
		ID: stale.ID, FromPlayerID: stale.FocusPlayerID, ToPlayerID: &next.ID,
	})
	require.NoError(t, err)
	require.EqualValues(t, 1, moved)

	const tails = 6
	var wg sync.WaitGroup
	errs := make([]error, tails)
	start := make(chan struct{})
	for i := range tails {
		game := stale // each tail holds its own copy of the read
		wg.Go(func() {
			<-start
			req := httptest.NewRequest(http.MethodPost, "/", nil)
			errs[i] = finishFocusPass(req, h.store, h.manager, &game, &next, nil)
		})
	}
	close(start)
	wg.Wait()
	for _, e := range errs {
		require.NoError(t, e)
	}

	after, err := h.q.GetGameByID(ctx, stale.ID)
	require.NoError(t, err)
	assert.Equal(t, startRow+1, after.CurrentRow, "the row advances once")
	assert.Len(t, postsWithCode(t, h.q, stale.ID, "row.advanced"), 1, "its start is posted once")
}
