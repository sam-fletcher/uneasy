//go:build integration

// handler/posts_anchor_integration_test.go — the two ways GET /posts/anchor is asked by the
// Public Record's pips (owner, 2026-12-27, DECISIONS "The Prologue's chat"): a Prologue round
// and a Shake-Up act; window=1, which answers with the window around the post too; and a
// counter-propaganda's line, which can be tapped before the post it asks for exists.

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

// A counter-propaganda is on the record before its "is resolving" line, which waits for the
// parent's close. Until then the jump lands on the parent's line announcing it (owner, 2026-12-27).
func TestPostAnchor_CounterPropagandaBeforeItsOwnLine(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := t.Context()
	resolving := func(planID int64) (int, int64) {
		t.Helper()
		query := fmt.Sprintf("code=plan.resolving&plan_id=%d", planID)
		return anchor(t, h.router, h.tokens[0], h.tg.Game.ID, query)
	}
	lineOf := func(planID int64, like string) (id int64) {
		t.Helper()
		require.NoError(t, h.pool.QueryRow(ctx,
			`SELECT id FROM scene_posts WHERE plan_id = $1 AND body LIKE $2`, planID, like).Scan(&id))
		return id
	}
	landsOn := func(planID, want int64, when string) {
		t.Helper()
		code, id := resolving(planID)
		require.Equal(t, http.StatusOK, code, when)
		assert.Equal(t, want, id, when)
	}

	plan, prepIdx := spPrepared(t, h)
	code, _ := resolving(plan.ID)
	require.Equal(t, http.StatusNotFound, code, "no counter-propaganda, and no line yet")

	peerID := h.seedPeer(prepIdx, "peer to give")
	roll := h.resolveAndCast(plan.ID)
	interfererIdx := (prepIdx + 1) % 3
	_, err := h.q.CreateDiceRollDie(ctx, dbgen.CreateDiceRollDieParams{
		RollID: roll.ID, PlayerID: h.tg.Players[interfererIdx].ID, IsInterference: true,
	})
	require.NoError(t, err)
	h.forceRoll(roll.ID, "mar", 0)
	h.makeChoice(plan.ID, "mar", []string{spOptGivePeer, spOptCounterProp})
	child := *loadResolutionData(mustPlan(t, h, plan.ID).ResolutionData).SpreadPropaganda.RecursivePlanID

	announced := lineOf(plan.ID, "%was the top interferer%")
	parentResolving := lineOf(plan.ID, "%is resolving.")
	landsOn(child, announced, "the parent owes a step")
	landsOn(plan.ID, parentResolving, "the parent's own line, as ever")

	// The counter is looked up by its id alone, so ask for it from another game.
	other, elsewhere, _ := seedNPlayers(t, h.q, "elsewhere", 2)
	code, _ = anchor(t, h.router, sessionFor(t, h.q, elsewhere[0].AccountID), other.ID,
		fmt.Sprintf("code=plan.resolving&plan_id=%d", child))
	assert.Equal(t, http.StatusNotFound, code, "a plan of another game")

	broken := readRoute{
		"GET", fmt.Sprintf("/api/tables/%d/posts/anchor?code=plan.resolving&plan_id=%d", h.tg.Game.ID, child),
		"", h.tokens[0],
	}
	query := &failingQuery{pool: h.pool, name: "FindCounterPropagandaAnchor"}
	status, _, raw := broken.send(t, h.pool, query)
	require.True(t, query.ran, "the read never ran, so this proves nothing: %s", raw)
	assert.Equal(t, http.StatusInternalServerError, status, "a failed read is not \"no line\": %s", raw)

	// Announced before the line carried the counter's id.
	_, err = h.pool.Exec(ctx,
		`UPDATE scene_posts SET system_data = system_data - 'counter_plan_id' WHERE id = $1`, announced)
	require.NoError(t, err)
	landsOn(child, parentResolving, "an older game")
	_, err = h.pool.Exec(ctx,
		`UPDATE scene_posts SET system_data = system_data || jsonb_build_object('counter_plan_id', $2::BIGINT)
		  WHERE id = $1`, announced, child)
	require.NoError(t, err)

	code, body := h.post(prepIdx, spPath(plan.ID, "give-peer"), map[string]any{
		"peer_asset_id": peerID, "to_player_id": h.tg.Players[interfererIdx].ID,
	})
	require.Equalf(t, http.StatusOK, code, "give-peer: %v", body)
	own := lineOf(child, "%is resolving.")
	landsOn(child, own, "the parent has closed")

	// Over, and with no line of its own.
	code, body = h.post(interfererIdx, spPath(child, "sp-decline-counter"), nil)
	require.Equalf(t, http.StatusOK, code, "decline: %v", body)
	_, err = h.pool.Exec(ctx, `DELETE FROM scene_posts WHERE id = $1`, own)
	require.NoError(t, err)
	landsOn(child, announced, "declined, with no line of its own")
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
