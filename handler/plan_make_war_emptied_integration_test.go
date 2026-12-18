//go:build integration

package handler

// plan_make_war_emptied_integration_test.go — a war move that leaves a player with no live
// asset takes them out of every other war and closes the spoils claims against them for good
// (RULINGS, Make War, owner 2026-12-17). Each test has two wars: war A, the older one the
// harness seeds, and war B beside it.

import (
	"context"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

// requireInWar fails unless player idx is still fighting the war (want) or has
// surrendered it (!want).
func requireInWar(t *testing.T, h *planLifecycle, warID int64, idx int, want bool) {
	t.Helper()
	p, err := h.q.GetWarParticipant(context.Background(),
		dbgen.GetWarParticipantParams{WarID: warID, PlayerID: h.tg.Players[idx].ID})
	require.NoError(t, err)
	require.Equalf(t, want, p.SurrenderedAtRow == nil, "player %d still fighting war %d", idx, warID)
}

func requireNoOpenClaims(t *testing.T, h *planLifecycle) {
	t.Helper()
	claims, err := h.q.ListOpenSurrenderClaimsByGame(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	require.Empty(t, claims, "no spoils left to take")
}

// newMainCharacter is player idx conscripting a new main character, which the row state
// must be waiting on them to do.
func newMainCharacter(t *testing.T, h *planLifecycle, idx int) {
	t.Helper()
	h.assertWaitees("next is their new main character",
		model.RowStateAwaitMainCharacterChoice, h.tg.Players[idx].ID)
	code, body := h.post(idx, "/api/tables/"+itoa(h.tg.Game.ID)+"/replace-main-character",
		map[string]any{"name": "Heir", "marginalia": []string{"untested"}})
	require.Equalf(t, http.StatusCreated, code, "new main character: %v", body)
}

// payWhatIsOwed pays every cost of battle still owed on the row, each by leveraging two
// fresh assets, in the order the row state names the payers.
func payWhatIsOwed(t *testing.T, h *planLifecycle) {
	t.Helper()
	for range 6 {
		rs := h.rowState()
		if rs.Kind != model.RowStateAwaitBattleCost {
			return
		}
		war, err := h.q.ListActiveWarsByGame(context.Background(), h.tg.Game.ID)
		require.NoError(t, err)
		require.NotEmpty(t, war)
		owed, err := mwOutstandingCostsForGame(context.Background(), h.q, h.tg.Game.ID, h.tg.Game.CurrentRow)
		require.NoError(t, err)
		next := owed[*rs.WarID][0]
		idx := pdPlayerIdx(t, h, next.PayerID)
		var origin int64
		for _, w := range war {
			if w.ID == *rs.WarID {
				origin = w.OriginPlanID
			}
		}
		code, body := h.payCost(idx, origin, map[string]any{
			"opponent_id": next.OpponentID, "choice": "leverage_two",
			"asset_id_1": h.seedPeer(idx, "Coin"), "asset_id_2": h.seedPeer(idx, "Grain"),
		})
		require.Equalf(t, http.StatusOK, code, "pay what is owed: %v", body)
	}
	t.Fatal("costs still owed after six payments")
}

// Paying the older war with the last asset leaves the payer next to pay in the newer one:
// they surrender that one too, and no spoils are opened that a new main character could
// bring back (play-games seed 290).
func TestMakeWarEmptied_ByPayingLeavesTheOtherWarToo(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, p, e, warRow := seedActiveWar(t, h)
	other := (p + 2) % 5
	_, warB := addWar(t, h, warRow, []int{p}, []int{other})
	h.stripOwned(p)
	_, marg := h.seedPeerWithMarginalia(p, "Final holding")
	h.jumpToRow(warRow + 1)
	frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[other])

	code, body := h.payCost(p, planID, map[string]any{
		"opponent_id": h.tg.Players[e].ID, "choice": "break_asset", "marginalia_id": marg, "surrender": true,
	})
	require.Equalf(t, http.StatusOK, code, "the surrendering payment: %v", body)

	warA, err := h.q.GetWarByOriginPlan(context.Background(), planID)
	require.NoError(t, err)
	requireInWar(t, h, warA.ID, p, false)
	requireInWar(t, h, warB.ID, p, false)
	wars, err := h.q.ListActiveWarsByGame(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	require.Empty(t, wars, "both wars had only them on their side, so both are over")
	requireNoOpenClaims(t, h)
	assert.False(t, anyContains(warSystemPosts(t, h.q, h.tg.Game.ID), "may seize"),
		"nothing is left to seize, and the log doesn't say there is")
	sent := frames()
	assert.Equal(t, 2, countContaining(sent, model.EventWarPlayerSurrender), "a surrender per war: %v", sent)
	assert.Equal(t, 2, countContaining(sent, model.EventWarEnded), "an end per war: %v", sent)

	newMainCharacter(t, h, p)
	requireInWar(t, h, warB.ID, p, false)
	requireNoOpenClaims(t, h)
	require.NotEqual(t, model.RowStateAwaitSurrenderClaim, h.rowState().Kind)
}

// An opponent taking the last asset as spoils does the same, and closes the other
// opponent's claim for good: it doesn't come back with the new main character.
func TestMakeWarEmptied_BySpoilsLeavesTheOtherWarAndClosesEveryClaim(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	planID, p, e1, warRow := seedActiveWar(t, h)
	e2, other, ally := (p+2)%5, (p+3)%5, (p+4)%5
	warA, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	require.NoError(t, h.q.AddWarParticipant(ctx, dbgen.AddWarParticipantParams{
		WarID: warA.ID, PlayerID: h.tg.Players[e2].ID, Side: game.WarSideEnemy, JoinedAtRow: warRow,
	}))
	_, warB := addWar(t, h, warRow, []int{p, ally}, []int{other})
	h.stripOwned(p)
	_, marg := h.seedPeerWithMarginalia(p, "Tribute")
	spare := h.seedPeer(p, "The last thing they own")
	h.jumpToRow(warRow + 1)

	code, body := h.payCost(p, planID, map[string]any{
		"opponent_id": h.tg.Players[e1].ID, "choice": "break_asset", "marginalia_id": marg, "surrender": true,
	})
	require.Equalf(t, http.StatusOK, code, "surrender with something left: %v", body)
	requireInWar(t, h, warB.ID, p, true)

	take := func(claimant int, asset int64) (int, map[string]any) {
		return h.post(claimant, warRoute(planID, "take-surrender-asset"),
			map[string]any{"surrendered_id": h.tg.Players[p].ID, "asset_id": asset})
	}
	code, body = take(e1, spare)
	require.Equalf(t, http.StatusOK, code, "the first claimant takes it: %v", body)

	requireInWar(t, h, warB.ID, p, false)
	requireNoOpenClaims(t, h)
	rs := h.rowState()
	require.Equal(t, model.RowStateAwaitBattleCost, rs.Kind, "war B goes on without them")
	assert.NotContains(t, rs.ActingPlayerIDs, h.tg.Players[p].ID)

	payWhatIsOwed(t, h)
	newMainCharacter(t, h, p)
	requireInWar(t, h, warB.ID, p, false)
	requireNoOpenClaims(t, h)
	heir, err := h.q.GetMainCharacterByOwner(ctx, dbgen.GetMainCharacterByOwnerParams{
		GameID: h.tg.Game.ID, OwnerID: h.tg.Players[p].ID,
	})
	require.NoError(t, err)
	code, body = take(e2, heir.ID)
	require.Equalf(t, http.StatusConflict, code, "the second claim stays closed: %v", body)
}

// One war, two claimants, and the first take removes the last asset: the other claim is
// closed with no surrender to announce it, so the log says those spoils are lost.
func TestMakeWarEmptied_TheSecondClaimantIsToldTheSpoilsAreLost(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	planID, p, e1, warRow := seedActiveWar(t, h)
	e2 := (p + 2) % 5
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	require.NoError(t, h.q.AddWarParticipant(ctx, dbgen.AddWarParticipantParams{
		WarID: war.ID, PlayerID: h.tg.Players[e2].ID, Side: game.WarSideEnemy, JoinedAtRow: warRow,
	}))
	h.stripOwned(p)
	_, marg := h.seedPeerWithMarginalia(p, "Tribute")
	spare := h.seedPeer(p, "The last thing they own")
	h.jumpToRow(warRow + 1)
	code, body := h.payCost(p, planID, map[string]any{
		"opponent_id": h.tg.Players[e1].ID, "choice": "break_asset", "marginalia_id": marg, "surrender": true,
	})
	require.Equalf(t, http.StatusOK, code, "surrender with something left: %v", body)

	take := func(claimant int) (int, map[string]any) {
		return h.post(claimant, warRoute(planID, "take-surrender-asset"),
			map[string]any{"surrendered_id": h.tg.Players[p].ID, "asset_id": spare})
	}
	code, body = take(e1)
	require.Equalf(t, http.StatusOK, code, "the first claimant takes it: %v", body)

	posts := warSystemPosts(t, h.q, h.tg.Game.ID)
	i := indexContaining(posts, "spoils are lost")
	require.GreaterOrEqualf(t, i, 0, "the log says why the second claim went: %v", posts)
	assert.Contains(t, posts[i], playerDisplayName(ctx, h.q, h.tg.Players[p].ID)+" has nothing left to seize")
	assert.Contains(t, posts[i], playerDisplayName(ctx, h.q, h.tg.Players[e2].ID)+"'s spoils are lost")
	assert.NotContains(t, posts[i], playerDisplayName(ctx, h.q, h.tg.Players[e1].ID), "e1 got theirs")

	code, body = take(e2)
	require.Equalf(t, http.StatusConflict, code, "the closed claim: %v", body)
	assert.Contains(t, body["error"], "spoils are lost")
}

// A peace proposal everyone else has accepted: the one voter left is emptied elsewhere,
// which leaves nobody to vote, so the peace is agreed rather than left waiting.
func TestMakeWarEmptied_AProposalWithNobodyLeftToVoteIsAgreed(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, p, e, warRow := seedActiveWar(t, h)
	proposer, ally := (p+2)%5, (p+3)%5
	originB, warB := addWar(t, h, warRow, []int{p, ally}, []int{proposer})
	h.stripOwned(p)
	_, marg := h.seedPeerWithMarginalia(p, "Tribute")
	spare := h.seedPeer(p, "The last thing they own")
	h.jumpToRow(warRow + 1)

	code, body := h.payCost(p, planID, map[string]any{
		"opponent_id": h.tg.Players[e].ID, "choice": "break_asset", "marginalia_id": marg, "surrender": true,
	})
	require.Equalf(t, http.StatusOK, code, "surrender war A: %v", body)
	pinPowerRank(t, h, h.tg.Players[proposer].ID, 5)
	code, body = h.post(proposer, warRoute(originB, "propose-peace"), map[string]any{"terms": "A truce."})
	require.Equalf(t, http.StatusOK, code, "propose: %v", body)
	code, body = h.post(ally, warRoute(originB, "vote-peace"),
		map[string]any{"proposal_id": int64(body["proposal_id"].(float64)), "accepted": true})
	require.Equalf(t, http.StatusOK, code, "the ally accepts: %v", body)

	code, body = h.post(e, warRoute(planID, "take-surrender-asset"),
		map[string]any{"surrendered_id": h.tg.Players[p].ID, "asset_id": spare})
	require.Equalf(t, http.StatusOK, code, "take the last asset: %v", body)

	war, err := h.q.GetWarByOriginPlan(context.Background(), originB)
	require.NoError(t, err)
	require.Equal(t, warB.ID, war.ID)
	require.Equal(t, "ended", war.Status)
	require.Equal(t, game.WarEndPeace, *war.EndReason)
	treaties, err := h.q.ListTreaties(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	require.Len(t, treaties, 1, "the terms are kept like any agreed peace")
	require.NotEqual(t, model.RowStateAwaitBattleCost, h.rowState().Kind)
}

func indexContaining(xs []string, sub string) int {
	return slices.IndexFunc(xs, func(x string) bool { return strings.Contains(x, sub) })
}

func countContaining(xs []string, sub string) int {
	n := 0
	for _, x := range xs {
		if strings.Contains(x, sub) {
			n++
		}
	}
	return n
}
