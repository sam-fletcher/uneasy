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

	"uneasy/model"
)

// A liaison has two seats, and the keep-secret, Things We Share and redelay steps each
// fill one "simultaneously", so both seats' requests can be in flight together. Each
// route read the plan's resolution_data, wrote its seat and saved the whole blob, and
// the "both are in" check read a copy that could miss the other seat's write: one
// write was lost, or the reveal / the advance / the finish ran twice, or never. These
// tests fire both seats at once, a fresh game per round, and check each effect
// happened once and the step advanced once.

func clKeepSecretCall(h *planLifecycle, idx int, planID, assetID int64, text string) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		return postConcurrently(h, idx, clPath(planID, "keep-secret"),
			map[string]any{"asset_id": assetID, "text": text})
	}
}

func clShareCall(h *planLifecycle, idx int, planID int64, body map[string]any) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		return postConcurrently(h, idx, clPath(planID, "share-choice"), body)
	}
}

func clLogCount(t *testing.T, h *planLifecycle, needle string) int {
	t.Helper()
	n := 0
	for _, b := range allLogBodies(t, h) {
		if strings.Contains(b, needle) {
			n++
		}
	}
	return n
}

// Both seats keep their secret in the same instant. Both must be recorded, each with
// one secret on its own asset, and the liaison must move on to Things We Share. Before
// the fix one seat's entry was lost (the table waited on a seat that had submitted) or
// the phase write was.
func TestLiaise_TwoKeepSecretsAtOnce_BothKept(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		m := clPrepareAndResolve(t, h)
		clAdvance(t, h, m.plan.ID) // together_at_last → secrets_we_keep
		mc0, mc1 := clMC(t, h, 0), clMC(t, h, 1)
		const words0, words1 = "zz-words-of-the-preparer", "zz-words-of-the-partner"

		res := fireTogether(
			clKeepSecretCall(h, 0, m.plan.ID, mc0, words0),
			clKeepSecretCall(h, 1, m.plan.ID, mc1, words1),
		)
		require.Equalf(t, http.StatusOK, res[0].code, "round %d, preparer: %v", round, res[0].body)
		require.Equalf(t, http.StatusOK, res[1].code, "round %d, partner: %v", round, res[1].body)

		ld := clLiaiseData(t, h, m.plan.ID)
		assert.Lenf(t, ld.KeptSecrets, 2, "round %d: both seats recorded", round)
		assert.Equalf(t, LiaiseThingsWeShare, ld.Phase, "round %d: both in, so the liaison moved on", round)
		for i, mc := range []int64{mc0, mc1} {
			secrets, err := h.q.ListSecretsByAsset(context.Background(), mc)
			require.NoError(t, err)
			assert.Lenf(t, secrets, 1, "round %d: seat %d wrote one secret on its asset", round, i)
		}
		assert.Equalf(t, 2, clLogCount(t, h, "wrote a secret on"), "round %d: each secret announced once", round)
		// Hidden information: the words reach nobody through the log.
		noLogWith(t, h, words0)
		noLogWith(t, h, words1)
	}
}

// One seat double-submits keep-secret on two assets at once. One secret is written and
// recorded; the refused one must leave no secret behind (it used to write a second
// secret and a duplicate KeptSecrets entry).
func TestLiaise_SameSeatKeepsSecretTwiceAtOnce_OneSecret(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		m := clPrepareAndResolve(t, h)
		clAdvance(t, h, m.plan.ID)
		mc0 := clMC(t, h, 0)

		res := fireTogether(
			clKeepSecretCall(h, 0, m.plan.ID, mc0, "first words"),
			clKeepSecretCall(h, 0, m.plan.ID, m.preparerPeerID, "second words"),
		)
		assert.ElementsMatchf(t, []int{http.StatusOK, http.StatusConflict}, []int{res[0].code, res[1].code},
			"round %d: one lands, the other is refused (%v, %v)", round, res[0].body, res[1].body)
		ld := clLiaiseData(t, h, m.plan.ID)
		assert.Lenf(t, ld.KeptSecrets, 1, "round %d: one entry", round)
		total := 0
		for _, id := range []int64{mc0, m.preparerPeerID} {
			secrets, err := h.q.ListSecretsByAsset(context.Background(), id)
			require.NoError(t, err)
			total += len(secrets)
		}
		assert.Equalf(t, 1, total, "round %d: the refused submission wrote no secret", round)
	}
}

