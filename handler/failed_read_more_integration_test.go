//go:build integration

package handler

// More checks that read a failed read as "no" and let a write through. As in
// failed_read_writes_integration_test.go, each case breaks that one read, lets the
// others succeed, and shows that the request answers 500 and writes nothing, after
// showing the same request refused with the read working.

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

// planRollIsMar read as "not a mar" made the preparer of a failed rumor the one who
// chose its mar and tore its target: both are the target asset's owner's.
func TestFailedRead_APreparerDoesNotActOnATargetsMar(t *testing.T) {
	t.Run("make-choice", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		plan, prepIdx, actorIdx, _, _ := srMar(t, h)
		h.post(actorIdx, srPath(plan.ID, "sr-counter-rumor"), map[string]any{"text": "A second set of books."})
		path := srPath(plan.ID, "make-choice")
		body := map[string]any{"result": marOutcome, "choices": []string{"leverage_target"}}
		code, resp := h.post(prepIdx, path, body)
		require.Equalf(t, http.StatusForbidden, code, "the preparer does not choose a target's mar: %v", resp)

		h.postFailing(prepIdx, "GetDiceRollByPlanID", 1, path, body)

		rd := h.resolutionData(plan.ID)
		assert.False(t, rd.ChoicesCommitted(), "nothing was chosen")
	})
	t.Run("break-target", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		planID, actorIdx, margs, _ := srMarWithBothSteps(t, h)
		prepIdx := h.preparerIdxFor(planID)
		require.NotEqual(t, actorIdx, prepIdx)
		path := srPath(planID, "break-target")
		body := map[string]any{"marginalia_id": margs[0]}
		code, resp := h.post(prepIdx, path, body)
		require.Equalf(t, http.StatusForbidden, code, "only the target's owner acts on the mar: %v", resp)

		h.postFailing(prepIdx, "GetDiceRollByPlanID", 1, path, body)

		assert.Zero(t, h.count(`SELECT count(*) FROM marginalia WHERE id = $1 AND is_torn`, margs[0]), "nothing torn")
	})
}

// A duel waits for the Make Demands winner to settle its aim; a failed read of the
// demand read as "no demand" and let the duel take its first step.
func TestFailedRead_ADuelDoesNotStartBeforeItsAimIsSettled(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	prepIdx := h.focusPlayerIdx()
	targIdx := (prepIdx + 1) % 5
	winnerIdx := (prepIdx + 2) % 5
	planID, _ := seedDuelResolving(t, h, targIdx, winnerIdx)
	path := duelRoute(planID, "elect-champion")
	body := map[string]any{"asset_id": nil}
	code, resp := h.post(prepIdx, path, body)
	require.Equalf(t, http.StatusConflict, code, "the aim is unsettled: %v", resp)

	h.postFailingAnyBody(prepIdx, "GetPlansTargeting", 0, path, body)

	rd := h.resolutionData(planID)
	assert.False(t, rd.Duel != nil && rd.Duel.PreparerChampionDeclared, "no champion was declared")
}

// A winner who owes a Make Demands decision holds the roll; a failed read of the demand
// read as "nobody holds it" and let them ready the roll without deciding.
func TestFailedRead_AWinnerHoldingTheRollIsNotReadied(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	_, roll, _, winnerIdx, _ := setupDemandPreRollWindow(t, h, game.DemandOptionControlLeverage)
	path := rollPath(roll.ID, "ready")
	body := map[string]any{"is_ready": true}
	code, resp := h.post(winnerIdx, path, body)
	require.Equalf(t, http.StatusConflict, code, "the winner holds the roll: %v", resp)

	h.postFailingAnyBody(winnerIdx, "GetPlansTargeting", 0, path, body)

	part, err := h.q.GetParticipant(t.Context(), dbgen.GetParticipantParams{
		RollID: roll.ID, PlayerID: h.tg.Players[winnerIdx].ID,
	})
	require.NoError(t, err)
	assert.False(t, part.IsReady, "still unready")
}

