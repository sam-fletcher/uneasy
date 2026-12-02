//go:build integration

// handler/plan_host_festivity_availability_integration_test.go — a player with no
// main character, or nothing to stake, mid-festivity. The owner's ruling
// (2026-12-01) leaves them without a main character until the plan ends, so
// "break yourself" and a duel challenge against or from them must be refused with
// the server's reason (409), never a 400 or 500 that the client can't explain.

package handler

import (
	"context"
	"net/http"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
)

// hfDestroyOwnedAssets destroys every live asset players[idx] owns in the game.
// It is how a test strips a seat: the main character and every peer.
func hfDestroyOwnedAssets(t *testing.T, h *planLifecycle, idx int) {
	t.Helper()
	ctx := context.Background()
	assets, err := h.q.ListAssetsByOwner(ctx, h.tg.Players[idx].ID)
	require.NoError(t, err)
	for _, a := range assets {
		require.NoError(t, h.q.DestroyAsset(ctx, a.ID))
	}
}

// hfDestroyMainCharacter destroys players[idx]'s main character alone, leaving
// any peers they own.
func hfDestroyMainCharacter(t *testing.T, h *planLifecycle, idx int) {
	t.Helper()
	mc, err := h.q.GetMainCharacterByOwner(context.Background(), dbgen.GetMainCharacterByOwnerParams{
		GameID: h.tg.Game.ID, OwnerID: h.tg.Players[idx].ID,
	})
	require.NoError(t, err)
	require.NoError(t, h.q.DestroyAsset(context.Background(), mc.ID))
}

// hfPlayerKey is the map key the festivity state uses for a player.
func hfPlayerKey(h *planLifecycle, idx int) string {
	return strconv.FormatInt(h.tg.Players[idx].ID, 10)
}

// hfErrorOf returns the "error" text of a respondErr body.
func hfErrorOf(body map[string]any) string {
	msg, _ := body["error"].(string)
	return msg
}

// TestHostFestivity_Availability_EverySaveCarriesAnswers: a festivity save
// writes an answer for every player. Here a guest loses their main character
// through the database, then another guest's opt-out (a festivity save) carries
// that loss into the answers.
func TestHostFestivity_Availability_EverySaveCarriesAnswers(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, hostIdx := hfPrepareToSocializing(t, h)
	g1 := (hostIdx + 1) % len(h.tg.Players)
	g2 := (hostIdx + 2) % len(h.tg.Players)

	state := hfChallengeState(t, h, plan.ID)
	require.NotNil(t, state.Availability, "the save that opened the event writes the answers")
	for idx := range h.tg.Players {
		key := hfPlayerKey(h, idx)
		assert.Falsef(t, state.Availability.BreakSelf[key].Unavailable, "player %d can break self", idx)
		assert.Falsef(t, state.Availability.Challenger[key].Unavailable, "player %d can challenge", idx)
		assert.Falsef(t, state.Availability.ChallengeTarget[key].Unavailable, "player %d can be challenged", idx)
	}

	hfDestroyMainCharacter(t, h, g1)
	code, body := h.post(g2, hfPath(plan.ID, "guest-roll"), map[string]any{"action": "opt_out"})
	require.Equalf(t, http.StatusOK, code, "g2 opts out (a festivity save): %v", body)

	state = hfChallengeState(t, h, plan.ID)
	check := state.Availability.BreakSelf[hfPlayerKey(h, g1)]
	assert.True(t, check.Unavailable, "the lost main character is greyed on the next save")
	assert.Equal(t, "No main character to break", check.Reason)
	assert.False(t, state.Availability.BreakSelf[hfPlayerKey(h, g2)].Unavailable,
		"a player with a main character stays available")
}

// TestHostFestivity_Availability_GuestWithoutMainCharacterRefusedWith409: a guest
// whose main character is gone rolls a mar and tries "break yourself". The
// server refuses it with the reason (409), spends nothing, and the guest may take
// another mar.
func TestHostFestivity_Availability_GuestWithoutMainCharacterRefusedWith409(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, hostIdx := hfPrepareToSocializing(t, h)
	guestIdx := (hostIdx + 1) % len(h.tg.Players)

	hfDestroyMainCharacter(t, h, guestIdx)
	hfGuestRollMar(t, h, plan.ID, guestIdx)

	choicePath := hfPath(plan.ID, "guest-choice")
	code, body := h.post(guestIdx, choicePath, map[string]any{"choice": "break_self"})
	assert.Equal(t, http.StatusConflict, code, "a refused break is a 409, not a 400 or 500: %v", body)
	assert.Equal(t, "No main character to break", hfErrorOf(body))

	state := hfChallengeState(t, h, plan.ID)
	_, chose := state.Outcomes[hfPlayerKey(h, guestIdx)]
	assert.False(t, chose, "the refused pick spent nothing: the guest's roll is still open")

	code, body = h.post(guestIdx, choicePath, map[string]any{"choice": "accept_duels"})
	require.Equalf(t, http.StatusOK, code, "the guest picks another mar: %v", body)
}