// Both seats pick a Things We Share option in the same instant — each leverages the
// other's meeting peer, an effect that spends an asset and banks a die. Both picks
// must be recorded, each effect must happen exactly once (one die each, not two), the
// reveal must be narrated once, and the liaison must move to the redelay with one
// reveal. Before the fix the reveal/advance could be missed or run twice.
func TestLiaise_TwoShareChoicesAtOnce_RevealRunsOnce(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		m := clDriveToThingsWeShare(t, h)

		res := fireTogether(
			clShareCall(
				h,
				0,
				m.plan.ID,
				map[string]any{"choice": "leverage_partner", "target_asset_id": m.partnerPeerID},
			),
			clShareCall(
				h,
				1,
				m.plan.ID,
				map[string]any{"choice": "leverage_partner", "target_asset_id": m.preparerPeerID},
			),
		)
		require.Equalf(t, http.StatusOK, res[0].code, "round %d, preparer: %v", round, res[0].body)
		require.Equalf(t, http.StatusOK, res[1].code, "round %d, partner: %v", round, res[1].body)

		ld := clLiaiseData(t, h, m.plan.ID)
		assert.Equalf(t, LiaiseWhenWillISeeYouAgain, ld.Phase, "round %d: both in, so the liaison moved on", round)
		assert.Lenf(t, ld.ShareSubmitterIDs, 2, "round %d: both seats recorded", round)
		require.NotNilf(t, ld.RedelayRevealID, "round %d: the redelay reveal is open", round)
		reveals := 0
		rows, err := h.pool.Query(context.Background(),
			"SELECT count(*) FROM simultaneous_reveals WHERE plan_id = $1 AND reveal_type = $2",
			m.plan.ID, revealTypeLiaiseRedelay)
		require.NoError(t, err)
		require.True(t, rows.Next())
		require.NoError(t, rows.Scan(&reveals))
		rows.Close()
		assert.Equalf(t, 1, reveals, "round %d: one redelay reveal", round)

		assert.Truef(t, assetIsLeveraged(t, h, m.partnerPeerID), "round %d: the partner's peer is leveraged", round)
		assert.Truef(t, assetIsLeveraged(t, h, m.preparerPeerID), "round %d: the preparer's peer is leveraged", round)
		assert.EqualValuesf(t, 1, unspentDice(t, h, 0), "round %d: the preparer banked one die", round)
		assert.EqualValuesf(t, 1, unspentDice(t, h, 1), "round %d: the partner banked one die", round)
		assert.Equalf(t, 2, clLogCount(t, h, "banked a die"), "round %d: each effect announced once", round)
	}
}

// One seat sends two Things We Share picks at once. The seat's pick stands once, and
// since the other seat has not picked, nothing is revealed or applied.
func TestLiaise_SameSeatSharesTwiceAtOnce_NothingRevealed(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		m := clDriveToThingsWeShare(t, h)

		res := fireTogether(
			clShareCall(
				h,
				0,
				m.plan.ID,
				map[string]any{"choice": "leverage_partner", "target_asset_id": m.partnerPeerID},
			),
			clShareCall(
				h,
				0,
				m.plan.ID,
				map[string]any{"choice": "look_at_secret", "target_asset_id": m.partnerPeerID},
			),
		)
		for _, r := range res {
			assert.Equalf(t, http.StatusOK, r.code, "round %d: %v", round, r.body)
		}
		ld := clLiaiseData(t, h, m.plan.ID)
		assert.Equalf(t, LiaiseThingsWeShare, ld.Phase, "round %d: the partner has not picked", round)
		assert.Lenf(t, ld.ShareSubmitterIDs, 1, "round %d: the seat is recorded once", round)
		assert.Zerof(t, unspentDice(t, h, 0), "round %d: no effect is applied before both are in", round)
	}
}