// A riposte break may not destroy the peer it then hands over, so a marginalia count
// that fails is the move's failure, never "none left" or "enough left".
func TestFailedRead_ARiposteDoesNotBreakThePeerItMustSurrender(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, targetIdx, _, requested := ecToMarWithRequest(t, h)
	marg, err := h.q.CreateMarginalia(t.Context(), dbgen.CreateMarginaliaParams{
		AssetID: requested, Position: 1, Text: "its only note",
	})
	require.NoError(t, err)
	code, resp := ecMakeChoice(t, h, targetIdx, plan.ID, []string{"riposte"})
	require.Equalf(t, http.StatusOK, code, "riposte: %v", resp)
	path := "/api/plans/" + itoa(plan.ID) + "/riposte-break"
	body := map[string]any{"marginalia_id": marg.ID}
	code, resp = h.post(prepIdx, path, body)
	require.Equalf(t, http.StatusConflict, code, "its last marginalia is not breakable: %v", resp)

	// The count runs in the riposte's transaction, which failingQuery does not reach.
	stop := newStopAt(h, "CountIntactMarginalia", true, true)
	stop.armed.Store(true)
	code, resp = postVia(t, h, stoppedRouter(h, stop), prepIdx, path, body)
	require.Equalf(t, int32(1), stop.hits.Load(), "the count never failed, so this tests nothing: %v", resp)
	assert.Equalf(t, http.StatusInternalServerError, code, "the count failed: %v", resp)

	torn, err := h.q.GetMarginaliaByID(t.Context(), marg.ID)
	require.NoError(t, err)
	assert.False(t, torn.IsTorn, "its only marginalia is intact")
	peer, err := h.q.GetAssetByID(t.Context(), requested)
	require.NoError(t, err)
	assert.False(t, peer.IsDestroyed, "the peer survives")
}

// A second open peace proposal is let in when the first cannot be read.
func TestFailedRead_ASecondPeaceProposalIsNotOpened(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, prepIdx, _, warRow := seedActiveWar(t, h)
	h.jumpToRow(warRow + 1)
	path := warRoute(planID, "propose-peace")
	body := map[string]any{"terms": "White peace."}
	code, resp := h.post(prepIdx, path, body)
	require.Equalf(t, http.StatusOK, code, "the first proposal: %v", resp)
	code, resp = h.post(prepIdx, path, body)
	require.Equalf(t, http.StatusConflict, code, "a proposal is already open: %v", resp)

	// The read runs in the proposal's transaction, which failingQuery does not reach.
	stop := newStopAt(h, "GetOpenPeaceProposal", true, true)
	stop.armed.Store(true)
	code, resp = postVia(t, h, stoppedRouter(h, stop), prepIdx, path, body)
	require.Equalf(t, int32(1), stop.hits.Load(), "the read never failed, so this tests nothing: %v", resp)
	assert.Equalf(t, http.StatusInternalServerError, code, "the read failed: %v", resp)

	assert.Equal(t, 1, h.count(`SELECT count(*) FROM war_peace_proposals`), "still one proposal")

	// Nor does a payment go through: a failed read is not "no terms are open".
	stop = newStopAt(h, "GetOpenPeaceProposal", true, true)
	stop.armed.Store(true)
	_, marg := h.seedPeerWithMarginalia(prepIdx, "Frontline asset")
	code, resp = postVia(t, h, stoppedRouter(h, stop), prepIdx, warRoute(planID, "pay-battle-cost"),
		breakPay(h.tg.Players[(prepIdx+1)%5].ID, marg))
	require.Equalf(t, int32(1), stop.hits.Load(), "the read never failed, so this tests nothing: %v", resp)
	assert.Equalf(t, http.StatusInternalServerError, code, "the read failed: %v", resp)
	assert.Zero(t, h.count(`SELECT count(*) FROM war_battle_costs`), "nothing was paid")
}

