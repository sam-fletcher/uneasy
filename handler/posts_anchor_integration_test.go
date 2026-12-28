//go:build integration

// handler/posts_anchor_integration_test.go — the two ways GET /posts/anchor is asked by the
// Public Record's pips (owner, 2026-12-27, DECISIONS "The Prologue's chat"): a Prologue round
// and a Shake-Up act; and window=1, which answers with the window around the post too.

package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// anchor asks as the player holding token; postID is 0 unless it answered 200.
func anchor(
	t *testing.T, router http.Handler, token string, gameID int64, query string,
) (code int, postID int64) {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/tables/%d/posts/anchor?%s", gameID, query), nil)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: token})
	rec := httptest.NewRecorder()
	serveGuarded(t, router, rec, req)
	var out struct {
		PostID int64 `json:"post_id"`
	}
	if rec.Code == http.StatusOK {
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &out))
	}
	return rec.Code, out.PostID
}

func sessionFor(t *testing.T, q *dbgen.Queries, accountID int64) string {
	t.Helper()
	tok, err := db.NewCookieToken()
	require.NoError(t, err)
	_, err = q.CreateSession(t.Context(), dbgen.CreateSessionParams{Token: tok, AccountID: accountID})
	require.NoError(t, err)
	return tok
}

// claimRound makes every player's claim of one round (1-3), from the dev seeds' pick list.
func claimRound(t *testing.T, h *roundsHarness, round, players int) {
	t.Helper()
	for seat := range players {
		pick := devProloguePicks[round-1][seat]
		tile := gamepkg.FindPrologueChoiceByID(pick.sheet, pick.tile)
		require.NotNil(t, tile, "%s %s", pick.sheet, pick.tile)
		h.expectOK(claimReq{player: seat, sheet: pick.sheet, tile: *tile})
	}
}

// firstClaimLine is the id of the first line of the round's first claim: the claims are posted in
// order, each opening with its tile's asset.
func firstClaimLine(t *testing.T, h *roundsHarness, round, players int) int64 {
	t.Helper()
	var opening []int64
	for _, p := range h.posts() {
		if p.SystemCode == nil || *p.SystemCode != "asset.created" {
			continue
		}
		var data struct {
			TileID string `json:"tile_id"`
		}
		require.NoError(t, json.Unmarshal(p.SystemData, &data))
		if data.TileID != "" {
			opening = append(opening, p.ID)
		}
	}
	require.Greater(t, len(opening), (round-1)*players, "round %d has a claim", round)
	return opening[(round-1)*players]
}

func postOf(t *testing.T, h *roundsHarness, code, key, value string) int64 {
	t.Helper()
	for _, p := range h.posts() {
		if p.SystemCode == nil || *p.SystemCode != code {
			continue
		}
		var data map[string]any
		require.NoError(t, json.Unmarshal(p.SystemData, &data))
		if fmt.Sprint(data[key]) == value {
			return p.ID
		}
	}
	require.Failf(t, "no post", "%s with %s=%s", code, key, value)
	return 0
}

func TestPostAnchor_PrologueRounds(t *testing.T) {
	const n = 2
	h := newRoundsHarness(t, n)
	token := sessionFor(t, h.q, h.players[0].AccountID)
	ask := func(round int) (int, int64) {
		return anchor(t, h.router, token, h.game.ID, fmt.Sprintf("prologue_round=%d", round))
	}

	code, _ := ask(1)
	assert.Equal(t, http.StatusNotFound, code, "nothing has been said yet")

	broadcastPhaseChange(t.Context(), h.q, hub.NewManager(), h.game.ID, model.PhasePrologue)
	claimRound(t, h, 1, n)

	code, id := ask(1)
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, postOf(t, h, "phase.changed", "phase", "prologue"), id, "Prologue begins, not a claim")
	code, id = ask(2)
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, postOf(t, h, roundStartedCode, "round", "2"), id)
	code, _ = ask(3)
	assert.Equal(t, http.StatusNotFound, code, "round 3 has not begun")

	claimRound(t, h, 2, n)
	code, id = ask(2)
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, postOf(t, h, roundStartedCode, "round", "2"), id, "the opening line, not its claims")
	code, id = ask(3)
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, postOf(t, h, roundStartedCode, "round", "3"), id)
}

// A table whose rounds opened before 2026-12-24 has no "Round N" line, and a seeded one no
// "Prologue begins": the pip lands on the first line of the round's first claim.
func TestPostAnchor_PrologueRoundWithNoOpeningLineLandsOnItsFirstClaim(t *testing.T) {
	const n = 3
	h := newRoundsHarness(t, n)
	token := sessionFor(t, h.q, h.players[0].AccountID)
	claimRound(t, h, 1, n)
	claimRound(t, h, 2, n)
	claimRound(t, h, 3, n)
	_, err := h.pool.Exec(t.Context(),
		"DELETE FROM scene_posts WHERE game_id = $1 AND system_code = $2", h.game.ID, roundStartedCode)
	require.NoError(t, err)

	for round := 1; round <= prologueRounds; round++ {
		code, id := anchor(t, h.router, token, h.game.ID, fmt.Sprintf("prologue_round=%d", round))
		require.Equal(t, http.StatusOK, code, "round %d", round)
		assert.Equal(t, firstClaimLine(t, h, round, n), id, "round %d", round)
	}
}

