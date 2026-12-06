//go:build integration

package handler

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// Two writers of the festivity's state are not routes, so hfRunLocked does not
// cover them: hfHandler.OnResolve (the host's outcome, at kickoff) and
// hfFestivityAfterDuel (clearing the pending duel when the nested duel resolves).
// Each used to load the state, edit it and save the whole blob, so a guest's edit
// committed in between was put back to an older copy. Each test below holds the
// plan row (a transaction of the test's own, standing for "a route is mid-write"),
// parks a guest's opt-out behind it, then fires the writer, so that the opt-out
// commits first and the writer then runs on a copy read before it. The guest's edit
// must stand.

// hfWindowDeps is what startPlanResolution gives OnResolve: a Store with queries
// and no pool, so any attempt to open a transaction panics.
func hfWindowDeps(h *planLifecycle) *PlanDeps {
	return &PlanDeps{Store: &db.Store{Q: h.q}, Manager: h.manager}
}

// hfRewindToKickoff puts the festivity back to the instant startPlanResolution
// flipped it to 'resolving', before OnResolve ran: no stored state. Returns the
// plan as that caller holds it.
func hfRewindToKickoff(t *testing.T, h *planLifecycle, planID int64) *dbgen.Plan {
	t.Helper()
	ctx := context.Background()
	require.NoError(t, h.q.SetPlanResolutionData(ctx, dbgen.SetPlanResolutionDataParams{ID: planID}))
	p, err := h.q.GetPlanByID(ctx, planID)
	require.NoError(t, err)
	require.Equal(t, model.PlanResolving, p.Status)
	require.Nil(t, p.ResolutionData)
	return &p
}

// A guest opts out in the milliseconds between the status flip and OnResolve's
// save. Before the fix OnResolve loaded the (empty) blob it was handed and saved it
// back with only the host's outcome, erasing the opt-out and the make it earned.
func TestHostFestivity_OnResolve_GuestOptOutInTheWindowStands(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan, hostIdx := hfPrepareToSocializing(t, h)
	g1 := (hostIdx + 1) % 3
	stale := hfRewindToKickoff(t, h, plan.ID)

	release := holdPlanLock(t, h, plan.ID)
	optOut := make(chan raceResult, 1)
	go func() {
		code, body := hfOptOutCall(h, g1, plan.ID)()
		optOut <- raceResult{code, body}
	}()
	waitForBlockedWriters(t, h, 1)
	onResolve := make(chan error, 1)
	go func() {
		_, err := hfHandler{}.OnResolve(ctx, hfWindowDeps(h), stale)
		onResolve <- err
	}()
	waitForBlockedWriters(t, h, 2)
	release()

	res := <-optOut
	require.Equalf(t, http.StatusOK, res.code, "the parked opt-out lands: %v", res.body)
	require.NoError(t, <-onResolve)

	st := hfChallengeState(t, h, plan.ID)
	assert.Equal(t, gamepkg.FestivityOutcomeOptOut, st.Outcomes[idStr(h, g1)], "the guest's opt-out stands")
	assert.Equal(t, gamepkg.FestivityOutcomeHost, st.Outcomes[idStr(h, hostIdx)], "the host's outcome is recorded")
	assert.Equal(t, 2, st.RemainingHostMakes(hfRosterIDs(h)), "hosting + the make the opt-out earned")
	hfAssertAvailabilityFresh(t, h, plan.ID)
}

// The same pair the other way round: OnResolve's statement first, the opt-out after.
// Both stand, and the opt-out was decided on the host-recorded state.
func TestHostFestivity_OnResolve_ThenGuestOptOut_BothStand(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan, hostIdx := hfPrepareToSocializing(t, h)
	g1 := (hostIdx + 1) % 3
	stale := hfRewindToKickoff(t, h, plan.ID)

	release := holdPlanLock(t, h, plan.ID)
	onResolve := make(chan error, 1)
	go func() {
		_, err := hfHandler{}.OnResolve(ctx, hfWindowDeps(h), stale)
		onResolve <- err
	}()
	waitForBlockedWriters(t, h, 1)
	optOut := make(chan raceResult, 1)
	go func() {
		code, body := hfOptOutCall(h, g1, plan.ID)()
		optOut <- raceResult{code, body}
	}()
	waitForBlockedWriters(t, h, 2)
	release()

	require.NoError(t, <-onResolve)
	res := <-optOut
	require.Equalf(t, http.StatusOK, res.code, "the opt-out lands: %v", res.body)
	st := hfChallengeState(t, h, plan.ID)
	assert.Equal(t, gamepkg.FestivityOutcomeOptOut, st.Outcomes[idStr(h, g1)])
	assert.Equal(t, gamepkg.FestivityOutcomeHost, st.Outcomes[idStr(h, hostIdx)])
	assert.Equal(t, 2, st.RemainingHostMakes(hfRosterIDs(h)))
}