// TestHostFestivity_Availability_HostWithoutMainCharacterRefusedWith409: a
// guest's insisted mar waits on the host, whose main character is gone. Choosing
// "break yourself" is refused with the reason, and the insistence stays owed. It
// must not pass: that would let the host skip a mar a guest insisted on.
func TestHostFestivity_Availability_HostWithoutMainCharacterRefusedWith409(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, hostIdx := hfPrepareToSocializing(t, h)
	guestIdx := (hostIdx + 1) % len(h.tg.Players)

	hfGuestRoll(t, h, plan.ID, guestIdx, "make", "spread_rumor", map[string]any{"rumor_text": "a whisper"})
	code, body := h.post(guestIdx, hfPath(plan.ID, "insist-host-mar"), nil)
	require.Equalf(t, http.StatusOK, code, "guest insists: %v", body)

	hfDestroyMainCharacter(t, h, hostIdx)
	resolve := hfPath(plan.ID, "resolve-host-mar")
	insisterID := h.tg.Players[guestIdx].ID

	code, body = h.post(hostIdx, resolve, map[string]any{
		"insister_id": insisterID, "mar_option": "break_self",
	})
	assert.Equal(t, http.StatusConflict, code, "a refused break is a 409, not a 500: %v", body)
	assert.Equal(t, "No main character to break", hfErrorOf(body))

	state := hfChallengeState(t, h, plan.ID)
	assert.Equal(t, []int64{insisterID}, state.UnchosenHostMars,
		"the refused break does not settle the insisted mar: nothing passed")

	code, body = h.post(hostIdx, resolve, map[string]any{
		"insister_id": insisterID, "mar_option": "accept_duels",
	})
	require.Equalf(t, http.StatusOK, code, "the host picks another mar: %v", body)

	// The answers are written on the next festivity save, so the greyed option
	// shows from that save on.
	state = hfChallengeState(t, h, plan.ID)
	check := state.Availability.BreakSelf[hfPlayerKey(h, hostIdx)]
	assert.True(t, check.Unavailable, "the host's greyed break shows once the festivity saves")
	assert.Equal(t, "No main character to break", check.Reason)
}

// TestHostFestivity_Availability_ChallengeTargetWithNothingToStake: the host's
// make calls a guest who owns nothing. Propose Duel's stake step would refuse
// that guest, so the challenge is refused with the reason and the make is kept.
// This is also the stale-tap case: the picker was open before the target lost
// their last asset.
func TestHostFestivity_Availability_ChallengeTargetWithNothingToStake(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, hostIdx := hfPrepareToSocializing(t, h)
	targetIdx := (hostIdx + 1) % len(h.tg.Players)
	targetID := h.tg.Players[targetIdx].ID
	optOutIdx := (hostIdx + 2) % len(h.tg.Players)

	// An opt-out earns the host a make to spend on the challenge.
	code, body := h.post(optOutIdx, hfPath(plan.ID, "guest-roll"), map[string]any{"action": "opt_out"})
	require.Equalf(t, http.StatusOK, code, "a guest opts out: %v", body)

	// The picker is open: the target can still be challenged.
	before := hfChallengeState(t, h, plan.ID)
	require.False(t, before.Availability.ChallengeTarget[hfPlayerKey(h, targetIdx)].Unavailable)

	// The target loses their last asset while the picker is open. The host's tap
	// is stale.
	hfDestroyOwnedAssets(t, h, targetIdx)
	code, body = h.post(hostIdx, hfPath(plan.ID, "host-choice"), map[string]any{
		"choice": "challenge_duel", "target_player_id": targetID,
		"duel_type": "arms", "preparation_notes": "the bridge at dusk",
	})
	assert.Equal(t, http.StatusConflict, code, "a stale tap is a 409, not a stalled duel: %v", body)
	assert.Equal(t, "Nothing to stake, so no duel can be taken up", hfErrorOf(body))

	state := hfChallengeState(t, h, plan.ID)
	assert.Nil(t, state.PendingChallenge, "no challenge is issued against a target who can't stake")
	assert.Empty(t, state.HostMakesTaken, "the refused challenge spends none of the host's makes")
}

