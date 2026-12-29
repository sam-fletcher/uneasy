//go:build integration

package handler

// The two war views' answers, byte for byte, for the states a war can be in. The files under
// testdata/war_state were written by the views as they were when each war was read one question
// at a time, so they hold the batched reads (wars.go) to the same answers: fields, `[]` against
// `null`, and the order of costs, votes and claims. Ids are stable: every test starts the
// sequences again. To write them again after a change that is meant to show, run this test with
// UPDATE_WAR_GOLDEN=1 and read the diff.

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/game"
)

// rawGet is the response body of a GET as player playerIdx, unparsed.
func (h *planLifecycle) rawGet(playerIdx int, path string) []byte {
	h.t.Helper()
	requireMounted(h.t, h.router, http.MethodGet, path)
	req := httptest.NewRequest(http.MethodGet, path, nil)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[playerIdx]})
	rec := httptest.NewRecorder()
	h.router.ServeHTTP(rec, req)
	require.Equalf(h.t, http.StatusOK, rec.Code, "GET %s: %s", path, rec.Body.String())
	return rec.Body.Bytes()
}

// assertWarViews holds the table's war list, and each of the given plans' war state, to the
// golden file, and returns the list's wars for the caller to check the scenario is the one it names.
func assertWarViews(t *testing.T, h *planLifecycle, name string, planIDs ...int64) []WarStateResponse {
	t.Helper()
	list := h.rawGet(0, "/api/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+"/wars")
	var out bytes.Buffer
	require.NoError(t, json.Indent(&out, list, "", "  "))
	for _, id := range planIDs {
		require.NoError(t, json.Indent(&out,
			h.rawGet(0, "/api/plans/"+strconv.FormatInt(id, 10)+"/war-state"), "", "  "))
	}

	file := filepath.Join("testdata", "war_state", name+".json")
	if os.Getenv("UPDATE_WAR_GOLDEN") != "" {
		require.NoError(t, os.MkdirAll(filepath.Dir(file), 0o755))
		require.NoError(t, os.WriteFile(file, out.Bytes(), 0o644))
	}
	want, err := os.ReadFile(file)
	require.NoError(t, err)
	assert.Equal(t, string(want), out.String(), name)

	var parsed struct {
		Wars []WarStateResponse `json:"wars"`
	}
	require.NoError(t, json.Unmarshal(list, &parsed))
	return parsed.Wars
}

func TestWarViews_DelayVote(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	enemy := h.tg.Players[(h.focusPlayerIdx()+1)%5].ID
	notes := "Not yet."
	plan := h.prepare(
		PreparePlanRequest{PlanType: "make_war", EnemyPlayerIDs: []int64{enemy}, PreparationNotes: &notes},
	)

	wars := assertWarViews(t, h, "delay_vote", plan.ID)
	require.Len(t, wars, 1)
	assert.Empty(t, wars[0].OutstandingCosts)
}

func TestWarViews_OneWar(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, _, _, warRow := seedActiveWar(t, h)
	h.jumpToRow(warRow + 1)

	wars := assertWarViews(t, h, "one_war", planID)
	require.Len(t, wars, 1)
	assert.Len(t, wars[0].OutstandingCosts, 2)
	assert.True(t, wars[0].JoinOpen)
}

func TestWarViews_TwoWarsTheOlderOwing(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	f := twoWarsOwing(t, h)

	wars := assertWarViews(t, h, "two_wars", f.planID, f.originB)
	require.Len(t, wars, 2)
	assert.False(t, wars[0].WaitsOnOlderWar)
	assert.True(t, wars[1].WaitsOnOlderWar)
}

// A cost paid as a joiner's entry, then terms proposed with one of the two others' votes in.
func TestWarViews_JoinerAndOpenProposal(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	outIdx := (prepIdx + 2) % 5
	_, marg := h.seedPeerWithMarginalia(outIdx, "Joiner's peer")
	h.jumpToRow(warRow + 1)
	code, body := h.post(outIdx, warRoute(planID, "join-war"),
		joinBody(game.WarSideDeclarer, breakPay(h.tg.Players[enemyIdx].ID, marg)))
	require.Equalf(t, http.StatusOK, code, "join: %v", body)
	wars := assertWarViews(t, h, "joiner", planID)
	require.Len(t, wars, 1)
	require.NotEmpty(t, wars[0].BattleCosts)
	assert.True(t, wars[0].BattleCosts[0].IsEntry)

	code, body = h.post(prepIdx, warRoute(planID, "propose-peace"), map[string]any{"terms": "A truce."})
	require.Equalf(t, http.StatusOK, code, "propose: %v", body)
	code, body = h.post(enemyIdx, warRoute(planID, "vote-peace"),
		map[string]any{"proposal_id": int64(body["proposal_id"].(float64)), "accepted": true})
	require.Equalf(t, http.StatusOK, code, "vote: %v", body)
	wars = assertWarViews(t, h, "open_proposal", planID)
	require.NotNil(t, wars[0].OpenProposal)
	assert.NotEmpty(t, wars[0].OpenProposal.Votes)
	assert.NotEmpty(t, wars[0].OpenProposal.Awaiting)
}

// The surrender empties a side, so the war ends and stays listed for its claim.
func TestWarViews_EndedWarWithAnOpenClaim(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	_, marg := h.seedPeerWithMarginalia(prepIdx, "Sacrificed asset")
	h.seedPeer(prepIdx, "Spoils of war")
	h.jumpToRow(warRow + 1)
	code, body := h.post(prepIdx, warRoute(planID, "pay-battle-cost"), map[string]any{
		"opponent_id": h.tg.Players[enemyIdx].ID, "choice": "break_asset", "marginalia_id": marg, "surrender": true,
	})
	require.Equalf(t, http.StatusOK, code, "surrender: %v", body)

	wars := assertWarViews(t, h, "claim_in_ended_war", planID)
	require.Len(t, wars, 1)
	assert.Equal(t, "ended", wars[0].Status)
	assert.NotEmpty(t, wars[0].OpenClaims)
}

// Two enemies, and a player outside with nothing to pay them with.
func TestWarViews_OutsiderWithTooFewAssets(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	originID, _ := addWar(t, h, h.currentRow(), []int{0}, []int{1, 2})
	h.jumpToRow(h.currentRow() + 1)
	assets, err := h.q.ListAssetsByGame(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	for _, a := range assets {
		if a.OwnerID == h.tg.Players[3].ID {
			require.NoError(t, h.q.DestroyAsset(ctx, a.ID))
		}
	}

	wars := assertWarViews(t, h, "too_few_assets", originID)
	require.Len(t, wars, 1)
	assert.NotEmpty(t, wars[0].ShortToJoin)
}

// Row 13 has no later row to join in.
func TestWarViews_Row13(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, _, _, _ := seedActiveWar(t, h)
	h.jumpToRow(13)

	wars := assertWarViews(t, h, "row_13", planID)
	require.Len(t, wars, 1)
	assert.Nil(t, wars[0].NextJoinRow)
}