// followUps counts the liaison plans other than the one just finished.
func followUps(t *testing.T, h *planLifecycle, planID int64) int {
	t.Helper()
	plans, err := h.q.ListPlansByGame(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	n := 0
	for i := range plans {
		if plans[i].PlanType == model.PlanClandestinelyLiaise && plans[i].ID != planID {
			n++
		}
	}
	return n
}

func redelayViaReveal(h *planLifecycle, idx int, revealID int64, face int16) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		return postConcurrently(h, idx, "/api/reveals/"+strconv.FormatInt(revealID, 10)+"/submit",
			map[string]any{"face": face})
	}
}

func redelayViaPlan(h *planLifecycle, idx int, planID int64, face int16) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		return postConcurrently(h, idx, clPath(planID, "redelay-reveal"), map[string]any{"face": face})
	}
}

func assertRedelayFinishedOnce(t *testing.T, h *planLifecycle, round int, planID, revealID int64) {
	t.Helper()
	plan := planOf(t, h, planID)
	assert.Equalf(t, model.PlanResolved, plan.Status, "round %d: the liaison resolved", round)
	assert.Equalf(t, LiaiseDone, clLiaiseData(t, h, planID).Phase, "round %d: the liaison is done", round)
	reveal, err := h.q.GetSimultaneousReveal(context.Background(), revealID)
	require.NoError(t, err)
	assert.Truef(t, reveal.IsComplete, "round %d: the reveal completed", round)
	assert.Equalf(t, 1, followUps(t, h, planID), "round %d: one follow-up meeting, not none or two", round)
	assert.Equalf(t, 1, clLogCount(t, h, "arranged to meet again"), "round %d: the outcome is logged once", round)
}

// Both seats submit their redelay face in the same instant through the table's own
// route, the generic reveal submit. The second face in must finish the liaison, once:
// the reveal completes, one follow-up is scheduled, the plan resolves. Before the fix
// each request could count one face and neither finished (a stuck liaison), or both
// finished (two follow-ups).
func TestLiaise_TwoRedelayFacesAtOnce_ViaReveal_FinishOnce(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		m, revealID := clDriveToRedelay(t, h)
		res := fireTogether(redelayViaReveal(h, 0, revealID, 2), redelayViaReveal(h, 1, revealID, 1))
		require.Equalf(t, http.StatusOK, res[0].code, "round %d, preparer: %v", round, res[0].body)
		require.Equalf(t, http.StatusOK, res[1].code, "round %d, partner: %v", round, res[1].body)
		completes := 0
		for _, r := range res {
			if r.body["is_complete"] == true {
				completes++
			}
		}
		assert.Equalf(t, 1, completes, "round %d: exactly one request finished the reveal", round)
		assertRedelayFinishedOnce(t, h, round, m.plan.ID, revealID)
	}
}

// The same, through the plan's own redelay-reveal route.
func TestLiaise_TwoRedelayFacesAtOnce_ViaPlanRoute_FinishOnce(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		m, revealID := clDriveToRedelay(t, h)
		res := fireTogether(redelayViaPlan(h, 0, m.plan.ID, 2), redelayViaPlan(h, 1, m.plan.ID, 1))
		require.Equalf(t, http.StatusOK, res[0].code, "round %d, preparer: %v", round, res[0].body)
		require.Equalf(t, http.StatusOK, res[1].code, "round %d, partner: %v", round, res[1].body)
		assertRedelayFinishedOnce(t, h, round, m.plan.ID, revealID)
	}
}

// ── Rollback ──────────────────────────────────────────────────────────────────
//
// A refused or failing request must leave nothing behind: no row, no log line, no
// seat write. The refusals are clean (they come before any write). The failures are
// injected: a trigger makes one database statement fail partway through the
// transaction, after earlier writes have been made, and the test checks all of them
// were undone and that the seat can then submit again.

