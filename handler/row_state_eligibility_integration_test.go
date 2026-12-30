//go:build integration

package handler

// The preparation step's row state carries what the focus player may prepare, so
// the page draws the plan rows with the step and asks for nothing (fillPlanEligibility).

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// answersIn is a row state's answers by plan type, from its JSON: the code of a
// plan that can't be prepared, "ok" for one that can.
func answersIn(t *testing.T, rowState any) (playerID int64, byPlan map[model.PlanType]string) {
	t.Helper()
	blob, err := json.Marshal(rowState)
	require.NoError(t, err)
	var rs model.RowState
	require.NoError(t, json.Unmarshal(blob, &rs))
	if rs.PlanEligibility == nil {
		return 0, nil
	}
	byPlan = map[model.PlanType]string{}
	for _, p := range rs.PlanEligibility.Eligible {
		byPlan[p.PlanType] = "ok"
	}
	for _, p := range rs.PlanEligibility.Ineligible {
		byPlan[p.PlanType] = p.Code
	}
	return rs.PlanEligibility.PlayerID, byPlan
}

// Ending the scene opens the step: the message that says so, and a page opened on
// it, both carry the focus player's answers, to a watcher as well.
func TestRowState_PreparationCarriesEligibility(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	focus := h.focusPlayerIdx()
	watcher := (focus + 1) % 3
	ctx := context.Background()
	decree := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[focus],
		model.PlanProposeDecree, model.CategoryPower, h.tg.Game.CurrentRow+3)
	_, err := h.q.CreatePlanToken(ctx, dbgen.CreatePlanTokenParams{
		GameID: h.tg.Game.ID, PlanType: decree.PlanType, PlayerID: decree.PreparerID, PlanID: decree.ID,
	})
	require.NoError(t, err)
	game, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	startTurnScene(t, h.q, &game, &h.tg.Players[focus])

	_, body := h.get(watcher, budgetPath(h, "/state"))
	_, before := answersIn(t, body["row_state"])
	assert.Nil(t, before, "a scene in play has nothing to prepare")

	ws := connectGameWS(t, h.router, h.tg.Game.ID, h.tokens[watcher])
	code, ended := h.post(focus, budgetPath(h, "/end-scene"), map[string]any{"record_line": "It closes."})
	require.Equalf(t, http.StatusOK, code, "end-scene: %v", ended)

	var sent any
	for sent == nil {
		m, ok := <-ws.frames
		require.True(t, ok, "the socket closed before the row state came")
		if m.Type != model.EventRowStateChanged {
			continue
		}
		var payload map[string]any
		blob, mErr := json.Marshal(m.Payload)
		require.NoError(t, mErr)
		require.NoError(t, json.Unmarshal(blob, &payload))
		sent = payload["row_state"]
	}
	_, body = h.get(watcher, budgetPath(h, "/state"))

	for from, rowState := range map[string]any{"the message": sent, "GET /state": body["row_state"]} {
		whose, answers := answersIn(t, rowState)
		assert.Equal(t, h.tg.Players[focus].ID, whose, "%s: whose answers", from)
		assert.Len(t, answers, len(AllHandlers()), "%s: every plan has an answer", from)
		assert.Equal(t, "prepared", answers[model.PlanProposeDecree], from)
		assert.Equal(t, "ok", answers[model.PlanSeekAnswers], from)
	}
}

// The answers are an extra: when they can't be read the row state goes without
// them, and the page asks for its own. The step itself must not wait on them.
func TestRowState_EligibilityUnreadIsLeftOut(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	focus := h.focusPlayerIdx()
	h.finishTurnScene(focus)

	broken := &failingQuery{pool: h.pool, name: "CountPeerAssets"}
	route := readRoute{"GET", budgetPath(h, "/state"), "", h.tokens[focus]}
	status, body, raw := route.send(t, h.pool, broken)

	require.True(t, broken.ran, "the peer count never ran, so this tests nothing")
	require.Equal(t, http.StatusOK, status, raw)
	rowState, _ := body["row_state"].(map[string]any)
	assert.Equal(t, string(model.RowStatePostSceneAction), rowState["kind"])
	assert.NotContains(t, rowState, "plan_eligibility")
}

// The ending mode changes the answers (finale bonuses, what no longer fits), and
// the page holding them asks for nothing, so a change sends the row state again.
func TestRowState_EndingModeSendsEligibilityAgain(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(10)
	h.finishTurnScene(h.focusPlayerIdx())
	facilitator := -1
	for i, p := range h.tg.Players {
		if p.ID == *h.tg.Game.FacilitatorID {
			facilitator = i
		}
	}
	require.NotEqual(t, -1, facilitator, "the game has a facilitator")
	ws := connectTableWS(t, h, facilitator)
	sendMarker(h)
	ws.typesUntilMarker(t)

	code, body := h.post(facilitator, budgetPath(h, "/endgame"), map[string]any{"mode": EndingModeExplosiveFinale})
	require.Equalf(t, http.StatusOK, code, "endgame: %v", body)
	sendMarker(h)

	var carried bool
	for _, m := range ws.framesUntilMarker(t) {
		if m.Type != model.EventRowStateChanged {
			continue
		}
		blob, err := json.Marshal(m.Payload)
		require.NoError(t, err)
		var payload map[string]any
		require.NoError(t, json.Unmarshal(blob, &payload))
		_, answers := answersIn(t, payload["row_state"])
		carried = len(answers) > 0
	}
	assert.True(t, carried, "a row state with the answers went out")
}
