//go:build integration

// handler/shake_up_gate_closes_integration_test.go — the Shake-Up reaction window closes the cost
// (owner, 2026-12-03, RULINGS "Shake-Up"): once the last round has resolved without opening
// another, picking and withdrawing are refused with a 409, and only the spender's pay-or-abandon
// is left. The race tests fire the requests at once, each round on a fresh game, and check what
// the table is left with: the round resolves once, with one log line and one charge.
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

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/gametest"
	"uneasy/model"
)

// gateRound is one fresh three-player game with a spend announced: the spender s and
// two reactors a and b, each holding 5 tokens (the spender 4 after the base cost).
type gateRound struct {
	h       *shakeUpSpendHarness
	s, a, b int
	spendID int64
}

func newGateRound(t *testing.T) *gateRound {
	t.Helper()
	h := newShakeUpSpendHarness(t, 3,
		gametest.WithShakeUpStep(gamepkg.ShakeUpStepSpending), gametest.WithShakeUpTokens(5))
	s := h.currentActorIdx(t)
	var others []int
	for i := range h.seeded.Players {
		if i != s {
			others = append(others, i)
		}
	}
	spendID := h.announce(t, s, map[string]any{"option_key": gamepkg.ShakeUpOptBumpKnowledge})
	return &gateRound{h: h, s: s, a: others[0], b: others[1], spendID: spendID}
}

// pickOK makes a pick in the spend's current round and requires 200.
func (g *gateRound) pickOK(t *testing.T, idx, move int) map[string]any {
	t.Helper()
	status, resp := g.h.adjust(t, idx, g.spendID, move)
	require.Equal(t, http.StatusOK, status, resp)
	return resp
}

// closeOnRaisedCost has a raise by one (a's) and b let it stand: only the raising side spent,
// so the window closes on a cost of 2 with the spender to pay or abandon.
func (g *gateRound) closeOnRaisedCost(t *testing.T) {
	t.Helper()
	g.pickOK(t, g.a, 1)
	g.pickOK(t, g.b, 0)
	require.Equal(t, true, g.h.openSpendPayload(t, g.s)["commit_ready"])
}

func (g *gateRound) tokens(t *testing.T, idx int) int16 {
	t.Helper()
	n, err := g.h.q.GetShakeUpTokens(context.Background(), g.h.seeded.Players[idx].ID)
	require.NoError(t, err)
	return n
}

// picks lists every stored pick of the spend, in the order they were made.
func (g *gateRound) picks(t *testing.T) []dbgen.ShakeUpPick {
	t.Helper()
	rows, err := g.h.q.ListPicksForSpend(context.Background(), g.spendID)
	require.NoError(t, err)
	return rows
}

func (g *gateRound) pickedIDs(t *testing.T, round int16) []int64 {
	t.Helper()
	rows, err := g.h.q.ListPicksForRound(context.Background(), dbgen.ListPicksForRoundParams{
		SpendID: g.spendID, Round: round,
	})
	require.NoError(t, err)
	out := make([]int64, len(rows))
	for i, p := range rows {
		out[i] = p.PlayerID
	}
	return out
}

func (g *gateRound) spend(t *testing.T) dbgen.ShakeUpSpend {
	t.Helper()
	sp, err := g.h.q.GetShakeUpSpend(context.Background(), g.spendID)
	require.NoError(t, err)
	return sp
}

func (g *gateRound) resolvedRounds(t *testing.T) []dbgen.ShakeUpRound {
	t.Helper()
	rows, err := g.h.q.ListRoundsForSpend(context.Background(), g.spendID)
	require.NoError(t, err)
	return rows
}

// postsWith counts the log posts of one system code in the game.
func (g *gateRound) postsWith(t *testing.T, code string) int {
	t.Helper()
	return len(postsWithCode(t, g.h.q, g.h.gameID(), code))
}

func (g *gateRound) waitees(t *testing.T) []int64 {
	t.Helper()
	ctx := context.Background()
	game, err := g.h.q.GetGameByID(ctx, g.h.gameID())
	require.NoError(t, err)
	w, _, err := computeShakeUpWaitees(ctx, g.h.q, g.h.gameID(), &game)
	require.NoError(t, err)
	return w
}

func (g *gateRound) id(idx int) int64 { return g.h.seeded.Players[idx].ID }

