//go:build integration

// handler/shake_up_rounds_integration_test.go — reacting to a Shake-Up spend is sealed rounds
// (owner, 2026-12-03; RULINGS "Shake-Up", ADR-008's amendment), driven through the real HTTP
// routes: a two-round spend end to end, what an open round shows each seat (nothing of anyone
// else's pick, on the snapshot, the socket and the log), taking a pick back, and what a pick is
// refused for. The resolution's arithmetic is table-tested in game/shake_up_test.go.
package handler

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/gametest"
	"uneasy/model"
)

// A spend that goes two rounds: a raise met by a counteract opens a second round (cost unchanged,
// tokens burned on both sides), then a raise nobody answers closes the window. Checks the tokens
// at each step, the one log line per round ("Round N:" only because a second round opened), the
// rounds the snapshot reveals, and the spender's Pay on the extra the last round left.
func TestShakeUpRounds_TwoRoundSpendEndToEnd(t *testing.T) {
	g := newGateRound(t)
	h := g.h

	// Round 1: a raises 2, b counteracts up to 2 raises. Both spend 2, the cost stays at the base.
	g.pickOK(t, g.a, 2)
	status, body := h.commit(t, g.s, g.spendID)
	assert.Equal(t, http.StatusConflict, status, "the spender can't commit while a round is open: %v", body)
	resp := g.pickOK(t, g.b, -2)
	assert.Equal(t, true, resp["resolved"])
	assert.Equal(t, true, resp["next_round"], "tokens were spent on both sides and both hold more")
	assert.EqualValues(t, 3, g.tokens(t, g.a))
	assert.EqualValues(t, 3, g.tokens(t, g.b))

	open := h.openSpendPayload(t, g.s)
	assert.EqualValues(t, 2, asInt64(t, open["round"]))
	assert.Equal(t, true, open["round_open"])
	assert.EqualValues(t, 0, asInt64(t, open["extra"]))
	assert.EqualValues(
		t,
		5,
		asInt64(t, open["cant_afford"]),
		"the spender holds 4: 5 is the first extra they can't pay",
	)
	assert.ElementsMatch(t, []int64{g.id(g.a), g.id(g.b)}, pendingReactorIDs(t, open), "everyone is asked again")
	rounds := open["rounds"].([]any)
	require.Len(t, rounds, 1)
	r1 := rounds[0].(map[string]any)
	assert.EqualValues(t, 0, asInt64(t, r1["start_extra"]))
	assert.EqualValues(t, 0, asInt64(t, r1["end_extra"]))
	picks := r1["picks"].([]any)
	require.Len(t, picks, 2, "a finished round is public in full")
	for _, raw := range picks {
		p := raw.(map[string]any)
		assert.EqualValues(t, 2, asInt64(t, p["spent"]))
		assert.EqualValues(t, 0, asInt64(t, p["kept"]))
		if asInt64(t, p["player_id"]) == g.id(g.b) {
			assert.EqualValues(t, -2, asInt64(t, p["move"]))
			assert.EqualValues(t, 2, asInt64(t, p["counter"]))
			assert.Equal(t, "raises", p["counter_against"])
		}
	}

	// Round 2: a raises 1, b lets it stand. Only the raising side spent: the window closes at +1.
	resp = g.pickOK(t, g.a, 1)
	assert.Equal(t, false, resp["resolved"])
	resp = g.pickOK(t, g.b, 0)
	assert.Equal(t, true, resp["resolved"])
	assert.Equal(t, false, resp["next_round"])
	assert.EqualValues(t, 2, g.tokens(t, g.a))
	assert.EqualValues(t, 3, g.tokens(t, g.b))

	open = h.openSpendPayload(t, g.s)
	assert.Equal(t, true, open["commit_ready"])
	assert.Equal(t, false, open["round_open"])
	assert.EqualValues(t, 1, asInt64(t, open["extra"]), "the extra the spender pays")
	assert.Len(t, open["rounds"].([]any), 2)
	assert.Empty(t, open["picked_ids"], "a closed window has no open round")

	status, body = h.commitWithIntent(t, g.s, g.spendID, "pay")
	require.Equal(t, http.StatusOK, status, body)
	assert.EqualValues(t, 2, asInt64(t, body["final_cost"]))
	assert.EqualValues(t, 3, g.tokens(t, g.s), "4 after the announce, 1 for the extra")

	posts := postsWithCode(t, h.q, h.gameID(), "shake_up.round")
	require.Len(t, posts, 2, "one line per round")
	assert.True(t, strings.HasPrefix(posts[0].Body, "Round 1: "), posts[0].Body)
	assert.True(t, strings.HasPrefix(posts[1].Body, "Round 2: "), posts[1].Body)
	assert.Contains(t, posts[0].Body, "another round begins")
	assert.NotContains(t, posts[1].Body, "another round")
}

