//go:build integration

// handler/plan_make_demands_aims_integration_test.go — a Make Demands winner
// is judged from the preparer's seat when they aim a plan (owner, 2026-12-19,
// design principle 9 "Who a step may be aimed at").
//
// The keep-or-change winner may aim the preparer's plan at themselves wherever
// the preparer could aim it at them, and may not aim it at the preparer where
// the preparer couldn't. Each plan's own ValidatePreparation decides, with the
// preparer as the one preparing (mdJudgeAim). Exchange Courtiers once refused
// the preparer only in its prep form, so the server accepted what the form
// never offered.

package handler

import (
	"net/http"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/game"
	"uneasy/model"
)

// Exchange Courtiers: the winner may aim it at their own peer, as the preparer
// could; the preparer's own peer is refused, as it is to the preparer.
func TestMakeDemandsAims_ExchangeCourtiers(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, targetIdx, _, _ := ecPrepared(t, h)
	winnerIdx := (prepIdx + 2) % 3
	require.NotEqual(t, targetIdx, winnerIdx)
	h.seedMadeDemand(winnerIdx, plan.ID, game.DemandOptionWinners{
		game.DemandOptionKeepOrChangeTarget: h.tg.Players[winnerIdx].ID,
	})
	preparerPeer := h.seedPeer(prepIdx, "the preparer's own courtier")
	winnerPeer := h.seedPeer(winnerIdx, "the winner's courtier")

	code, body := h.post(winnerIdx, demandRetargetPath(plan.ID), map[string]any{
		"target_player_id": h.tg.Players[prepIdx].ID, "target_asset_id": preparerPeer,
	})
	assert.Equalf(t, http.StatusBadRequest, code, "the preparer's own peer is refused: %v", body)
	stored, err := h.q.GetPlanByID(t.Context(), plan.ID)
	require.NoError(t, err)
	assert.Equal(t, plan.TargetPlayerID, stored.TargetPlayerID, "a refusal leaves the aim where it was")

	code, body = h.post(winnerIdx, demandRetargetPath(plan.ID), map[string]any{
		"target_player_id": h.tg.Players[winnerIdx].ID, "target_asset_id": winnerPeer,
	})
	require.Equalf(t, http.StatusOK, code, "the winner's own peer is accepted: %v", body)
	stored, err = h.q.GetPlanByID(t.Context(), plan.ID)
	require.NoError(t, err)
	require.NotNil(t, stored.TargetPlayerID)
	assert.Equal(t, h.tg.Players[winnerIdx].ID, *stored.TargetPlayerID)
}

// The preparer's own prepare is unchanged: another player's peer is accepted and
// themselves is refused, as the form always did.
func TestMakeDemandsAims_ExchangeCourtiersPrepare(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	prepIdx := h.focusPlayerIdx()
	own := h.seedPeer(prepIdx, "the preparer's own courtier")
	notes := "poach myself"
	h.finishTurnScene(prepIdx)
	code, body := h.post(
		prepIdx,
		"/api/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+"/prepare-plan",
		PreparePlanRequest{
			PlanType: model.PlanExchangeCourtiers, TargetPlayerID: &h.tg.Players[prepIdx].ID,
			TargetAssetID: &own, PreparationNotes: &notes,
		},
	)
	assert.Equalf(t, http.StatusBadRequest, code, "the preparer can't aim it at their own peer: %v", body)

	// The valid prepare (another player's peer) is accepted: ecPrepared asserts the 201.
	ecPrepared(t, newPlanLifecycle(t, 3))
}

// aimsPlan prepares a pending plan whose keep-or-change winner is a third player.
func aimsPlan(t *testing.T, h *planLifecycle, req PreparePlanRequest) (planID int64, prepIdx, winnerIdx int) {
	t.Helper()
	prepIdx = h.focusPlayerIdx()
	winnerIdx = (prepIdx + 2) % len(h.tg.Players)
	plan := h.prepare(req)
	h.seedMadeDemand(winnerIdx, plan.ID, game.DemandOptionWinners{
		game.DemandOptionKeepOrChangeTarget: h.tg.Players[winnerIdx].ID,
	})
	return plan.ID, prepIdx, winnerIdx
}

// Propose Duel: the winner may aim the duel at themselves; the preparer can't be
// the one challenged, whoever re-aims.
func TestMakeDemandsAims_ProposeDuel(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	prepIdx := h.focusPlayerIdx()
	targetID := h.tg.Players[(prepIdx+1)%3].ID
	notes := "arms at dawn"
	planID, prepIdx, winnerIdx := aimsPlan(t, h, PreparePlanRequest{
		PlanType: model.PlanProposeDuel, TargetPlayerID: &targetID, DuelType: "arms", PreparationNotes: &notes,
	})

	code, body := h.post(
		winnerIdx,
		demandRetargetPath(planID),
		map[string]any{"target_player_id": h.tg.Players[prepIdx].ID},
	)
	assert.Equalf(t, http.StatusBadRequest, code, "the preparer can't be challenged: %v", body)
	code, body = h.post(
		winnerIdx,
		demandRetargetPath(planID),
		map[string]any{"target_player_id": h.tg.Players[winnerIdx].ID},
	)
	assert.Equalf(t, http.StatusOK, code, "the winner may be the one challenged: %v", body)
}

