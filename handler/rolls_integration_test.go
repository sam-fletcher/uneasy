//go:build integration

package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// ── Helpers ──────────────────────────────────────────────────────────────────

// rollCast is an n-player game with a Spread Propaganda's roll just cast: at
// decide_vote, the preparer (seat actor) rolling. Every seat has assets to commit.
func rollCast(t *testing.T, n int) (h *planLifecycle, actor int, roll *dbgen.DiceRoll) {
	t.Helper()
	h = newPlanLifecycle(t, n)
	_, actor, roll = spResolving(t, h)
	require.NotNil(t, roll)
	return h, actor, roll
}

// openRollWithNoPlan puts an open roll that belongs to no plan in the game, at
// decide_vote. No move makes one outside the Shake-Up, so a test of how the server
// treats such a roll writes it here.
func (h *planLifecycle) openRollWithNoPlan(actorIdx int, difficulty int16) dbgen.DiceRoll {
	h.t.Helper()
	ctx := context.Background()
	actorID := h.tg.Players[actorIdx].ID
	roll, err := h.q.CreateDiceRoll(ctx, dbgen.CreateDiceRollParams{
		GameID: h.tg.Game.ID, RowNumber: &h.tg.Game.CurrentRow, ActorID: actorID,
		Difficulty: difficulty, Stage: stageDecideVote,
	})
	require.NoError(h.t, err)
	for range 2 {
		_, err := h.q.CreateDiceRollDie(ctx, dbgen.CreateDiceRollDieParams{RollID: roll.ID, PlayerID: actorID})
		require.NoError(h.t, err)
	}
	require.NoError(h.t, seedRollParticipants(ctx, h.q, h.tg.Game.ID, roll.ID, actorID, nil))
	return roll
}

// asMap returns the value at key in a decoded JSON body as an object.
func asMap(t *testing.T, m map[string]any, key string) map[string]any {
	t.Helper()
	v, ok := m[key].(map[string]any)
	require.True(t, ok, "expected %q to be an object, got %T", key, m[key])
	return v
}

func asInt64(t *testing.T, v any) int64 {
	t.Helper()
	f, ok := v.(float64)
	require.True(t, ok, "expected number, got %T", v)
	return int64(f)
}

// ── Tests ────────────────────────────────────────────────────────────────────

func activeRollPath(h *planLifecycle) string {
	return fmt.Sprintf("/api/tables/%d/rolls/active", h.tg.Game.ID)
}

// mustPost posts as seat and fails the test unless it is accepted.
func mustPost(t *testing.T, h *planLifecycle, seat int, path string, body any) {
	t.Helper()
	code, resp := h.post(seat, path, body)
	require.Equalf(t, http.StatusOK, code, "%s: %v", path, resp)
}

func TestRollFlow_SkipVote_AutoResolveOnLastReady(t *testing.T) {
	h, actor, cast := rollCast(t, 2)

	// Skip vote → leverage stage.
	mustPost(t, h, actor, rollPath(cast.ID, "skip-vote"), nil)

	// Active roll should now be in leverage stage with 2 participants.
	status, active := h.get(actor, activeRollPath(h))
	require.Equal(t, http.StatusOK, status)
	assert.Equal(t, "leverage", asMap(t, active, "roll")["stage"])
	parts := active["participants"].([]any)
	require.Len(t, parts, 2)

	// Player 1 (non-actor) cannot ready without intent? Actually plan says yes
	// they can ready as "checking." Confirm they can ready with no intent.
	ready := rollPath(cast.ID, "ready")
	mustPost(t, h, 1-actor, ready, map[string]any{"is_ready": true})

	// Actor readies → last unready → auto-resolve fires.
	mustPost(t, h, actor, ready, map[string]any{"is_ready": true})

	// Roll should now be resolved.
	roll, err := h.q.GetDiceRollByID(context.Background(), cast.ID)
	require.NoError(t, err)
	assert.Equal(t, "resolved", roll.Stage)
	require.NotNil(t, roll.Result)
	require.NotNil(t, roll.Outcome)

	// The resolution should have written one roll.resolved action-log post
	// naming the result against the (unadjusted) difficulty.
	resolvedPosts := h.logBodies("roll.resolved")
	require.Len(t, resolvedPosts, 1)
	assert.Contains(t, resolvedPosts[0], fmt.Sprintf("vs difficulty %d", cast.Difficulty))
}