// Only the tokens that took effect are spent. CAN'T AFFORD is 3 (the spender holds 2 after the
// base): a raises 3 and b raises 2, but the extra stops at 3, so 3 of the 5 offered are spent,
// split evenly (b's 2 is not capped at 1), with a paying the remainder for having offered more.
// The log says so, and nothing is refunded because nothing was spent.
func TestShakeUpRounds_OnlyTheTokensThatTookEffectAreSpent(t *testing.T) {
	g := newGateRound(t)
	// Re-seed the pools after the announce: the spender holds 2 (so CAN'T AFFORD is 3).
	setShakeUpTokens(t, g.h.q, g.h.gameID(), g.h.seeded.Players, func() []int16 {
		a := make([]int16, 3)
		a[g.s], a[g.a], a[g.b] = 2, 5, 5
		return a
	}())

	require.EqualValues(t, 3, asInt64(t, g.h.openSpendPayload(t, g.s)["cant_afford"]))
	g.pickOK(t, g.a, 3)
	resp := g.pickOK(t, g.b, 2)
	assert.Equal(t, false, resp["next_round"], "only the raising side spent")
	// The pick that resolved the round answers with what it spent, not a null.
	mine, ok := resp["pick"].(map[string]any)
	require.True(t, ok, "pick: %v", resp["pick"])
	assert.EqualValues(t, 1, asInt64(t, mine["spent"]))
	assert.EqualValues(t, 1, asInt64(t, mine["kept"]))

	assert.EqualValues(t, 3, g.spend(t).Extra, "the extra stopped at CAN'T AFFORD")
	assert.EqualValues(t, 5-2, g.tokens(t, g.a), "a pays the remainder: they offered the most")
	assert.EqualValues(t, 5-1, g.tokens(t, g.b))
	post := postsWithCode(t, g.h.q, g.h.gameID(), "shake_up.round")
	require.Len(t, post, 1)
	assert.Contains(t, post[0].Body, "offered 3; what took effect was shared evenly, so 1 of")
	assert.Contains(t, post[0].Body, "offered 2; what took effect was shared evenly, so 1 of")

	// The extra is past what the spender can pay: Abandon is forced.
	status, body := g.h.commitWithIntent(t, g.s, g.spendID, "pay")
	assert.Equal(t, http.StatusConflict, status, body)
	status, body = g.h.commitWithIntent(t, g.s, g.spendID, "abandon")
	require.Equal(t, http.StatusOK, status, body)
	assert.Equal(t, true, body["forced"])
}

// ── Hidden information ───────────────────────────────────────────────────────