// A counter-propaganda waits for its parent's steps; a failed read of the parent read as
// "no parent" and let the interferer cast or decline early.
func TestFailedRead_ACounterDoesNotStartBeforeItsParentIsDone(t *testing.T) {
	setup := func(t *testing.T) (h *planLifecycle, childID int64, interfererIdx int) {
		h = newPlanLifecycle(t, 3)
		plan, prepIdx := spPrepared(t, h)
		h.seedPeer(prepIdx, "peer to give")
		roll := h.resolveAndCast(plan.ID)
		interfererIdx = (prepIdx + 1) % 3
		_, err := h.q.CreateDiceRollDie(t.Context(), dbgen.CreateDiceRollDieParams{
			RollID: roll.ID, PlayerID: h.tg.Players[interfererIdx].ID, IsInterference: true,
		})
		require.NoError(t, err)
		h.forceRoll(roll.ID, "mar", 0)
		h.makeChoice(plan.ID, "mar", []string{spOptGivePeer, spOptCounterProp})
		parent := mustPlan(t, h, plan.ID)
		return h, *loadResolutionData(parent.ResolutionData).SpreadPropaganda.RecursivePlanID, interfererIdx
	}
	t.Run("sp-decline-counter", func(t *testing.T) {
		h, childID, idx := setup(t)
		path := spPath(childID, "sp-decline-counter")
		code, resp := h.post(idx, path, nil)
		require.Equalf(t, http.StatusConflict, code, "the parent owes a step: %v", resp)

		h.postFailingInMove(idx, "GetPlanByID", 0, path, nil) // the parent

		assert.False(t, loadResolutionData(mustPlan(t, h, childID).ResolutionData).SpreadPropaganda.CounterDeclined,
			"not declined")
	})
	t.Run("sp-cast-roll", func(t *testing.T) {
		h, childID, idx := setup(t)
		path := spPath(childID, "sp-cast-roll")
		body := map[string]any{"narration": "too early"}
		code, resp := h.post(idx, path, body)
		require.Equalf(t, http.StatusConflict, code, "the parent owes a step: %v", resp)

		h.postFailingAnyBody(idx, "GetPlanByID", 3, path, body)

		assert.Equal(t, 0, h.rollCount(childID), "no roll")
	})
}

// ── Reads that fail after a write must not strand the plan ─────────────────────

// The leverage stage is saved only once everything it needs has been read: a failed
// read must leave the roll at its vote, so the retry still works.
func TestFailedRead_AFailedAdvanceLeavesTheVoteOpen(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, roll := spResolving(t, h)
	require.NotNil(t, roll)
	path := rollPath(roll.ID, "skip-vote")

	h.postFailingAnyBody(prepIdx, "ListParticipantsByRoll", 0, path, nil)

	got, err := h.q.GetDiceRollByID(t.Context(), roll.ID)
	require.NoError(t, err)
	assert.Equal(t, stageDecideVote, got.Stage, "the stage did not move")
	code, resp := h.post(prepIdx, path, nil)
	require.Equalf(t, http.StatusOK, code, "the retry skips the vote: %v", resp)
	_ = plan
}

// The auto-ready sweep runs after the die or decision that prompted it is saved, so a
// failed read in it must not fail that request, and must not ready a winner who still
// owes a decision.
func TestFailedRead_TheAutoReadySweepLeavesAHoldingWinnerUnready(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	_, roll, _, winnerIdx, _ := setupDemandPreRollWindow(t, h, game.DemandOptionControlLeverage)
	winnerID := h.tg.Players[winnerIdx].ID
	broken := dbgen.New(&failingQuery{pool: h.pool, name: "GetPlansTargeting"})

	err := runAutoReadySweep(t.Context(), broken, h.manager, &roll, winnerID)

	require.NoError(t, err, "the request that saved the decision is not failed")
	part, err := h.q.GetParticipant(t.Context(), dbgen.GetParticipantParams{RollID: roll.ID, PlayerID: winnerID})
	require.NoError(t, err)
	assert.False(t, part.IsReady, "still unready: they can press Ready")
}