// failStatements makes every matching statement on table fail until the returned
// function is called (it is also called when the test ends). when is "INSERT" or
// "UPDATE". The trigger raises, so the request's transaction aborts mid-way.
func failStatements(t *testing.T, h *planLifecycle, table, when string) (restore func()) {
	t.Helper()
	ctx := context.Background()
	fn, trg := "race_test_fail_"+table+"_"+strings.ToLower(when), "race_test_trg_"+table+"_"+strings.ToLower(when)
	_, err := h.pool.Exec(ctx, "CREATE OR REPLACE FUNCTION "+fn+"() RETURNS trigger AS $$ "+
		"BEGIN RAISE EXCEPTION 'injected failure'; END; $$ LANGUAGE plpgsql")
	require.NoError(t, err)
	_, err = h.pool.Exec(ctx, "CREATE TRIGGER "+trg+" BEFORE "+when+" ON "+table+
		" FOR EACH ROW EXECUTE FUNCTION "+fn+"()")
	require.NoError(t, err)
	done := false
	restore = func() {
		if done {
			return
		}
		done = true
		_, _ = h.pool.Exec(ctx, "DROP TRIGGER IF EXISTS "+trg+" ON "+table)
		_, _ = h.pool.Exec(ctx, "DROP FUNCTION IF EXISTS "+fn+"()")
	}
	t.Cleanup(restore)
	return restore
}

func clSecretCount(t *testing.T, h *planLifecycle, assetIDs ...int64) int {
	t.Helper()
	n := 0
	for _, id := range assetIDs {
		secrets, err := h.q.ListSecretsByAsset(context.Background(), id)
		require.NoError(t, err)
		n += len(secrets)
	}
	return n
}

// A refused keep-secret (the seat has already kept its secret) writes nothing: no second
// secret row, no log line, no change to the record.
func TestLiaise_RefusedKeepSecret_LeavesNothingBehind(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	m := clPrepareAndResolve(t, h)
	clAdvance(t, h, m.plan.ID)
	mc0 := clMC(t, h, 0)
	code, body := clKeepSecretCall(h, 0, m.plan.ID, mc0, "first words")()
	require.Equalf(t, http.StatusOK, code, "first keep-secret: %v", body)
	secretsBefore, logsBefore := clSecretCount(t, h, mc0, m.preparerPeerID), len(allLogBodies(t, h))
	ldBefore := clLiaiseData(t, h, m.plan.ID)

	code, body = clKeepSecretCall(h, 0, m.plan.ID, m.preparerPeerID, "second words")()
	require.Equalf(t, http.StatusConflict, code, "the seat has already kept its secret: %v", body)

	assert.Equal(t, secretsBefore, clSecretCount(t, h, mc0, m.preparerPeerID), "no second secret row")
	assert.Len(t, allLogBodies(t, h), logsBefore, "no log line")
	ld := clLiaiseData(t, h, m.plan.ID)
	assert.Equal(t, ldBefore.KeptSecrets, ld.KeptSecrets, "no seat write")
	assert.Equal(t, ldBefore.Phase, ld.Phase)
}

// keep-secret writes the secret, then saves the plan. If the save fails, the secret goes
// with it: no row, no "wrote a secret" line, no seat entry, and the seat can submit again.
func TestLiaise_KeepSecretFailingMidWay_RollsBackTheSecret(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	m := clPrepareAndResolve(t, h)
	clAdvance(t, h, m.plan.ID)
	mc0 := clMC(t, h, 0)
	logsBefore := len(allLogBodies(t, h))

	restore := failStatements(t, h, "plans", "UPDATE")
	code, body := clKeepSecretCall(h, 0, m.plan.ID, mc0, "first words")()
	require.Equalf(t, http.StatusInternalServerError, code, "the save fails: %v", body)
	restore()

	assert.Zero(t, clSecretCount(t, h, mc0), "the secret row rolled back with the save")
	assert.Len(t, allLogBodies(t, h), logsBefore, "nothing announced")
	assert.Empty(t, clLiaiseData(t, h, m.plan.ID).KeptSecrets, "no seat write")

	code, body = clKeepSecretCall(h, 0, m.plan.ID, mc0, "first words")()
	require.Equalf(t, http.StatusOK, code, "the seat can submit again: %v", body)
	assert.Equal(t, 1, clSecretCount(t, h, mc0))
}