// An open round's pick reaches nobody but its picker. a picks a raise (b is still to pick): a
// non-picker (the spender, and b) gets only "a has picked" from the snapshot, never what, and
// the log holds nothing; the picker sees their own pick back.
func TestShakeUpRounds_AnOpenPickIsSealedFromEverySeatButItsOwn(t *testing.T) {
	g := newGateRound(t)
	g.pickOK(t, g.a, 3)

	for _, seat := range []struct {
		name string
		idx  int
	}{{"the spender", g.s}, {"the other reactor", g.b}} {
		status, body := g.h.do(t, seat.idx, "GET", fmt.Sprintf("/api/tables/%d/shake-up", g.h.gameID()), nil)
		require.Equal(t, http.StatusOK, status)
		open := asMap(t, body, "open_spend")
		assert.ElementsMatch(t, []any{float64(g.id(g.a))}, open["picked_ids"].([]any),
			"%s sees who has picked", seat.name)
		assert.Nil(t, open["my_pick"], seat.name)
		assert.Empty(t, open["rounds"], "%s: the round hasn't resolved", seat.name)
		raw, err := json.Marshal(body)
		require.NoError(t, err)
		for _, leak := range []string{`"move"`, `"raise"`, `"lower"`, `"counter"`, `"spent"`} {
			assert.NotContains(t, string(raw), leak, "%s must learn nothing of a's pick (%s)", seat.name, leak)
		}
	}

	// The picker sees their own.
	open := g.h.openSpendPayload(t, g.a)
	mine := asMap(t, open, "my_pick")
	assert.EqualValues(t, 3, asInt64(t, mine["move"]))
	assert.EqualValues(t, 3, asInt64(t, mine["raise"]))
	assert.Nil(t, mine["spent"], "nothing is spent until the round resolves")

	// The log has nothing of it yet.
	assert.Zero(t, g.postsWith(t, "shake_up.round"))
	posts, err := g.h.q.ListGamePosts(t.Context(), g.h.gameID())
	require.NoError(t, err)
	for _, p := range posts {
		assert.NotContains(t, p.Body, "raises by 3", "no post may carry a sealed pick")
	}

	// The same pick, revealed by the last pick in, is public to every seat.
	g.pickOK(t, g.b, 0)
	for _, idx := range []int{g.s, g.b} {
		open = g.h.openSpendPayload(t, idx)
		round := open["rounds"].([]any)[0].(map[string]any)
		var found bool
		for _, raw := range round["picks"].([]any) {
			p := raw.(map[string]any)
			if asInt64(t, p["player_id"]) == g.id(g.a) {
				found = true
				assert.EqualValues(t, 3, asInt64(t, p["move"]))
			}
		}
		assert.True(t, found, "the resolved round is public in full")
	}
}

// The socket tells the table that a has picked and nothing more; the round's contents travel in
// the one event the last pick sends, carrying every pick and every charge.
func TestShakeUpRounds_TheSocketNeverCarriesAnOpenPick(t *testing.T) {
	g := newGateRound(t)
	watchers := map[string]*wsClient{
		"the spender":       connectGameWS(t, g.h.router, g.h.gameID(), g.h.tokens[g.s]),
		"the other reactor": connectGameWS(t, g.h.router, g.h.gameID(), g.h.tokens[g.b]),
	}
	sendShakeUpMarker(g.h)
	for _, w := range watchers {
		w.typesUntilMarker(t)
	}

	g.pickOK(t, g.a, 3)
	sendShakeUpMarker(g.h)
	for name, w := range watchers {
		frames := w.framesUntilMarker(t)
		require.Len(t, frames, 1, "%s: one event for one pick", name)
		assert.Equal(t, model.EventShakeUpPicked, frames[0].Type)
		raw, err := json.Marshal(frames[0].Payload)
		require.NoError(t, err)
		assert.JSONEq(t, fmt.Sprintf(`{"spend_id":%d,"round":1,"player_id":%d}`, g.spendID, g.id(g.a)), string(raw),
			"%s: who has picked, and nothing else", name)
	}

	// A pick taken back is announced the same way, with no contents either.
	status, body := g.h.withdraw(t, g.a, g.spendID, 1)
	require.Equal(t, http.StatusOK, status, body)
	sendShakeUpMarker(g.h)
	for name, w := range watchers {
		frames := w.framesUntilMarker(t)
		require.Len(t, frames, 1, name)
		assert.Equal(t, model.EventShakeUpPickWithdrawn, frames[0].Type)
	}

	// The last pick in sends the revealed round, once.
	g.pickOK(t, g.a, 3)
	g.pickOK(t, g.b, -1)
	sendShakeUpMarker(g.h)
	for name, w := range watchers {
		frames := w.framesUntilMarker(t)
		var types []string
		var resolved []model.WSMessage
		for _, f := range frames {
			types = append(types, f.Type)
			if f.Type == model.EventShakeUpRoundResolved {
				resolved = append(resolved, f)
			}
		}
		assert.Equal(t, 1, countOf(types, model.EventShakeUpPicked), "%s: the first pick: %v", name, types)
		require.Len(t, resolved, 1, "%s: the round resolves once: %v", name, types)
		raw, err := json.Marshal(resolved[0].Payload)
		require.NoError(t, err)
		assert.Contains(t, string(raw), `"move":3`, "%s: the revealed round carries the picks", name)
		assert.Contains(t, string(raw), `"spent":`, "%s: and what they were charged", name)
	}
}

