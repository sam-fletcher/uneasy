//go:build integration

package handler

// plan_make_war_join_integration_test.go — an outsider joins a war under way only
// in the cost of battle, and joins and pays in one request (owner, 2026-11-30).
// Covers each refusal, the combined join-and-pay, an opponent who had already paid
// paying again against the joiner, a join during an open peace proposal, and the
// delay vote, which stays free.

import (
	"context"
	"net/http"
	"strconv"
	"testing"

	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

func joinBody(side int16, payments ...map[string]any) map[string]any {
	return map[string]any{"side": side, "payments": payments}
}

func breakPay(opponentID, marginaliaID int64) map[string]any {
	return map[string]any{"opponent_id": opponentID, "choice": "break_asset", "marginalia_id": marginaliaID}
}

func leveragePay(opponentID, a1, a2 int64) map[string]any {
	return map[string]any{"opponent_id": opponentID, "choice": "leverage_two", "asset_id_1": a1, "asset_id_2": a2}
}

// listedWar reads one war as GET /tables/{id}/wars serves it (the view the join
// chips are drawn from), for the player at idx.
func listedWar(t *testing.T, h *planLifecycle, idx int, warID int64) map[string]any {
	t.Helper()
	code, body := h.get(idx, "/api/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+"/wars")
	require.Equal(t, http.StatusOK, code)
	for _, w := range body["wars"].([]any) {
		if wm := w.(map[string]any); int64(wm["war_id"].(float64)) == warID {
			return wm
		}
	}
	t.Fatalf("war %d is not listed", warID)
	return nil
}

// warParticipantSide returns the side a player holds in the war, and whether they hold one.
func warParticipantSide(t *testing.T, h *planLifecycle, warID, playerID int64) (int16, bool) {
	t.Helper()
	p, err := h.q.GetWarParticipant(
		context.Background(),
		dbgen.GetWarParticipantParams{WarID: warID, PlayerID: playerID},
	)
	if err != nil {
		return 0, false
	}
	return p.Side, true
}

// A war that has broken out but whose cost of battle has not begun, and one whose
// cost this row has been paid, are both outside the window. The 409 names the row.
func TestMakeWarJoin_RefusedOutsideTheCostStep(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	outIdx := (prepIdx + 2) % len(h.tg.Players)
	_, marg := h.seedPeerWithMarginalia(outIdx, "Outsider's peer")
	enemyID := h.tg.Players[enemyIdx].ID
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)

	// The row the war breaks out on: the delay vote is over and no cost falls yet.
	code, body := h.post(outIdx, warRoute(planID, "join-war"), joinBody(game.WarSideDeclarer, breakPay(enemyID, marg)))
	require.Equalf(t, http.StatusConflict, code, "join on the war's own row: %v", body)
	require.Contains(t, body["error"], "start of row "+strconv.Itoa(int(warRow)+1))
	_, in := warParticipantSide(t, h, war.ID, h.tg.Players[outIdx].ID)
	require.False(t, in, "a refused join adds no one")

	// Several rows later the war is the same: it can't be joined between steps.
	// After the cost is paid, the step is over for the row.
	h.jumpToRow(warRow + 1)
	_, prepMarg := h.seedPeerWithMarginalia(prepIdx, "Declarer's peer")
	_, enemyMarg := h.seedPeerWithMarginalia(enemyIdx, "Enemy's peer")
	code, body = h.post(prepIdx, warRoute(planID, "pay-battle-cost"), map[string]any{
		"opponent_id": enemyID, "choice": "break_asset", "marginalia_id": prepMarg,
	})
	require.Equalf(t, http.StatusOK, code, "prep pays: %v", body)
	code, body = h.post(enemyIdx, warRoute(planID, "pay-battle-cost"), map[string]any{
		"opponent_id": h.tg.Players[prepIdx].ID, "choice": "break_asset", "marginalia_id": enemyMarg,
	})
	require.Equalf(t, http.StatusOK, code, "enemy pays: %v", body)

	code, body = h.post(outIdx, warRoute(planID, "join-war"), joinBody(game.WarSideDeclarer, breakPay(enemyID, marg)))
	require.Equalf(t, http.StatusConflict, code, "join after the step: %v", body)
	require.Contains(t, body["error"], "start of row "+strconv.Itoa(int(warRow)+2))

	// The war-state view says the same thing the refusal does.
	listed := listedWar(t, h, outIdx, war.ID)
	require.Equal(t, false, listed["join_open"])
	require.EqualValues(t, warRow+2, listed["next_join_row"])
}

// The window is open at the start of a row, and a join in it needs a payment
// against each opponent: no payment, the wrong opponent, a repeat and a payment
// that can't be made are each refused, and nothing is spent by a refused join.
func TestMakeWarJoin_InTheCostStep_EachRefusal(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	outIdx := (prepIdx + 2) % len(h.tg.Players)
	outID, enemyID, prepID := h.tg.Players[outIdx].ID, h.tg.Players[enemyIdx].ID, h.tg.Players[prepIdx].ID
	assetA, margA := h.seedPeerWithMarginalia(outIdx, "First peer")
	assetB, _ := h.seedPeerWithMarginalia(outIdx, "Second peer")
	_, otherMarg := h.seedPeerWithMarginalia(enemyIdx, "Someone else's peer")
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	h.jumpToRow(warRow + 1)

	join := warRoute(planID, "join-war")
	cases := []struct {
		name string
		body map[string]any
		code int
		want string
	}{
		{"no payment", joinBody(game.WarSideDeclarer), http.StatusBadRequest, "pay once against each opponent"},
		{
			"payment against an ally",
			joinBody(game.WarSideDeclarer, breakPay(prepID, margA)),
			http.StatusConflict,
			"not an active opposing participant",
		},
		{
			"payment against an outsider",
			joinBody(game.WarSideDeclarer, breakPay(h.tg.Players[(prepIdx+3)%5].ID, margA)),
			http.StatusConflict,
			"not an active opposing participant",
		},
		{
			"the same opponent twice",
			joinBody(game.WarSideDeclarer, breakPay(enemyID, margA), breakPay(enemyID, margA)),
			http.StatusBadRequest,
			"pay each opponent once",
		},
		{
			"someone else's marginalia",
			joinBody(game.WarSideDeclarer, breakPay(enemyID, otherMarg)),
			http.StatusForbidden,
			"marginalia must belong",
		},
		{
			"a leverage with one asset",
			joinBody(game.WarSideDeclarer, leveragePay(enemyID, assetA, 0)),
			http.StatusBadRequest,
			"two distinct assets",
		},
		{"a bad side", joinBody(3, breakPay(enemyID, margA)), http.StatusBadRequest, "side must be 1 or 2"},
		{
			"an unknown choice",
			joinBody(game.WarSideDeclarer, map[string]any{"opponent_id": enemyID, "choice": "pray"}),
			http.StatusBadRequest,
			"choice must be",
		},
	}
	for _, c := range cases {
		code, body := h.post(outIdx, join, c.body)
		require.Equalf(t, c.code, code, "%s: %v", c.name, body)
		require.Containsf(t, body["error"], c.want, c.name)
	}

	// Nothing was spent and no one joined by any of them.
	_, in := warParticipantSide(t, h, war.ID, outID)
	require.False(t, in)
	a, err := h.q.GetAssetByID(ctx, assetA)
	require.NoError(t, err)
	require.False(t, a.IsDestroyed)
	b, err := h.q.GetAssetByID(ctx, assetB)
	require.NoError(t, err)
	require.False(t, b.IsLeveraged)
}

// Two payments that fight over one asset are refused whole, before the first is
// made: against two opponents, the same marginalia, or a leverage on an asset an
// earlier payment has already destroyed.
func TestMakeWarJoin_PaymentsThatClashAreRefusedBeforeAnyIsMade(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	// A second enemy, so a joiner on the declarer side owes two payments.
	enemy2Idx := (prepIdx + 3) % len(h.tg.Players)
	outIdx := (prepIdx + 2) % len(h.tg.Players)
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	require.NoError(t, h.q.AddWarParticipant(ctx, dbgen.AddWarParticipantParams{
		WarID: war.ID, PlayerID: h.tg.Players[enemy2Idx].ID, Side: game.WarSideEnemy, JoinedAtRow: warRow,
	}))
	e1, e2 := h.tg.Players[enemyIdx].ID, h.tg.Players[enemy2Idx].ID
	assetA, margA := h.seedPeerWithMarginalia(outIdx, "Only note")
	assetB := h.seedPeer(outIdx, "Blank one")
	assetC := h.seedPeer(outIdx, "Blank two")
	h.jumpToRow(warRow + 1)
	join := warRoute(planID, "join-war")

	// Same marginalia twice.
	code, body := h.post(outIdx, join, joinBody(game.WarSideDeclarer, breakPay(e1, margA), breakPay(e2, margA)))
	require.Equalf(t, http.StatusConflict, code, "same marginalia: %v", body)
	require.Contains(t, body["error"], "already destroyed")

	// Leverage one asset in both payments.
	code, body = h.post(
		outIdx,
		join,
		joinBody(game.WarSideDeclarer, leveragePay(e1, assetB, assetC), leveragePay(e2, assetB, assetA)),
	)
	require.Equalf(t, http.StatusConflict, code, "same asset leveraged twice: %v", body)
	require.Contains(t, body["error"], "already leveraged")

	// Break the only note on A, then leverage A: the break destroyed it.
	code, body = h.post(
		outIdx,
		join,
		joinBody(game.WarSideDeclarer, breakPay(e1, margA), leveragePay(e2, assetA, assetB)),
	)
	require.Equalf(t, http.StatusConflict, code, "leverage a destroyed asset: %v", body)
	require.Contains(t, body["error"], "destroyed")

	for _, id := range []int64{assetA, assetB, assetC} {
		a, err := h.q.GetAssetByID(ctx, id)
		require.NoError(t, err)
		require.Falsef(t, a.IsDestroyed || a.IsLeveraged, "asset %d is untouched by a refused join", id)
	}
	_, in := warParticipantSide(t, h, war.ID, h.tg.Players[outIdx].ID)
	require.False(t, in)
}

// One request joins and pays: the joiner is a full participant at once, the
// payment is made and recorded against this row, and it is logged.
func TestMakeWarJoin_JoinsAndPaysInOneRequest(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	outIdx := (prepIdx + 2) % len(h.tg.Players)
	outID, enemyID := h.tg.Players[outIdx].ID, h.tg.Players[enemyIdx].ID
	assetA, margA := h.seedPeerWithMarginalia(outIdx, "Joiner's peer")
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	h.jumpToRow(warRow + 1)

	require.Equal(
		t,
		true,
		listedWar(t, h, outIdx, war.ID)["join_open"],
		"the cost step is open at the start of the row",
	)

	code, body := h.post(outIdx, warRoute(planID, "join-war"), joinBody(game.WarSideDeclarer, breakPay(enemyID, margA)))
	require.Equalf(t, http.StatusOK, code, "join and pay: %v", body)

	side, in := warParticipantSide(t, h, war.ID, outID)
	require.True(t, in)
	require.Equal(t, game.WarSideDeclarer, side)
	a, err := h.q.GetAssetByID(ctx, assetA)
	require.NoError(t, err)
	require.True(t, a.IsDestroyed, "the payment was made with the join")

	costs, err := h.q.ListBattleCostsByPayerForRow(ctx, dbgen.ListBattleCostsByPayerForRowParams{
		WarID: war.ID, RowNumber: warRow + 1, PayerID: outID,
	})
	require.NoError(t, err)
	require.Len(t, costs, 1)
	require.Equal(t, enemyID, costs[0].OpponentID)
	require.True(t, costs[0].IsEntry)

	// The joiner has paid this row's cost: they are not on the list of payers,
	// and the table is not waiting on them.
	owed, err := mwOutstandingCostsForGame(ctx, h.q, h.tg.Game.ID, warRow+1)
	require.NoError(t, err)
	for _, k := range owed[war.ID] {
		require.NotEqual(t, outID, k.PayerID, "the joiner owes nothing more this row")
	}

	require.True(t, anyContains(warSystemPosts(t, h.q, h.tg.Game.ID), "joined the war"), "the join is logged")
	require.True(t, anyContains(warSystemPosts(t, h.q, h.tg.Game.ID), "broke an asset"), "naming the payment")

	// Already in: a second join is refused.
	code, _ = h.post(outIdx, warRoute(planID, "join-war"), joinBody(game.WarSideEnemy))
	require.Equal(t, http.StatusConflict, code)
}

// A joiner who pays with leverage, against two opponents at once.
func TestMakeWarJoin_LeveragesAgainstSeveralOpponents(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	enemy2Idx := (prepIdx + 3) % len(h.tg.Players)
	outIdx := (prepIdx + 2) % len(h.tg.Players)
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	require.NoError(t, h.q.AddWarParticipant(ctx, dbgen.AddWarParticipantParams{
		WarID: war.ID, PlayerID: h.tg.Players[enemy2Idx].ID, Side: game.WarSideEnemy, JoinedAtRow: warRow,
	}))
	a1, a2, a3 := h.seedPeer(outIdx, "One"), h.seedPeer(outIdx, "Two"), h.seedPeer(outIdx, "Three")
	_, margB := h.seedPeerWithMarginalia(outIdx, "Four")
	h.jumpToRow(warRow + 1)

	e1, e2 := h.tg.Players[enemyIdx].ID, h.tg.Players[enemy2Idx].ID
	code, body := h.post(outIdx, warRoute(planID, "join-war"),
		joinBody(game.WarSideDeclarer, leveragePay(e1, a1, a2), breakPay(e2, margB)))
	require.Equalf(t, http.StatusOK, code, "join: %v", body)
	for _, id := range []int64{a1, a2} {
		a, err := h.q.GetAssetByID(ctx, id)
		require.NoError(t, err)
		require.Truef(t, a.IsLeveraged, "asset %d leveraged", id)
	}
	c, err := h.q.GetAssetByID(ctx, a3)
	require.NoError(t, err)
	require.False(t, c.IsLeveraged)
	costs, err := h.q.ListBattleCostsByPayerForRow(ctx, dbgen.ListBattleCostsByPayerForRowParams{
		WarID: war.ID, RowNumber: warRow + 1, PayerID: h.tg.Players[outIdx].ID,
	})
	require.NoError(t, err)
	require.Len(t, costs, 2, "one payment against each opponent")
}

// An opponent who already paid this row pays once more, against the joiner, and
// the table waits on them for it. The join doesn't make the joiner hold the step.
func TestMakeWarJoin_AnOpponentWhoPaidPaysAgainstTheJoiner(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	outIdx := (prepIdx + 2) % len(h.tg.Players)
	prepID, enemyID, outID := h.tg.Players[prepIdx].ID, h.tg.Players[enemyIdx].ID, h.tg.Players[outIdx].ID
	_, prepMarg := h.seedPeerWithMarginalia(prepIdx, "Declarer's peer")
	_, outMarg := h.seedPeerWithMarginalia(outIdx, "Joiner's peer")
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	h.jumpToRow(warRow + 1)

	// The declarer pays first (lowest power), against the enemy. The enemy is yet to pay.
	code, body := h.post(prepIdx, warRoute(planID, "pay-battle-cost"), map[string]any{
		"opponent_id": enemyID, "choice": "break_asset", "marginalia_id": prepMarg,
	})
	require.Equalf(t, http.StatusOK, code, "declarer pays: %v", body)

	// The outsider joins the enemy's side, paying the declarer.
	code, body = h.post(outIdx, warRoute(planID, "join-war"), joinBody(game.WarSideEnemy, breakPay(prepID, outMarg)))
	require.Equalf(t, http.StatusOK, code, "join: %v", body)

	// The declarer had paid; now they owe a payment against the joiner too. The
	// joiner owes nothing: their join was their payment.
	owed, err := mwOutstandingCostsForGame(ctx, h.q, h.tg.Game.ID, warRow+1)
	require.NoError(t, err)
	var got []game.BattleCostKey
	got = append(got, owed[war.ID]...)
	require.Contains(t, got, game.BattleCostKey{PayerID: prepID, OpponentID: outID},
		"the declarer pays once more, against the joiner")
	for _, k := range got {
		require.NotEqual(t, outID, k.PayerID, "the joiner is not a payer this row")
	}
}

// An outsider joins during an open peace proposal, and becomes a voter. Votes
// already cast stand, and the proposal is still open for the others.
func TestMakeWarJoin_DuringAnOpenPeaceProposal_JoinerVotes(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	outIdx := (prepIdx + 2) % len(h.tg.Players)
	prepID, enemyID, outID := h.tg.Players[prepIdx].ID, h.tg.Players[enemyIdx].ID, h.tg.Players[outIdx].ID
	_, outMarg := h.seedPeerWithMarginalia(outIdx, "Joiner's peer")
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	// An ally who hasn't voted yet, so the enemy's accept doesn't close the vote.
	allyIdx := (prepIdx + 3) % len(h.tg.Players)
	allyID := h.tg.Players[allyIdx].ID
	require.NoError(t, h.q.AddWarParticipant(ctx, dbgen.AddWarParticipantParams{
		WarID: war.ID, PlayerID: allyID, Side: game.WarSideDeclarer, JoinedAtRow: warRow,
	}))
	h.jumpToRow(warRow + 1)

	code, body := h.post(
		prepIdx,
		warRoute(planID, "propose-peace"),
		map[string]any{"terms": "Withdraw to the old border."},
	)
	require.Equalf(t, http.StatusOK, code, "propose-peace: %v", body)
	proposalID := int64(body["proposal_id"].(float64))
	code, body = h.post(
		enemyIdx,
		warRoute(planID, "vote-peace"),
		map[string]any{"proposal_id": proposalID, "accepted": true},
	)
	require.Equalf(t, http.StatusOK, code, "enemy accepts: %v", body)

	// Joining is open with a proposal on the table: the cost is still unpaid.
	require.Equal(t, true, listedWar(t, h, outIdx, war.ID)["join_open"])

	code, body = h.post(
		outIdx,
		warRoute(planID, "join-war"),
		joinBody(game.WarSideDeclarer, breakPay(enemyID, outMarg)),
	)
	require.Equalf(t, http.StatusOK, code, "join during a proposal: %v", body)

	// The proposal stands, the proposer's and the enemy's votes with it, and the
	// table now waits on the ally and the joiner.
	prop, err := h.q.GetOpenPeaceProposal(ctx, war.ID)
	require.NoError(t, err)
	votes, err := h.q.ListPeaceVotes(ctx, prop.ID)
	require.NoError(t, err)
	voted := map[int64]bool{}
	for _, v := range votes {
		voted[v.PlayerID] = v.Accepted
	}
	require.Equal(t, map[int64]bool{prepID: true, enemyID: true}, voted, "votes already cast stand")
	h.assertWaitees(
		"proposal open: the ally and the joiner have not voted",
		model.RowStateAwaitBattleCost,
		allyID,
		outID,
	)

	// The ally's accept leaves the joiner; the joiner's closes it: peace, with the
	// joiner a party to it.
	code, body = h.post(
		allyIdx,
		warRoute(planID, "vote-peace"),
		map[string]any{"proposal_id": proposalID, "accepted": true},
	)
	require.Equalf(t, http.StatusOK, code, "ally accepts: %v", body)
	h.assertWaitees("only the joiner is left", model.RowStateAwaitBattleCost, outID)
	code, body = h.post(
		outIdx,
		warRoute(planID, "vote-peace"),
		map[string]any{"proposal_id": proposalID, "accepted": true},
	)
	require.Equalf(t, http.StatusOK, code, "joiner accepts: %v", body)
	ended, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	require.Equal(t, "ended", ended.Status)
}

// An outsider who isn't in by the time the cost is paid waits for the next row:
// the step ends when its payers have paid, whoever is outside.
func TestMakeWarJoin_OutsidersNeverHoldTheStep(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	_, prepMarg := h.seedPeerWithMarginalia(prepIdx, "Declarer's peer")
	_, enemyMarg := h.seedPeerWithMarginalia(enemyIdx, "Enemy's peer")
	h.jumpToRow(warRow + 1)

	// Four other players sit outside the war; the table waits on the payer alone.
	h.assertWaitees("the first payer, and no outsider", model.RowStateAwaitBattleCost, h.tg.Players[prepIdx].ID)
	for _, p := range []struct {
		idx  int
		opp  int64
		marg int64
	}{{prepIdx, h.tg.Players[enemyIdx].ID, prepMarg}, {enemyIdx, h.tg.Players[prepIdx].ID, enemyMarg}} {
		code, body := h.post(p.idx, warRoute(planID, "pay-battle-cost"), map[string]any{
			"opponent_id": p.opp, "choice": "break_asset", "marginalia_id": p.marg,
		})
		require.Equalf(t, http.StatusOK, code, "pay: %v", body)
	}
	owed, err := mwOutstandingCostsForGame(ctx, h.q, h.tg.Game.ID, warRow+1)
	require.NoError(t, err)
	require.Empty(t, owed, "the step is over once its payers have paid")
}

// The delay vote is unchanged: joining is free, needs no payment, and puts the
// joiner in the vote.
func TestMakeWarJoin_DuringTheDelayVote_IsFree(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	prepIdx := h.focusPlayerIdx()
	enemyIdx := (prepIdx + 1) % len(h.tg.Players)
	outIdx := (prepIdx + 2) % len(h.tg.Players)
	notes := "A grievance"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanMakeWar,
		EnemyPlayerIDs:   []int64{h.tg.Players[enemyIdx].ID},
		PreparationNotes: &notes,
	})
	code, body := h.post(outIdx, warRoute(plan.ID, "join-war"), joinBody(game.WarSideEnemy))
	require.Equalf(t, http.StatusOK, code, "join in the delay vote: %v", body)

	war, err := h.q.GetWarByOriginPlan(ctx, plan.ID)
	require.NoError(t, err)
	side, in := warParticipantSide(t, h, war.ID, h.tg.Players[outIdx].ID)
	require.True(t, in)
	require.Equal(t, game.WarSideEnemy, side)
	mw := game.LoadMakeWarData(plan.ResolutionData)
	entries, err := h.q.ListRevealEntries(ctx, *mw.DelayRevealID)
	require.NoError(t, err)
	var voters []int64
	for _, e := range entries {
		voters = append(voters, e.PlayerID)
	}
	require.Contains(t, voters, h.tg.Players[outIdx].ID, "the joiner votes on the delay")
}