// Deploy: OnResolve runs on whatever a pending or just-started festivity has stored.
// The statement writes inside the stored text, so each shape the column can hold
// must come out with the host recorded, nothing the state already held lost, and
// availability present (kept if a save already made it).
func TestHostFestivity_OnResolve_ReadsEveryStoredShape(t *testing.T) {
	cases := []struct {
		name      string
		stored    *string
		keepsOpt  bool
		keepsAv   bool
		keepsRoot bool
	}{
		{name: "no stored state", stored: nil},
		{name: "empty text", stored: new("")},
		{name: "empty object", stored: new(`{}`)},
		{name: "festivity null", stored: new(`{"festivity":null}`)},
		{name: "festivity empty", stored: new(`{"festivity":{}}`)},
		{name: "outcomes null", stored: new(`{"festivity":{"outcomes":null}}`)},
		{name: "a state another save already wrote", keepsOpt: true, keepsAv: true, keepsRoot: true, stored: new(
			`{"difficulty_note":"kept","festivity":{"outcomes":{"GUEST":"opt_out"},` +
				`"availability":{"break_self":{},"challenger":{},"challenge_target":{"7":{"unavailable":true,"reason":"kept"}}}}}`)},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			ctx := context.Background()
			plan, hostIdx := hfPrepareToSocializing(t, h)
			guest := idStr(h, (hostIdx+1)%3)
			stored := tc.stored
			if stored != nil {
				// Name the real guest in the one case that carries an outcome.
				stored = new(strings.ReplaceAll(*stored, "GUEST", guest))
			}
			require.NoError(
				t,
				h.q.SetPlanResolutionData(ctx, dbgen.SetPlanResolutionDataParams{ID: plan.ID, ResolutionData: stored}),
			)
			p, err := h.q.GetPlanByID(ctx, plan.ID)
			require.NoError(t, err)

			_, err = hfHandler{}.OnResolve(ctx, hfWindowDeps(h), &p)
			require.NoError(t, err)

			st := hfChallengeState(t, h, plan.ID)
			assert.Equal(t, gamepkg.FestivityOutcomeHost, st.Outcomes[idStr(h, hostIdx)])
			require.NotNil(t, st.Availability, "the first answers are there")
			if tc.keepsOpt {
				assert.Equal(t, gamepkg.FestivityOutcomeOptOut, st.Outcomes[guest], "an earlier outcome is kept")
			} else {
				assert.Len(t, st.Outcomes, 1)
				hfAssertAvailabilityFresh(t, h, plan.ID)
			}
			if tc.keepsAv {
				assert.Equal(
					t,
					"kept",
					st.Availability.ChallengeTarget["7"].Reason,
					"an earlier save's answers are kept",
				)
			}
			if tc.keepsRoot {
				after, err := h.q.GetPlanByID(ctx, plan.ID)
				require.NoError(t, err)
				assert.Contains(t, *after.ResolutionData, `"difficulty_note"`, "keys outside the festivity are kept")
			}
		})
	}
}

// A failing OnResolve write leaves the stored state exactly as it was, and says so.
func TestHostFestivity_OnResolve_FailedWriteLeavesNothing(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan, _ := hfPrepareToSocializing(t, h)
	stale := hfRewindToKickoff(t, h, plan.ID)
	failFestivityPlanUpdates(t, h)

	_, err := hfHandler{}.OnResolve(ctx, hfWindowDeps(h), stale)
	require.Error(t, err)

	after, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	assert.Nil(t, after.ResolutionData, "nothing was written")
}

