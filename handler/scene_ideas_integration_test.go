//go:build integration

package handler

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

func (h *planLifecycle) ideasPath() string {
	return "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/scene-ideas"
}

func (h *planLifecycle) scenesPath() string {
	return "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/scenes"
}

// ideaTexts reads every idea's text out of a scene-ideas response.
func ideaTexts(t *testing.T, body map[string]any) []string {
	t.Helper()
	raw, ok := body["ideas"].([]any)
	require.True(t, ok, "ideas must be an array, got %#v", body["ideas"])
	out := make([]string, len(raw))
	for i, r := range raw {
		out[i], _ = r.(map[string]any)["text"].(string)
	}
	return out
}

// TestSceneIdeas_Row1IsTheTwoFixedIdeas: Row 1 offers the two prewritten ideas
// and nothing from the table, however much the table holds.
func TestSceneIdeas_Row1IsTheTwoFixedIdeas(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	focus := h.focusPlayerIdx()
	require.EqualValues(t, 1, h.tg.Game.CurrentRow)
	_, err := h.q.CreateLaw(context.Background(), dbgen.CreateLawParams{GameID: h.tg.Game.ID, Text: "A LAW"})
	require.NoError(t, err)

	code, body := h.get(focus, h.ideasPath())
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, "row1", body["mode"])
	assert.Equal(t, row1SceneIdeas, ideaTexts(t, body))
}

// TestSceneIdeas_FollowIsTheServersPrompt: with a plan resolved on the row, the
// one idea is that plan type's follow prompt, taken from the server.
func TestSceneIdeas_FollowIsTheServersPrompt(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	ctx := context.Background()
	h.jumpToRow(2)
	focus := h.focusPlayerIdx()
	plan := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[focus], model.PlanSeekAnswers, model.CategoryKnowledge, 2)
	require.NoError(t, h.q.SetPlanResult(ctx, dbgen.SetPlanResultParams{ID: plan.ID, Result: new("make")}))

	code, body := h.get(focus, h.ideasPath())
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, "follow", body["mode"])
	assert.Equal(t, []string{"Set a scene of your character learning something new."}, ideaTexts(t, body))
}

// TestSceneIdeas_OpenRowNeverLeaksHiddenInformation drives the real route and
// reads the response, as the focus player's browser would: the filtering is the
// server's, so it is tested on the HTTP body, not just on the builder.
func TestSceneIdeas_OpenRowNeverLeaksHiddenInformation(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	ctx := context.Background()
	h.jumpToRow(2)
	focus := h.focusPlayerIdx()
	other := 1 - focus
	gid := h.tg.Game.ID

	// A live peer: one intact note, one torn, and a secret the focus player's
	// opponent wrote and the focus player cannot read.
	peerID, intact := h.seedPeerWithMarginalia(other, "Ser Ott")
	_ = intact
	torn, err := h.q.CreateMarginalia(
		ctx,
		dbgen.CreateMarginaliaParams{AssetID: peerID, Position: 2, Text: "A TORN NOTE"},
	)
	require.NoError(t, err)
	_, err = h.q.TearMarginalia(ctx, dbgen.TearMarginaliaParams{ID: torn.ID, TornByID: &h.tg.Players[other].ID})
	require.NoError(t, err)
	h.seedSecret(peerID, other, "THE SECRET TEXT")

	// A destroyed asset with a note.
	deadID, _ := h.seedPeerWithMarginalia(other, "Fallen Baron")
	require.NoError(t, h.q.DestroyAsset(ctx, deadID))

	// Tones: only `include` is offered.
	for topic, status := range map[string]model.ToneTopicStatus{
		"Green topic": model.ToneInclude, "Plain topic": model.ToneDefault,
		"Hush topic": model.ToneAvoidDetail, "Banned topic": model.ToneNever,
	} {
		_, err := h.q.CreateToneTopic(ctx, dbgen.CreateToneTopicParams{GameID: gid, Topic: topic, Status: status})
		require.NoError(t, err)
	}

	// Plans: pending is offered, resolved is not.
	pending := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[other], model.PlanMakeWar, model.CategoryPower, 4)
	resolved := createPlanOnRow(
		t,
		h.q,
		&h.tg.Game,
		&h.tg.Players[other],
		model.PlanSpreadRumors,
		model.CategoryEsteem,
		1,
	)
	require.NoError(t, h.q.SetPlanResult(ctx, dbgen.SetPlanResultParams{ID: resolved.ID, Result: new("make")}))
	_ = pending

	code, body := h.get(focus, h.ideasPath())
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, "open", body["mode"])
	texts := ideaTexts(t, body)
	all := strings.Join(texts, "\n")

	for _, hidden := range []string{
		"THE SECRET TEXT", "A TORN NOTE", "Fallen Baron", "Plain topic", "plain topic",
		"Hush topic", "hush topic", "Banned topic", "banned topic", "Spread Rumors",
	} {
		assert.NotContains(t, all, hidden)
	}
	assert.Contains(t, all, "Set a scene that shows why Ser Ott is said to be “a note”.")
	assert.Contains(t, all, "Set a scene that touches on green topic.")
	assert.Contains(t, all, "readies a long-laid scheme for "+h.tg.Players[other].DisplayName+"'s Make War.")

	// The preparer travels as an id, so the client can draw their name in their colour.
	_, raw := h.get(focus, h.ideasPath())
	var planIdea map[string]any
	for _, r := range raw["ideas"].([]any) {
		if m := r.(map[string]any); m["kind"] == "plan" {
			planIdea = m
		}
	}
	require.NotNil(t, planIdea)
	assert.EqualValues(t, h.tg.Players[other].ID, planIdea["player_id"])

	// The raw body, not just the texts: nothing else on the wire carries the
	// secret either (a field we forgot to filter would show here).
	assert.NotContains(t, ideaBodyJSON(t, h, focus), "THE SECRET TEXT")
}

