//go:build integration

package handler

// plan_make_war_join_safety_integration_test.go — what join-war must not do under
// load or when refused: charge twice, join across something that holds the table,
// broadcast or reveal on a join that is then refused. Plus migration 062's two
// pending-joiner cases, and the proposer's debt to a joiner. The ordinary join
// cases are in plan_make_war_join_integration_test.go.

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// Two taps of the join button charge once. In turn the second is refused; at once,
// with different notes, exactly one request wins. The participant check, the window and
// the payments are one transaction that holds the war.
func TestMakeWarJoin_ADoubleSubmitChargesOnce(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	outIdx := (prepIdx + 2) % len(h.tg.Players)
	outID, enemyID := h.tg.Players[outIdx].ID, h.tg.Players[enemyIdx].ID
	_, margA := h.seedPeerWithMarginalia(outIdx, "First note")
	_, margB := h.seedPeerWithMarginalia(outIdx, "Second note")
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	h.jumpToRow(warRow + 1)
	join := warRoute(planID, "join-war")

	// In turn: the second says so and breaks nothing more.
	code, body := h.post(outIdx, join, joinBody(game.WarSideDeclarer, breakPay(enemyID, margA)))
	require.Equalf(t, http.StatusOK, code, "first: %v", body)
	code, body = h.post(outIdx, join, joinBody(game.WarSideDeclarer, breakPay(enemyID, margB)))
	require.Equalf(t, http.StatusConflict, code, "second: %v", body)
	require.Contains(t, body["error"], "already a participant")
	costs, err := h.q.ListBattleCostsByPayerForRow(ctx, dbgen.ListBattleCostsByPayerForRowParams{
		WarID: war.ID, RowNumber: warRow + 1, PayerID: outID,
	})
	require.NoError(t, err)
	require.Len(t, costs, 1, "charged once")
	torn := func(id int64) bool {
		m, err := h.q.GetMarginaliaByID(ctx, id)
		require.NoError(t, err)
		return m.IsTorn
	}
	require.True(t, torn(margA))
	require.False(t, torn(margB), "the second note was not torn")

	// At once, by a player who isn't in yet. A second outsider, so the first join
	// above doesn't make this one a refusal for being in already.
	out2Idx := (prepIdx + 3) % len(h.tg.Players)
	_, c1 := h.seedPeerWithMarginalia(out2Idx, "Other note one")
	_, c2 := h.seedPeerWithMarginalia(out2Idx, "Other note two")
	var wg sync.WaitGroup
	codes := make([]int, 2)
	for i, m := range []int64{c1, c2} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			codes[i], _ = h.post(out2Idx, join, joinBody(game.WarSideDeclarer, breakPay(enemyID, m)))
		}()
	}
	wg.Wait()
	require.ElementsMatch(t, []int{http.StatusOK, http.StatusConflict}, codes, "one wins, one is refused")
	require.NotEqual(t, torn(c1), torn(c2), "exactly one of the two notes was torn")
	costs, err = h.q.ListBattleCostsByPayerForRow(ctx, dbgen.ListBattleCostsByPayerForRowParams{
		WarID: war.ID, RowNumber: warRow + 1, PayerID: h.tg.Players[out2Idx].ID,
	})
	require.NoError(t, err)
	require.Len(t, costs, 1, "at once: charged once")
}