// failFestivityPlanUpdates makes every UPDATE of a Host Festivity plan row fail
// until the test ends. Other plans (a nested duel) update as usual.
func failFestivityPlanUpdates(t *testing.T, h *planLifecycle) {
	t.Helper()
	ctx := context.Background()
	for _, stmt := range []string{
		`CREATE OR REPLACE FUNCTION writers_test_fail_festivity() RETURNS trigger AS $$
		 BEGIN
		   IF NEW.plan_type = 'host_festivity' THEN RAISE EXCEPTION 'injected failure'; END IF;
		   RETURN NEW;
		 END; $$ LANGUAGE plpgsql`,
		`CREATE TRIGGER writers_test_fail_festivity BEFORE UPDATE ON plans
		 FOR EACH ROW EXECUTE FUNCTION writers_test_fail_festivity()`,
	} {
		_, err := h.pool.Exec(ctx, stmt)
		require.NoError(t, err)
	}
	t.Cleanup(func() {
		_, _ = h.pool.Exec(ctx, `DROP TRIGGER IF EXISTS writers_test_fail_festivity ON plans`)
		_, _ = h.pool.Exec(ctx, `DROP FUNCTION IF EXISTS writers_test_fail_festivity()`)
	})
}

// hfDuelOnFourPlayers sets up a festivity paused on a nested duel: the host
// challenges g1 (who accepts) with a make an opt-out by g2 earned. g3 is a bystander
// guest whose opt-out is the edit the duel's resolution must not erase. Returns
// the plan, the duel's id, and the seat indexes.
func hfDuelOnFourPlayers(t *testing.T, h *planLifecycle) (plan dbgen.Plan, duelID int64, hostIdx, g1, g3 int) {
	t.Helper()
	plan, hostIdx = hfPrepareToSocializing(t, h)
	g1, g2, g3 := (hostIdx+1)%4, (hostIdx+2)%4, (hostIdx+3)%4
	code, body := h.post(g2, hfPath(plan.ID, "guest-roll"), map[string]any{"action": "opt_out"})
	require.Equalf(t, http.StatusOK, code, "opt out: %v", body)
	code, body = hfHostDuel(t, h, plan.ID, hostIdx, h.tg.Players[g1].ID)
	require.Equalf(t, http.StatusCreated, code, "challenge: %v", body)
	code, body = h.post(g1, hfPath(plan.ID, "respond-challenge"), map[string]any{"accept": true})
	require.Equalf(t, http.StatusCreated, code, "accept: %v", body)
	duelID = int64(body["duel_plan_id"].(float64))
	require.NotNil(t, hfChallengeState(t, h, plan.ID).PendingDuelPlanID)
	return plan, duelID, hostIdx, g1, g3
}

// resolveDuel resolves the nested duel through resolvePlan, the one path every
// plan's resolution takes (announcePlanResolved is its tail).
func resolveDuel(ctx context.Context, h *planLifecycle, duelID int64) error {
	duel, err := h.q.GetPlanByID(ctx, duelID)
	if err != nil {
		return err
	}
	return resolvePlan(ctx, h.q, h.manager, &duel, "mar")
}

// The nested duel resolves while a guest's opt-out is mid-write. The duel's status
// has flipped, so the festivity route sees the duel as finished, clears the pending
// duel itself and saves; the duel's hand-off then runs on a copy read before that
// save. Before the fix it saved that copy back whole and erased the opt-out.
func TestHostFestivity_DuelResolution_GuestOptOutInTheWindowStands(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	ctx := context.Background()
	plan, duelID, _, _, g3 := hfDuelOnFourPlayers(t, h)

	release := holdPlanLock(t, h, plan.ID)
	optOut := make(chan raceResult, 1)
	go func() {
		code, body := hfOptOutCall(h, g3, plan.ID)()
		optOut <- raceResult{code, body}
	}()
	waitForBlockedWriters(t, h, 1)
	resolved := make(chan error, 1)
	go func() { resolved <- resolveDuel(ctx, h, duelID) }()
	waitForBlockedWriters(t, h, 2)
	release()

	res := <-optOut
	require.Equalf(t, http.StatusOK, res.code, "the parked opt-out lands: %v", res.body)
	require.NoError(t, <-resolved)

	st := hfChallengeState(t, h, plan.ID)
	assert.Equal(t, gamepkg.FestivityOutcomeOptOut, st.Outcomes[idStr(h, g3)], "the guest's opt-out stands")
	assert.Nil(t, st.PendingDuelPlanID, "the finished duel is no longer pending")
	hfAssertAvailabilityFresh(t, h, plan.ID)
}

