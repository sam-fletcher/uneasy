//go:build integration

package handler

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/stretchr/testify/require"
)

// A real move reaches a page that asked for the new form as ONE table.batch frame, and an old tab,
// which didn't, as the same messages one after another: nothing a move says reaches anyone in a form
// or an order the other lacks (ADR-010: "every change still reaches everyone it should, in the new
// form and in an old tab's"). The move is a main-character swap, which says several things.
func TestAMoveReachesANewPageAsOneFrameAndAnOldTabAsTheSameMessages(t *testing.T) {
	h := newAssetHarness(t, 3)
	_, spare := h.mcSwapFixture("loyal, for now", "tired")

	newPage := connectGameWSBatched(t, h.router, h.tg.Game.ID, h.tokens[1])
	oldTab := connectGameWS(t, h.router, h.tg.Game.ID, h.tokens[2])

	code, body := h.do("PUT", 0, assetPath(spare.ID, "/"),
		map[string]any{"is_main_character": true, "tear_position": 2})
	require.Equalf(t, http.StatusOK, code, "%v", body)
	h.sendMarker()

	fromNewPage := newPage.framesUntilMarker(t)
	fromOldTab := oldTab.framesUntilMarker(t)
	require.Greater(t, len(fromNewPage), 1, "a swap says several things, or this test shows nothing")
	require.EqualValues(t, 1, newPage.batches.Load(), "a move reaches a page that asked for the new form as one frame")
	require.Zero(t, oldTab.batches.Load(), "an old tab never asks for it, and is never sent it")

	require.Len(t, fromOldTab, len(fromNewPage))
	for i := range fromNewPage {
		require.Equal(t, fromNewPage[i].Type, fromOldTab[i].Type, "message %d", i)
		require.JSONEq(t, mustJSON(t, fromNewPage[i].Payload), mustJSON(t, fromOldTab[i].Payload), "message %d", i)
	}
}

func mustJSON(t *testing.T, v any) string {
	t.Helper()
	b, err := json.Marshal(v)
	require.NoError(t, err)
	return string(b)
}