// ── Taking a pick back ───────────────────────────────────────────────────────

// A withdrawn pick puts the player back in the who-line, burns nothing, and may be replaced by a
// new pick; the round resolves on the last pick standing.
func TestShakeUpRounds_AWithdrawnPickPutsThePlayerBackInTheWhoLine(t *testing.T) {
	g := newGateRound(t)
	g.pickOK(t, g.a, 1)
	require.Equal(t, []int64{g.id(g.b)}, g.waitees(t), "a has picked")
	require.Equal(t, []int64{g.id(g.b)}, pendingReactorIDs(t, g.h.openSpendPayload(t, g.s)))

	status, body := g.h.withdraw(t, g.a, g.spendID, 1)
	require.Equal(t, http.StatusOK, status, body)
	assert.ElementsMatch(t, []int64{g.id(g.a), g.id(g.b)}, g.waitees(t), "a is back in the who-line")
	assert.Empty(t, g.pickedIDs(t, 1))
	assert.EqualValues(t, 5, g.tokens(t, g.a))
	assert.Nil(t, g.h.openSpendPayload(t, g.a)["my_pick"])

	// Nothing to take back twice.
	status, body = g.h.withdraw(t, g.a, g.spendID, 1)
	assert.Equal(t, http.StatusConflict, status, body)
	assert.Contains(t, fmt.Sprint(body["error"]), "no pick")

	// A new pick is an ordinary one, and the round resolves on it.
	g.pickOK(t, g.a, 0)
	resp := g.pickOK(t, g.b, 0)
	assert.Equal(t, true, resp["resolved"])
	assert.Zero(t, g.tokens(t, g.a)-5, "letting it stand cost nothing")
}

// ── What a pick is refused for ───────────────────────────────────────────────

func TestShakeUpRounds_PickRefusals(t *testing.T) {
	g := newGateRound(t)
	round := g.spend(t).Round

	for _, c := range []struct {
		name   string
		status int
		do     func() (int, map[string]any)
		want   string
	}{
		{"the spender", http.StatusForbidden, g.pickCall(g.s, round, 0), "spender"},
		{"more than the picker holds", http.StatusConflict, g.pickCall(g.a, round, 6), "only have 5"},
		{"a lower past the picker's tokens", http.StatusConflict, g.pickCall(g.a, round, -6), "only have 5"},
		// -MinInt64 overflows back to itself and int16() wraps, so each would slip past the pool
		// check and be stored as another pick (0, a silent "let it stand") if not refused first.
		{"a move beyond int64's negative end", http.StatusBadRequest, g.pickCall(g.a, round, math.MinInt64), "out of range"},
		{"a move past int16", http.StatusBadRequest, g.pickCall(g.a, round, math.MaxInt16+1), "out of range"},
		{"a move that wraps to zero in int16", http.StatusBadRequest, g.pickCall(g.a, round, 1<<16), "out of range"},
		{"a round that hasn't opened", http.StatusConflict, g.pickCall(g.a, round+1, 1), "already resolved"},
		{"no round at all", http.StatusBadRequest, g.postShakeUp(g.a, "pick", map[string]any{"spend_id": g.spendID, "move": 1}), "round is required"},
		{"a spend that isn't there", http.StatusNotFound, g.postShakeUp(g.a, "pick",
			map[string]any{"spend_id": g.spendID + 9999, "round": 1, "move": 1}), "not found"},
		{"a withdraw with nothing picked", http.StatusConflict, g.withdrawCall(g.a, round), "no pick"},
		{"the spender's withdraw", http.StatusForbidden, g.withdrawCall(g.s, round), "spender"},
	} {
		status, body := c.do()
		assert.Equal(t, c.status, status, "%s: %v", c.name, body)
		assert.Contains(t, fmt.Sprint(body["error"]), c.want, c.name)
	}
	assert.Empty(t, g.picks(t), "a refusal stores nothing")

	// A second pick in a round is refused until the first is taken back, and the first stands.
	g.pickOK(t, g.a, 1)
	status, body := g.h.adjust(t, g.a, g.spendID, 2)
	assert.Equal(t, http.StatusConflict, status, body)
	assert.Contains(t, fmt.Sprint(body["error"]), "already picked")
	require.Len(t, g.picks(t), 1)
	assert.EqualValues(t, 1, g.picks(t)[0].Move)
}

