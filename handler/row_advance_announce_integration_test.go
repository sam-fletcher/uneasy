//go:build integration

package handler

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

// The row advance writes its log lines together and the ranking board in one
// statement. These pin what the table must not be able to tell from that: the
// order it hears things in, and what a failed line costs.

// heard is one websocket frame, reduced to what orders it: its type, and for a
// chat post the line's system code.
func heard(t *testing.T, frames []model.WSMessage) []string {
	t.Helper()
	var out []string
	for _, m := range frames {
		if m.Type != model.EventScenePostCreated {
			out = append(out, m.Type)
			continue
		}
		raw, err := json.Marshal(m.Payload)
		require.NoError(t, err)
		var p model.ScenePostCreatedPayload
		var post struct {
			Post struct {
				SystemCode string `json:"system_code"`
			} `json:"post"`
		}
		require.NoError(t, json.Unmarshal(raw, &p))
		require.NoError(t, json.Unmarshal(raw, &post))
		out = append(out, "post "+post.Post.SystemCode)
	}
	return out
}

func TestRowAdvanceAcrossRankingUpdate_AnnouncesInOrder(t *testing.T) {
	ctx := context.Background()
	h := newPlanLifecycle(t, 3)
	for i, pt := range []model.PlanType{model.PlanExchangeCourtiers, model.PlanSeekAnswers} {
		category := model.CategoryPower
		if pt == model.PlanSeekAnswers {
			category = model.CategoryKnowledge
		}
		plan := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[i], pt, category, 8)
		_, err := h.q.CreatePlanToken(ctx, dbgen.CreatePlanTokenParams{
			GameID: h.tg.Game.ID, PlanType: pt, PlayerID: h.tg.Players[i].ID, PlanID: plan.ID,
		})
		require.NoError(t, err)
	}
	h.jumpToRow(4)
	focus := h.focusPlayerIdx()
	h.finishTurnScene(focus)
	watcher := connectTableWS(t, h, (focus+1)%3)
	sendMarker(h)
	watcher.framesUntilMarker(t) // whatever connecting sent

	code, body := h.post(focus, budgetPath(h, "/refresh-assets"), map[string]any{"asset_ids": []int64{}})
	require.Equalf(t, http.StatusOK, code, "refresh-assets: %v", body)
	sendMarker(h)
	frames := watcher.framesUntilMarker(t)

	assert.Equal(t, []string{
		model.EventFocusChanged,
		"post scene.focus_passed",
		model.EventRankingsUpdated,
		"post ranking.updated",
		"post ranking.category", "post ranking.plan", "post ranking.standing",
		"post ranking.category", "post ranking.plan", "post ranking.standing",
		"post ranking.category", "post ranking.empty",
		model.EventRowAdvanced,
		"post row.advanced",
		model.EventRowStateChanged,
	}, heard(t, frames))

	// The chat reads by id, so the stored order is the order above too.
	posts, err := h.q.ListGamePosts(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	var stored []string
	for _, p := range posts {
		require.NotNil(t, p.SystemCode)
		stored = append(stored, *p.SystemCode)
		require.NotNil(t, p.RowNumber, "%s has no row anchor", *p.SystemCode)
		t.Logf("row %d sev %d %s | %s | %s", *p.RowNumber, p.Severity, *p.SystemCode, p.Body, p.SystemData)
	}
	assert.Equal(t, []string{
		"scene.focus_passed",
		"ranking.updated",
		"ranking.category", "ranking.plan", "ranking.standing",
		"ranking.category", "ranking.plan", "ranking.standing",
		"ranking.category", "ranking.empty",
		"row.advanced",
	}, stored)

	// The rankings sent are the rankings stored, in the list's own order.
	want, err := h.q.ListRankingsByGame(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	wantJSON, err := json.Marshal(model.RankingsUpdatedPayload{Rankings: want})
	require.NoError(t, err)
	for _, m := range frames {
		if m.Type != model.EventRankingsUpdated {
			continue
		}
		sent, err := json.Marshal(m.Payload)
		require.NoError(t, err)
		assert.JSONEq(t, string(wantJSON), string(sent))
	}
}

// One line the database refuses costs that line alone, as it did when each was
// written by itself.
func TestWriteSystemPosts_ARefusedLineDropsOnlyItself(t *testing.T) {
	ctx := context.Background()
	h := newPlanLifecycle(t, 2)
	row := int16(1)
	line := func(code, body string) systemPostLine {
		return systemPostLine{code: code, severity: model.SeverityDefault, body: body}
	}

	posts := writeSystemPosts(ctx, h.q, h.tg.Game.ID, &row, []systemPostLine{
		line("ranking.category", "first"),
		line("ranking.plan", "a NUL \x00 the column cannot hold"),
		line("ranking.standing", "third"),
	})

	require.Len(t, posts, 2)
	assert.Equal(t, []string{"first", "third"}, []string{posts[0].Body, posts[1].Body})
	stored, err := h.q.ListGamePosts(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	assert.Len(t, stored, 2)
}