// Spread Rumors: the aim is an asset. The winner may aim it at their own, as the
// preparer could; the preparer may aim at their own too, so that is accepted.
func TestMakeDemandsAims_SpreadRumors(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	prepIdx := h.focusPlayerIdx()
	first := h.mainCharacterID((prepIdx + 1) % 3)
	notes := "a rumor about the wine"
	planID, prepIdx, winnerIdx := aimsPlan(t, h, PreparePlanRequest{
		PlanType: model.PlanSpreadRumors, TargetAssetID: &first, PreparationNotes: &notes,
	})
	for name, idx := range map[string]int{"the winner": winnerIdx, "the preparer": prepIdx} {
		code, body := h.post(winnerIdx, demandRetargetPath(planID), map[string]any{
			"target_player_id": h.tg.Players[idx].ID, "target_asset_id": h.mainCharacterID(idx),
		})
		assert.Equalf(t, http.StatusOK, code, "a rumor about %s's own asset is accepted: %v", name, body)
	}
}

// Clandestinely Liaise: the winner may become the partner, with a peer to bring;
// the preparer can't be their own partner.
func TestMakeDemandsAims_Liaise(t *testing.T) {
	h, m := liaiseUnderDemand(t, game.DemandOptionKeepOrChangeTarget, 2)
	own := h.seedPeer(2, "the winner's confidant")

	code, body := h.post(2, demandRetargetPath(m.plan.ID), map[string]any{
		"target_player_id": h.tg.Players[0].ID, "partner_peer_id": m.preparerPeerID,
	})
	assert.Equalf(t, http.StatusBadRequest, code, "the preparer can't be their own partner: %v", body)
	code, body = h.post(2, demandRetargetPath(m.plan.ID), map[string]any{
		"target_player_id": h.tg.Players[2].ID, "partner_peer_id": own,
	})
	assert.Equalf(t, http.StatusOK, code, "the winner may be the partner: %v", body)
}

// standInAt makes a stand-in of the player after the preparer.
func standInAt(h *planLifecycle, planID int64, prepIdx int) int {
	standIdx := (prepIdx + 1) % len(h.tg.Players)
	demanderWins(h, planID, standIdx)
	return standIdx
}

// Spread Propaganda's give-peer: the stand-in may name themselves as "another
// player" (the preparer's seat judges it), and may not name the preparer.
func TestMakeDemandsAims_SpreadPropagandaGivePeer(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx := spPrepareToMar(t, h)
	standIdx := standInAt(h, plan.ID, prepIdx)
	h.makeChoiceAs(standIdx, plan.ID, "mar", []string{"give_peer"})
	peer := h.seedPeer(prepIdx, "the preparer's peer")

	code, body := h.post(standIdx, planPath(plan.ID, "give-peer"),
		map[string]any{"peer_asset_id": peer, "to_player_id": h.tg.Players[prepIdx].ID})
	assert.Equalf(t, http.StatusBadRequest, code, "not the preparer: %v", body)
	code, body = h.post(standIdx, planPath(plan.ID, "give-peer"),
		map[string]any{"peer_asset_id": peer, "to_player_id": h.tg.Players[standIdx].ID})
	assert.Equalf(t, http.StatusOK, code, "the stand-in may be the one given the peer: %v", body)
}

// Make Introductions' other_retinue: the same, for who the newcomer joins.
func TestMakeDemandsAims_MakeIntroductionsOtherRetinue(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, prepIdx, drafts := miToMar(t, h, 1)
	standIdx := standInAt(h, planID, prepIdx)

	code, body := h.post(standIdx, clPath(planID, "introductions-mar"), map[string]any{
		"draft_id": drafts[0].ID, "outcome": "other_retinue", "target_player_id": h.tg.Players[prepIdx].ID,
	})
	assert.Equalf(t, http.StatusBadRequest, code, "not the preparer's retinue: %v", body)
	code, body = h.post(standIdx, clPath(planID, "introductions-mar"), map[string]any{
		"draft_id": drafts[0].ID, "outcome": "other_retinue", "target_player_id": h.tg.Players[standIdx].ID,
	})
	assert.Equalf(t, http.StatusOK, code, "the stand-in's retinue is accepted: %v", body)
}

// Seek Answers' question: the stand-in may have the preparer ask the stand-in, and
// may not aim the question at the preparer.
func TestMakeDemandsAims_SeekAnswersQuestion(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 1)
	standIdx := standInAt(h, plan.ID, prepIdx)
	h.makeChoiceAs(standIdx, plan.ID, "make", []string{"ask_question"})

	code, body := h.post(standIdx, saPath(plan.ID, "ask-question"),
		map[string]any{"target_id": h.tg.Players[prepIdx].ID, "question": "Who paid the garrison?"})
	assert.Equalf(t, http.StatusBadRequest, code, "the preparer can't be asked: %v", body)
	code, body = h.post(standIdx, saPath(plan.ID, "ask-question"),
		map[string]any{"target_id": h.tg.Players[standIdx].ID, "question": "Who paid the garrison?"})
	assert.Equalf(t, http.StatusOK, code, "the stand-in may be asked: %v", body)
}

// Host Festivity's challenge: the stand-in may be the one the host challenges,
// and the host can't be challenged by their own pick.
func TestMakeDemandsAims_HostFestivityChallenge(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, hostIdx, standIdx := hfStandInHost(t, h)
	guest := (hostIdx + 2) % len(h.tg.Players)
	code, body := h.post(guest, hfPath(planID, "guest-roll"), map[string]any{"action": "opt_out"})
	require.Equalf(t, http.StatusOK, code, "a guest opts out, earning a make: %v", body)

	challenge := func(targetIdx int) (int, map[string]any) {
		return h.post(standIdx, hfPath(planID, "host-choice"), map[string]any{
			"choice": "challenge_duel", "target_player_id": h.tg.Players[targetIdx].ID,
			"duel_type": "arms", "preparation_notes": "the bridge at dusk",
		})
	}
	code, body = challenge(hostIdx)
	assert.Equalf(t, http.StatusBadRequest, code, "the host can't be the one challenged: %v", body)
	code, body = challenge(standIdx)
	assert.Equalf(t, http.StatusCreated, code, "the stand-in may be the one challenged: %v", body)
}