// postShakeUp is h.do without the board guard (see postConcurrently: the guard blames a
// request for another request's writes). What a refused request must not do is checked by
// the tests instead: tokens, picks, rounds and log posts are unchanged.
func (g *gateRound) postShakeUp(idx int, path string, body any) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		buf, err := json.Marshal(body)
		if err != nil {
			panic(err)
		}
		req := httptest.NewRequest(
			http.MethodPost,
			fmt.Sprintf("/api/tables/%d/shake-up/%s", g.h.gameID(), path),
			bytes.NewReader(buf),
		)
		req.AddCookie(&http.Cookie{Name: "player_token", Value: g.h.tokens[idx]})
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		g.h.router.ServeHTTP(rec, req)
		out := map[string]any{}
		if rec.Body.Len() > 0 {
			_ = json.Unmarshal(rec.Body.Bytes(), &out)
		}
		return rec.Code, out
	}
}

func (g *gateRound) pickCall(idx int, round int16, move int) func() (int, map[string]any) {
	return g.postShakeUp(idx, "pick", map[string]any{"spend_id": g.spendID, "round": round, "move": move})
}

func (g *gateRound) withdrawCall(idx int, round int16) func() (int, map[string]any) {
	return g.postShakeUp(idx, "withdraw", map[string]any{"spend_id": g.spendID, "round": round})
}

func (g *gateRound) commitCall(idx int, intent string) func() (int, map[string]any) {
	return g.postShakeUp(idx, "commit", map[string]any{"spend_id": g.spendID, "intent": intent})
}

// ── Sequential: the closed window fixes the cost ─────────────────────────────

// Once the last round has resolved and opened no other, a pick and a withdraw (of a pick that
// resolved with the round included) are each a 409 that changes nothing; the table then waits
// on the spender alone, who pays the cost as it was fixed.
func TestShakeUpGateClosed_PickAndWithdrawAreRefused(t *testing.T) {
	g := newGateRound(t)
	h := g.h
	require.ElementsMatch(t, []int64{g.id(g.a), g.id(g.b)}, g.waitees(t), "window open: the reactors")

	g.closeOnRaisedCost(t)
	require.Equal(t, []int64{g.id(g.s)}, g.waitees(t), "window closed: only the spender is left")

	tokensBefore := [3]int16{g.tokens(t, 0), g.tokens(t, 1), g.tokens(t, 2)}
	picksBefore, roundsBefore := len(g.picks(t)), len(g.resolvedRounds(t))
	postsBefore := g.postsWith(t, "shake_up.round")
	round := g.spend(t).Round

	for _, c := range []struct {
		name string
		do   func() (int, map[string]any)
	}{
		{"raise by a token-holder who picked", g.pickCall(g.a, round, 1)},
		{"lower by one who has not", g.pickCall(g.b, round, -1)},
		{"let it stand, a repeat", g.pickCall(g.b, round, 0)},
		{"withdraw the pick the round resolved with", g.withdrawCall(g.a, round)},
		{"withdraw by another who picked", g.withdrawCall(g.b, round)},
	} {
		status, body := c.do()
		assert.Equal(t, http.StatusConflict, status, "%s: %v", c.name, body)
		assert.Contains(t, fmt.Sprint(body["error"]), "cost is fixed", c.name)
	}

	tokensAfter := [3]int16{g.tokens(t, 0), g.tokens(t, 1), g.tokens(t, 2)}
	assert.Equal(t, tokensBefore, tokensAfter, "a refusal burns nothing")
	assert.Len(t, g.picks(t), picksBefore)
	assert.Len(t, g.resolvedRounds(t), roundsBefore)
	assert.Equal(t, postsBefore, g.postsWith(t, "shake_up.round"), "a refusal posts nothing")

	status, body := h.commitWithIntent(t, g.s, g.spendID, "pay")
	require.Equal(t, http.StatusOK, status, body)
	assert.EqualValues(t, 2, asInt64(t, body["final_cost"]), "the cost stayed where the window closed it")
}

// An unraised spend closes the same way: the spender's auto-completing commit is the only
// move left.
func TestShakeUpGateClosed_UnraisedCostIsFixedToo(t *testing.T) {
	g := newGateRound(t)
	g.pickOK(t, g.a, 0)
	g.pickOK(t, g.b, 0)

	status, body := g.h.adjust(t, g.a, g.spendID, 1)
	assert.Equal(t, http.StatusConflict, status, body)
	status, body = g.h.commit(t, g.s, g.spendID)
	require.Equal(t, http.StatusOK, status, body)
	assert.EqualValues(t, 1, asInt64(t, body["final_cost"]))
}

