//go:build integration

// handler/shake_up_gate_closes_integration_test.go — the Shake-Up reaction gate
// closes the cost (owner, 2026-12-03, RULINGS "Shake-Up"): once every other
// token-holder has passed, adjusting and passing are refused with a 409, and
// only the spender's pay-or-abandon is left. The race tests fire the requests at
// once, each round on a fresh game, and check what the table is left with.
package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/coder/websocket"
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

func (g *gateRound) adjustOK(t *testing.T, idx, delta int) {
	t.Helper()
	status, resp := g.h.adjust(t, idx, g.spendID, delta)
	require.Equal(t, http.StatusOK, status, resp)
}

// close raises the cost by one (a's raise) and then has both reactors pass: the gate is
// closed on a cost of 2, with the spender to pay or abandon.
func (g *gateRound) closeOnRaisedCost(t *testing.T) {
	t.Helper()
	g.adjustOK(t, g.a, 1)
	g.h.pass(t, g.a, g.spendID)
	g.h.pass(t, g.b, g.spendID)
	require.Equal(t, true, g.h.openSpendPayload(t, g.s)["commit_ready"])
}

func (g *gateRound) tokens(t *testing.T, idx int) int16 {
	t.Helper()
	n, err := g.h.q.GetShakeUpTokens(context.Background(), g.h.seeded.Players[idx].ID)
	require.NoError(t, err)
	return n
}

func (g *gateRound) adjustments(t *testing.T) []dbgen.ShakeUpCostAdjustment {
	t.Helper()
	rows, err := g.h.q.ListAdjustmentsForSpend(context.Background(), g.spendID)
	require.NoError(t, err)
	return rows
}

func (g *gateRound) passedIDs(t *testing.T) []int64 {
	t.Helper()
	rows, err := g.h.q.ListPassesForSpend(context.Background(), g.spendID)
	require.NoError(t, err)
	out := make([]int64, len(rows))
	for i, p := range rows {
		out[i] = p.PlayerID
	}
	return out
}

// postsWith counts the log posts of one system code in the game.
func (g *gateRound) postsWith(t *testing.T, code string) int {
	t.Helper()
	posts, err := g.h.q.ListGamePosts(context.Background(), g.h.gameID())
	require.NoError(t, err)
	n := 0
	for _, p := range posts {
		if p.SystemCode != nil && *p.SystemCode == code {
			n++
		}
	}
	return n
}

func (g *gateRound) waitees(t *testing.T) []int64 {
	t.Helper()
	ctx := context.Background()
	game, err := g.h.q.GetGameByID(ctx, g.h.gameID())
	require.NoError(t, err)
	w, err := computeShakeUpWaitees(ctx, g.h.q, g.h.gameID(), &game)
	require.NoError(t, err)
	return w
}

func (g *gateRound) id(idx int) int64 { return g.h.seeded.Players[idx].ID }

// postShakeUp is h.do without the board guard (see postConcurrently: the guard blames a
// request for another request's writes). What a refused request must not do is checked by
// the tests instead: tokens, adjustments, passes and log posts are unchanged.
func (g *gateRound) postShakeUp(idx int, path string, body any) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		buf, err := json.Marshal(body)
		if err != nil {
			panic(err)
		}
		req := httptest.NewRequest("POST", fmt.Sprintf("/api/tables/%d/shake-up/%s", g.h.gameID(), path), bytes.NewReader(buf))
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

func (g *gateRound) adjustCall(idx, delta int) func() (int, map[string]any) {
	return g.postShakeUp(idx, "adjust", map[string]any{"spend_id": g.spendID, "adjustment": delta})
}

func (g *gateRound) passCall(idx int) func() (int, map[string]any) {
	return g.postShakeUp(idx, "pass", map[string]any{"spend_id": g.spendID})
}

func (g *gateRound) commitCall(idx int, intent string) func() (int, map[string]any) {
	return g.postShakeUp(idx, "commit", map[string]any{"spend_id": g.spendID, "intent": intent})
}

// ── Sequential: the gate closes the cost ─────────────────────────────────────