// The window is the game's cost step as well as this war's cost. With an open roll
// above the cost gate in the row chain, the war still owes but can't be joined, and
// nothing is charged.
func TestMakeWarJoin_RefusedWhileSomethingAboveTheCostGateHoldsTheTable(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	outIdx := (prepIdx + 2) % len(h.tg.Players)
	_, marg := h.seedPeerWithMarginalia(outIdx, "Joiner's note")
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	h.jumpToRow(warRow + 1)
	row := warRow + 1
	_, err = h.q.CreateDiceRoll(ctx, dbgen.CreateDiceRollParams{
		GameID: h.tg.Game.ID, RowNumber: &row, ActorID: h.tg.Players[prepIdx].ID,
		Difficulty: 4, Stage: stageDecideVote,
	})
	require.NoError(t, err)
	require.NotEqual(t, model.RowStateAwaitBattleCost, h.rowState().Kind, "a roll sits above the cost gate")

	listed := listedWar(t, h, outIdx, war.ID)
	require.Equal(t, false, listed["join_open"])
	code, body := h.post(outIdx, warRoute(planID, "join-war"), joinBody(game.WarSideDeclarer, breakPay(h.tg.Players[enemyIdx].ID, marg)))
	require.Equalf(t, http.StatusConflict, code, "join under an open roll: %v", body)
	require.Contains(t, body["error"], "something else has to be settled first")
	m, err := h.q.GetMarginaliaByID(ctx, marg)
	require.NoError(t, err)
	require.False(t, m.IsTorn)
	_, in := warParticipantSide(t, h, war.ID, h.tg.Players[outIdx].ID)
	require.False(t, in)
}

// A refused join tells no one anything and reveals nothing. The payments are all
// checked before the first is made, so a tear that would have been rolled back never
// reaches the table (the tear's event, and the grant of the asset's secrets to the
// tearer), and the joiner learns no secret from it. A good join, as the control,
// does both.
func TestMakeWarJoin_ARefusedJoinBroadcastsNothingAndGrantsNoSecret(t *testing.T) {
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
	e1, e2 := h.tg.Players[enemyIdx].ID, h.tg.Players[enemy2Idx].ID
	// The joiner's asset carries a secret written by someone else; tearing a note on it
	// is what would reveal it.
	asset, marg := h.seedPeerWithMarginalia(outIdx, "Keeper of secrets")
	secretID := h.seedSecret(asset, enemyIdx, "The vault is empty.")
	h.jumpToRow(warRow + 1)

	hb := h.manager.GetOrCreate(h.tg.Game.ID)
	client := hub.NewClient(hb, nil, h.tg.Players[prepIdx], slog.Default())
	require.True(t, hb.Register(client))
	drain := func() string {
		var sb strings.Builder
		for {
			select {
			case msg := <-client.Outbox():
				sb.Write(msg)
			default:
				return sb.String()
			}
		}
	}
	drain()

	// The same note for two opponents: refused whole.
	code, body := h.post(outIdx, warRoute(planID, "join-war"), joinBody(game.WarSideDeclarer, breakPay(e1, marg), breakPay(e2, marg)))
	require.Equalf(t, http.StatusConflict, code, "clash: %v", body)
	sent := drain()
	for _, ev := range []string{model.EventMarginaliaTorn, model.EventSecretVisibilityGrant, model.EventAssetDestroyed, model.EventWarPlayerJoined} {
		require.NotContainsf(t, sent, ev, "a refused join must not broadcast %s", ev)
	}
	visible, err := h.q.ListVisibleSecrets(ctx, dbgen.ListVisibleSecretsParams{
		AssetID: asset, PlayerID: h.tg.Players[outIdx].ID,
	})
	require.NoError(t, err)
	for _, sec := range visible {
		require.NotEqual(t, secretID, sec.ID, "a refused join must not reveal the secret")
	}

	// A good join does both: the tear is announced and the tearer is granted the secret.
	a1, a2 := h.seedPeer(outIdx, "Spare one"), h.seedPeer(outIdx, "Spare two")
	code, body = h.post(outIdx, warRoute(planID, "join-war"), joinBody(game.WarSideDeclarer, breakPay(e1, marg), leveragePay(e2, a1, a2)))
	require.Equalf(t, http.StatusOK, code, "good join: %v", body)
	sent = drain()
	require.Contains(t, sent, model.EventMarginaliaTorn)
	require.Contains(t, sent, model.EventSecretVisibilityGrant)
	h.assertSecretVisible("after a good join", asset, secretID, outIdx)
}