// The hand-off wins the lock; the opt-out follows and is decided on the cleared
// state. Both stand. (Holds on the old code too; kept as the other order.)
func TestHostFestivity_DuelResolution_ThenGuestOptOut_BothStand(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	ctx := context.Background()
	plan, duelID, _, _, g3 := hfDuelOnFourPlayers(t, h)

	release := holdPlanLock(t, h, plan.ID)
	resolved := make(chan error, 1)
	go func() { resolved <- resolveDuel(ctx, h, duelID) }()
	waitForBlockedWriters(t, h, 1)
	optOut := make(chan raceResult, 1)
	go func() {
		code, body := hfOptOutCall(h, g3, plan.ID)()
		optOut <- raceResult{code, body}
	}()
	waitForBlockedWriters(t, h, 2)
	release()

	require.NoError(t, <-resolved)
	res := <-optOut
	require.Equalf(t, http.StatusOK, res.code, "the opt-out lands: %v", res.body)
	st := hfChallengeState(t, h, plan.ID)
	assert.Equal(t, gamepkg.FestivityOutcomeOptOut, st.Outcomes[idStr(h, g3)])
	assert.Nil(t, st.PendingDuelPlanID)
	hfAssertAvailabilityFresh(t, h, plan.ID)
}

// The hand-off recomputes the answers after the lock, from the board as the
// request that held it left it. A guest loses everything while the lock is held;
// the hand-off must then show them as unavailable.
func TestHostFestivity_DuelResolution_AnswersComputedAfterTheLock(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	ctx := context.Background()
	plan, duelID, _, _, g3 := hfDuelOnFourPlayers(t, h)

	release := holdPlanLock(t, h, plan.ID)
	resolved := make(chan error, 1)
	go func() { resolved <- resolveDuel(ctx, h, duelID) }()
	waitForBlockedWriters(t, h, 1)
	hfDestroyOwnedAssets(t, h, g3)
	release()
	require.NoError(t, <-resolved)

	st := hfChallengeState(t, h, plan.ID)
	require.NotNil(t, st.Availability)
	assert.True(t, st.Availability.ChallengeTarget[idStr(h, g3)].Unavailable, "computed after the board changed")
	hfAssertAvailabilityFresh(t, h, plan.ID)
}

// Deploy: a festivity paused on a nested duel when this code goes live. Its stored
// state is the older shape (no availability answers yet), and the duel resolves
// afterwards through the new hand-off. The festivity resumes and the host ends it.
func TestHostFestivity_PausedOnDuelAtDeploy_FinishesNormally(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	ctx := context.Background()
	plan, duelID, hostIdx, _, g3 := hfDuelOnFourPlayers(t, h)
	stripAvailability(t, h, plan.ID)
	require.Nil(t, hfChallengeState(t, h, plan.ID).Availability)

	require.NoError(t, resolveDuel(ctx, h, duelID))

	st := hfChallengeState(t, h, plan.ID)
	assert.Nil(t, st.PendingDuelPlanID, "the pause is lifted")
	require.NotNil(t, st.Availability, "the hand-off writes the answers an older festivity lacked")
	hfAssertAvailabilityFresh(t, h, plan.ID)

	code, body := h.post(g3, hfPath(plan.ID, "guest-roll"), map[string]any{"action": "opt_out"})
	require.Equalf(t, http.StatusOK, code, "a guest acts again: %v", body)
	hfFinishEvent(t, h, plan.ID, hostIdx)
}