func ideaBodyJSON(t *testing.T, h *planLifecycle, playerIdx int) string {
	t.Helper()
	_, body := h.get(playerIdx, h.ideasPath())
	var sb strings.Builder
	for _, r := range body["ideas"].([]any) {
		for k, v := range r.(map[string]any) {
			sb.WriteString(k)
			sb.WriteString("=")
			if s, ok := v.(string); ok {
				sb.WriteString(s)
			}
			sb.WriteString("\n")
		}
	}
	return sb.String()
}

func TestSceneIdeas_OnlyTheFocusPlayerMayAsk(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	focus := h.focusPlayerIdx()
	code, _ := h.get(1-focus, h.ideasPath())
	assert.Equal(t, http.StatusForbidden, code)
}

// TestSceneIdeas_EmptyTableIsAnEmptyList: an open row with nothing on the table
// gets [] (never null), so the client can hide the Scene idea group.
func TestSceneIdeas_EmptyTableIsAnEmptyList(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	ctx := context.Background()
	h.jumpToRow(2)
	focus := h.focusPlayerIdx()
	// The seed's peers carry no notes; clear the tones it seeds and there is nothing.
	tones, err := h.q.ListToneTopics(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	for _, tn := range tones {
		require.NotEqual(t, model.ToneInclude, tn.Status, "the seed offers no green Tone")
	}
	code, body := h.get(focus, h.ideasPath())
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, "open", body["mode"])
	assert.Equal(t, []any{}, body["ideas"])
}

// ── POST /scenes: the situation ─────────────────────────────────────────────

func TestCreateScene_SituationIsRequiredAndStored(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	focus := h.focusPlayerIdx()
	holding := createTestHolding(t, h.q, h.tg.Game.ID, h.tg.Players[focus].ID, "The Old Mill")

	for name, body := range map[string]map[string]any{
		"missing":        {"location_holding_id": holding.ID, "time_note": "dusk", "present_peer_ids": []int64{}},
		"blank":          {"location_holding_id": holding.ID, "time_note": "dusk", "present_peer_ids": []int64{}, "situation": "   "},
		"over the limit": {"location_holding_id": holding.ID, "time_note": "dusk", "present_peer_ids": []int64{}, "situation": strings.Repeat("x", maxNarrativeLen+1)},
	} {
		code, out := h.post(focus, h.scenesPath(), body)
		require.Equalf(t, http.StatusBadRequest, code, "%s: %v", name, out)
		if name != "over the limit" {
			assert.Equal(
				t,
				"Describe the situation to begin. If you can't see that field, reload the page.",
				out["error"],
				name,
			)
		}
	}
	active, _ := h.activeScene(0)
	assert.Nil(t, active, "a refused scene creates nothing")

	code, out := h.post(focus, h.scenesPath(), map[string]any{
		"location_holding_id": holding.ID, "time_note": "dusk", "present_peer_ids": []int64{},
		"situation": "  Rain on the mill roof.  ",
	})
	require.Equalf(t, http.StatusCreated, code, "%v", out)
	scene, _ := h.activeScene(0)
	require.NotNil(t, scene)
	require.NotNil(t, scene.Situation)
	assert.Equal(t, "Rain on the mill roof.", *scene.Situation, "trimmed")
	assert.Empty(t, scene.Prompt, "a new scene stores no prompt")
}

// TestCreateScene_DoubleTapMakesOneScene: two begin-scene requests racing for
// the same game make exactly one scene; the loser is a 409, never a 500.
func TestCreateScene_DoubleTapMakesOneScene(t *testing.T) {
	for range 5 {
		h := newPlanLifecycle(t, 2)
		focus := h.focusPlayerIdx()
		holding := createTestHolding(t, h.q, h.tg.Game.ID, h.tg.Players[focus].ID, "The Old Mill")
		body := map[string]any{
			"location_holding_id": holding.ID, "time_note": "dusk", "present_peer_ids": []int64{},
			"situation": "Rain on the mill roof.",
		}
		codes := make([]int, 2)
		var wg sync.WaitGroup
		for i := range codes {
			wg.Go(func() {
				codes[i], _ = h.post(focus, h.scenesPath(), body)
			})
		}
		wg.Wait()
		created, conflict := 0, 0
		for _, c := range codes {
			switch c {
			case http.StatusCreated:
				created++
			case http.StatusConflict:
				conflict++
			}
		}
		assert.Equal(t, 1, created, "codes %v", codes)
		assert.Equal(t, 1, conflict, "codes %v: the loser is a 409, never a 500", codes)
	}
}
