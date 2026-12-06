//go:build integration

// handler/shake_up_announce_race_integration_test.go — two Shake-Up announces landing at
// once (a double-tap, a retry). Announce used to check for an open spend and insert one
// with nothing between the two, so both could succeed: two open spends, two base tokens
// burned, two log posts, one of the spends stranded. Migration 065's unique index and the
// announce's transaction leave exactly one winner. Each round is a fresh game.
package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	gamepkg "uneasy/game"
	"uneasy/gametest"
)

// announceCall is a bare announce as playerIdx, with no board guard (see
// postConcurrently: the guard blames a request for another request's writes). What the
// loser must not do is checked by the test: tokens, spends and log posts.
func (h *shakeUpSpendHarness) announceCall(playerIdx int) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		buf, err := json.Marshal(map[string]any{"option_key": gamepkg.ShakeUpOptBumpKnowledge})
		if err != nil {
			panic(err)
		}
		req := httptest.NewRequest(
			http.MethodPost,
			fmt.Sprintf("/api/tables/%d/shake-up/spend", h.gameID()),
			bytes.NewReader(buf),
		)
		req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[playerIdx]})
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.router.ServeHTTP(rec, req)
		out := map[string]any{}
		if rec.Body.Len() > 0 {
			_ = json.Unmarshal(rec.Body.Bytes(), &out)
		}
		return rec.Code, out
	}
}

// openSpendCount counts the game's spends that are neither committed nor abandoned.
func (h *shakeUpSpendHarness) openSpendCount(t *testing.T) int {
	t.Helper()
	var n int
	require.NoError(t, harnessPool.QueryRow(context.Background(),
		`SELECT count(*) FROM shake_up_spends
		 WHERE game_id = $1 AND committed_at IS NULL AND abandoned_at IS NULL`, h.gameID()).Scan(&n))
	return n
}

// The spender double-taps. Exactly one announce wins; the other is a 409 that burned
// nothing and posted nothing.
func TestShakeUpAnnounce_DoubleTapTogether(t *testing.T) {
	for round := range raceRounds {
		t.Run(fmt.Sprintf("round %d", round), func(t *testing.T) {
			h := newShakeUpSpendHarness(t, 3,
				gametest.WithShakeUpStep(gamepkg.ShakeUpStepSpending), gametest.WithShakeUpTokens(5))
			s := h.currentActorIdx(t)

			res := fireTogether(h.announceCall(s), h.announceCall(s))

			codes := []int{res[0].code, res[1].code}
			assert.ElementsMatch(t, []int{http.StatusOK, http.StatusConflict}, codes,
				"one announce wins and one is refused: %v / %v", res[0].body, res[1].body)
			assert.Equal(t, 1, h.openSpendCount(t), "exactly one open spend")

			tokens, err := h.q.GetShakeUpTokens(context.Background(), h.seeded.Players[s].ID)
			require.NoError(t, err)
			assert.EqualValues(t, 4, tokens, "one base token burned, not two")

			posts, err := h.q.ListGamePosts(context.Background(), h.gameID())
			require.NoError(t, err)
			announced := 0
			for _, p := range posts {
				if p.SystemCode != nil && *p.SystemCode == "shake_up.spend_announced" {
					announced++
				}
			}
			assert.Equal(t, 1, announced, "one announcement in the log")
		})
	}
}
