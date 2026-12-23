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

// Seek Answers' reveal: the stand-in may reveal any asset with a secret but the
// preparer's own, so their own is accepted and the preparer's is refused, whoever
// chooses (principle 9, "Who a step may be aimed at"; RULINGS, Seek Answers).
func TestMakeDemandsAims_SeekAnswersReveal(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 2)
	standIdx := standInAt(h, plan.ID, prepIdx)
	h.makeChoiceAs(standIdx, plan.ID, "make", []string{"reveal_secret", "reveal_secret"})
	mine := h.seedPeer(standIdx, "the stand-in's own confidant")
	h.seedSecret(mine, standIdx, "the stand-in's own secret")
	theirs := h.seedPeer(prepIdx, "the preparer's confidant")
	h.seedSecret(theirs, prepIdx, "the preparer's own secret")

	code, body := h.post(standIdx, planPath(plan.ID, "reveal-secret"), map[string]any{"asset_id": theirs})
	assert.Equalf(t, http.StatusBadRequest, code, "the preparer's own asset is refused: %v", body)
	code, body = h.post(standIdx, planPath(plan.ID, "reveal-secret"), map[string]any{"asset_id": mine})
	assert.Equalf(t, http.StatusOK, code, "the stand-in's own asset is accepted: %v", body)
}

// Host Festivity's disagreement (a host mar): the peer is the host's own, so the
// stand-in may not pick their own peer and may pick the host's.
func TestMakeDemandsAims_HostFestivityDisagreement(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, hostIdx, standIdx, insisterIdx := hfStandInInsisted(t, h)
	hostPeer := h.seedPeer(hostIdx, "the host's peer")
	standInPeer := h.seedPeer(standIdx, "the stand-in's peer")
	resolve := func(assetID int64) (int, map[string]any) {
		return h.post(standIdx, hfPath(planID, "resolve-host-mar"), map[string]any{
			"insister_id": h.tg.Players[insisterIdx].ID, "mar_option": "disagreement", "asset_id": assetID,
		})
	}
	code, body := resolve(standInPeer)
	assert.Equalf(t, http.StatusBadRequest, code, "the stand-in's own peer is refused: %v", body)
	code, body = resolve(hostPeer)
	assert.Equalf(t, http.StatusOK, code, "the host's peer is accepted: %v", body)
}

// Host Festivity's take-centre-peer: the list is whatever sits in the centre, whoever
// owns it, so there is no preparer-seat refusal to pair with. A centred peer that is
// the stand-in's own is accepted and goes to the host (the preparer's seat).
func TestMakeDemandsAims_HostFestivityTakeCentrePeer(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, hostIdx, standIdx := hfStandInHost(t, h)
	guest := (hostIdx + 2) % len(h.tg.Players)
	peer := h.seedPeer(standIdx, "the stand-in's estranged cousin")
	// The stand-in, as a guest, falls out with their own peer, centring it.
	hfGuestRoll(t, h, planID, standIdx, "mar", "disagreement", map[string]any{"asset_id": peer})
	code, body := h.post(guest, hfPath(planID, "guest-roll"), map[string]any{"action": "opt_out"})
	require.Equalf(t, http.StatusOK, code, "a guest opts out, earning a make: %v", body)

	code, body = h.post(standIdx, hfPath(planID, "host-choice"),
		map[string]any{"choice": "take_center_peer", "asset_id": peer})
	require.Equalf(t, http.StatusOK, code, "the stand-in takes a centred peer: %v", body)
	moved, err := h.q.GetAssetByID(t.Context(), peer)
	require.NoError(t, err)
	assert.Equal(t, h.tg.Players[hostIdx].ID, moved.OwnerID, "it joins the host's retinue")
}
