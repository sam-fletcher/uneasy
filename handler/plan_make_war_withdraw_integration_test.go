//go:build integration

package handler

// plan_make_war_withdraw_integration_test.go: peace terms can be taken back by their proposer
// until the vote closes, and while they are open nobody already in the war pays (RULINGS, Make
// War, owner 2026-12-24). The races are in war_one_move_integration_test.go.

import (
	"context"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

func withdrawPeace(h *planLifecycle, idx int, planID, proposalID int64) (int, map[string]any) {
	return h.post(idx, warRoute(planID, "withdraw-peace"), map[string]any{"proposal_id": proposalID})
}

// The first payer is not always the proposer: here the declarer has paid, the enemy proposes,
// and a joiner on the enemy's side puts the declarer first again. While the terms are open
// neither pays, only the proposer may withdraw, and the step then goes back to the declarer.
func TestMakeWarWithdraw_WhileTermsAreOpenNobodyInTheWarPays(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	planID, payer, proposer, warRow := seedActiveWar(t, h)
	joiner, outsider := (payer+2)%5, (payer+3)%5
	id := func(idx int) int64 { return h.tg.Players[idx].ID }
	_, marg := h.seedPeerWithMarginalia(payer, "First payment")
	_, again := h.seedPeerWithMarginalia(payer, "Second payment")
	_, own := h.seedPeerWithMarginalia(proposer, "Proposer's peer")
	_, joinMarg := h.seedPeerWithMarginalia(joiner, "Joiner's peer")
	h.jumpToRow(warRow + 1)

	code, body := h.payCost(payer, planID, breakPay(id(proposer), marg))
	require.Equalf(t, http.StatusOK, code, "the first payment: %v", body)
	terms := proposePeace(t, h, planID, proposer, "Old borders.")
	code, body = h.post(joiner, warRoute(planID, "join-war"),
		joinBody(game.WarSideEnemy, breakPay(id(payer), joinMarg)))
	require.Equalf(t, http.StatusOK, code, "an outsider still pays to join: %v", body)

	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	require.Equal(t, id(payer), warFrontPayer(t, h, war.ID), "the declarer owes the joiner, and is first")
	h.assertWaitees("the voters", model.RowStateAwaitBattleCost, id(payer), id(joiner))

	refused := func(idx int, extra map[string]any, path, words string, want int) {
		t.Helper()
		code, body := h.post(idx, warRoute(planID, path), extra)
		require.Equalf(t, want, code, "%s: %v", path, body)
		assert.Contains(t, body["error"], words)
	}
	for _, surrender := range []bool{false, true} {
		pay := breakPay(id(joiner), again)
		pay["surrender"] = surrender
		refused(payer, pay, "pay-battle-cost", "nobody pays the cost of battle until the vote closes",
			http.StatusConflict)
		// The proposer is told what to do, though they are no longer first in line.
		pay = breakPay(id(payer), own)
		pay["surrender"] = surrender
		refused(proposer, pay, "pay-battle-cost", "withdraw them before you pay", http.StatusConflict)
	}
	m, err := h.q.GetMarginaliaByID(ctx, again)
	require.NoError(t, err)
	require.False(t, m.IsTorn, "a refused payment tears nothing")

	refused(proposer, map[string]any{"proposal_id": terms, "accepted": false}, "vote-peace",
		"withdraw them instead", http.StatusConflict)
	for _, idx := range []int{payer, joiner, outsider} {
		refused(idx, map[string]any{"proposal_id": terms}, "withdraw-peace",
			"only the player who proposed", http.StatusForbidden)
	}
	require.Equal(t, game.PeaceOpen, proposalStatus(t, h, terms), "nothing above closed the terms")

	drain := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[payer])
	code, body = withdrawPeace(h, proposer, planID, terms)
	require.Equalf(t, http.StatusOK, code, "withdraw: %v", body)
	assert.Contains(t, eventTypes(t, drain()), model.EventWarPeaceVote, "open tabs read the war again")
	h.assertWaitees("back to the first payer", model.RowStateAwaitBattleCost, id(payer))
	assert.Equal(t, 1, warLines(t, h, "withdrew their peace terms — the cost of battle still has to be paid."))
	assert.Zero(t, warLines(t, h, "rejected"))
	_, err = h.q.GetOpenPeaceProposal(ctx, war.ID)
	require.True(t, isNoRows(err), "no terms are open: %v", err)

	code, body = h.payCost(payer, planID, breakPay(id(joiner), again))
	require.Equalf(t, http.StatusOK, code, "payments are open again: %v", body)
}

