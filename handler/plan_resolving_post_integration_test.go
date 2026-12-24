//go:build integration

package handler

// plan_resolving_post_integration_test.go — the two plans that start already
// resolving post their own "is resolving" line. Every other plan gets it from
// PlanResolution; these two set the status themselves, so without the post the
// Public Record's tap for them (which jumps to plan.resolving, from the moment
// the plan is no longer pending) finds nothing.

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// resolvingPostFor returns the plan.resolving post anchored to planID, and the
// index of each named line in the game's log, so a test can say what came first.
func resolvingPostFor(t *testing.T, h *planLifecycle, planID int64) dbgen.ScenePost {
	t.Helper()
	posts := postsWithCode(t, h.q, h.tg.Game.ID, "plan.resolving")
	var found []dbgen.ScenePost
	for _, p := range posts {
		if p.PlanID != nil && *p.PlanID == planID {
			found = append(found, p)
		}
	}
	require.Len(t, found, 1, "the plan's start is announced exactly once, on the plan")
	return found[0]
}

// resolvingLogID returns the id of the first game post whose body contains text, or 0.
func resolvingLogID(t *testing.T, h *planLifecycle, text string) int64 {
	t.Helper()
	posts, err := h.q.ListGamePosts(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	for _, p := range posts {
		if strings.Contains(p.Body, text) {
			return p.ID
		}
	}
	return 0
}

// TestPlanResolvingPost_FestivityDuel: a guest's challenge the target accepts
// spawns a Propose Duel that starts resolving at once. Its log reads prepared
// then resolving, both after the line that says the challenge was taken up and
// before the duel's first step, and the resolving line sits on the duel.
func TestPlanResolvingPost_FestivityDuel(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, hostIdx := hfPrepareToSocializing(t, h)
	challenger := (hostIdx + 1) % len(h.tg.Players)
	target := (hostIdx + 2) % len(h.tg.Players)
	targetID := h.tg.Players[target].ID

	rollID := hfStartRoll(t, h, plan.ID, challenger)
	h.forceRoll(rollID, "make", 0)
	code, body := h.post(challenger, hfPath(plan.ID, "challenge-duel"), map[string]any{
		"target_player_id": targetID, "duel_type": "wits", "preparation_notes": "the sunken garden",
	})
	require.Equalf(t, http.StatusCreated, code, "challenge: %v", body)
	code, body = h.post(target, hfPath(plan.ID, "respond-challenge"), map[string]any{"accept": true})
	require.Equalf(t, http.StatusCreated, code, "accept: %v", body)
	duelID := int64(body["duel_plan_id"].(float64))

	resolving := resolvingPostFor(t, h, duelID)
	assert.Equal(t, "Propose Duel is resolving.", resolving.Body)
	require.NotNil(t, resolving.RowNumber, "the line sits on the duel's row")
	assert.Equal(t, *mustPlan(t, h, duelID).RowNumber, *resolving.RowNumber)

	prepared := postsWithCode(t, h.q, h.tg.Game.ID, "plan.prepared")
	var preparedID int64
	for _, p := range prepared {
		if p.PlanID != nil && *p.PlanID == duelID {
			preparedID = p.ID
		}
	}
	require.NotZero(t, preparedID, "the duel's prepared line is there")
	tookUp := resolvingLogID(t, h, "took up")
	require.NotZero(t, tookUp)
	assert.Less(t, tookUp, preparedID, "the challenge is taken up, then the duel is prepared")
	assert.Less(t, preparedID, resolving.ID, "prepared, then resolving")
}

// TestPlanResolvingPost_SpreadPropagandaCounter: when the top interferer's
// counter-propaganda is chosen, the counter starts resolving. It was never
// prepared, so it has no prepared line, and its resolving line comes after the
// "was the top interferer" line on the parent.
func TestPlanResolvingPost_SpreadPropagandaCounter(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()

	notes := "propaganda"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanSpreadPropaganda,
		PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)
	h.jumpToRow(*plan.RowNumber)
	roll := h.resolveAndCast(plan.ID)
	require.NotNil(t, roll, "SP creates its roll on resolve")

	preparerIdx := h.preparerIdxFor(plan.ID)
	interfererIdx := (preparerIdx + 1) % len(h.tg.Players)
	_, err := h.q.CreateDiceRollDie(ctx, dbgen.CreateDiceRollDieParams{
		RollID: roll.ID, PlayerID: h.tg.Players[interfererIdx].ID, IsInterference: true,
	})
	require.NoError(t, err)
	h.forceRoll(roll.ID, "mar", 0)
	h.makeChoice(plan.ID, "mar", []string{spOptCounterProp})

	plans, err := h.q.ListPlansByGame(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	var counter dbgen.Plan
	for _, p := range plans {
		if p.PlanType == model.PlanSpreadPropaganda && p.ID != plan.ID {
			counter = p
		}
	}
	require.NotZero(t, counter.ID, "the counter-propaganda plan exists")

	resolving := resolvingPostFor(t, h, counter.ID)
	assert.Equal(t, "Spread Propaganda is resolving.", resolving.Body)

	for _, p := range postsWithCode(t, h.q, h.tg.Game.ID, "plan.prepared") {
		assert.False(t, p.PlanID != nil && *p.PlanID == counter.ID, "the counter was never prepared")
	}
	topLine := resolvingLogID(t, h, "was the top interferer")
	require.NotZero(t, topLine)
	assert.Less(t, topLine, resolving.ID, "the resolving line comes after the top-interferer line")
}