// A Shake-Up's three acts, posted by the emitters the game uses.
func TestPostAnchor_ShakeUpActs(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	seeded := newShakeUpGame(t, q, 2)
	manager := hub.NewManager()
	router := mountedRouter(db.NewStore(pool), manager)
	token := sessionFor(t, q, seeded.Players[0].AccountID)
	ctx := t.Context()
	ask := func(act string) (int, int64) {
		return anchor(t, router, token, seeded.Game.ID, "shake_up_act="+act)
	}
	newest := func() int64 {
		posts, err := q.ListGamePosts(ctx, seeded.Game.ID)
		require.NoError(t, err)
		var id int64
		for _, p := range posts {
			id = max(id, p.ID)
		}
		return id
	}

	code, _ := ask("esteem")
	assert.Equal(t, http.StatusNotFound, code, "nothing has been said yet")

	broadcastPhaseChange(ctx, q, manager, seeded.Game.ID, model.PhaseShakeUp)
	began := newest()
	code, id := ask("esteem")
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, began, id, "a Shake-Up entered before 2026-10-30 has no Esteem line")

	EmitShakeUpCategory(ctx, q, manager, seeded.Game.ID, gamepkg.ShakeUpCategoryEsteem)
	esteem := newest()
	code, id = ask("esteem")
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, esteem, id, "the act's own line wins")

	code, _ = ask("knowledge")
	assert.Equal(t, http.StatusNotFound, code, "Knowledge has not begun")
	EmitShakeUpCategory(ctx, q, manager, seeded.Game.ID, gamepkg.ShakeUpCategoryKnowledge)
	knowledge := newest()
	EmitShakeUpCategory(ctx, q, manager, seeded.Game.ID, gamepkg.ShakeUpCategoryPower)
	power := newest()
	for act, want := range map[string]int64{"knowledge": knowledge, "power": power} {
		code, id = ask(act)
		require.Equal(t, http.StatusOK, code, act)
		assert.Equal(t, want, id, act)
	}
}

// window=1 answers with the post and what ?around= gives for it, so a jump asks once. Without it
// the answer is the id alone, which a tab still on older code reads.
func TestPostAnchor_WithItsWindow(t *testing.T) {
	const n = 2
	h := newRoundsHarness(t, n)
	token := sessionFor(t, h.q, h.players[0].AccountID)
	talk := func() {
		for range defaultPageLimit {
			_, err := h.q.CreatePlayerMessage(t.Context(), dbgen.CreatePlayerMessageParams{
				GameID: h.game.ID, AuthorID: &h.players[1].ID, Body: "talk", MentionedPlayerIds: []int64{},
			})
			require.NoError(t, err)
		}
	}
	// More than half a window on each side of round 2's opening line.
	talk()
	claimRound(t, h, 1, n)
	claimRound(t, h, 2, n)
	talk()

	get := func(path string) (int, map[string]any) {
		req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/tables/%d/%s", h.game.ID, path), nil)
		req.AddCookie(&http.Cookie{Name: "player_token", Value: token})
		rec := httptest.NewRecorder()
		serveGuarded(t, h.router, rec, req)
		var out map[string]any
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &out))
		return rec.Code, out
	}

	code, alone := get("posts/anchor?prologue_round=2")
	require.Equal(t, http.StatusOK, code)
	id := postOf(t, h, roundStartedCode, "round", "2")
	assert.Equal(t, map[string]any{"post_id": float64(id)}, alone, "the id alone")

	code, window := get(fmt.Sprintf("posts?around=%d", id))
	require.Equal(t, http.StatusOK, code)
	require.Len(t, window["posts"], defaultPageLimit, "a full window, so both ends are cut")
	assert.Equal(t, true, window["has_more_before"])
	assert.Equal(t, true, window["has_more_after"])

	code, both := get("posts/anchor?prologue_round=2&window=1")
	require.Equal(t, http.StatusOK, code)
	window["post_id"] = float64(id)
	assert.Equal(t, window, both)

	code, _ = get("posts/anchor?shake_up_act=esteem&window=1")
	assert.Equal(t, http.StatusNotFound, code, "nothing to land on is still a 404")
}

func TestPostAnchor_PipRefusals(t *testing.T) {
	h := newRoundsHarness(t, 2)
	token := sessionFor(t, h.q, h.players[0].AccountID)
	_, outsiders, _ := seedNPlayers(t, h.q, "outsiders", 2)
	outsider := sessionFor(t, h.q, outsiders[0].AccountID)
	claimRound(t, h, 1, 2)

	for _, query := range []string{"prologue_round=1", "prologue_round=1&window=1", "shake_up_act=esteem"} {
		code, _ := anchor(t, h.router, outsider, h.game.ID, query)
		assert.Equal(t, http.StatusForbidden, code, "%s: not at this table", query)
	}
	for _, query := range []string{
		"prologue_round=0", "prologue_round=4", "prologue_round=two", "prologue_round=",
		"shake_up_act=glory", "shake_up_act=",
	} {
		code, _ := anchor(t, h.router, token, h.game.ID, query)
		assert.Equal(t, http.StatusBadRequest, code, query)
	}
}