// A round that opens another leaves the window open: the next round asks everyone again, and
// the old round's pick is no longer one a client can withdraw or repeat (it is a 409 saying the
// round has resolved, and creates no pick in the new round).
func TestShakeUpGateOpen_AfterASecondRoundOpensTheOldRoundIsGone(t *testing.T) {
	g := newGateRound(t)
	g.pickOK(t, g.a, 2)
	resp := g.pickOK(t, g.b, -2) // a raise met by a counteract: both spent
	require.Equal(t, true, resp["next_round"])
	require.EqualValues(t, 2, g.spend(t).Round)
	require.Equal(t, false, g.h.openSpendPayload(t, g.s)["commit_ready"], "a second round is open")
	require.ElementsMatch(t, []int64{g.id(g.a), g.id(g.b)}, g.waitees(t), "everyone is asked again")

	picksBefore := len(g.picks(t))
	// A stale tab's double tap of round 1's pick, and its undo.
	for name, do := range map[string]func() (int, map[string]any){
		"a repeat of round 1's pick": g.pickCall(g.a, 1, 2),
		"a withdraw of round 1's":    g.withdrawCall(g.a, 1),
	} {
		status, body := do()
		assert.Equal(t, http.StatusConflict, status, "%s: %v", name, body)
		assert.Contains(t, fmt.Sprint(body["error"]), "already resolved", name)
	}
	assert.Len(t, g.picks(t), picksBefore, "nothing was taken for round 2")
}

// ── At once ──────────────────────────────────────────────────────────────────

// Two picks racing for the last slot: a raise and a counteract that answers it, both made as
// the other reactor's. Whichever is last resolves the round, and the round resolves once, with
// one log line, one charge each, and the second round open. Without the lock on the spend each
// transaction reads the other's pick as missing, and nobody resolves the round: both picks sit
// there, nobody is pending, and the window is neither open nor resolved.
func TestShakeUpRound_TwoPicksForTheLastSlotResolveItOnce(t *testing.T) {
	for round := range raceRounds {
		t.Run(fmt.Sprintf("round %d", round), func(t *testing.T) {
			g := newGateRound(t)
			watcher := connectGameWS(t, g.h.router, g.h.gameID(), g.h.tokens[g.s])
			sendShakeUpMarker(g.h)
			watcher.typesUntilMarker(t)

			res := fireTogether(g.pickCall(g.a, 1, 1), g.pickCall(g.b, 1, -1))
			sendShakeUpMarker(g.h)
			require.Equal(t, http.StatusOK, res[0].code, res[0].body)
			require.Equal(t, http.StatusOK, res[1].code, res[1].body)

			resolvedBy := 0
			for _, r := range res {
				if r.body["resolved"] == true {
					resolvedBy++
				}
			}
			assert.Equal(t, 1, resolvedBy, "exactly one of the two picks was the last in: %v", res)
			assert.Equal(t, 1, g.postsWith(t, "shake_up.round"), "one log line")
			assert.Len(t, g.resolvedRounds(t), 1)
			assert.EqualValues(t, 4, g.tokens(t, g.a), "one charge: the raise")
			assert.EqualValues(t, 4, g.tokens(t, g.b), "one charge: the counteract that answered it")
			assert.EqualValues(t, 2, g.spend(t).Round, "tokens were spent on both sides: a second round is open")
			assert.EqualValues(t, 0, g.spend(t).Extra)
			assert.ElementsMatch(t, []int64{g.id(g.a), g.id(g.b)}, g.waitees(t))

			types := watcher.typesUntilMarker(t)
			assert.Equal(t, 1, countOf(types, model.EventShakeUpRoundResolved), "one round_resolved event: %v", types)
		})
	}
}

