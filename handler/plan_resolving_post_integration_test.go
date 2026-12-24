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

// parentClosingPost is the post that closes a Spread Propaganda parent: its line
// names the mar, and it belongs to the parent.
func parentClosingPost(t *testing.T, h *planLifecycle, parentID int64) dbgen.ScenePost {
	t.Helper()
	posts, err := h.q.ListGamePosts(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	var found []dbgen.ScenePost
	for _, p := range posts {
		if p.PlanID != nil && *p.PlanID == parentID && strings.Contains(p.Body, "marred") {
			found = append(found, p)
		}
	}
	require.Len(t, found, 1, "the parent closes with one marred line")
	return found[0]
}

// counterResolvingLines counts the counter's plan.resolving posts so far.
func counterResolvingLines(t *testing.T, h *planLifecycle, counterID int64) int {
	t.Helper()
	n := 0
	for _, p := range postsWithCode(t, h.q, h.tg.Game.ID, "plan.resolving") {
		if p.PlanID != nil && *p.PlanID == counterID {
			n++
		}
	}
	return n
}

// TestPlanResolvingPost_CounterAfterParentClosesAtOnce: the parent has no step
// left after its mar, so it closes in the same request that creates the counter.
// The counter's "is resolving" line comes after the parent's closing line, so its
// block opens after the parent's and not inside it.
func TestPlanResolvingPost_CounterAfterParentClosesAtOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	parent, child, _ := spCounterPropToPreRoll(t, h)
	require.Equal(t, model.PlanResolved, parent.Status, "the parent closed with the mar")

	closing := parentClosingPost(t, h, parent.ID)
	resolving := resolvingPostFor(t, h, child.ID)
	assert.Equal(t, "Spread Propaganda is resolving.", resolving.Body)
	assert.Less(t, resolvingLogID(t, h, "was the top interferer"), closing.ID, "the top-interferer line comes first")
	assert.Less(t, closing.ID, resolving.ID, "the counter's line comes after the parent's closing line")
	assert.Equal(t, 1, counterResolvingLines(t, h, child.ID), "posted once")
}

// TestPlanResolvingPost_CounterWaitsForParentSteps: the parent has a give_peer step
// left after the mar, so the counter is created while the parent is still resolving.
// Its line waits for the parent's close, which comes after the step; the counter has
// no line before that, and exactly one after.
func TestPlanResolvingPost_CounterWaitsForParentSteps(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan, preparerIdx := spPrepared(t, h)
	roll := h.resolveAndCast(plan.ID)
	interfererIdx := (preparerIdx + 1) % len(h.tg.Players)
	_, err := h.q.CreateDiceRollDie(ctx, dbgen.CreateDiceRollDieParams{
		RollID: roll.ID, PlayerID: h.tg.Players[interfererIdx].ID, IsInterference: true,
	})
	require.NoError(t, err)
	h.forceRoll(roll.ID, "mar", 0)
	gift := h.seedPeer(preparerIdx, "doomed peer")
	require.GreaterOrEqual(t, spMarBudget(t, h, plan.ID), 2)
	h.makeChoice(plan.ID, "mar", []string{"give_peer", "counter_prop"})

	child := *loadResolutionData(mustPlan(t, h, plan.ID).ResolutionData).SpreadPropaganda.RecursivePlanID
	assert.Equal(t, model.PlanResolving, mustPlan(t, h, plan.ID).Status, "the parent still owes its give_peer")
	assert.Equal(t, 0, counterResolvingLines(t, h, child), "no counter line before the parent closes")

	code, body := h.post(preparerIdx, spPath(plan.ID, "give-peer"), map[string]any{
		"peer_asset_id": gift, "to_player_id": h.tg.Players[(preparerIdx+2)%len(h.tg.Players)].ID,
	})
	require.Equalf(t, http.StatusOK, code, "give-peer: %v", body)
	require.Equal(t, model.PlanResolved, mustPlan(t, h, plan.ID).Status)

	closing := parentClosingPost(t, h, plan.ID)
	resolving := resolvingPostFor(t, h, child)
	assert.Less(t, closing.ID, resolving.ID, "the counter's line comes after the parent's closing line")
	assert.Equal(t, 1, counterResolvingLines(t, h, child), "posted once")
}

// TestPlanResolvingPost_DeclinedCounterClosesItsBlock: a declined counter's own
// closing line comes after its "is resolving" line, so its block closes on it.
func TestPlanResolvingPost_DeclinedCounterClosesItsBlock(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	_, child, interfererIdx := spCounterPropToPreRoll(t, h)
	code, body := h.post(interfererIdx, spPath(child.ID, "sp-decline-counter"), nil)
	require.Equalf(t, http.StatusOK, code, "decline: %v", body)
	require.Equal(t, model.PlanResolved, mustPlan(t, h, child.ID).Status)

	resolving := resolvingPostFor(t, h, child.ID)
	var last dbgen.ScenePost
	posts, err := h.q.ListGamePosts(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	for _, p := range posts {
		if p.PlanID != nil && *p.PlanID == child.ID {
			last = p
		}
	}
	assert.Contains(t, last.Body, "is over", "the counter's last line is its closing line")
	assert.Less(t, resolving.ID, last.ID, "the closing line comes after the counter's line")
}