// A joiner needs a live asset for each opponent on the other side (RULINGS, Make War, owner
// 2026-12-17). The war state names the sides an outsider is short for; a join whose own
// break would leave them short is refused with nothing written or sent; a leveraged asset
// counts.
func TestMakeWarJoin_InTheCostStep_NeedsAnAssetPerOpponent(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	secondIdx, outIdx := (prepIdx+2)%len(h.tg.Players), (prepIdx+3)%len(h.tg.Players)
	outID, prepID := h.tg.Players[outIdx].ID, h.tg.Players[prepIdx].ID
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	require.NoError(t, h.q.AddWarParticipant(ctx, dbgen.AddWarParticipantParams{
		WarID: war.ID, PlayerID: h.tg.Players[secondIdx].ID, Side: game.WarSideEnemy, JoinedAtRow: warRow,
	}))
	h.stripOwned(outIdx)
	only, marg := h.seedPeerWithMarginalia(outIdx, "Only holding")
	h.jumpToRow(warRow + 1)

	// One asset: enough against the declarer alone, not against both enemies.
	require.Equal(t, []any{map[string]any{
		"player_id": float64(outID), "side": float64(game.WarSideDeclarer), "reason": msgTooFewAssetsToJoin,
	}}, shortEntries(listedWar(t, h, outIdx, war.ID), outID))
	code, resp := h.post(outIdx, warRoute(planID, "join-war"), joinBody(game.WarSideDeclarer))
	require.Equalf(t, http.StatusConflict, code, "short and offering nothing: %v", resp)
	require.Equal(t, msgTooFewAssetsToJoin, resp["error"], "told they are short, not how to pay")

	frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[enemyIdx])
	body := joinBody(game.WarSideEnemy, breakPay(prepID, marg))
	code, resp = h.post(outIdx, warRoute(planID, "join-war"), body)
	require.Equalf(t, http.StatusConflict, code, "the entry would destroy their only asset: %v", resp)
	require.Equal(t, msgTooFewAssetsToJoin, resp["error"])
	_, in := warParticipantSide(t, h, war.ID, outID)
	require.False(t, in, "a refused join adds no one")
	kept, err := h.q.GetAssetByID(ctx, only)
	require.NoError(t, err)
	require.False(t, kept.IsDestroyed, "and spends nothing")
	sent := frames()
	require.Lenf(t, sent, countContaining(sent, "presence."), "and tells nobody: %v", sent)

	spare := h.seedPeer(outIdx, "A spare")
	require.NoError(t, h.q.SetAssetLeveraged(ctx, dbgen.SetAssetLeveragedParams{ID: spare, IsLeveraged: true}))
	code, resp = h.post(outIdx, warRoute(planID, "join-war"), body)
	require.Equalf(t, http.StatusOK, code, "the leveraged spare counts: %v", resp)
}