// Once both reactors have passed, an adjust (up or down) and a pass (a repeat of one
// already made included) are each a 409 that changes nothing; the table then waits on the
// spender alone, who pays the cost as it was fixed.
func TestShakeUpGateClosed_AdjustAndPassAreRefused(t *testing.T) {
	g := newGateRound(t)
	h := g.h
	require.ElementsMatch(t, []int64{g.id(g.a), g.id(g.b)}, g.waitees(t), "gate open: the reactors")

	g.closeOnRaisedCost(t)
	require.Equal(t, []int64{g.id(g.s)}, g.waitees(t), "gate closed: only the spender is left")

	tokensBefore := [3]int16{g.tokens(t, 0), g.tokens(t, 1), g.tokens(t, 2)}
	adjBefore, passedBefore := len(g.adjustments(t)), g.passedIDs(t)
	postsBefore := g.postsWith(t, "shake_up.adjusted") + g.postsWith(t, "shake_up.passed")

	for _, c := range []struct {
		name string
		do   func() (int, map[string]any)
	}{
		{"raise by a token-holder", func() (int, map[string]any) { return h.adjust(t, g.b, g.spendID, 1) }},
		{"lower by the one who raised", func() (int, map[string]any) { return h.adjust(t, g.a, g.spendID, -1) }},
		{"repeat pass", g.passCall(g.a)},
		{"first-time pass by a token-holder who never reacted", g.passCall(g.b)},
	} {
		status, body := c.do()
		assert.Equal(t, http.StatusConflict, status, "%s: %v", c.name, body)
		assert.Contains(t, fmt.Sprint(body["error"]), "cost is fixed", c.name)
	}

	assert.Equal(t, tokensBefore, [3]int16{g.tokens(t, 0), g.tokens(t, 1), g.tokens(t, 2)}, "a refusal burns nothing")
	assert.Len(t, g.adjustments(t), adjBefore)
	assert.ElementsMatch(t, passedBefore, g.passedIDs(t))
	assert.Equal(t, postsBefore, g.postsWith(t, "shake_up.adjusted")+g.postsWith(t, "shake_up.passed"),
		"a refusal posts nothing")

	status, body := h.commitWithIntent(t, g.s, g.spendID, "pay")
	require.Equal(t, http.StatusOK, status, body)
	assert.EqualValues(t, 2, asInt64(t, body["final_cost"]), "the cost stayed where the gate closed it")
}

// An unraised spend closes the same way: the spender's auto-completing commit is the only
// move left.
func TestShakeUpGateClosed_UnraisedCostIsFixedToo(t *testing.T) {
	g := newGateRound(t)
	g.h.pass(t, g.a, g.spendID)
	g.h.pass(t, g.b, g.spendID)

	status, body := g.h.adjust(t, g.a, g.spendID, 1)
	assert.Equal(t, http.StatusConflict, status, body)
	status, body = g.h.commit(t, g.s, g.spendID)
	require.Equal(t, http.StatusOK, status, body)
	assert.EqualValues(t, 1, asInt64(t, body["final_cost"]))
}

// While the gate is open, a reactor who has passed may still change their mind: the
// adjustment reopens everyone's window (ruling 5), and the gate stays open until the last
// of them passes again.
func TestShakeUpGateOpen_APasserMayStillAdjust(t *testing.T) {
	g := newGateRound(t)
	g.h.pass(t, g.a, g.spendID)
	g.adjustOK(t, g.a, 1)
	assert.Empty(t, g.passedIDs(t))
	g.h.pass(t, g.a, g.spendID)
	g.adjustOK(t, g.b, 1) // b has not passed, so the gate is still open
	assert.Len(t, g.adjustments(t), 2)
}

// ── At once ──────────────────────────────────────────────────────────────────