// A withdraw racing the last pick. a has picked; b's pick would be the last. If the withdraw
// goes first, the pick is not the last and nothing resolves; if the pick goes first the round
// resolves and the withdraw is a 409. Either way the table ends in one consistent state, never
// a round resolved with a pick that was then taken back.
func TestShakeUpRound_WithdrawAndLastPickTogether(t *testing.T) {
	sawWithdrawFirst, sawPickFirst := false, false
	for round := range raceRounds {
		t.Run(fmt.Sprintf("round %d", round), func(t *testing.T) {
			g := newGateRound(t)
			g.pickOK(t, g.a, 1)

			res := fireTogether(g.withdrawCall(g.a, 1), g.pickCall(g.b, 1, 0))
			withdraw, pick := res[0], res[1]
			require.Equal(t, http.StatusOK, pick.code, "b's pick is accepted either way: %v", pick.body)

			switch withdraw.code {
			case http.StatusOK:
				sawWithdrawFirst = true
				assert.Equal(t, []int64{g.id(g.b)}, g.pickedIDs(t, 1), "only b's pick is left")
				assert.Empty(t, g.resolvedRounds(t), "b was not the last pick in")
				assert.Zero(t, g.postsWith(t, "shake_up.round"))
				assert.EqualValues(t, 5, g.tokens(t, g.a), "a's withdrawn raise burned nothing")
				assert.Equal(t, []int64{g.id(g.a)}, g.waitees(t), "a is back in the who-line")
				assert.Equal(t, false, pick.body["resolved"])
			case http.StatusConflict:
				sawPickFirst = true
				assert.Contains(t, fmt.Sprint(withdraw.body["error"]), "cost is fixed",
					"b's pick resolved the round and closed the window first")
				assert.ElementsMatch(t, []int64{g.id(g.a), g.id(g.b)}, g.pickedIDs(t, 1), "a's pick stands")
				assert.Len(t, g.resolvedRounds(t), 1)
				assert.Equal(t, 1, g.postsWith(t, "shake_up.round"))
				assert.EqualValues(t, 4, g.tokens(t, g.a), "a's raise took effect and was charged once")
				assert.Equal(t, []int64{g.id(g.s)}, g.waitees(t))
				assert.Equal(t, true, pick.body["resolved"])
			default:
				require.Failf(t, "withdraw", "unexpected status %d: %v", withdraw.code, withdraw.body)
			}
		})
	}
	t.Logf("withdraw first in some rounds: %v; the pick first in some: %v", sawWithdrawFirst, sawPickFirst)
}

// A late pick and the spender's Pay land together on a closed window. The spender wins every
// time: the cost was fixed before either request. The pick is a 409 that changed nothing and
// told the table nothing.
func TestShakeUpGateClosed_LatePickAndPayTogether(t *testing.T) {
	for round := range raceRounds {
		t.Run(fmt.Sprintf("round %d", round), func(t *testing.T) {
			g := newGateRound(t)
			g.closeOnRaisedCost(t)
			watcher := connectGameWS(t, g.h.router, g.h.gameID(), g.h.tokens[g.b])
			sendShakeUpMarker(g.h)
			watcher.typesUntilMarker(t)
			roundPosts := g.postsWith(t, "shake_up.round")
			rnd := g.spend(t).Round

			res := fireTogether(g.pickCall(g.b, rnd, 1), g.commitCall(g.s, "pay"))
			late, pay := res[0], res[1]
			sendShakeUpMarker(g.h)

			assert.Equal(t, http.StatusConflict, late.code, "the late pick: %v", late.body)
			require.Equal(t, http.StatusOK, pay.code, "the spender's pay: %v", pay.body)
			assert.EqualValues(t, 2, asInt64(t, pay.body["final_cost"]))
			assert.EqualValues(t, 5, g.tokens(t, g.b), "the late pick burned nothing")
			assert.EqualValues(t, 3, g.tokens(t, g.s), "the spender paid the cost as fixed: 5 − base − 1 extra")
			assert.Equal(t, roundPosts, g.postsWith(t, "shake_up.round"), "and posted nothing")
			types := watcher.typesUntilMarker(t)
			assert.NotContains(t, types, model.EventShakeUpPicked, "and announced nothing to the table")
			assert.NotContains(t, types, model.EventShakeUpRoundResolved)
		})
	}
}

// One reactor picks twice at once: one lands, the other is a 409, and one pick is stored.
func TestShakeUpRound_OnePlayerPicksTwiceTogether(t *testing.T) {
	for round := range raceRounds {
		t.Run(fmt.Sprintf("round %d", round), func(t *testing.T) {
			g := newGateRound(t)
			res := fireTogether(g.pickCall(g.a, 1, 1), g.pickCall(g.a, 1, 2))
			codes := []int{res[0].code, res[1].code}
			assert.ElementsMatch(t, []int{http.StatusOK, http.StatusConflict}, codes, "%v", res)
			assert.Equal(t, []int64{g.id(g.a)}, g.pickedIDs(t, 1), "one pick stored")
			assert.EqualValues(t, 5, g.tokens(t, g.a), "nothing is spent until the round resolves")
		})
	}
}

// ── A watcher's socket ───────────────────────────────────────────────────────

func sendShakeUpMarker(h *shakeUpSpendHarness) {
	h.manager.GetOrCreate(h.gameID()).SendChat(context.Background(), markerEvent, nil)
}