// A refused share-choice (a target that is not the partner's) records nothing.
func TestLiaise_RefusedShareChoice_LeavesNothingBehind(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	m := clDriveToThingsWeShare(t, h)
	logsBefore := len(allLogBodies(t, h))

	// The preparer targets their own peer: refused.
	code, body := clShareCall(h, 0, m.plan.ID,
		map[string]any{"choice": "leverage_partner", "target_asset_id": m.preparerPeerID})()
	require.GreaterOrEqualf(t, code, http.StatusBadRequest, "refused: %v", body)
	require.Lessf(t, code, http.StatusInternalServerError, "a refusal, not a failure: %v", body)

	n, err := h.q.CountLiaiseChoicesByPlan(context.Background(), m.plan.ID)
	require.NoError(t, err)
	assert.Zero(t, n, "no choice row")
	assert.Empty(t, clLiaiseData(t, h, m.plan.ID).ShareSubmitterIDs, "no seat write")
	assert.Len(t, allLogBodies(t, h), logsBefore, "no log line")
	assert.False(t, assetIsLeveraged(t, h, m.preparerPeerID))
	assert.Zero(t, unspentDice(t, h, 0))
}

// The second share-choice applies both choices in its own transaction. If the second
// choice's effect fails after the first choice's effect has been written, everything is
// undone: the first pick's asset is not leveraged and no die is banked, the second pick's
// row is gone, the phase has not moved, no redelay reveal exists and nothing is logged.
// With the fault cleared the same pick goes through, each effect once.
func TestLiaise_ShareChoiceFailingMidWay_RollsBackBothEffects(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	m := clDriveToThingsWeShare(t, h)

	// First pick: the preparer leverages the partner's peer (an effect that succeeds).
	code, body := clShareCall(h, 0, m.plan.ID,
		map[string]any{"choice": "leverage_partner", "target_asset_id": m.partnerPeerID})()
	require.Equalf(t, http.StatusOK, code, "preparer: %v", body)
	require.False(t, assetIsLeveraged(t, h, m.partnerPeerID), "nothing applies until both are in")
	logsBefore := len(allLogBodies(t, h))

	// Second pick: the partner rewrites a marginalia on the preparer's peer; that update
	// fails (injected) after the first pick's leverage and die have been written.
	restore := failStatements(t, h, "marginalia", "UPDATE")
	secondPick := map[string]any{
		"choice": "update_peer", "target_asset_id": m.preparerPeerID,
		"target_marginalia_id": m.preparerMargID, "update_text": "rewritten",
	}
	code, body = clShareCall(h, 1, m.plan.ID, secondPick)()
	require.Equalf(t, http.StatusInternalServerError, code, "the second effect fails: %v", body)
	restore()

	assert.False(t, assetIsLeveraged(t, h, m.partnerPeerID), "the first effect rolled back")
	assert.Zero(t, unspentDice(t, h, 0), "no die banked")
	n, err := h.q.CountLiaiseChoicesByPlan(context.Background(), m.plan.ID)
	require.NoError(t, err)
	assert.EqualValues(t, 1, n, "the failed pick's row rolled back; the first pick stands")
	ld := clLiaiseData(t, h, m.plan.ID)
	assert.Equal(t, LiaiseThingsWeShare, ld.Phase, "the phase has not moved")
	assert.Len(t, ld.ShareSubmitterIDs, 1, "only the first seat is recorded")
	assert.Nil(t, ld.RedelayRevealID, "no redelay reveal was opened")
	assert.Len(t, allLogBodies(t, h), logsBefore, "nothing announced")

	code, body = clShareCall(h, 1, m.plan.ID, secondPick)()
	require.Equalf(t, http.StatusOK, code, "the seat can submit again: %v", body)
	assert.True(t, assetIsLeveraged(t, h, m.partnerPeerID))
	assert.EqualValues(t, 1, unspentDice(t, h, 0), "one die, not two")
	assert.Equal(t, LiaiseWhenWillISeeYouAgain, clLiaiseData(t, h, m.plan.ID).Phase)
}