// A winner who holds the roll is found through the roll's own read as well.
func TestFailedRead_AWinnerHoldingTheRollIsNotReadiedWhenTheRollCannotBeRead(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	_, roll, _, winnerIdx, _ := setupDemandPreRollWindow(t, h, game.DemandOptionControlLeverage)
	path := rollPath(roll.ID, "ready")
	body := map[string]any{"is_ready": true}

	h.postFailingAnyBody(winnerIdx, "GetDiceRollByPlanID", 0, path, body)

	part, err := h.q.GetParticipant(t.Context(), dbgen.GetParticipantParams{
		RollID: roll.ID, PlayerID: h.tg.Players[winnerIdx].ID,
	})
	require.NoError(t, err)
	assert.False(t, part.IsReady, "still unready")
}

// A duel's aim is closed by a stake; a failed read of the stakes is neither "locked"
// nor "open": the winner's retarget answers 500 and nothing is settled.
func TestFailedRead_AnUnreadableStakeDoesNotSettleTheAim(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	prepIdx := h.focusPlayerIdx()
	targIdx := (prepIdx + 1) % 5
	winnerIdx := (prepIdx + 2) % 5
	planID, _ := seedDuelResolving(t, h, targIdx, winnerIdx)
	path := demandRetargetPath(planID)
	body := map[string]any{"keep": true}

	h.postFailingInMove(winnerIdx, "ListDuelStakesByPlan", 0, path, body)

	assert.False(t, h.resolutionData(planID).DemandRetargetFinalized, "the aim is not settled")
	code, resp := h.post(winnerIdx, path, body)
	require.Equalf(t, http.StatusOK, code, "the retry keeps: %v", resp)
}

// A Chronicle's mar-choice is for a marred roll; a roll that cannot be read is not a
// roll that is not a mar.
func TestFailedRead_AChroniclesMarChoiceIsNotRefusedAsNotAMar(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{PlanType: model.PlanChronicleHistories, PreparationNotes: &notes})
	preparerIdx := h.preparerIdxFor(plan.ID)
	saPinKnowledgeRank(t, h, plan.PreparerID, 3)
	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))
	roll := chCastRoll(t, h, plan.ID)
	h.forceRoll(roll.ID, makeOutcome, roll.Difficulty+1)
	path := "/api/plans/" + itoa(plan.ID) + "/mar-choice"
	body := map[string]any{"choice": "echo_present"}
	code, resp := h.post(preparerIdx, path, body)
	require.Equalf(t, http.StatusConflict, code, "not a mar: %v", resp)

	h.postFailingAnyBody(preparerIdx, "GetDiceRollByPlanID", 0, path, body)
}

// The target asset's owner chooses a Spread Rumors mar; a failed read of the asset is
// not "not the owner".
func TestFailedRead_ATargetsOwnerIsNotRefusedAsNotTheOwner(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, _, actorIdx, _, _ := srMar(t, h)
	h.post(actorIdx, srPath(plan.ID, "sr-counter-rumor"), map[string]any{"text": "A second set of books."})
	path := srPath(plan.ID, "make-choice")
	body := map[string]any{"result": marOutcome, "choices": []string{"leverage_target"}}

	h.postFailingAnyBody(actorIdx, "GetAssetByID", 1, path, body)

	rd := h.resolutionData(plan.ID)
	assert.False(t, rd.ChoicesCommitted(), "nothing was chosen")
}

// Declining an open counter reads whether it has rolled; a failed read is not "no roll".
func TestFailedRead_AnOpenCounterIsNotDeclinedOnAFailedRead(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	_, child, idx := spCounterPropToPreRoll(t, h)
	path := spPath(child.ID, "sp-decline-counter")

	h.postFailingInMove(idx, "GetDiceRollByPlanID", 0, path, nil)

	assert.False(t, loadResolutionData(mustPlan(t, h, child.ID).ResolutionData).SpreadPropaganda.CounterDeclined,
		"not declined")
	code, resp := h.post(idx, path, nil)
	require.Equalf(t, http.StatusOK, code, "the retry declines: %v", resp)
}
