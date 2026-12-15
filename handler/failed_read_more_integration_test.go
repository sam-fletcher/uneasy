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

// The peer meant to survive a riposte break is destroyed when its marginalia are
// not counted.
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

	h.postFailingAnyBody(prepIdx, "CountIntactMarginalia", 0, path, body)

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

	h.postFailingAnyBody(prepIdx, "GetOpenPeaceProposal", 0, path, body)

	assert.Equal(t, 1, h.count(`SELECT count(*) FROM war_peace_proposals`), "still one proposal")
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

		h.postFailingAnyBody(idx, "GetPlanByID", 3, path, nil)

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