// Migration 062 tidies a pending joiner and drops no schema: one who paid nothing is
// removed, one who paid against some opponents is kept and made an ordinary
// participant. The column stays (a later migration drops it), unused.
func TestMigration062_PendingJoiners(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	nothingIdx, partIdx := (prepIdx+2)%5, (prepIdx+3)%5
	for _, idx := range []int{nothingIdx, partIdx} {
		require.NoError(t, h.q.AddWarParticipant(ctx, dbgen.AddWarParticipantParams{
			WarID: war.ID, PlayerID: h.tg.Players[idx].ID, Side: game.WarSideDeclarer, JoinedAtRow: warRow,
		}))
	}
	// Both pending, as the old join left them; one has made an entry payment.
	_, err = h.pool.Exec(ctx, `UPDATE war_participants SET entry_payment_complete = FALSE
		WHERE war_id = $1 AND player_id IN ($2, $3)`, war.ID, h.tg.Players[nothingIdx].ID, h.tg.Players[partIdx].ID)
	require.NoError(t, err)
	_, err = h.q.CreateBattleCost(ctx, dbgen.CreateBattleCostParams{
		WarID: war.ID, RowNumber: warRow + 1, PayerID: h.tg.Players[partIdx].ID,
		OpponentID: h.tg.Players[enemyIdx].ID, Choice: "break_asset", IsEntry: true,
	})
	require.NoError(t, err)

	up, err := os.ReadFile("../db/migrations/062_war_join_in_cost_step.up.sql")
	require.NoError(t, err)
	_, err = h.pool.Exec(ctx, string(up))
	require.NoError(t, err)

	_, kept := warParticipantSide(t, h, war.ID, h.tg.Players[partIdx].ID)
	_, gone := warParticipantSide(t, h, war.ID, h.tg.Players[nothingIdx].ID)
	require.True(t, kept, "paid some: stays in")
	require.False(t, gone, "paid nothing: sent back outside")
	var complete bool
	require.NoError(t, h.pool.QueryRow(ctx, `SELECT entry_payment_complete FROM war_participants
		WHERE war_id = $1 AND player_id = $2`, war.ID, h.tg.Players[partIdx].ID).Scan(&complete))
	require.True(t, complete, "and no one is half in: the old binary, still serving, agrees")
}

// An open peace proposal's proposer hasn't paid (proposing is their cost-of-battle
// choice, recorded only if the vote fails), so a joiner on the other side is owed
// their payment too, and the table waits on the voters, the joiner among them.
func TestMakeWarJoin_TheProposerOwesAgainstAJoinerOnTheOtherSide(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	outIdx := (prepIdx + 2) % len(h.tg.Players)
	prepID, enemyID, outID := h.tg.Players[prepIdx].ID, h.tg.Players[enemyIdx].ID, h.tg.Players[outIdx].ID
	_, outMarg := h.seedPeerWithMarginalia(outIdx, "Joiner's peer")
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	h.jumpToRow(warRow + 1)

	code, body := h.post(prepIdx, warRoute(planID, "propose-peace"), map[string]any{"terms": "Withdraw to the old border."})
	require.Equalf(t, http.StatusOK, code, "propose-peace: %v", body)

	// The joiner takes the enemy's side, so the proposer is their opponent.
	code, body = h.post(outIdx, warRoute(planID, "join-war"), joinBody(game.WarSideEnemy, breakPay(prepID, outMarg)))
	require.Equalf(t, http.StatusOK, code, "join: %v", body)

	owed, err := mwOutstandingCostsForGame(ctx, h.q, h.tg.Game.ID, warRow+1)
	require.NoError(t, err)
	require.Contains(t, owed[war.ID], game.BattleCostKey{PayerID: prepID, OpponentID: outID},
		"the proposer owes a payment against the joiner")
	h.assertWaitees("proposal open: the enemy and the joiner have yet to vote", model.RowStateAwaitBattleCost, enemyID, outID)
}
