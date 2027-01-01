//go:build integration

package handler

// The spoils of war come before any other payment: the game waits on one step at a time
// (RULINGS, plans in general), and the row already puts spoils first.

import (
	"context"
	"net/http"
	"testing"

	dbgen "uneasy/db/gen"
	"uneasy/game"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// surrender is the next payer of a war giving up with a break, as a request to send.
type surrender struct {
	seat, opponent int
	marginaliaID   int64
	body           map[string]any
}

func nextSurrender(t *testing.T, h *planLifecycle, warID int64) surrender {
	t.Helper()
	game, err := h.q.GetGameByID(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	owed, err := mwOutstandingCostsForGame(context.Background(), h.q, h.tg.Game.ID, game.CurrentRow)
	require.NoError(t, err)
	require.NotEmpty(t, owed[warID])
	s := surrender{
		seat:     pdPlayerIdx(t, h, owed[warID][0].PayerID),
		opponent: pdPlayerIdx(t, h, owed[warID][0].OpponentID),
	}
	_, s.marginaliaID = h.seedPeerWithMarginalia(s.seat, "Given up")
	s.body = breakPay(owed[warID][0].OpponentID, s.marginaliaID)
	s.body["surrender"] = true
	return s
}

// requireNotPaid checks that a refused payment spent nothing and recorded nothing.
func requireNotPaid(t *testing.T, h *planLifecycle, warID int64, s surrender) {
	t.Helper()
	ctx := context.Background()
	m, err := h.q.GetMarginaliaByID(ctx, s.marginaliaID)
	require.NoError(t, err)
	assert.False(t, m.IsTorn, "a refused payment tears nothing")
	g, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	paid, err := h.q.ListBattleCostsForRow(ctx, dbgen.ListBattleCostsForRowParams{
		WarID: warID, RowNumber: g.CurrentRow,
	})
	require.NoError(t, err)
	for _, c := range paid {
		assert.NotEqual(t, h.tg.Players[s.seat].ID, c.PayerID, "a refused payment records nothing")
	}
	requireInWar(t, h, warID, s.seat, true)
}

// The older war ends in a surrender. Until its spoils are taken the younger war's payer
// pays nothing, with or without a surrender, and nobody joins it.
func TestMakeWarSpoils_TheYoungerWarWaitsForThem(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	f := twoWarsOwing(t, h)
	a := nextSurrender(t, h, f.warA.ID)
	code, body := h.payCost(a.seat, f.planID, a.body)
	require.Equalf(t, http.StatusOK, code, "surrender: %v", body)

	b := nextSurrender(t, h, f.warB.ID)
	for _, givingUp := range []bool{false, true} {
		b.body["surrender"] = givingUp
		code, body = h.payCost(b.seat, f.originB, b.body)
		require.Equalf(t, http.StatusConflict, code, "pay past untaken spoils: %v", body)
		assert.Contains(t, body["error"], "spoils")
		requireNotPaid(t, h, f.warB.ID, b)
	}
	outsider := (f.prepIdx + 4) % 5
	_, marg := h.seedPeerWithMarginalia(outsider, "Joiner's peer")
	code, body = h.post(outsider, warRoute(f.originB, "join-war"),
		joinBody(game.WarSideDeclarer, breakPay(f.bEnemy.ID, marg)))
	require.Equalf(t, http.StatusConflict, code, "join past untaken spoils: %v", body)
	assert.Contains(t, body["error"], "surrender claim")

	spoil := h.seedPeer(a.seat, "Spoil")
	code, body = h.post(a.opponent, warRoute(f.planID, "take-surrender-asset"), map[string]any{
		"surrendered_id": h.tg.Players[a.seat].ID, "asset_id": spoil,
	})
	require.Equalf(t, http.StatusOK, code, "take the spoils: %v", body)
	b.body["surrender"] = false
	code, body = h.payCost(b.seat, f.originB, b.body)
	require.Equalf(t, http.StatusOK, code, "pay once they are taken: %v", body)
}

// The same within one war: a surrender that leaves the war on holds its other payers too.
func TestMakeWarSpoils_TheSameWarWaitsForThem(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, prep, enemy, warRow := seedActiveWar(t, h)
	war, err := h.q.GetWarByOriginPlan(context.Background(), planID)
	require.NoError(t, err)
	for i, side := range []int16{game.WarSideDeclarer, game.WarSideEnemy} {
		require.NoError(t, h.q.AddWarParticipant(context.Background(), dbgen.AddWarParticipantParams{
			WarID: war.ID, PlayerID: h.tg.Players[(max(prep, enemy)+1+i)%5].ID, Side: side, JoinedAtRow: warRow,
		}))
	}
	h.jumpToRow(warRow + 1)

	first := nextSurrender(t, h, war.ID)
	code, body := h.payCost(first.seat, planID, first.body)
	require.Equalf(t, http.StatusOK, code, "surrender: %v", body)
	next := nextSurrender(t, h, war.ID)
	next.body["surrender"] = false
	code, body = h.payCost(next.seat, planID, next.body)
	require.Equalf(t, http.StatusConflict, code, "pay past untaken spoils: %v", body)
	assert.Contains(t, body["error"], "spoils")
	requireNotPaid(t, h, war.ID, next)
}

// A payment in the younger war sent while the surrender that opens spoils is under way
// waits for it, and is refused.
func TestMakeWarSpoils_APaymentCrossingTheSurrender(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	f := twoWarsOwing(t, h)
	a := nextSurrender(t, h, f.warA.ID)
	// War B's payer is read as it will be once war A is paid past: nothing about A changes it.
	b := nextSurrender(t, h, f.warB.ID)
	b.body["surrender"] = false
	m, err := h.q.GetMarginaliaByID(context.Background(), a.marginaliaID)
	require.NoError(t, err)

	res := heldWhile(t, h, lockRow("assets", m.AssetID, "FOR UPDATE"), nil,
		sending(h, a.seat, warRoute(f.planID, "pay-battle-cost"), a.body),
		sending(h, b.seat, warRoute(f.originB, "pay-battle-cost"), b.body))
	require.Equalf(t, http.StatusOK, res[0].code, "the surrender: %v", res[0].body)
	require.Equalf(t, http.StatusConflict, res[1].code, "the payment: %v", res[1].body)
	assert.Contains(t, res[1].body["error"], "spoils")
	requireNotPaid(t, h, f.warB.ID, b)
}