// a (who has passed) adjusts while b makes the last pass. Either order is allowed, but the
// table must end in the state that order gives: b's pass first closes the gate, so the
// adjust is a 409 and nothing changed; the adjust first reopens it, so b's pass lands on an
// open gate and a's pass stays cleared. A pass that lands first with the adjust still
// accepted afterwards would leave no pass at all and a cost that moved after the gate
// closed.
func TestShakeUpGateClosed_AdjustAndLastPassTogether(t *testing.T) {
	for round := range raceRounds {
		t.Run(fmt.Sprintf("round %d", round), func(t *testing.T) {
			g := newGateRound(t)
			g.h.pass(t, g.a, g.spendID)

			res := fireTogether(g.adjustCall(g.a, 1), g.passCall(g.b))
			adj, pass := res[0], res[1]
			require.Equal(t, http.StatusOK, pass.code, "b's pass is accepted in either order: %v", pass.body)

			switch adj.code {
			case http.StatusConflict:
				assert.Contains(t, fmt.Sprint(adj.body["error"]), "cost is fixed")
				assert.Empty(t, g.adjustments(t), "the refused adjust changed nothing")
				assert.EqualValues(t, 5, g.tokens(t, g.a), "and burned nothing")
				assert.ElementsMatch(t, []int64{g.id(g.a), g.id(g.b)}, g.passedIDs(t))
				assert.Equal(t, []int64{g.id(g.s)}, g.waitees(t), "the gate is closed")
				assert.Zero(t, g.postsWith(t, "shake_up.adjusted"))
			case http.StatusOK:
				assert.Len(t, g.adjustments(t), 1)
				assert.EqualValues(t, 4, g.tokens(t, g.a))
				assert.Equal(t, []int64{g.id(g.b)}, g.passedIDs(t),
					"the adjust landed on an open gate, so it cleared a's pass and b's came after")
				assert.Equal(t, []int64{g.id(g.a)}, g.waitees(t), "the gate is open on a")
			default:
				require.Failf(t, "adjust", "unexpected status %d: %v", adj.code, adj.body)
			}
		})
	}
}

// A late adjust and the spender's Pay land together on a closed gate. The spender wins
// every time: the cost was fixed before either request. The adjust is a 409 that changed
// nothing and told the table nothing.
func TestShakeUpGateClosed_LateAdjustAndPayTogether(t *testing.T) {
	for round := range raceRounds {
		t.Run(fmt.Sprintf("round %d", round), func(t *testing.T) {
			g := newGateRound(t)
			g.closeOnRaisedCost(t)
			watcher := connectShakeUpWS(t, g.h, g.b)
			sendShakeUpMarker(g.h)
			watcher.typesUntilMarker(t)
			adjustedPosts := g.postsWith(t, "shake_up.adjusted")

			res := fireTogether(g.adjustCall(g.b, 1), g.commitCall(g.s, "pay"))
			adj, pay := res[0], res[1]
			sendShakeUpMarker(g.h)

			assert.Equal(t, http.StatusConflict, adj.code, "the late adjust: %v", adj.body)
			require.Equal(t, http.StatusOK, pay.code, "the spender's pay: %v", pay.body)
			assert.EqualValues(t, 2, asInt64(t, pay.body["final_cost"]))
			assert.Len(t, g.adjustments(t), 1, "the late adjust recorded nothing")
			assert.EqualValues(t, 5, g.tokens(t, g.b), "and burned nothing")
			assert.EqualValues(t, 3, g.tokens(t, g.s), "the spender paid the cost as fixed: 5 − base − 1 extra")
			assert.Equal(t, adjustedPosts, g.postsWith(t, "shake_up.adjusted"), "and posted nothing")
			assert.NotContains(t, watcher.typesUntilMarker(t), model.EventShakeUpAdjusted,
				"and announced nothing to the table")
		})
	}
}

// Two raises at once on an open gate both land: each burns its own token and clears the
// passes, and neither is lost.
func TestShakeUpGateOpen_TwoRaisesTogether(t *testing.T) {
	for round := range raceRounds {
		t.Run(fmt.Sprintf("round %d", round), func(t *testing.T) {
			g := newGateRound(t)
			res := fireTogether(g.adjustCall(g.a, 1), g.adjustCall(g.b, 1))
			require.Equal(t, http.StatusOK, res[0].code, res[0].body)
			require.Equal(t, http.StatusOK, res[1].code, res[1].body)
			assert.Len(t, g.adjustments(t), 2)
			assert.EqualValues(t, 4, g.tokens(t, g.a))
			assert.EqualValues(t, 4, g.tokens(t, g.b))
			assert.Empty(t, g.passedIDs(t))
		})
	}
}