// A player holding no tokens has no pick to make, and a window with nobody holding tokens is
// closed from the start: the spender may commit at once and every pick is refused.
func TestShakeUpRounds_NobodyHoldsTokens(t *testing.T) {
	h := newShakeUpSpendHarness(t, 3,
		gametest.WithShakeUpStep(gamepkg.ShakeUpStepSpending), gametest.WithShakeUpTokens(5))
	ctx := t.Context()
	s := h.currentActorIdx(t)
	amounts := make([]int16, 3)
	amounts[s] = 2
	setShakeUpTokens(t, h.q, h.gameID(), h.seeded.Players, amounts)
	spendID := h.announce(t, s, map[string]any{"option_key": gamepkg.ShakeUpOptBumpKnowledge})

	open := h.openSpendPayload(t, s)
	assert.Equal(t, true, open["commit_ready"], "nobody has a token to react with")
	assert.Equal(t, false, open["round_open"])
	for i := range h.seeded.Players {
		if i == s {
			continue
		}
		status, body := h.adjust(t, i, spendID, 0)
		assert.Equal(t, http.StatusConflict, status, body)
	}
	status, body := h.commit(t, s, spendID)
	require.Equal(t, http.StatusOK, status, body)
	rounds, err := h.q.ListRoundsForSpend(ctx, spendID)
	require.NoError(t, err)
	assert.Empty(t, rounds, "no one picked, so no round was ever resolved")
}

// Tokens never go below zero because the query refuses, not because its callers check first.
func TestShakeUpRounds_TokensCannotGoNegative(t *testing.T) {
	g := newGateRound(t)
	ctx := t.Context()
	before := g.tokens(t, g.a)
	_, err := g.h.q.SubShakeUpTokens(ctx, dbgen.SubShakeUpTokensParams{ID: g.id(g.a), ShakeUpTokens: before + 1})
	require.Error(t, err, "a burn bigger than the pool matches no row")
	assert.Equal(t, before, g.tokens(t, g.a), "the pool is untouched")
	_, err = g.h.q.SubShakeUpTokens(ctx, dbgen.SubShakeUpTokensParams{ID: g.id(g.a), ShakeUpTokens: before})
	require.NoError(t, err, "burning exactly the pool is fine")
	assert.EqualValues(t, 0, g.tokens(t, g.a))
}

// A tab still running the screen from before sealed rounds reads openSpend.adjustments.length and
// passes.length on every refresh; missing arrays would crash it instead of showing a stale screen.
func TestShakeUpRounds_SnapshotKeepsTheLegacyArraysForOldTabs(t *testing.T) {
	g := newGateRound(t)
	open := g.h.openSpendPayload(t, g.s)
	assert.Equal(t, []any{}, open["adjustments"])
	assert.Equal(t, []any{}, open["passes"])
}

// A reactor who holds no tokens (while the window is open for someone else) can't pick.
func TestShakeUpRounds_AReactorWithNoTokensCannotPick(t *testing.T) {
	g := newGateRound(t)
	ctx := t.Context()
	// b is out of tokens: the window waits on a alone.
	_, err := g.h.q.SubShakeUpTokens(ctx, dbgen.SubShakeUpTokensParams{ID: g.id(g.b), ShakeUpTokens: 5})
	require.NoError(t, err)
	require.Equal(t, []int64{g.id(g.a)}, g.waitees(t))

	status, body := g.h.adjust(t, g.b, g.spendID, 0)
	assert.Equal(t, http.StatusConflict, status, body)
	assert.Contains(t, fmt.Sprint(body["error"]), "no tokens")

	resp := g.pickOK(t, g.a, 1)
	assert.Equal(t, true, resp["resolved"], "a's pick was the last one needed")
}