// Regression: actor readies first, while a non-actor with assets has not
// yet picked intent. Resolution must NOT fire — the non-actor is still
// unready (because their participant row starts is_ready=false when they
// have at least one unleveraged asset).
func TestRollFlow_ActorReadyFirst_DoesNotAutoResolve(t *testing.T) {
	h, actor, cast := rollCast(t, 2)
	mustPost(t, h, actor, rollPath(cast.ID, "skip-vote"), nil)

	// Actor readies first — the other seat has not picked intent and is still unready.
	mustPost(t, h, actor, rollPath(cast.ID, "ready"), map[string]any{"is_ready": true})

	roll, err := h.q.GetDiceRollByID(context.Background(), cast.ID)
	require.NoError(t, err)
	assert.Equal(t, "leverage", roll.Stage,
		"roll should still be in leverage stage; the other seat hasn't readied yet")
	require.Nil(t, roll.Result)
}

func TestRollFlow_HiddenBallot_RevealOnLastVote(t *testing.T) {
	h, actor, cast := rollCast(t, 3)
	second, third := (actor+1)%3, (actor+2)%3
	// One raise and two lowers come to one lower, so there has to be room for it.
	require.Greater(t, cast.Difficulty, int16(1))

	// Actor calls vote.
	mustPost(t, h, actor, rollPath(cast.ID, "call-vote"), nil)

	vote := rollPath(cast.ID, "vote")
	// The actor votes +1; the second seat votes -1. The actor fetching the active
	// roll should see only their own vote, not the other's.
	mustPost(t, h, actor, vote, map[string]any{"vote": 1})
	mustPost(t, h, second, vote, map[string]any{"vote": -1})

	status, active := h.get(actor, activeRollPath(h))
	require.Equal(t, http.StatusOK, status)
	votes, ok := active["votes"].([]any)
	require.True(t, ok)
	require.Len(t, votes, 2)
	for _, v := range votes {
		vm := v.(map[string]any)
		pid := asInt64(t, vm["player_id"])
		if pid == h.tg.Players[actor].ID {
			require.Equal(t, float64(1), vm["vote"], "viewer should see own vote")
		} else {
			_, hasVote := vm["vote"]
			require.False(t, hasVote, "other players' votes must be redacted during voting")
		}
	}

	// The adjusted difficulty is the ballot's outcome: two of three votes are in, so the roll
	// payload must not carry it yet (a client showing it would leak what the votes sum to).
	require.Nil(t, asMap(t, active, "roll")["adjusted_difficulty"],
		"adjusted_difficulty must be absent until the last vote reveals the ballot")

	// Last voter casts -1 → reveal + advance to leverage.
	mustPost(t, h, third, vote, map[string]any{"vote": -1})

	roll, err := h.q.GetDiceRollByID(context.Background(), cast.ID)
	require.NoError(t, err)
	assert.Equal(t, "leverage", roll.Stage)
	require.NotNil(t, roll.AdjustedDifficulty)
	adjusted := cast.Difficulty + (1 + -1 + -1)
	assert.Equal(t, adjusted, *roll.AdjustedDifficulty)

	// From the reveal on, the same payload carries it, for every player.
	for seat := range 3 {
		status, revealed := h.get(seat, activeRollPath(h))
		require.Equal(t, http.StatusOK, status)
		assert.EqualValues(t, adjusted, asInt64(t, asMap(t, revealed, "roll")["adjusted_difficulty"]),
			"player %d sees the adjusted difficulty once the ballot has revealed", seat)
	}

	// The reveal should have written one roll.vote_resolved action-log post:
	// 2 lowered (the two -1 votes), 1 raised (the +1).
	votePosts := h.logBodies("roll.vote_resolved")
	require.Len(t, votePosts, 1)
	assert.Contains(t, votePosts[0], "2 to lower, 1 to raise")
	assert.Contains(t, votePosts[0], fmt.Sprintf("difficulty %d → %d", cast.Difficulty, adjusted))
}