// Deploy: a festivity part-way through its event on the old code, with the older
// stored shape (no availability answers) and an opt-out already recorded. It carries
// on, and the host ends it.
func TestHostFestivity_MidEventAtDeploy_FinishesNormally(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, hostIdx := hfPrepareToSocializing(t, h)
	g1, g2 := (hostIdx+1)%3, (hostIdx+2)%3
	code, body := h.post(g1, hfPath(plan.ID, "guest-roll"), map[string]any{"action": "opt_out"})
	require.Equalf(t, http.StatusOK, code, "opt out: %v", body)
	stripAvailability(t, h, plan.ID)

	code, body = h.post(g2, hfPath(plan.ID, "guest-roll"), map[string]any{"action": "opt_out"})
	require.Equalf(t, http.StatusOK, code, "the second guest acts on the older state: %v", body)
	st := hfChallengeState(t, h, plan.ID)
	assert.Equal(t, gamepkg.FestivityOutcomeOptOut, st.Outcomes[idStr(h, g1)], "the earlier opt-out is kept")
	assert.Equal(t, gamepkg.FestivityOutcomeOptOut, st.Outcomes[idStr(h, g2)])
	require.NotNil(t, st.Availability, "a save fills in the answers")
	hfFinishEvent(t, h, plan.ID, hostIdx)
}

// stripAvailability rewrites the stored state as a festivity saved before the
// availability answers existed would have it.
func stripAvailability(t *testing.T, h *planLifecycle, planID int64) {
	t.Helper()
	_, err := h.pool.Exec(
		context.Background(),
		`UPDATE plans SET resolution_data = ((resolution_data::jsonb) #- '{festivity,availability}')::text WHERE id = $1`,
		planID,
	)
	require.NoError(t, err)
}

// hfFinishEvent has every guest who has not chosen opt out, then the host end the
// event, and checks the plan resolved.
func hfFinishEvent(t *testing.T, h *planLifecycle, planID int64, hostIdx int) {
	t.Helper()
	for idx := range h.tg.Players {
		if _, chose := hfChallengeState(t, h, planID).Outcomes[idStr(h, idx)]; idx == hostIdx || chose {
			continue
		}
		code, body := h.post(idx, hfPath(planID, "guest-roll"), map[string]any{"action": "opt_out"})
		require.Equalf(t, http.StatusOK, code, "guest %d opts out: %v", idx, body)
	}
	code, body := h.post(hostIdx, hfPath(planID, "end-event"), nil)
	require.Equalf(t, http.StatusOK, code, "the host ends the event: %v", body)
	p, err := h.q.GetPlanByID(context.Background(), planID)
	require.NoError(t, err)
	assert.Equal(t, model.PlanResolved, p.Status)
}

// A hand-off that fails part-way leaves the festivity exactly as it was and does
// not fail the duel's resolution (it is logged): nothing half-written, the pause
// still on the state. The next festivity route clears it as before, so the table
// is not stuck.
func TestHostFestivity_DuelResolution_FailedHandOffLeavesNothing(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	ctx := context.Background()
	plan, duelID, hostIdx, _, g3 := hfDuelOnFourPlayers(t, h)
	before, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	failFestivityPlanUpdates(t, h)

	require.NoError(t, resolveDuel(ctx, h, duelID), "the duel still resolves")
	duel, err := h.q.GetPlanByID(ctx, duelID)
	require.NoError(t, err)
	assert.Equal(t, model.PlanResolved, duel.Status)

	after, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	assert.Equal(t, before.ResolutionData, after.ResolutionData, "the festivity's state is untouched")

	// A refused festivity request also writes nothing: the failure is still on, so
	// the route's own save fails and rolls back, leaving the state as it was.
	code, _ := h.post(g3, hfPath(plan.ID, "guest-roll"), map[string]any{"action": "opt_out"})
	assert.GreaterOrEqual(t, code, http.StatusBadRequest)
	again, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	assert.Equal(t, before.ResolutionData, again.ResolutionData, "the failed request left nothing")
	assert.Equal(
		t,
		1,
		strings.Count(hfAllLogBodies(t, h), "opted out of rolling"),
		"and no log line (only g2's, from setup)",
	)

	// With the failure gone the table carries on.
	_, err = h.pool.Exec(ctx, `DROP TRIGGER writers_test_fail_festivity ON plans`)
	require.NoError(t, err)
	code, body := h.post(g3, hfPath(plan.ID, "guest-roll"), map[string]any{"action": "opt_out"})
	require.Equalf(t, http.StatusOK, code, "the festivity resumes: %v", body)
	hfFinishEvent(t, h, plan.ID, hostIdx)
}