// A late tap on an older proposal takes nothing back, and neither does a tap after a rejection.
func TestMakeWarWithdraw_OnlyTheTermsNamed(t *testing.T) {
	w := warUnderWay(t)
	first := proposePeace(t, w.h, w.planID, w.prepIdx, "Old borders.")
	votePeace(t, w.h, w.planID, w.enemy, first, false)
	code, body := withdrawPeace(w.h, w.prepIdx, w.planID, first)
	require.Equalf(t, http.StatusConflict, code, "after a rejection: %v", body)
	assert.Contains(t, body["error"], "already resolved")
	assert.Zero(t, warLines(t, w.h, "withdrew"))

	second := proposePeace(t, w.h, w.planID, w.prepIdx, "New borders.")
	code, body = withdrawPeace(w.h, w.prepIdx, w.planID, first)
	require.Equalf(t, http.StatusConflict, code, "an old id: %v", body)
	assert.Equal(t, game.PeaceOpen, proposalStatus(t, w.h, second), "the newer terms stand")
}

// Terms open in a younger war while an older one pays (a row an older build left, written
// straight to the database: play can't reach it) can still be taken back. It asks nobody
// to act, so the older war's turn is untouched.
func TestMakeWarWithdraw_AProposalLeftOpenBehindAnOlderWar(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	f := twoWarsOwing(t, h)
	frontA := warFrontPayer(t, h, f.warA.ID)
	prop, err := h.q.CreatePeaceProposal(ctx, dbgen.CreatePeaceProposalParams{
		WarID: f.warB.ID, ProposerID: f.bDecl.ID, Terms: "A truce.",
	})
	require.NoError(t, err)

	code, body := withdrawPeace(h, pdPlayerIdx(t, h, f.bDecl.ID), f.originB, prop.ID)
	require.Equalf(t, http.StatusOK, code, "withdraw: %v", body)
	h.assertWaitees("still the older war's payer", model.RowStateAwaitBattleCost, frontA)
}

// The surrender forced on a player who loses their last asset in another war is no payment,
// so it lands while terms are open. Here it takes the proposer out of a war their side fights
// on: the voters can still close the terms, and the cost is then paid as usual.
func TestMakeWarWithdraw_AForcedSurrenderOfTheProposerDoesNotStickTheWar(t *testing.T) {
	for _, closer := range []string{"a voter rejects", "the proposer withdraws"} {
		t.Run(closer, func(t *testing.T) {
			h := newPlanLifecycle(t, 5)
			ctx := context.Background()
			planID, p, e, warRow := seedActiveWar(t, h)
			friend, other := (p+2)%5, (p+3)%5
			originB, warB := addWar(t, h, warRow, []int{p, friend}, []int{other})
			id := func(idx int) int64 { return h.tg.Players[idx].ID }
			h.stripOwned(p)
			_, marg := h.seedPeerWithMarginalia(p, "Tribute")
			spare := h.seedPeer(p, "The last thing they own")
			h.jumpToRow(warRow + 1)
			code, body := h.payCost(p, planID, map[string]any{
				"opponent_id": id(e), "choice": "break_asset", "marginalia_id": marg, "surrender": true,
			})
			require.Equalf(t, http.StatusOK, code, "surrender war A: %v", body)
			pinPowerRank(t, h, id(p), 5)
			terms := proposePeace(t, h, originB, p, "A truce.")

			code, body = h.post(e, warRoute(planID, "take-surrender-asset"),
				map[string]any{"surrendered_id": id(p), "asset_id": spare})
			require.Equalf(t, http.StatusOK, code, "take the last asset: %v", body)
			part, err := h.q.GetWarParticipant(ctx, dbgen.GetWarParticipantParams{WarID: warB.ID, PlayerID: id(p)})
			require.NoError(t, err)
			require.NotNil(t, part.SurrenderedAtRow, "the proposer is out of war B too")
			require.Equal(t, game.PeaceOpen, proposalStatus(t, h, terms))
			h.assertWaitees("the voters", model.RowStateAwaitBattleCost, id(friend), id(other))

			if closer == "a voter rejects" {
				votePeace(t, h, originB, other, terms, false)
			} else {
				code, body = withdrawPeace(h, p, originB, terms)
				require.Equalf(t, http.StatusOK, code, "withdraw: %v", body)
			}

			front := warFrontPayer(t, h, warB.ID)
			h.assertWaitees("back to a payer", model.RowStateAwaitBattleCost, front)
			idx := pdPlayerIdx(t, h, front)
			opponent := id(other)
			if front == id(other) {
				opponent = id(friend)
			}
			_, pay := h.seedPeerWithMarginalia(idx, "Payment")
			code, body = h.post(idx, warRoute(originB, "pay-battle-cost"), breakPay(opponent, pay))
			require.Equalf(t, http.StatusOK, code, "the next payer pays: %v", body)
		})
	}
}
