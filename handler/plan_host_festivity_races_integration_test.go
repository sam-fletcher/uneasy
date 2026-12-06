//go:build integration

package handler

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	gamepkg "uneasy/game"
	"uneasy/model"
)

// Host Festivity is phaseless: guests and the host act in any order. Each route
// used to load the plan's resolution_data, edit it and save the whole blob back
// with no lock, so two requests at once kept only the later save's copy and ran
// their effects (a rumor, a peer, a duel) on stale reads. These tests fire the
// routes together (a barrier, a fresh game per round, several rounds) and check
// that every edit stands and every effect happened once. They reuse
// fireTogether/postConcurrently from plan_write_races_integration_test.go,
// including its reason for bypassing the harness's board guard.

// hfRaceRounds is a little higher than raceRounds: two of the pairs below only
// collide when the requests interleave inside each other's read–save window.
const hfRaceRounds = 10

func hfCall(h *planLifecycle, playerIdx int, planID int64, route string, body any) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		return postConcurrently(h, playerIdx, hfPath(planID, route), body)
	}
}

func hfOptOutCall(h *planLifecycle, playerIdx int, planID int64) func() (int, map[string]any) {
	return hfCall(h, playerIdx, planID, "guest-roll", map[string]any{"action": "opt_out"})
}

func hfRumorMakeCall(h *planLifecycle, playerIdx int, planID int64, text string) func() (int, map[string]any) {
	return hfCall(h, playerIdx, planID, "host-choice", map[string]any{"choice": "spread_rumor", "rumor_text": text})
}

func hfRosterIDs(h *planLifecycle) []int64 {
	ids := make([]int64, len(h.tg.Players))
	for i, p := range h.tg.Players {
		ids[i] = p.ID
	}
	return ids
}