func TestRollFlow_IntentLockedOnCommit(t *testing.T) {
	h, actor, cast := rollCast(t, 2)
	other := 1 - actor
	asset := h.seedPeer(other, "OpponentAsset")

	// Actor skips vote → leverage stage.
	mustPost(t, h, actor, rollPath(cast.ID, "skip-vote"), nil)

	// The other seat picks interfere intent.
	mustPost(t, h, other, rollPath(cast.ID, "intent"), map[string]any{"intent": "interfere"})

	// And leverages an asset (commits a die).
	mustPost(t, h, other, rollPath(cast.ID, "leverage"), map[string]any{"asset_id": asset})

	// Trying to switch intent must be rejected (locked).
	status, _ := h.post(other, rollPath(cast.ID, "intent"), map[string]any{"intent": "aid"})
	require.Equal(t, http.StatusConflict, status)
}

func TestRollFlow_AutoUnreadyOnOpposingLeverage(t *testing.T) {
	h, actor, cast := rollCast(t, 2)
	other := 1 - actor
	interferer := h.seedPeer(other, "InterferenceAsset")

	mustPost(t, h, actor, rollPath(cast.ID, "skip-vote"), nil)

	// Actor readies (checking).
	mustPost(t, h, actor, rollPath(cast.ID, "ready"), map[string]any{"is_ready": true})

	// Confirm actor is ready.
	part, err := h.q.GetParticipant(context.Background(), dbgen.GetParticipantParams{
		RollID: cast.ID, PlayerID: h.tg.Players[actor].ID,
	})
	require.NoError(t, err)
	assert.True(t, part.IsReady)

	// The other seat sets intent + interferes.
	mustPost(t, h, other, rollPath(cast.ID, "intent"), map[string]any{"intent": "interfere"})
	mustPost(t, h, other, rollPath(cast.ID, "leverage"), map[string]any{"asset_id": interferer})

	// Actor should now be auto-unreadied (still has an unleveraged asset).
	partAfter, err := h.q.GetParticipant(context.Background(), dbgen.GetParticipantParams{
		RollID: cast.ID, PlayerID: h.tg.Players[actor].ID,
	})
	require.NoError(t, err)
	assert.False(t, partAfter.IsReady, "actor with assets left should be auto-unreadied by interference")
}

func TestRollFlow_SkipLeverageWhenNoOneCanCommit(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	// Nobody has anything to commit: every asset is already leveraged when the dice
	// are cast, and nobody holds a banked die.
	_, err := h.pool.Exec(t.Context(), `UPDATE assets SET is_leveraged = TRUE WHERE game_id = $1`, h.tg.Game.ID)
	require.NoError(t, err)
	_, actor, cast := spResolving(t, h)

	// Actor skips vote → leverage entry → short-circuit → auto-resolve.
	mustPost(t, h, actor, rollPath(cast.ID, "skip-vote"), nil)

	roll, err := h.q.GetDiceRollByID(context.Background(), cast.ID)
	require.NoError(t, err)
	assert.Equal(t, "resolved", roll.Stage)
	require.NotNil(t, roll.Result)
}