// A gift another plan destroyed after the pick was made is a no-op, not a failure that
// rolls the whole reveal back on every retry and strands the liaison.
func TestLiaise_TakeGiftDestroyedMeanwhile_IsANoOp(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	m := clDriveToThingsWeShare(t, h)
	gift := h.seedPeer(1, "the partner's heirloom")
	// take_gift needs a non-peer; make it an artifact.
	_, err := h.pool.Exec(context.Background(), "UPDATE assets SET asset_type = 'artifact' WHERE id = $1", gift)
	require.NoError(t, err)

	code, body := clShareCall(h, 0, m.plan.ID, map[string]any{"choice": "take_gift", "target_asset_id": gift})()
	require.Equalf(t, http.StatusOK, code, "preparer: %v", body)
	_, err = h.pool.Exec(context.Background(), "UPDATE assets SET is_destroyed = true WHERE id = $1", gift)
	require.NoError(t, err)

	code, body = clShareCall(h, 1, m.plan.ID,
		map[string]any{"choice": "leverage_partner", "target_asset_id": m.preparerPeerID})()
	require.Equalf(t, http.StatusOK, code, "the reveal goes ahead: %v", body)
	assert.Equal(t, LiaiseWhenWillISeeYouAgain, clLiaiseData(t, h, m.plan.ID).Phase)
	assert.Equal(t, 1, clLogCount(t, h, "could not take"), "the missed gift is logged")
	assert.EqualValues(t, 1, unspentDice(t, h, 1), "the other pick's effect still happened")
}

// If scheduling the follow-up meeting fails while the second redelay face is finishing the
// liaison, the whole submission rolls back: the face, the reveal's completion, the phase and
// the plan's result. Nothing is announced, and the seat can submit again to finish it once.
func TestLiaise_RedelayFollowUpFailing_RollsBackTheFinish(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	m, revealID := clDriveToRedelay(t, h)
	code, body := redelayViaReveal(h, 0, revealID, 2)()
	require.Equalf(t, http.StatusOK, code, "first face: %v", body)
	logsBefore := len(allLogBodies(t, h))

	restore := failStatements(t, h, "plans", "INSERT")
	code, body = redelayViaReveal(h, 1, revealID, 1)()
	require.Equalf(t, http.StatusInternalServerError, code, "the follow-up cannot be created: %v", body)
	restore()

	plan := planOf(t, h, m.plan.ID)
	assert.Equal(t, model.PlanResolving, plan.Status, "the plan is not resolved")
	assert.Equal(t, LiaiseWhenWillISeeYouAgain, clLiaiseData(t, h, m.plan.ID).Phase, "the phase has not moved")
	reveal, err := h.q.GetSimultaneousReveal(context.Background(), revealID)
	require.NoError(t, err)
	assert.False(t, reveal.IsComplete, "the reveal is not complete")
	assert.Zero(t, followUps(t, h, m.plan.ID), "no follow-up meeting")
	assert.Len(t, allLogBodies(t, h), logsBefore, "nothing announced")
	entries, err := h.q.ListRevealEntries(context.Background(), revealID)
	require.NoError(t, err)
	submitted := 0
	for _, e := range entries {
		if e.RevealedAt.Valid {
			submitted++
		}
	}
	assert.Equal(t, 1, submitted, "the failed face rolled back; the first stands")

	code, body = redelayViaReveal(h, 1, revealID, 1)()
	require.Equalf(t, http.StatusOK, code, "the seat can submit again: %v", body)
	assertRedelayFinishedOnce(t, h, 0, m.plan.ID, revealID)
}