// The free join in the delay vote asks for the same.
func TestMakeWarJoin_DuringTheDelayVote_NeedsAnAssetPerOpponent(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	prepIdx := h.focusPlayerIdx()
	enemyIdx, outIdx := (prepIdx+1)%len(h.tg.Players), (prepIdx+2)%len(h.tg.Players)
	notes := "A grievance"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanMakeWar,
		EnemyPlayerIDs:   []int64{h.tg.Players[enemyIdx].ID},
		PreparationNotes: &notes,
	})
	h.stripOwned(outIdx)

	code, body := h.post(outIdx, warRoute(plan.ID, "join-war"), joinBody(game.WarSideEnemy))
	require.Equalf(t, http.StatusConflict, code, "join with nothing: %v", body)
	require.Equal(t, msgTooFewAssetsToJoin, body["error"])
	war, err := h.q.GetWarByOriginPlan(ctx, plan.ID)
	require.NoError(t, err)
	_, in := warParticipantSide(t, h, war.ID, h.tg.Players[outIdx].ID)
	require.False(t, in)

	h.seedPeer(outIdx, "Something to stake")
	code, body = h.post(outIdx, warRoute(plan.ID, "join-war"), joinBody(game.WarSideEnemy))
	require.Equalf(t, http.StatusOK, code, "one asset for one opponent: %v", body)
}

// shortEntries is a listed war's short_to_join for one player.
func shortEntries(war map[string]any, playerID int64) []any {
	out := []any{}
	for _, e := range war["short_to_join"].([]any) {
		if e.(map[string]any)["player_id"] == float64(playerID) {
			out = append(out, e)
		}
	}
	return out
}