// TestHostFestivity_Availability_GuestChallengerWithNothingToStake: a guest who
// rolled a make and owns nothing cannot call a duel. Each side must stake, so the
// refusal names the challenger, and their make is kept.
func TestHostFestivity_Availability_GuestChallengerWithNothingToStake(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, hostIdx := hfPrepareToSocializing(t, h)
	challengerIdx := (hostIdx + 1) % len(h.tg.Players)

	hfDestroyOwnedAssets(t, h, challengerIdx)
	rollID := hfStartRoll(t, h, plan.ID, challengerIdx)
	h.forceRoll(rollID, "make", 0)

	code, body := h.post(challengerIdx, hfPath(plan.ID, "challenge-duel"), map[string]any{
		"target_player_id": h.tg.Players[hostIdx].ID, "duel_type": "arms", "preparation_notes": "the bridge at dusk",
	})
	assert.Equal(t, http.StatusConflict, code, "a challenge from a stakeless guest is a 409: %v", body)
	assert.Equal(t, "Nothing to stake, so no duel can be called", hfErrorOf(body))

	state := hfChallengeState(t, h, plan.ID)
	assert.Nil(t, state.PendingChallenge)
	assert.Empty(t, state.GuestIOUs, "the refused challenge does not spend the guest's make")
	_, chose := state.Outcomes[hfPlayerKey(h, challengerIdx)]
	assert.False(t, chose, "the guest's roll is still open")
}

// TestHostFestivity_Availability_DuelStripsGuestAndTheStateShowsIt: a guest loses
// their last asset in a duel the host's challenge spawned. The festivity sat paused
// on that duel, so the duel's resolution is what must refresh the festivity: as
// read afterwards, the guest is refused, and the host's next challenge against
// them is refused with the reason.
func TestHostFestivity_Availability_DuelStripsGuestAndTheStateShowsIt(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan, hostIdx := hfPrepareToSocializing(t, h)
	g1 := (hostIdx + 1) % len(h.tg.Players)
	g2 := (hostIdx + 2) % len(h.tg.Players)

	// An opt-out gives the host a make to spend on the challenge.
	code, body := h.post(g2, hfPath(plan.ID, "guest-roll"), map[string]any{"action": "opt_out"})
	require.Equalf(t, http.StatusOK, code, "opt out: %v", body)
	code, body = hfHostDuel(t, h, plan.ID, hostIdx, h.tg.Players[g1].ID)
	require.Equalf(t, http.StatusCreated, code, "challenge: %v", body)
	code, body = h.post(g1, hfPath(plan.ID, "respond-challenge"), map[string]any{"accept": true})
	require.Equalf(t, http.StatusCreated, code, "accept: %v", body)
	duelID := int64(body["duel_plan_id"].(float64))

	// The guest can still be challenged while the duel is live.
	require.False(t, hfChallengeState(t, h, plan.ID).Availability.ChallengeTarget[hfPlayerKey(h, g1)].Unavailable)

	// The duel strips the guest, then resolves. The stripping is modelled by
	// destroying the guest's assets before the duel resolves through resolvePlan,
	// the one path every plan's resolution takes.
	hfDestroyOwnedAssets(t, h, g1)
	duel, err := h.q.GetPlanByID(ctx, duelID)
	require.NoError(t, err)
	require.NoError(t, resolvePlan(ctx, h.q, h.manager, &duel, "mar"))

	state := hfChallengeState(t, h, plan.ID)
	assert.Nil(t, state.PendingDuelPlanID, "the finished duel is no longer pending")
	check := state.Availability.ChallengeTarget[hfPlayerKey(h, g1)]
	assert.True(t, check.Unavailable, "the stripped guest is refused as read, with no later save")
	assert.Equal(t, "Nothing to stake, so no duel can be taken up", check.Reason)

	code, body = hfHostDuel(t, h, plan.ID, hostIdx, h.tg.Players[g1].ID)
	assert.Equal(t, http.StatusConflict, code, "the host's next challenge is refused: %v", body)
	assert.Equal(t, "Nothing to stake, so no duel can be taken up", hfErrorOf(body))
}

// TestHostFestivity_Availability_HostChallengerWithNothingToStakeRefused: the host
// owns nothing, so a make calling a duel is refused with the challenger reason and
// spends nothing.
func TestHostFestivity_Availability_HostChallengerWithNothingToStakeRefused(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, hostIdx := hfPrepareToSocializing(t, h)
	g1 := (hostIdx + 1) % len(h.tg.Players)
	g2 := (hostIdx + 2) % len(h.tg.Players)

	code, body := h.post(g2, hfPath(plan.ID, "guest-roll"), map[string]any{"action": "opt_out"})
	require.Equalf(t, http.StatusOK, code, "opt out: %v", body)
	hfDestroyOwnedAssets(t, h, hostIdx)

	code, body = hfHostDuel(t, h, plan.ID, hostIdx, h.tg.Players[g1].ID)
	assert.Equal(t, http.StatusConflict, code, "a host with nothing to stake cannot call a duel: %v", body)
	assert.Equal(t, "Nothing to stake, so no duel can be called", hfErrorOf(body))

	state := hfChallengeState(t, h, plan.ID)
	assert.Nil(t, state.PendingChallenge)
	assert.Empty(t, state.HostMakesTaken, "the refused challenge spends none of the host's makes")
}
