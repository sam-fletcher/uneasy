//go:build integration

package handler

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

// plannedPosts returns the game's log posts with the given system code that are
// about the plan.
func plannedPosts(t *testing.T, h *planLifecycle, planID int64, code string) []dbgen.ScenePost {
	t.Helper()
	var out []dbgen.ScenePost
	for _, p := range postsWithCode(t, h.q, h.tg.Game.ID, code) {
		if p.PlanID != nil && *p.PlanID == planID {
			out = append(out, p)
		}
	}
	return out
}

// A Make War or Clandestinely Liaise declaration says it is one at once, naming who it is
// against, and carries no notes. The preparation line waits for the row, and is posted
// once, when the vote places the plan.
func TestPreparedLine_DelayVotePostsOnlyWhenPlaced(t *testing.T) {
	for _, c := range delayCases {
		t.Run(c.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			s := newDelayScene(t, h, c)
			require.Nil(t, s.plan.RowNumber, "the plan is still in its delay vote")

			declared := plannedPosts(t, h, s.plan.ID, "plan.declared")
			require.Len(t, declared, 1, "the declaration is announced once")
			assert.Equal(t, model.SeverityImportant, declared[0].Severity, "same weight as the preparation line")
			assert.Contains(t, declared[0].Body, "The delay vote decides when.")
			assert.NotContains(t, declared[0].Body, s.notes, "the notes wait for the preparation line")
			// The parties are named: the two peers for a liaison, the enemy for a war.
			if c.name == "liaise" {
				assert.Contains(t, declared[0].Body, "called a secret meeting between", "the meeting is named")
				assert.Contains(t, declared[0].Body, "preparer's confidant", "the preparer's peer is named")
				assert.Contains(t, declared[0].Body, "partner's confidant", "the partner's peer is named")
			} else {
				assert.Contains(t, declared[0].Body, "declared war on", "the war is named")
				assert.Contains(t, declared[0].Body, nameOf(t, h, h.tg.Players[s.otherIdx].ID), "the enemy is named")
			}
			assert.Empty(t, plannedPosts(t, h, s.plan.ID, "plan.prepared"),
				"declaring the plan posts no preparation line while it has no row")

			code, body := h.post(s.prepIdx, revealSubmitPath(s.revealID), map[string]any{"face": 2})
			require.Equalf(t, http.StatusOK, code, "first face: %v", body)
			assert.Empty(t, plannedPosts(t, h, s.plan.ID, "plan.prepared"),
				"one face in does not place the plan, so no line yet")

			code, body = h.post(s.otherIdx, revealSubmitPath(s.revealID), map[string]any{"face": 2})
			require.Equalf(t, http.StatusOK, code, "last face: %v", body)

			placed := planOf(t, h, s.plan.ID)
			require.NotNil(t, placed.RowNumber, "the vote placed the plan")
			lines := plannedPosts(t, h, s.plan.ID, "plan.prepared")
			require.Len(t, lines, 1, "the plan's preparation is announced once")
			require.NotNil(t, lines[0].RowNumber, "the line is anchored to a row")
			assert.Equal(t, *placed.RowNumber, *lines[0].RowNumber, "anchored to the plan's row")
			assert.Len(t, plannedPosts(t, h, s.plan.ID, "plan.declared"), 1, "the declaration is still announced once")
		})
	}
}

// A war's declaration names every enemy it has, as the preparation line does.
func TestPreparedLine_DeclaredWarNamesEveryEnemy(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	prepIdx := h.focusPlayerIdx()
	var enemies []int64
	for i := range h.tg.Players {
		if i != prepIdx && len(enemies) < 2 {
			enemies = append(enemies, h.tg.Players[i].ID)
		}
	}
	notes := "a feud of long standing"
	h.prepare(PreparePlanRequest{PlanType: model.PlanMakeWar, EnemyPlayerIDs: enemies, PreparationNotes: &notes})

	posts := postsWithCode(t, h.q, h.tg.Game.ID, "plan.declared")
	require.Len(t, posts, 1)
	require.Contains(t, posts[0].Body, "declared war on")
	for _, id := range enemies {
		assert.Containsf(t, posts[0].Body, nameOf(t, h, id), "names enemy %d", id)
	}
}

// nameOf is a player's display name, as the declaration line writes it.
func nameOf(t *testing.T, h *planLifecycle, id int64) string {
	t.Helper()
	for _, p := range h.tg.Players {
		if p.ID == id {
			return p.DisplayName
		}
	}
	t.Fatalf("no player %d", id)
	return ""
}

// A joiner who arrives during the vote is named after the declaration: the table hears of
// the war before it hears of the outsider in it.
func TestPreparedLine_DeclaredComesBeforeAJoinerDuringTheVote(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	prepIdx := h.focusPlayerIdx()
	enemyIdx := (prepIdx + 1) % len(h.tg.Players)
	outIdx := (prepIdx + 2) % len(h.tg.Players)
	notes := "a grievance"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanMakeWar,
		EnemyPlayerIDs:   []int64{h.tg.Players[enemyIdx].ID},
		PreparationNotes: &notes,
	})
	code, body := h.post(outIdx, warRoute(plan.ID, "join-war"), joinBody(game.WarSideEnemy))
	require.Equalf(t, http.StatusOK, code, "join in the delay vote: %v", body)

	bodies := logBodiesInOrder(t, h)
	declared, joined := -1, -1
	for i, b := range bodies {
		if declared < 0 && strings.Contains(b, "declared war") {
			declared = i
		}
		if joined < 0 && strings.Contains(b, "joined the war") {
			joined = i
		}
	}
	require.GreaterOrEqual(t, declared, 0, "the declaration is logged")
	require.GreaterOrEqual(t, joined, 0, "the join is logged")
	assert.Less(t, declared, joined, "the declaration comes before the join")
}

// A declaration whose vote overshoots row 13 falls through. The table hears of the
// declaration, then of the cancellation, and never of a preparation.
func TestPreparedLine_DelayVoteFallThroughPostsNoPreparation(t *testing.T) {
	for _, c := range delayCases {
		t.Run(c.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			s := newDelayScene(t, h, c)

			code, body := h.post(s.prepIdx, revealSubmitPath(s.revealID), map[string]any{"face": 6})
			require.Equalf(t, http.StatusOK, code, "first face: %v", body)
			_, err := h.pool.Exec(context.Background(),
				"UPDATE games SET current_row = $1 WHERE id = $2", publicRecordRowCount, h.tg.Game.ID)
			require.NoError(t, err)

			code, body = h.post(s.otherIdx, revealSubmitPath(s.revealID), map[string]any{"face": 6})
			require.Equalf(t, http.StatusOK, code, "last face: %v", body)

			assert.Equal(t, model.PlanCancelled, planOf(t, h, s.plan.ID).Status, "fell through")
			assert.Empty(t, plannedPosts(t, h, s.plan.ID, "plan.prepared"),
				"a plan that fell through was never prepared, so no preparation line")
			assert.Len(t, plannedPosts(t, h, s.plan.ID, "plan.declared"), 1, "the declaration is logged")
			assert.Len(t, plannedPosts(t, h, s.plan.ID, "plan.cancelled"), 1, "one cancellation line")

			declared := plannedPosts(t, h, s.plan.ID, "plan.declared")
			cancelled := plannedPosts(t, h, s.plan.ID, "plan.cancelled")
			require.Len(t, declared, 1)
			require.Len(t, cancelled, 1)
			assert.Less(t, declared[0].ID, cancelled[0].ID, "the declaration is logged before the cancellation")
		})
	}
}