func TestRollFlow_BankedDieRollsRandomFace(t *testing.T) {
	h, actor, cast := rollCast(t, 2)

	// Give the actor a banked die.
	banked, err := h.q.CreateBankedDie(context.Background(), dbgen.CreateBankedDieParams{
		GameID: h.tg.Game.ID, PlayerID: h.tg.Players[actor].ID, Source: "liaise",
	})
	require.NoError(t, err)

	mustPost(t, h, actor, rollPath(cast.ID, "skip-vote"), nil)

	// Actor spends banked die — should not need an intent, should commit
	// without a pre-set face.
	mustPost(t, h, actor, rollPath(cast.ID, "use-banked-die"), map[string]any{"banked_die_id": banked.ID})

	// The die row should exist with no face yet (face gets set at resolution).
	dice, err := h.q.ListDiceByRoll(context.Background(), cast.ID)
	require.NoError(t, err)
	bankedDieRows := 0
	for _, d := range dice {
		if d.LeveragedAssetID == nil && d.PlayerID == h.tg.Players[actor].ID && !d.IsInterference {
			// could be base die or banked die; total base dice is 2.
			bankedDieRows++
		}
	}
	require.Equal(t, 3, bankedDieRows, "expected 2 base dice + 1 banked die for actor")

	// Drive resolution: the other seat readies, actor readies → auto-resolve.
	mustPost(t, h, 1-actor, rollPath(cast.ID, "ready"), map[string]any{"is_ready": true})
	mustPost(t, h, actor, rollPath(cast.ID, "ready"), map[string]any{"is_ready": true})

	roll, err := h.q.GetDiceRollByID(context.Background(), cast.ID)
	require.NoError(t, err)
	assert.Equal(t, "resolved", roll.Stage)

	// All dice now have a face assigned by the random roll.
	dice, err = h.q.ListDiceByRoll(context.Background(), cast.ID)
	require.NoError(t, err)
	for _, d := range dice {
		require.NotNil(t, d.Face, "die %d has no face after resolution", d.ID)
		assert.GreaterOrEqual(t, *d.Face, int16(1))
		assert.LessOrEqual(t, *d.Face, int16(6))
	}
}

// Regression: a roll with no participant rows (e.g. one created before
// migration 031 and not backfilled) must NOT auto-resolve on a Ready
// click. Otherwise the empty-table "unready count = 0" reads vacuously
// as "everyone's ready" and resolves a roll nobody has engaged with.
func TestRollFlow_EmptyParticipants_DoesNotAutoResolve(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	ctx := context.Background()
	// Hand-roll a roll without seeding participants — mimics a legacy roll
	// that pre-dates the participants table.
	roll, err := h.q.CreateDiceRoll(ctx, dbgen.CreateDiceRollParams{
		GameID:     h.tg.Game.ID,
		RowNumber:  &h.tg.Game.CurrentRow,
		ActorID:    h.tg.Players[0].ID,
		Difficulty: 2,
		Stage:      "leverage",
	})
	require.NoError(t, err)
	for range 2 {
		_, err := h.q.CreateDiceRollDie(ctx, dbgen.CreateDiceRollDieParams{
			RollID: roll.ID, PlayerID: h.tg.Players[0].ID, IsInterference: false,
		})
		require.NoError(t, err)
	}

	// Actor clicks Ready. Without participants, the legacy roll must not
	// auto-resolve — the defensive check in maybeAutoResolve treats empty
	// as malformed.
	mustPost(t, h, 0, rollPath(roll.ID, "ready"), map[string]any{"is_ready": true})

	got, err := h.q.GetDiceRollByID(ctx, roll.ID)
	require.NoError(t, err)
	assert.Equal(t, "leverage", got.Stage, "legacy roll without participants must not resolve")
	require.Nil(t, got.Result)
}

// Regression: once a plan-linked roll has resolved but the plan is still being
// resolved (status='resolving'), the active-roll endpoint must keep returning
// it. The make/mar option picker keys off the roll outcome, so a reloading
// preparer that can no longer recover the roll is left staring at a blank
// resolution card until choices are applied.
func TestActiveRoll_ResolvedRollOfResolvingPlan_StillReturned(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	ctx := context.Background()

	plan, err := h.q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID:        h.tg.Game.ID,
		PlanType:      model.PlanSpreadRumors,
		Category:      model.CategoryEsteem,
		PreparerID:    h.tg.Players[0].ID,
		RowNumber:     &h.tg.Game.CurrentRow,
		RowOrder:      0,
		PreparedAtRow: h.tg.Game.CurrentRow,
	})
	require.NoError(t, err)

	roll, err := h.q.CreateDiceRoll(ctx, dbgen.CreateDiceRollParams{
		GameID:     h.tg.Game.ID,
		PlanID:     &plan.ID,
		ActorID:    h.tg.Players[0].ID,
		Difficulty: 2,
		Stage:      stageLeverage,
	})
	require.NoError(t, err)

	// Resolve the roll (make) and move the plan into resolution.
	result := int16(3)
	require.NoError(t, h.q.ResolveDiceRoll(ctx, dbgen.ResolveDiceRollParams{
		ID: roll.ID, Result: &result, Outcome: new(makeOutcome),
	}))
	require.NoError(t, h.q.SetPlanStatus(ctx, dbgen.SetPlanStatusParams{
		ID: plan.ID, Status: model.PlanResolving,
	}))

	status, body := h.get(0, activeRollPath(h))
	require.Equal(t, http.StatusOK, status)
	active := asMap(t, body, "roll")
	assert.Equal(t, roll.ID, asInt64(t, active["id"]))
	assert.Equal(t, makeOutcome, active["outcome"])

	// Once the plan finishes resolving, the roll drops off again.
	require.NoError(t, h.q.SetPlanStatus(ctx, dbgen.SetPlanStatusParams{
		ID: plan.ID, Status: model.PlanResolved,
	}))
	status, body = h.get(0, activeRollPath(h))
	require.Equal(t, http.StatusOK, status)
	assert.Nil(t, body["roll"], "resolved-and-completed plan should expose no active roll")
}