func hfRumorCount(t *testing.T, h *planLifecycle) int {
	t.Helper()
	rumors, err := h.q.ListRumors(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	return len(rumors)
}

func hfPeerCount(t *testing.T, h *planLifecycle, name string) int {
	t.Helper()
	n := 0
	for idx := range h.tg.Players {
		assets, err := h.q.ListAssetsByOwner(context.Background(), h.tg.Players[idx].ID)
		require.NoError(t, err)
		for _, a := range assets {
			if a.GameID == h.tg.Game.ID && a.AssetType == model.AssetPeer && a.Name == name {
				n++
			}
		}
	}
	return n
}

// hfAssertAvailabilityFresh checks the saved availability answers match the board
// as it stands: a stale save would put back answers computed before another
// request's writes.
func hfAssertAvailabilityFresh(t *testing.T, h *planLifecycle, planID int64) {
	t.Helper()
	ctx := context.Background()
	state := hfChallengeState(t, h, planID)
	want, err := hfComputeAvailability(ctx, h.q, h.tg.Game.ID, hfRosterIDs(h))
	require.NoError(t, err)
	assert.Equal(t, want, state.Availability, "the saved answers describe the board as it is")
}

func hfCodes(res []raceResult) []int {
	out := make([]int, len(res))
	for i, r := range res {
		out[i] = r.code
	}
	return out
}

// Two guests opt out in the same instant. Both outcomes must stand, each earns
// the host a make, and each is announced once. Before the fix the second save
// kept only its own opt-out.
func TestHostFestivity_Race_TwoGuestsOptOutAtOnce(t *testing.T) {
	for round := range hfRaceRounds {
		h := newPlanLifecycle(t, 3)
		plan, hostIdx := hfPrepareToSocializing(t, h)
		g1, g2 := (hostIdx+1)%3, (hostIdx+2)%3

		res := fireTogether(hfOptOutCall(h, g1, plan.ID), hfOptOutCall(h, g2, plan.ID))
		require.Equalf(
			t,
			[]int{http.StatusOK, http.StatusOK},
			hfCodes(res),
			"round %d: %v %v",
			round,
			res[0].body,
			res[1].body,
		)

		st := hfChallengeState(t, h, plan.ID)
		assert.Equalf(
			t,
			gamepkg.FestivityOutcomeOptOut,
			st.Outcomes[idStr(h, g1)],
			"round %d: first guest's opt-out stands",
			round,
		)
		assert.Equalf(
			t,
			gamepkg.FestivityOutcomeOptOut,
			st.Outcomes[idStr(h, g2)],
			"round %d: second guest's opt-out stands",
			round,
		)
		assert.Equalf(t, 3, st.RemainingHostMakes(hfRosterIDs(h)), "round %d: hosting + one per opt-out", round)
		assert.Equalf(
			t,
			2,
			strings.Count(hfAllLogBodies(t, h), "opted out of rolling"),
			"round %d: each opt-out logged once",
			round,
		)
		hfAssertAvailabilityFresh(t, h, plan.ID)
	}
}

// One guest double-taps Opt out. One lands, the other is refused, and the table
// sees the opt-out and the host's make once.
func TestHostFestivity_Race_SameGuestOptsOutTwice(t *testing.T) {
	for round := range hfRaceRounds {
		h := newPlanLifecycle(t, 3)
		plan, hostIdx := hfPrepareToSocializing(t, h)
		g1 := (hostIdx + 1) % 3

		res := fireTogether(hfOptOutCall(h, g1, plan.ID), hfOptOutCall(h, g1, plan.ID))
		assert.ElementsMatchf(
			t,
			[]int{http.StatusOK, http.StatusConflict},
			hfCodes(res),
			"round %d: %v %v",
			round,
			res[0].body,
			res[1].body,
		)
		assert.Equalf(
			t,
			1,
			strings.Count(hfAllLogBodies(t, h), "opted out of rolling"),
			"round %d: one log line",
			round,
		)
		assert.Equalf(
			t,
			2,
			hfChallengeState(t, h, plan.ID).RemainingHostMakes(hfRosterIDs(h)),
			"round %d: one make earned",
			round,
		)
	}
}

func idStr(h *planLifecycle, idx int) string {
	return strconv.FormatInt(h.tg.Players[idx].ID, 10)
}

// A guest opts out while the host spends a make on a rumor. Both edits stand: the
// opt-out, the spent make, one rumor, and the make the opt-out earned.
func TestHostFestivity_Race_GuestOptOutWhileHostTakesMake(t *testing.T) {
	for round := range hfRaceRounds {
		h := newPlanLifecycle(t, 3)
		plan, hostIdx := hfPrepareToSocializing(t, h)
		g1 := (hostIdx + 1) % 3
		rumorsBefore := hfRumorCount(t, h)

		res := fireTogether(hfOptOutCall(h, g1, plan.ID), hfRumorMakeCall(h, hostIdx, plan.ID, "a whisper"))
		require.Equalf(
			t,
			[]int{http.StatusOK, http.StatusOK},
			hfCodes(res),
			"round %d: %v %v",
			round,
			res[0].body,
			res[1].body,
		)

		st := hfChallengeState(t, h, plan.ID)
		assert.Equalf(
			t,
			gamepkg.FestivityOutcomeOptOut,
			st.Outcomes[idStr(h, g1)],
			"round %d: the opt-out stands",
			round,
		)
		assert.Lenf(t, st.HostMakesTaken, 1, "round %d: the host's make is recorded", round)
		assert.Equalf(t, 1, st.RemainingHostMakes(hfRosterIDs(h)), "round %d: hosting + opt-out − one taken", round)
		assert.Equalf(t, rumorsBefore+1, hfRumorCount(t, h), "round %d: one rumor", round)
		hfAssertAvailabilityFresh(t, h, plan.ID)
	}
}

// A guest who rolled a make insists on a host mar while the host spends a make.
// The insist and the host's make are different fields of one blob.
func TestHostFestivity_Race_GuestInsistsWhileHostTakesMake(t *testing.T) {
	for round := range hfRaceRounds {
		h := newPlanLifecycle(t, 3)
		plan, hostIdx := hfPrepareToSocializing(t, h)
		g1 := (hostIdx + 1) % 3
		hfGuestRoll(t, h, plan.ID, g1, "make", "spread_rumor", map[string]any{"rumor_text": "first"})
		rumorsBefore := hfRumorCount(t, h)

		res := fireTogether(
			hfCall(h, g1, plan.ID, "insist-host-mar", nil),
			hfRumorMakeCall(h, hostIdx, plan.ID, "second"),
		)
		require.Equalf(
			t,
			[]int{http.StatusOK, http.StatusOK},
			hfCodes(res),
			"round %d: %v %v",
			round,
			res[0].body,
			res[1].body,
		)

		st := hfChallengeState(t, h, plan.ID)
		assert.Equalf(t, []int64{h.tg.Players[g1].ID}, st.UnchosenHostMars, "round %d: the insist stands", round)
		assert.Emptyf(t, st.GuestIOUs, "round %d: the IOU is spent", round)
		assert.Lenf(t, st.HostMakesTaken, 1, "round %d: the host's make stands", round)
		assert.Equalf(t, rumorsBefore+1, hfRumorCount(t, h), "round %d: the host's rumor, once", round)
		assert.Equalf(t, 1, strings.Count(hfAllLogBodies(t, h), "insisted that"), "round %d: one insist logged", round)
	}
}

// A guest starts a roll while another guest opts out. Either order is allowed
// (an opt-out first, then a roll; or a roll first, which refuses the opt-out),
// but every request that answered 2xx must have left its edit in the blob, and
// the roll must exist exactly when its id is recorded.
func TestHostFestivity_Race_GuestRollWhileAnotherOptsOut(t *testing.T) {
	for round := range hfRaceRounds {
		h := newPlanLifecycle(t, 3)
		plan, hostIdx := hfPrepareToSocializing(t, h)
		g1, g2 := (hostIdx+1)%3, (hostIdx+2)%3

		res := fireTogether(
			hfCall(h, g1, plan.ID, "guest-roll", map[string]any{"action": "roll"}),
			hfOptOutCall(h, g2, plan.ID),
		)
		rolled, opted := res[0].code == http.StatusCreated, res[1].code == http.StatusOK
		require.Truef(t, rolled || opted, "round %d: neither request landed: %v %v", round, res[0].body, res[1].body)
		if !rolled {
			assert.Equalf(
				t,
				http.StatusConflict,
				res[0].code,
				"round %d: a refused roll is a 409 (%v)",
				round,
				res[0].body,
			)
		}
		if !opted {
			assert.Equalf(
				t,
				http.StatusConflict,
				res[1].code,
				"round %d: a refused opt-out is a 409 (%v)",
				round,
				res[1].body,
			)
		}

		st := hfChallengeState(t, h, plan.ID)
		_, hasRoll := st.GuestRollIDs[idStr(h, g1)]
		assert.Equalf(t, rolled, hasRoll, "round %d: the roll id is recorded iff the roll was made", round)
		assert.Equalf(t, opted, st.Outcomes[idStr(h, g2)] == gamepkg.FestivityOutcomeOptOut,
			"round %d: the opt-out is recorded iff it was accepted", round)
		hfAssertAvailabilityFresh(t, h, plan.ID)
	}
}

// Two guests start a roll together. The table has one roll at a time: one 201, one
// 409, one recorded roll id, one open roll.
func TestHostFestivity_Race_TwoGuestsRollAtOnce(t *testing.T) {
	for round := range hfRaceRounds {
		h := newPlanLifecycle(t, 3)
		plan, hostIdx := hfPrepareToSocializing(t, h)
		g1, g2 := (hostIdx+1)%3, (hostIdx+2)%3
		roll := map[string]any{"action": "roll"}

		res := fireTogether(hfCall(h, g1, plan.ID, "guest-roll", roll), hfCall(h, g2, plan.ID, "guest-roll", roll))
		assert.ElementsMatchf(t, []int{http.StatusCreated, http.StatusConflict}, hfCodes(res),
			"round %d: %v %v", round, res[0].body, res[1].body)
		assert.Lenf(t, hfChallengeState(t, h, plan.ID).GuestRollIDs, 1, "round %d: one roll recorded", round)
	}
}

// A guest rolls while the host spends a make. The host's make is refused while a
// roll is in flight, and a roll made after the host's make is allowed; so either
// both land or only one does. What must never happen is one answering 2xx with its
// edit missing.
func TestHostFestivity_Race_GuestRollWhileHostTakesMake(t *testing.T) {
	for round := range hfRaceRounds {
		h := newPlanLifecycle(t, 3)
		plan, hostIdx := hfPrepareToSocializing(t, h)
		g1 := (hostIdx + 1) % 3
		rumorsBefore := hfRumorCount(t, h)

		res := fireTogether(
			hfCall(h, g1, plan.ID, "guest-roll", map[string]any{"action": "roll"}),
			hfRumorMakeCall(h, hostIdx, plan.ID, "a whisper"),
		)
		rolled, took := res[0].code == http.StatusCreated, res[1].code == http.StatusOK
		require.Truef(t, rolled || took, "round %d: neither landed: %v %v", round, res[0].body, res[1].body)

		st := hfChallengeState(t, h, plan.ID)
		_, hasRoll := st.GuestRollIDs[idStr(h, g1)]
		assert.Equalf(t, rolled, hasRoll, "round %d: the roll id is recorded iff the roll was made", round)
		assert.Equalf(t, took, len(st.HostMakesTaken) == 1, "round %d: the make is recorded iff it was accepted", round)
		wantRumors := rumorsBefore
		if took {
			wantRumors++
		}
		assert.Equalf(t, wantRumors, hfRumorCount(t, h), "round %d: the rumor exists iff the make was accepted", round)
	}
}

// The host double-taps a make they have only one of. One rumor, one spent make, one
// refusal. Before the fix both passed the "makes left" check on the same copy.
func TestHostFestivity_Race_HostSpendsOneMakeTwice(t *testing.T) {
	for round := range hfRaceRounds {
		h := newPlanLifecycle(t, 3)
		plan, hostIdx := hfPrepareToSocializing(t, h)
		rumorsBefore := hfRumorCount(t, h)

		res := fireTogether(hfRumorMakeCall(h, hostIdx, plan.ID, "one"), hfRumorMakeCall(h, hostIdx, plan.ID, "two"))
		assert.ElementsMatchf(
			t,
			[]int{http.StatusOK, http.StatusConflict},
			hfCodes(res),
			"round %d: %v %v",
			round,
			res[0].body,
			res[1].body,
		)
		assert.Equalf(t, rumorsBefore+1, hfRumorCount(t, h), "round %d: one rumor", round)
		assert.Lenf(t, hfChallengeState(t, h, plan.ID).HostMakesTaken, 1, "round %d: one make spent", round)
	}
}

// The host double-taps a claim on a peer introduced at the party. One peer arrives,
// in one retinue; before the fix both taps materialised one.
func TestHostFestivity_Race_HostClaimsACenteredPeerTwice(t *testing.T) {
	for round := range hfRaceRounds {
		h := newPlanLifecycle(t, 3)
		plan, hostIdx := hfPrepareToSocializing(t, h)
		g1 := (hostIdx + 1) % 3
		code, body := h.post(g1, hfPath(plan.ID, "guest-roll"), map[string]any{"action": "opt_out"})
		require.Equalf(t, http.StatusOK, code, "opt-out earns the host a second make: %v", body)
		code, body = h.post(hostIdx, hfPath(plan.ID, "host-choice"), map[string]any{
			"choice": "introduce_peer", "peer_name": "Gilded Guest", "peer_marginalia": []string{"a trait"},
		})
		require.Equalf(t, http.StatusOK, code, "host introduces a peer: %v", body)
		draft := hfCenteredDraft(t, h, plan.ID, "Gilded Guest")
		require.NotNil(t, draft)
		take := map[string]any{"choice": "take_center_peer", "draft_id": draft.ID}

		res := fireTogether(
			hfCall(h, hostIdx, plan.ID, "host-choice", take),
			hfCall(h, hostIdx, plan.ID, "host-choice", take),
		)
		codes := hfCodes(res)
		assert.Containsf(t, codes, http.StatusOK, "round %d: one claim lands: %v %v", round, res[0].body, res[1].body)
		assert.NotEqualf(t, []int{http.StatusOK, http.StatusOK}, codes, "round %d: the second claim is refused", round)
		assert.Equalf(t, 1, hfPeerCount(t, h, "Gilded Guest"), "round %d: one peer arrived", round)
		st := hfChallengeState(t, h, plan.ID)
		assert.Nilf(t, hfCenteredDraft(t, h, plan.ID, "Gilded Guest"), "round %d: the draft left the centre", round)
		assert.Lenf(t, st.HostMakesTaken, 2, "round %d: the introduction and one claim", round)
	}
}

// The challenged guest double-taps Accept. One duel is spawned, not two.
func TestHostFestivity_Race_ChallengeAcceptedTwice(t *testing.T) {
	for round := range hfRaceRounds {
		h := newPlanLifecycle(t, 3)
		plan, hostIdx := hfPrepareToSocializing(t, h)
		target := (hostIdx + 1) % 3
		code, body := hfHostDuel(t, h, plan.ID, hostIdx, h.tg.Players[target].ID)
		require.Equalf(t, http.StatusCreated, code, "host challenges: %v", body)
		accept := map[string]any{"accept": true}

		res := fireTogether(
			hfCall(h, target, plan.ID, "respond-challenge", accept),
			hfCall(h, target, plan.ID, "respond-challenge", accept),
		)
		assert.ElementsMatchf(
			t,
			[]int{http.StatusCreated, http.StatusConflict},
			hfCodes(res),
			"round %d: %v %v",
			round,
			res[0].body,
			res[1].body,
		)

		plans, err := h.q.ListPlansByGame(context.Background(), h.tg.Game.ID)
		require.NoError(t, err)
		duels := 0
		for _, p := range plans {
			if p.PlanType == model.PlanProposeDuel {
				duels++
			}
		}
		assert.Equalf(t, 1, duels, "round %d: one nested duel", round)
		assert.NotNilf(
			t,
			hfChallengeState(t, h, plan.ID).PendingDuelPlanID,
			"round %d: the festivity is paused on it",
			round,
		)
	}
}

// The host ends the event while the last guest opts out. Either the opt-out lands
// first and the event can end, or the end comes first and the opt-out is refused;
// a request that answered 2xx must stand, and an ended event takes no more opt-outs.
func TestHostFestivity_Race_EndEventWhileLastGuestOptsOut(t *testing.T) {
	for round := range hfRaceRounds {
		h := newPlanLifecycle(t, 2)
		plan, hostIdx := hfPrepareToSocializing(t, h)
		g1 := (hostIdx + 1) % 2

		res := fireTogether(hfOptOutCall(h, g1, plan.ID), hfCall(h, hostIdx, plan.ID, "end-event", nil))
		opted, ended := res[0].code == http.StatusOK, res[1].code == http.StatusOK
		after, err := h.q.GetPlanByID(context.Background(), plan.ID)
		require.NoError(t, err)
		assert.Equalf(
			t,
			ended,
			after.Status == model.PlanResolved,
			"round %d: resolved iff the end was accepted (%v %v)",
			round,
			res[0].body,
			res[1].body,
		)
		st := hfChallengeState(t, h, plan.ID)
		assert.Equalf(t, opted, st.Outcomes[idStr(h, g1)] == gamepkg.FestivityOutcomeOptOut,
			"round %d: the opt-out is recorded iff it was accepted", round)
		if ended {
			assert.Truef(t, opted, "round %d: the event only ends once every guest has acted", round)
		}
	}
}

// hfStageUnsettleableCentre leaves a festivity whose end-event must fail after
// doing part of its work: one guest has opted out (so the host's lapse line is
// posted first), and the centre holds two unclaimed drafts, a valid one and one
// with no marginalia (a state no route can make, put there directly), so settling
// the centre fails after the first peer has been created.
func hfStageUnsettleableCentre(t *testing.T, h *planLifecycle, planID int64, hostIdx int) {
	t.Helper()
	ctx := context.Background()
	g1 := (hostIdx + 1) % len(h.tg.Players)
	code, body := h.post(g1, hfPath(planID, "guest-roll"), map[string]any{"action": "opt_out"})
	require.Equalf(t, http.StatusOK, code, "opt-out: %v", body)

	stored, err := h.q.GetPlanByID(ctx, planID)
	require.NoError(t, err)
	rd := loadResolutionData(stored.ResolutionData)
	hostID := h.tg.Players[hostIdx].ID
	rd.EnsureFestivity().CenteredDrafts = []gamepkg.DraftPeer{
		{ID: gamepkg.NewDraftPeerID(), Name: "First Arrival", Marginalia: "a trait", CreatorID: hostID},
		{ID: gamepkg.NewDraftPeerID(), Name: "Second Arrival", Marginalia: "", CreatorID: hostID},
	}
	require.NoError(t, saveResolutionData(ctx, h.q, planID, rd))
}

// An end-event that fails halfway must leave nothing behind. The lapse line the
// route posted first, and the first arrival, must roll back with the rest, and
// nothing may be announced as ended.
func TestHostFestivity_EndEventThatFailsHalfwayRollsBackWhole(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	ctx := context.Background()
	plan, hostIdx := hfPrepareToSocializing(t, h)
	hfStageUnsettleableCentre(t, h, plan.ID, hostIdx)
	logsBefore := hfAllLogBodies(t, h)

	code, _ := postConcurrently(h, hostIdx, hfPath(plan.ID, "end-event"), nil)
	assert.Equal(t, http.StatusInternalServerError, code, "the settle failed")

	after, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	assert.Equal(t, model.PlanResolving, after.Status, "the festivity did not end")
	assert.Zero(t, hfPeerCount(t, h, "First Arrival"), "the first arrival rolled back with the rest")
	assert.Len(t, hfChallengeState(t, h, plan.ID).CenteredDrafts, 2, "both drafts are still in the centre")
	assert.Equal(t, logsBefore, hfAllLogBodies(t, h), "no log line of the failed end survives")
}

// A save must describe the board as it is when the save lands, not as it was
// when the request began. The plan row is held (standing in for another request
// mid-write), a guest's opt-out is parked behind it, and the board changes
// meanwhile: another guest loses everything they own. The opt-out's save runs
// after that, on the locked row, so its availability answers must show that guest
// can no longer be challenged. Without the lock the request does not wait at all
// and saves answers computed before the change.
func TestHostFestivity_Race_SaveRecomputesAnswersFromTheBoardAfterTheLock(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan, hostIdx := hfPrepareToSocializing(t, h)
	g1, g2 := (hostIdx+1)%3, (hostIdx+2)%3

	release := holdPlanLock(t, h, plan.ID)
	done := make(chan raceResult, 1)
	go func() {
		code, body := hfOptOutCall(h, g1, plan.ID)()
		done <- raceResult{code, body}
	}()
	waitForBlockedWriters(t, h, 1)

	assets, err := h.q.ListAssetsByOwner(ctx, h.tg.Players[g2].ID)
	require.NoError(t, err)
	for _, a := range assets {
		h.destroyAssets(a.ID)
	}
	release()

	res := <-done
	require.Equalf(t, http.StatusOK, res.code, "the parked opt-out lands: %v", res.body)
	st := hfChallengeState(t, h, plan.ID)
	require.NotNil(t, st.Availability)
	assert.True(t, st.Availability.ChallengeTarget[idStr(h, g2)].Unavailable,
		"the answers were computed after the board changed")
	hfAssertAvailabilityFresh(t, h, plan.ID)
}
