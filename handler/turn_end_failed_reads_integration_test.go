//go:build integration

package handler

// turn_end_failed_reads_integration_test.go: what ending a turn does when one of its
// steps fails, on each route that ends one.

import (
	"net/http"
	"slices"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/model"
)

// Only "no rows" means there is nobody later in the turn order. A failed read used to
// wrap to the first seat and hand the marker to the wrong player.
func TestTurnEnd_AFailedNextPlayerReadMovesNothing(t *testing.T) {
	for _, route := range []string{"prepare-plan", "pass-focus"} {
		t.Run(route, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			h.setFocus(1)
			h.finishTurnScene(1)
			before := prepareBoard(t, h)
			stop := newStopAt(h, "GetNextFocusPlayer", true, true)
			stop.once = true
			stop.armed.Store(true)

			code, resp := postVia(t, h, stoppedRouter(h, stop), 1, stepFivePath(h, route), mdPrepareBody())

			require.Positive(t, stop.hits.Load())
			require.Equalf(t, http.StatusInternalServerError, code, "%v", resp)
			require.JSONEq(t, before, prepareBoard(t, h))
		})
	}
}

// A row advance that fails still sends the row state, so a page is not left on the turn
// that has just passed.
func TestTurnEnd_AFailedRowAdvanceStillSendsTheRowState(t *testing.T) {
	cases := []struct {
		route string
		body  any
		code  int
	}{
		{"prepare-plan", mdPrepareBody(), http.StatusCreated},
		{"refresh-assets", map[string]any{"asset_ids": []int64{}}, http.StatusOK},
		{"pass-focus", map[string]any{}, http.StatusOK},
	}
	for _, c := range cases {
		t.Run(c.route, func(t *testing.T) {
			h, focus, _ := freshPrepare(t)
			row := h.currentRow()
			frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[0])
			stop := newStopAt(h, "AdvanceRowFrom", false, true)
			stop.armed.Store(true)

			code, resp := postVia(t, h, stoppedRouter(h, stop), focus, stepFivePath(h, c.route), c.body)

			require.Positive(t, stop.hits.Load())
			require.Equalf(t, c.code, code, "%v", resp)
			require.Equal(t, row, h.currentRow(), "the advance did not land")
			sent := eventTypes(t, frames())
			passed := slices.Index(sent, model.EventFocusChanged)
			require.GreaterOrEqual(t, passed, 0, "%v", sent)
			assert.Contains(t, sent[passed:], model.EventRowStateChanged, "%v", sent)
		})
	}
}