// One open roll in a game at a time (migration 035), and a move that would open a
// second is refused. A festivity guest's own turn is held first (hfRefuseActiveRoll),
// so the roll already open here is one the festivity knows nothing of: the game-wide
// check is what refuses. Allowed again once that roll resolves.
func TestGuestRoll_RefusedWhileAnotherRollIsOpen(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, hostIdx := hfPrepareToSocializing(t, h)
	guest := (hostIdx + 1) % len(h.tg.Players)
	open := h.openRollWithNoPlan(hostIdx, 2)

	code, body := h.post(guest, hfPath(plan.ID, "guest-roll"), map[string]any{"action": "roll"})
	require.Equalf(t, http.StatusConflict, code, "guest-roll with a roll open: %v", body)
	assert.Equal(t, openRollBusyMsg, body["error"])
	assert.Zero(t, h.rollCount(plan.ID))

	h.forceRoll(open.ID, makeOutcome, 2)
	hfStartRoll(t, h, plan.ID, guest)
}

// dice_for is the roller's dice and the aid, cancelled ones included; dice_against
// is the interference.
func TestRollResolvedPost_CountsTheDiceThrown(t *testing.T) {
	roll := rollDie
	rollDie = func() int16 { return 3 } // the one interfering die cancels one of the others
	t.Cleanup(func() { rollDie = roll })

	h, actor, cast := rollCast(t, 3)
	aider, foe := (actor+1)%3, (actor+2)%3
	mustPost(t, h, actor, rollPath(cast.ID, "skip-vote"), nil)
	for seat, intent := range map[int]string{aider: intentAid, foe: intentInterfere} {
		mustPost(t, h, seat, rollPath(cast.ID, "intent"), map[string]any{"intent": intent})
		mustPost(t, h, seat, rollPath(cast.ID, "leverage"),
			map[string]any{"asset_id": h.seedPeer(seat, "Leveraged "+strconv.Itoa(seat))})
	}
	for _, seat := range []int{aider, foe, actor} {
		if current, err := h.q.GetDiceRollByID(context.Background(), cast.ID); err != nil || current.Result == nil {
			mustPost(t, h, seat, rollPath(cast.ID, "ready"), map[string]any{"is_ready": true})
		}
	}

	dice, err := h.q.ListDiceByRoll(context.Background(), cast.ID)
	require.NoError(t, err)
	require.Len(t, dice, 4, "two base dice, one of aid, one against")
	cancelled := 0
	for _, d := range dice {
		if d.IsCancelled {
			cancelled++
		}
	}
	require.Equal(t, 1, cancelled)

	posts, err := h.q.ListGamePosts(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	var data struct {
		DiceFor     int `json:"dice_for"`
		DiceAgainst int `json:"dice_against"`
	}
	for _, p := range posts {
		if p.SystemCode != nil && *p.SystemCode == "roll.resolved" {
			require.NoError(t, json.Unmarshal(p.SystemData, &data))
		}
	}
	assert.Equal(t, 3, data.DiceFor, "the aid counts, and so does a cancelled die")
	assert.Equal(t, 1, data.DiceAgainst)
}