// Two lowers at once with the cost at 2: only one fits above the floor of 1. Both used to
// read the cost as 2, and the cost fell to 0.
func TestShakeUpGateOpen_TwoLowersTogetherRespectTheFloor(t *testing.T) {
	for round := range raceRounds {
		t.Run(fmt.Sprintf("round %d", round), func(t *testing.T) {
			g := newGateRound(t)
			g.adjustOK(t, g.a, 1) // cost 2
			res := fireTogether(g.adjustCall(g.a, -1), g.adjustCall(g.b, -1))

			ok := 0
			for _, r := range res {
				switch r.code {
				case http.StatusOK:
					ok++
				case http.StatusConflict:
					assert.Contains(t, fmt.Sprint(r.body["error"]), "below 1")
				default:
					require.Failf(t, "lower", "unexpected status %d: %v", r.code, r.body)
				}
			}
			assert.Equal(t, 1, ok, "exactly one lower fits: %v", res)
			total := 0
			for _, a := range g.adjustments(t) {
				total += int(a.Adjustment)
			}
			assert.Equal(t, 0, total, "the net adjustment is 0, so the cost sits at the floor of 1, not below")
			burned := 10 - int(g.tokens(t, g.a)) - int(g.tokens(t, g.b))
			assert.Equal(t, 2, burned, "the raise and the one lower that landed; the refused one burned nothing")
		})
	}
}

// One reactor with a single token adjusts twice at once: one lands, the other is a 409,
// and the pool ends at 0, never below.
func TestShakeUpGateOpen_OneTokenAdjustedTwiceTogether(t *testing.T) {
	for round := range raceRounds {
		t.Run(fmt.Sprintf("round %d", round), func(t *testing.T) {
			g := newGateRound(t)
			ctx := context.Background()
			require.NoError(t, g.h.q.ZeroShakeUpTokens(ctx, g.h.gameID()))
			for _, idx := range []int{g.s, g.b} {
				_, err := g.h.q.AddShakeUpTokens(ctx, dbgen.AddShakeUpTokensParams{ID: g.id(idx), ShakeUpTokens: 5})
				require.NoError(t, err)
			}
			_, err := g.h.q.AddShakeUpTokens(ctx, dbgen.AddShakeUpTokensParams{ID: g.id(g.a), ShakeUpTokens: 1})
			require.NoError(t, err)

			res := fireTogether(g.adjustCall(g.a, 1), g.adjustCall(g.a, 1))
			codes := []int{res[0].code, res[1].code}
			assert.ElementsMatch(t, []int{http.StatusOK, http.StatusConflict}, codes, "%v", res)
			assert.EqualValues(t, 0, g.tokens(t, g.a))
			assert.Len(t, g.adjustments(t), 1)
		})
	}
}

// ── A watcher's socket ───────────────────────────────────────────────────────

// connectShakeUpWS is connectTableWS for the shake-up harness.
func connectShakeUpWS(t *testing.T, h *shakeUpSpendHarness, playerIdx int) *wsClient {
	t.Helper()
	srv := httptest.NewServer(h.router)
	ctx, cancel := context.WithCancel(context.Background())
	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http")+
		fmt.Sprintf("/api/tables/%d/ws", h.gameID()), &websocket.DialOptions{
		HTTPHeader: http.Header{"Cookie": []string{"player_token=" + h.tokens[playerIdx]}},
	})
	require.NoError(t, err)
	out := make(chan model.WSMessage, 256)
	go func() {
		defer close(out)
		for {
			_, b, err := conn.Read(ctx)
			if err != nil {
				return
			}
			var m model.WSMessage
			if json.Unmarshal(b, &m) != nil || m.Type == model.EventHeartbeat || strings.HasPrefix(m.Type, "presence") {
				continue
			}
			out <- m
		}
	}()
	t.Cleanup(func() {
		cancel()
		_ = conn.CloseNow()
		srv.Close()
	})
	return &wsClient{frames: out}
}

func sendShakeUpMarker(h *shakeUpSpendHarness) {
	h.manager.GetOrCreate(h.gameID()).BroadcastEvent(markerEvent, nil)
}
