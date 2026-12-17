//go:build integration

package handler

// plan_make_war_integration_test.go — end-to-end HTTP coverage for Make War's
// cost-of-battle mechanics and the plan.make_war action-log: the break_asset
// cost (canonical breakMarginalia auto-destroy), surrender + asset seizure,
// and peace proposal → unanimous accept → war end.

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

// ── Helpers ──────────────────────────────────────────────────────────────────

// warSystemPosts returns the bodies of all plan.make_war action-log posts.
func warSystemPosts(t *testing.T, q *dbgen.Queries, gameID int64) []string {
	t.Helper()
	posts, err := q.ListGamePosts(context.Background(), gameID)
	require.NoError(t, err)
	var out []string
	for _, p := range posts {
		if p.SystemCode != nil && *p.SystemCode == "plan.make_war" {
			out = append(out, p.Body)
		}
	}
	return out
}

// anyContains reports whether any string in xs contains sub.
func anyContains(xs []string, sub string) bool {
	for _, x := range xs {
		if strings.Contains(x, sub) {
			return true
		}
	}
	return false
}

// pinPowerRank forces playerID into a specific power rank by swapping slots
// with the current occupant (the (game,category,rank) row keys the slot).
func pinPowerRank(t *testing.T, h *planLifecycle, playerID int64, target int16) {
	t.Helper()
	ctx := context.Background()
	ranks, err := h.q.ListRankingsByGame(ctx, h.tg.Game.ID)
	require.NoError(t, err)

	var curRank int16
	var occupant *int64
	for _, r := range ranks {
		if r.Category != model.CategoryPower || r.PlayerID == nil {
			continue
		}
		if *r.PlayerID == playerID {
			curRank = r.Rank
		}
		if r.Rank == target {
			id := *r.PlayerID
			occupant = &id
		}
	}
	if curRank == target {
		return
	}
	pid := playerID
	require.NoError(t, h.q.UpsertRanking(ctx, dbgen.UpsertRankingParams{
		GameID: h.tg.Game.ID, PlayerID: &pid, Category: model.CategoryPower, Rank: target,
	}))
	if occupant != nil && curRank != 0 {
		require.NoError(t, h.q.UpsertRanking(ctx, dbgen.UpsertRankingParams{
			GameID: h.tg.Game.ID, PlayerID: occupant, Category: model.CategoryPower, Rank: curRank,
		}))
	}
}

// warRoute builds the /api/plans/{id}/{name} extra-route path.
func warRoute(planID int64, name string) string {
	return "/api/plans/" + strconv.FormatInt(planID, 10) + "/" + name
}

// seedActiveWar prepares a Make War from the focus player against the next
// player, pins power ranks so the preparer is up-next to pay cost of battle
// (lowest power = first in reverse power order), submits the delay reveal so
// the war becomes active, and returns the plan id, the preparer/enemy indices,
// and the war-start row.
func seedActiveWar(t *testing.T, h *planLifecycle) (planID int64, prepIdx, enemyIdx int, warStartRow int16) {
	t.Helper()
	prepIdx = h.focusPlayerIdx()
	enemyIdx = (prepIdx + 1) % len(h.tg.Players)
	enemyID := h.tg.Players[enemyIdx].ID

	notes := "The realm shall burn"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanMakeWar,
		EnemyPlayerIDs:   []int64{enemyID},
		PreparationNotes: &notes,
	})

	// Preparer = lowest power → first to pay in reverse power order.
	pinPowerRank(t, h, h.tg.Players[prepIdx].ID, 5)
	pinPowerRank(t, h, enemyID, 1)

	mw := game.LoadMakeWarData(plan.ResolutionData)
	require.NotNil(t, mw.DelayRevealID, "delay reveal should exist after prepare")
	revPath := "/api/reveals/" + strconv.FormatInt(*mw.DelayRevealID, 10) + "/submit"
	for _, idx := range []int{prepIdx, enemyIdx} {
		code, body := h.post(idx, revPath, map[string]any{"face": 2})
		require.Equalf(t, http.StatusOK, code, "reveal submit: %v", body)
	}

	refreshed, err := h.q.GetPlanByID(context.Background(), plan.ID)
	require.NoError(t, err)
	require.NotNil(t, refreshed.RowNumber, "war should have a row after delay reveal")
	return plan.ID, prepIdx, enemyIdx, *refreshed.RowNumber
}

// ── Tests ────────────────────────────────────────────────────────────────────

// TestMakeWarHTTP_DelayRevealHoldsRow: the row must NOT advance while the delay
// reveal is open — otherwise every participant's delay vote is skipped and the
// war silently lands one row late. The freshly-prepared war plan has a NULL
// row_number, so the per-row pending-plan checks miss it; rowAdvanceBlockReason
// catches it via openDelayRevealPlan. Regression test for that gate.
//
// (Unlike every other plan, declaring war does not auto-pass focus either: the
// declarer holds it until the reveal settles, since a declaration that lands
// past row 13 was never a preparation at all. See passFocusAfterDelayReveal.)
func TestMakeWarHTTP_DelayRevealHoldsRow(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()

	before, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	startRow := before.CurrentRow

	prepIdx := h.focusPlayerIdx()
	enemyIdx := (prepIdx + 1) % len(h.tg.Players)
	enemyID := h.tg.Players[enemyIdx].ID

	notes := "the row must hold"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanMakeWar,
		EnemyPlayerIDs:   []int64{enemyID},
		PreparationNotes: &notes,
	})

	// The reveal is open and the plan has no row yet.
	require.Nil(t, plan.RowNumber, "war plan should have no row until the reveal closes")

	// The row must not have advanced past the open reveal.
	afterPrep, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	require.Equal(t, startRow, afterPrep.CurrentRow,
		"row advanced past the open Make War delay reveal — the vote was skipped")

	// Row state should surface the open reveal so every client shows the vote.
	rs, err := ComputeRowState(ctx, h.q, h.tg.Game.ID)
	require.NoError(t, err)
	require.Equal(t, model.RowStateAwaitDelayReveal, rs.Kind,
		"row state should be await_delay_reveal while participants vote")
	require.NotNil(t, rs.PlanID)
	require.Equal(t, plan.ID, *rs.PlanID)

	// Submitting both faces of 2 → ceil(avg)=2 closes the reveal; the war then
	// lands at startRow+2, computed from the row that was correctly held.
	mw := game.LoadMakeWarData(plan.ResolutionData)
	require.NotNil(t, mw.DelayRevealID)
	revPath := "/api/reveals/" + strconv.FormatInt(*mw.DelayRevealID, 10) + "/submit"
	for _, idx := range []int{prepIdx, enemyIdx} {
		code, body := h.post(idx, revPath, map[string]any{"face": 2})
		require.Equalf(t, http.StatusOK, code, "reveal submit: %v", body)
	}

	refreshed, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	require.NotNil(t, refreshed.RowNumber, "war should have a row after the reveal closes")
	require.Equal(t, startRow+2, *refreshed.RowNumber,
		"war should land at the held row + voted delay")
}

// TestMakeWarHTTP_BreakAssetCost_DestroysAndLogs: paying the cost of battle via
// break_asset tears the marginalia (auto-destroying the asset when it was the
// last one) and logs the payment; the war-start beat is also logged.
func TestMakeWarHTTP_BreakAssetCost_DestroysAndLogs(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)

	// War-declared beat logged when the delay reveal resolved.
	require.True(t, anyContains(warSystemPosts(t, h.q, h.tg.Game.ID), "War breaks out"),
		"expected a War breaks out log post")

	assetA, margA := h.seedPeerWithMarginalia(prepIdx, "Frontline asset")
	h.jumpToRow(warRow + 1) // cost of battle is due the row after the war starts

	enemyID := h.tg.Players[enemyIdx].ID
	code, body := h.post(prepIdx, warRoute(planID, "pay-battle-cost"), map[string]any{
		"opponent_id":   enemyID,
		"choice":        "break_asset",
		"marginalia_id": margA,
	})
	require.Equalf(t, http.StatusOK, code, "pay-battle-cost: %v", body)

	ctx := context.Background()
	a, err := h.q.GetAssetByID(ctx, assetA)
	require.NoError(t, err)
	require.True(t, a.IsDestroyed, "breaking the last marginalia should destroy the asset")

	require.True(t, anyContains(warSystemPosts(t, h.q, h.tg.Game.ID), "broke an asset"),
		"expected a battle-cost log post")
}

// TestMakeWarHTTP_SurrenderSeizeAndEnd: paying with surrender ends the war,
// opens a claim, and the opponent seizes an asset — each beat logged.
func TestMakeWarHTTP_SurrenderSeizeAndEnd(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)

	_, margA := h.seedPeerWithMarginalia(prepIdx, "Sacrificed asset")
	seizable := h.seedPeer(prepIdx, "Spoils of war")
	h.jumpToRow(warRow + 1)

	prepID := h.tg.Players[prepIdx].ID
	enemyID := h.tg.Players[enemyIdx].ID

	// Preparer pays (break) and surrenders in the same call.
	code, body := h.post(prepIdx, warRoute(planID, "pay-battle-cost"), map[string]any{
		"opponent_id":   enemyID,
		"choice":        "break_asset",
		"marginalia_id": margA,
		"surrender":     true,
	})
	require.Equalf(t, http.StatusOK, code, "surrender pay: %v", body)

	ctx := context.Background()
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	require.Equal(t, "ended", war.Status, "war should end when a side fully surrenders")

	// Enemy seizes the surrendered player's other asset.
	code, body = h.post(enemyIdx, warRoute(planID, "take-surrender-asset"), map[string]any{
		"surrendered_id": prepID,
		"asset_id":       seizable,
	})
	require.Equalf(t, http.StatusOK, code, "take-surrender-asset: %v", body)

	got, err := h.q.GetAssetByID(ctx, seizable)
	require.NoError(t, err)
	require.Equal(t, enemyID, got.OwnerID, "seized asset should move to the claimant")

	posts := warSystemPosts(t, h.q, h.tg.Game.ID)
	require.True(t, anyContains(posts, "surrendered unconditionally"), "expected surrender log")
	require.True(t, anyContains(posts, "seized"), "expected asset-seized log")
	require.True(t, anyContains(posts, "war is over"), "expected war-ended log")
}

// A claim moves the asset like any other change of hands: every page is told its new
// owner, or a bystander's goes on showing it in the surrendered player's retinue. The
// asset's secret stays with those who may read it.
func TestMakeWarHTTP_SurrenderSeizeTellsEveryPageTheNewOwner(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	outsiderIdx := (prepIdx + 2) % 5
	_, margA := h.seedPeerWithMarginalia(prepIdx, "Sacrificed asset")
	seizable := h.seedPeer(prepIdx, "Spoils of war")
	const secret = "the spoils are counterfeit"
	h.seedSecret(seizable, prepIdx, secret)
	h.jumpToRow(warRow + 1)
	prepID, enemyID := h.tg.Players[prepIdx].ID, h.tg.Players[enemyIdx].ID
	code, body := h.post(prepIdx, warRoute(planID, "pay-battle-cost"), map[string]any{
		"opponent_id": enemyID, "choice": "break_asset", "marginalia_id": margA, "surrender": true,
	})
	require.Equalf(t, http.StatusOK, code, "surrender pay: %v", body)
	frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[outsiderIdx])
	before := len(frames())

	code, body = h.post(enemyIdx, warRoute(planID, "take-surrender-asset"), map[string]any{
		"surrendered_id": prepID, "asset_id": seizable,
	})
	require.Equalf(t, http.StatusOK, code, "take-surrender-asset: %v", body)

	type taken struct {
		Asset      dbgen.Asset `json:"asset"`
		OldOwnerID int64       `json:"old_owner_id"`
		NewOwnerID int64       `json:"new_owner_id"`
	}
	var takes []taken
	var grants []model.SecretVisibilityGrantPayload
	for _, f := range frames()[before:] {
		assert.NotContains(t, f, secret)
		var msg struct {
			Type    string          `json:"type"`
			Payload json.RawMessage `json:"payload"`
		}
		require.NoError(t, json.Unmarshal([]byte(f), &msg))
		switch msg.Type {
		case model.EventAssetTaken:
			var p taken
			require.NoError(t, json.Unmarshal(msg.Payload, &p))
			takes = append(takes, p)
		case model.EventSecretVisibilityGrant:
			var p model.SecretVisibilityGrantPayload
			require.NoError(t, json.Unmarshal(msg.Payload, &p))
			grants = append(grants, p)
		}
	}
	require.Len(t, takes, 1, "one asset.taken")
	assert.Equal(t, []int64{seizable, enemyID, prepID, enemyID},
		[]int64{takes[0].Asset.ID, takes[0].Asset.OwnerID, takes[0].OldOwnerID, takes[0].NewOwnerID})
	assert.Equal(t, []model.SecretVisibilityGrantPayload{{AssetID: seizable, PlayerID: enemyID}}, grants)

	visible := "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/secrets/visible"
	for idx, sees := range map[int]bool{enemyIdx: true, outsiderIdx: false} {
		code, body = h.get(idx, visible)
		require.Equalf(t, http.StatusOK, code, "visible secrets: %v", body)
		read, err := json.Marshal(body)
		require.NoError(t, err)
		assert.Equalf(t, sees, strings.Contains(string(read), secret), "player %d reads the secret", idx)
	}
}

// TestMakeWarHTTP_SurrenderWithNoClaimableAssets_RowCanAdvance reproduces the
// surrender-claim soft-lock: a player surrenders while owning zero non-destroyed
// assets (all spent paying the cost of battle), so the opponent's open claim can
// never be fulfilled via take-surrender-asset. The row-advance gate must not
// treat such an unfulfillable claim as outstanding, or the game can never
// advance the row.
func TestMakeWarHTTP_SurrenderWithNoClaimableAssets_RowCanAdvance(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	ctx := context.Background()

	prepID := h.tg.Players[prepIdx].ID
	enemyID := h.tg.Players[enemyIdx].ID

	// Strip the surrendering player down to a single claimable asset: destroy
	// every asset they currently own, then seed one peer carrying a marginalia
	// that the break_asset surrender payment will itself destroy. After paying,
	// the preparer owns zero non-destroyed assets.
	owned, err := h.q.ListAssetsByOwner(ctx, prepID)
	require.NoError(t, err)
	for _, a := range owned {
		require.NoError(t, h.q.DestroyAsset(ctx, a.ID))
	}
	_, margA := h.seedPeerWithMarginalia(prepIdx, "Final holding")

	h.jumpToRow(warRow + 1)

	// Preparer pays (break, destroying their last asset) and surrenders. The
	// lone enemy is on the other side, so the war ends and a single surrender
	// claim opens against the preparer.
	code, body := h.post(prepIdx, warRoute(planID, "pay-battle-cost"), map[string]any{
		"opponent_id":   enemyID,
		"choice":        "break_asset",
		"marginalia_id": margA,
		"surrender":     true,
	})
	require.Equalf(t, http.StatusOK, code, "surrender pay: %v", body)

	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	require.Equal(t, "ended", war.Status, "war should end when a side fully surrenders")

	// The soft-lock trigger: an open (unfulfilled) claim exists for the enemy…
	rawClaims, err := h.q.ListOpenSurrenderClaimsByWar(ctx, war.ID)
	require.NoError(t, err)
	require.Len(t, rawClaims, 1, "enemy should hold one open surrender claim")
	require.Equal(t, enemyID, rawClaims[0].ClaimantID)

	// …but the surrendered player has nothing left to seize.
	n, err := mwClaimableAssetCount(ctx, h.q, prepID)
	require.NoError(t, err)
	require.Zero(t, n, "surrendered player should own no non-destroyed assets")

	// The fix: the row-advance gate must not count an unfulfillable claim as
	// outstanding, so the row can advance.
	outstanding, err := mwOutstandingSurrenderClaimsForGame(ctx, h.q, h.tg.Game.ID)
	require.NoError(t, err)
	require.Empty(t, outstanding,
		"a claim against a player with no claimable assets must not block row advance")

	// The row state is the third reader of the claim set, and it names who the
	// Waiting On bar and the war takeover are for. It must agree too: a claim
	// with nothing to seize can't gate the row on a claimant nobody can serve.
	require.NotEqual(t, model.RowStateAwaitSurrenderClaim, h.rowState().Kind,
		"an unfulfillable claim must not hold the row state on await_surrender_claim")
	require.Empty(t, listedWarClaims(t, h, enemyIdx),
		"…and the war list has nothing to show for it either")

	// …and the war-state view must agree with the gate: the unfulfillable claim
	// is hidden so the panel doesn't render an actionable-looking surrender claim
	// that can never be acted on.
	wsRaw, err := h.q.ListOpenSurrenderClaimsByWar(ctx, war.ID)
	require.NoError(t, err)
	require.Len(t, wsRaw, 1, "underlying row still exists (unfulfilled)")
	ws, err := buildWarState(ctx, h.q, war)
	require.NoError(t, err)
	require.Empty(t, ws.OpenClaims,
		"war-state view must not surface an unfulfillable surrender claim")

	game, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	newRow, ended, err := advanceRowInner(ctx, h.q, h.manager, nil, &game)
	require.NoError(t, err, "row should advance despite the unfulfillable claim")
	require.False(t, ended)
	require.Equal(t, warRow+2, newRow, "row should advance past the surrender row")
}

// listedWarClaims returns, per war in GET /tables/{id}/wars, the origin plan id
// and the number of open claims it carries — what the client routes its play
// area from.
func listedWarClaims(t *testing.T, h *planLifecycle, viewerIdx int) map[int64]int {
	t.Helper()
	code, body := h.get(viewerIdx, "/api/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+"/wars")
	require.Equalf(t, http.StatusOK, code, "list wars: %v", body)
	out := map[int64]int{}
	for _, raw := range body["wars"].([]any) {
		w := raw.(map[string]any)
		out[int64(w["origin_plan_id"].(float64))] = len(w["open_claims"].([]any))
	}
	return out
}

// TestMakeWarHTTP_SurrenderEndedWar_ClaimStaysListed: a surrender that empties
// a side ends the war at the same moment it opens the claims, and the open
// claims keep the row gated on await_surrender_claim. The war list must keep
// returning that ended war, or the claimant's client has no war to render the
// seize form from and the row is stuck. Once the claim is taken the war drops
// out of the list.
func TestMakeWarHTTP_SurrenderEndedWar_ClaimStaysListed(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)

	_, margA := h.seedPeerWithMarginalia(prepIdx, "Sacrificed asset")
	seizable := h.seedPeer(prepIdx, "Spoils of war")
	h.jumpToRow(warRow + 1)

	prepID := h.tg.Players[prepIdx].ID
	enemyID := h.tg.Players[enemyIdx].ID

	code, body := h.post(prepIdx, warRoute(planID, "pay-battle-cost"), map[string]any{
		"opponent_id":   enemyID,
		"choice":        "break_asset",
		"marginalia_id": margA,
		"surrender":     true,
	})
	require.Equalf(t, http.StatusOK, code, "surrender pay: %v", body)

	war, err := h.q.GetWarByOriginPlan(context.Background(), planID)
	require.NoError(t, err)
	require.Equal(t, "ended", war.Status)
	require.Equal(t, model.RowStateAwaitSurrenderClaim, h.rowState().Kind,
		"the open claim still gates the row")

	// Every viewer gets the ended war, with the claim on it.
	for idx := range h.tg.Players {
		require.Equalf(t, map[int64]int{planID: 1}, listedWarClaims(t, h, idx),
			"player %d should see the ended war and its one open claim", idx)
	}

	code, body = h.post(enemyIdx, warRoute(planID, "take-surrender-asset"), map[string]any{
		"surrendered_id": prepID,
		"asset_id":       seizable,
	})
	require.Equalf(t, http.StatusOK, code, "take-surrender-asset: %v", body)

	require.Empty(t, listedWarClaims(t, h, enemyIdx),
		"a fulfilled claim leaves the ended war with nothing to show")
}

// TestMakeWarHTTP_EndedWarWithoutClaims_NotListed: an ended war with no open
// claim (peace, or a claim with nothing left to seize) is not listed.
func TestMakeWarHTTP_EndedWarWithoutClaims_NotListed(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, prepIdx, _, warRow := seedActiveWar(t, h)
	h.jumpToRow(warRow + 1)

	require.NoError(t, h.q.EndWar(context.Background(), dbgen.EndWarParams{
		ID: mustWarID(t, h, planID), EndReason: new("peace"), EndedAtRow: new(warRow + 1),
	}))
	require.Empty(t, listedWarClaims(t, h, prepIdx))
}

// TestMakeWarHTTP_ListWars_NeverRepeatsAWarWhileItEnds: GET /wars lists active
// wars plus an ended war that still owes a surrender claim. Read as two
// queries, a war that ended between them was in both groups and came back
// twice; the client then held it twice and a keyed {#each} over the war's plan
// threw, freezing the table (the 2026-11-08 nightly e2e failure). The list is
// one statement now, so a war that ends mid-read is listed once. This flips a
// war between its two states while polling the list.
func TestMakeWarHTTP_ListWars_NeverRepeatsAWarWhileItEnds(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	_, margA := h.seedPeerWithMarginalia(prepIdx, "Sacrificed asset")
	h.seedPeer(prepIdx, "Spoils of war")
	h.jumpToRow(warRow + 1)
	code, body := h.post(prepIdx, warRoute(planID, "pay-battle-cost"), map[string]any{
		"opponent_id":   h.tg.Players[enemyIdx].ID,
		"choice":        "break_asset",
		"marginalia_id": margA,
		"surrender":     true,
	})
	require.Equalf(t, http.StatusOK, code, "surrender pay: %v", body)
	warID := mustWarID(t, h, planID)
	require.Equal(t, map[int64]int{planID: 1}, listedWarClaims(t, h, prepIdx),
		"setup: the ended war is listed for its open claim")

	ctx, stop := context.WithCancel(context.Background())
	flipperDone := make(chan struct{})
	go func() {
		defer close(flipperDone)
		status := "active"
		for ctx.Err() == nil {
			_, _ = h.pool.Exec(ctx, "UPDATE wars SET status = $2 WHERE id = $1", warID, status)
			if status == "active" {
				status = "ended"
			} else {
				status = "active"
			}
		}
	}()
	t.Cleanup(func() { stop(); <-flipperDone })

	path := "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/wars"
	for i := range 400 {
		code, body := h.get(prepIdx, path)
		require.Equalf(t, http.StatusOK, code, "list wars: %v", body)
		wars := body["wars"].([]any)
		seen := map[int64]bool{}
		for _, raw := range wars {
			origin := int64(raw.(map[string]any)["origin_plan_id"].(float64))
			require.Falsef(t, seen[origin], "poll %d: war for plan %d listed twice: %v", i, origin, wars)
			seen[origin] = true
		}
	}
}

func mustWarID(t *testing.T, h *planLifecycle, planID int64) int64 {
	t.Helper()
	war, err := h.q.GetWarByOriginPlan(context.Background(), planID)
	require.NoError(t, err)
	return war.ID
}

// TestMakeWarHTTP_SurrenderClaimsShareOneAsset_LaterClaimDropsOutOfRowState: a
// surrender gives every opponent a claim, but the surrendered player may own
// fewer assets than there are claimants. Once the first claimant takes the only
// asset, the second's claim can never be fulfilled and must stop gating the
// row (it used to keep naming them until the row was advanced by hand).
//
// The second claim is inserted directly: seating a third combatant would mean
// a join and its payment, which is not what is under test.
func TestMakeWarHTTP_SurrenderClaimsShareOneAsset_LaterClaimDropsOutOfRowState(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	ctx := context.Background()

	prepID := h.tg.Players[prepIdx].ID
	enemyID := h.tg.Players[enemyIdx].ID
	thirdIdx := (enemyIdx + 1) % len(h.tg.Players)
	if thirdIdx == prepIdx {
		thirdIdx = (thirdIdx + 1) % len(h.tg.Players)
	}
	thirdID := h.tg.Players[thirdIdx].ID

	// Leave the preparer exactly one claimable asset after the payment.
	owned, err := h.q.ListAssetsByOwner(ctx, prepID)
	require.NoError(t, err)
	for _, a := range owned {
		require.NoError(t, h.q.DestroyAsset(ctx, a.ID))
	}
	_, margA := h.seedPeerWithMarginalia(prepIdx, "Sacrificed asset")
	onlyAsset := h.seedPeer(prepIdx, "The last thing they own")
	h.jumpToRow(warRow + 1)

	code, body := h.post(prepIdx, warRoute(planID, "pay-battle-cost"), map[string]any{
		"opponent_id":   enemyID,
		"choice":        "break_asset",
		"marginalia_id": margA,
		"surrender":     true,
	})
	require.Equalf(t, http.StatusOK, code, "surrender pay: %v", body)
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	require.NoError(t, h.q.CreateSurrenderClaim(ctx, dbgen.CreateSurrenderClaimParams{
		WarID: war.ID, SurrenderedID: prepID, ClaimantID: thirdID,
	}))
	h.assertWaitees("two claimants, one asset", model.RowStateAwaitSurrenderClaim, enemyID, thirdID)

	code, body = h.post(enemyIdx, warRoute(planID, "take-surrender-asset"), map[string]any{
		"surrendered_id": prepID,
		"asset_id":       onlyAsset,
	})
	require.Equalf(t, http.StatusOK, code, "take-surrender-asset: %v", body)

	require.NotEqual(t, model.RowStateAwaitSurrenderClaim, h.rowState().Kind,
		"the third player's claim has nothing left to seize and must not gate the row")
	require.Empty(t, listedWarClaims(t, h, thirdIdx))
}

// TestMakeWarHTTP_PeaceProposeAcceptEnds: the up-next payer proposes peace and a
// unanimous accept ends the war, logging both beats.
func TestMakeWarHTTP_PeaceProposeAcceptEnds(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	h.jumpToRow(warRow + 1)

	code, body := h.post(prepIdx, warRoute(planID, "propose-peace"), map[string]any{
		"terms": "White peace; both sides withdraw.",
	})
	require.Equalf(t, http.StatusOK, code, "propose-peace: %v", body)
	proposalID := int64(body["proposal_id"].(float64))

	code, body = h.post(enemyIdx, warRoute(planID, "vote-peace"), map[string]any{
		"proposal_id": proposalID,
		"accepted":    true,
	})
	require.Equalf(t, http.StatusOK, code, "vote-peace: %v", body)

	war, err := h.q.GetWarByOriginPlan(context.Background(), planID)
	require.NoError(t, err)
	require.Equal(t, "ended", war.Status, "unanimous accept should end the war")

	posts := warSystemPosts(t, h.q, h.tg.Game.ID)
	require.True(t, anyContains(posts, "proposed peace terms"), "expected peace-proposed log")
	require.True(t, anyContains(posts, "agreed to peace terms"), "expected peace-agreed log")
}

// TestMakeWarHTTP_ContinuingWar_NoCostAgainstSurrenderedOpponent is the
// integration-level regression for the cost-of-battle/surrendered-opponent bug
// (game.MissingBattleCosts). It builds a 2v2 war, surrenders one enemy while
// their ally fights on (war continues), then drives the real DB → mwSnapshotWar
// → MissingBattleCosts path and asserts no active player owes the cost of battle
// against the surrendered player. Pre-fix, the declarer side was charged a cost
// against the surrendered ally.
func TestMakeWarHTTP_ContinuingWar_NoCostAgainstSurrenderedOpponent(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	ctx := context.Background()

	// 1v1 active war via the real prepare + delay-reveal flow.
	planID, prepIdx, enemyIdx, warStartRow := seedActiveWar(t, h)
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)

	// The two unused players become allies, one per side.
	used := map[int]bool{prepIdx: true, enemyIdx: true}
	var allyIdxs []int
	for i := range h.tg.Players {
		if !used[i] {
			allyIdxs = append(allyIdxs, i)
		}
	}
	require.Len(t, allyIdxs, 2)

	// Read the seeded sides so allies join the correct ones.
	parts, err := h.q.ListWarParticipants(ctx, war.ID)
	require.NoError(t, err)
	sideOf := map[int64]int16{}
	for _, p := range parts {
		sideOf[p.PlayerID] = p.Side
	}
	prepSide := sideOf[h.tg.Players[prepIdx].ID]
	enemySide := sideOf[h.tg.Players[enemyIdx].ID]
	require.NotEqual(t, prepSide, enemySide, "preparer and enemy must be on opposite sides")

	declAlly := h.tg.Players[allyIdxs[0]].ID
	enemyAlly := h.tg.Players[allyIdxs[1]].ID
	require.NoError(t, h.q.AddWarParticipant(ctx, dbgen.AddWarParticipantParams{
		WarID: war.ID, PlayerID: declAlly, Side: prepSide, JoinedAtRow: warStartRow,
	}))
	require.NoError(t, h.q.AddWarParticipant(ctx, dbgen.AddWarParticipantParams{
		WarID: war.ID, PlayerID: enemyAlly, Side: enemySide, JoinedAtRow: warStartRow,
	}))

	// The enemy ally surrenders; the original enemy stays active → war continues.
	surRow := warStartRow
	require.NoError(t, h.q.SetWarParticipantSurrendered(ctx, dbgen.SetWarParticipantSurrenderedParams{
		WarID: war.ID, PlayerID: enemyAlly, SurrenderedAtRow: &surRow,
	}))

	// Precondition: the surrendered ally is a fully-joined participant (so it
	// appears in snap.Sides) — otherwise the test wouldn't exercise the bug.
	parts, err = h.q.ListWarParticipants(ctx, war.ID)
	require.NoError(t, err)
	var allyJoinedAndSurrendered bool
	for _, p := range parts {
		if p.PlayerID == enemyAlly {
			allyJoinedAndSurrendered = p.SurrenderedAtRow != nil
		}
	}
	require.True(t, allyJoinedAndSurrendered, "enemy ally must be joined and surrendered")

	// Cost of battle is due the row after the war started.
	costRow := warStartRow + 1
	require.NoError(t, h.q.SetCurrentRow(ctx, dbgen.SetCurrentRowParams{
		ID: h.tg.Game.ID, CurrentRow: costRow,
	}))

	costs, err := mwOutstandingCostsForGame(ctx, h.q, h.tg.Game.ID, costRow)
	require.NoError(t, err)
	keys := costs[war.ID]
	require.NotEmpty(t, keys, "active participants still owe cost of battle in a continuing war")

	// The fix: no one owes a cost against the surrendered ally.
	for _, k := range keys {
		require.NotEqualf(t, enemyAlly, k.OpponentID,
			"no active player should owe cost of battle against the surrendered ally (got %+v)", k)
	}
	// Sanity: the live cross-side opponent is still charged — the preparer owes a
	// cost against the still-active original enemy.
	owedAgainstLiveEnemy := false
	for _, k := range keys {
		if k.PayerID == h.tg.Players[prepIdx].ID && k.OpponentID == h.tg.Players[enemyIdx].ID {
			owedAgainstLiveEnemy = true
		}
	}
	require.True(t, owedAgainstLiveEnemy, "active opponents are still charged the cost of battle")
}

// TestMakeWarHTTP_EnemyNotInGameRejected covers mwHandler.ValidatePreparation's
// membership check after it stopped asking GetPlayerByID per declared enemy and
// started resolving the whole list against one GetPlayersByGame. The check that
// used to be "the row exists AND its game_id matches" is now "the id is in this
// game's roster" — the same rule, so a real player from another table must
// still be refused, and refused by id.
func TestMakeWarHTTP_EnemyNotInGameRejected(t *testing.T) {
	h := newPlanLifecycle(t, 3)

	other := newTestGame(t, h.q, 2)
	outsider := other.Players[0].ID

	notes := "War on a stranger"
	path := "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/prepare-plan"
	h.finishTurnScene(h.focusPlayerIdx())
	code, body := h.post(h.focusPlayerIdx(), path, PreparePlanRequest{
		PlanType:         model.PlanMakeWar,
		EnemyPlayerIDs:   []int64{outsider},
		PreparationNotes: &notes,
	})
	require.Equal(t, http.StatusBadRequest, code, "a player from another game is not a declarable enemy")
	require.Contains(t, body["error"], "is not in this game")
	require.Contains(t, body["error"], strconv.FormatInt(outsider, 10),
		"the message names the offending id")

	// A well-formed declaration against a real table-mate still goes through, so
	// the rejection above isn't the roster lookup failing open in both
	// directions.
	prepIdx := h.focusPlayerIdx()
	enemyID := h.tg.Players[(prepIdx+1)%len(h.tg.Players)].ID
	code, body = h.post(prepIdx, path, PreparePlanRequest{
		PlanType:         model.PlanMakeWar,
		EnemyPlayerIDs:   []int64{enemyID},
		PreparationNotes: &notes,
	})
	require.Equalf(t, http.StatusCreated, code, "declaring war on a table-mate: %v", body)
}

// ── Peace vote: who the Waiting On bar names ────────────────────────────────

// findWarPost returns the first plan.make_war post whose body contains sub.
func findWarPost(t *testing.T, q *dbgen.Queries, gameID int64, sub string) dbgen.ScenePost {
	t.Helper()
	posts, err := q.ListGamePosts(context.Background(), gameID)
	require.NoError(t, err)
	for _, p := range posts {
		if p.SystemCode != nil && *p.SystemCode == "plan.make_war" && strings.Contains(p.Body, sub) {
			return p
		}
	}
	require.FailNowf(t, "no matching war post", "no plan.make_war post contains %q", sub)
	return dbgen.ScenePost{}
}

// TestMakeWarHTTP_PeaceVote_NamesTheVoters: with a peace proposal open, the
// cost-of-battle gate waits on the players who must vote, not on the payers.
// It used to keep naming the payers, so the person holding Accept / Reject was
// shown a Waiting On bar naming the other two players. Walks the whole life of
// a proposal: open → one accept → one reject, asserting the set at each step.
func TestMakeWarHTTP_PeaceVote_NamesTheVoters(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)

	// A third participant, on the declarer side, so there are two voters and the
	// set changes as each one answers.
	allyIdx := (prepIdx + 2) % len(h.tg.Players)
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	require.NoError(t, h.q.AddWarParticipant(ctx, dbgen.AddWarParticipantParams{
		WarID: war.ID, PlayerID: h.tg.Players[allyIdx].ID, Side: game.WarSideDeclarer, JoinedAtRow: warRow,
	}))
	prep, enemy, ally := h.tg.Players[prepIdx].ID, h.tg.Players[enemyIdx].ID, h.tg.Players[allyIdx].ID
	h.jumpToRow(warRow + 1)

	// Payment is strictly ordered, so the bar names the one player who can pay.
	front := warFrontPayer(t, h, war.ID)
	h.assertWaitees("before any proposal, the next payer", model.RowStateAwaitBattleCost, front)

	code, body := h.post(
		prepIdx,
		warRoute(planID, "propose-peace"),
		map[string]any{"terms": "Withdraw to the old border."},
	)
	require.Equalf(t, http.StatusOK, code, "propose-peace: %v", body)
	proposalID := int64(body["proposal_id"].(float64))
	h.assertWaitees("proposal open: the proposer already accepted, so only the other two",
		model.RowStateAwaitBattleCost, enemy, ally)

	code, body = h.post(
		enemyIdx,
		warRoute(planID, "vote-peace"),
		map[string]any{"proposal_id": proposalID, "accepted": true},
	)
	require.Equalf(t, http.StatusOK, code, "vote-peace accept: %v", body)
	h.assertWaitees("one accept in: only the remaining voter", model.RowStateAwaitBattleCost, ally)

	code, body = h.post(
		allyIdx,
		warRoute(planID, "vote-peace"),
		map[string]any{"proposal_id": proposalID, "accepted": false},
	)
	require.Equalf(t, http.StatusOK, code, "vote-peace reject: %v", body)
	h.assertWaitees("rejected: the gate goes back to the next payer", model.RowStateAwaitBattleCost, front)

	// A rejection used to leave no trace at all — no post, so the proposer was
	// never told. It must name both parties, and sit on the row being played.
	post := findWarPost(t, h.q, h.tg.Game.ID, "rejected")
	require.Contains(t, post.Body, "peace terms")
	require.NotNil(t, post.RowNumber)
	require.Equal(t, warRow+1, *post.RowNumber, "anchored to the row being played, not the war's row")
	require.Contains(t, post.Body, "@@"+strconv.FormatInt(prep, 10)+"|", "names the proposer")
	require.Contains(t, post.Body, "@@"+strconv.FormatInt(ally, 10)+"|", "names the rejecter")
}

// TestMakeWarHTTP_PeaceVote_AcceptIsLogged: an accepting vote posts a line naming
// the voter and the proposer, as a rejection does. It used to post nothing, so a
// returning player could not see who had agreed so far. Pressing Accept twice (or
// the proposer accepting their own terms again) must not post a second line.
func TestMakeWarHTTP_PeaceVote_AcceptIsLogged(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)

	// A third participant so the first accept leaves the vote open.
	allyIdx := (prepIdx + 2) % len(h.tg.Players)
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	require.NoError(t, h.q.AddWarParticipant(ctx, dbgen.AddWarParticipantParams{
		WarID: war.ID, PlayerID: h.tg.Players[allyIdx].ID, Side: game.WarSideDeclarer, JoinedAtRow: warRow,
	}))
	prep, enemy := h.tg.Players[prepIdx].ID, h.tg.Players[enemyIdx].ID
	h.jumpToRow(warRow + 1)

	code, body := h.post(
		prepIdx,
		warRoute(planID, "propose-peace"),
		map[string]any{"terms": "Withdraw to the old border."},
	)
	require.Equalf(t, http.StatusOK, code, "propose-peace: %v", body)
	proposalID := int64(body["proposal_id"].(float64))
	vote := map[string]any{"proposal_id": proposalID, "accepted": true}

	// The proposer's own acceptance comes with the proposal; it is not a second line.
	code, body = h.post(prepIdx, warRoute(planID, "vote-peace"), vote)
	require.Equalf(t, http.StatusOK, code, "proposer re-accepts: %v", body)
	require.False(
		t,
		anyContains(warSystemPosts(t, h.q, h.tg.Game.ID), "accepted"),
		"the proposer's own acceptance is not logged again",
	)

	code, body = h.post(enemyIdx, warRoute(planID, "vote-peace"), vote)
	require.Equalf(t, http.StatusOK, code, "vote-peace accept: %v", body)
	require.Equal(t, "open", body["status"], "the ally has not voted, so the proposal stays open")

	post := findWarPost(t, h.q, h.tg.Game.ID, "accepted")
	require.Contains(t, post.Body, "peace terms")
	require.NotNil(t, post.RowNumber)
	require.Equal(t, warRow+1, *post.RowNumber, "anchored to the row being played, not the war's row")
	require.Contains(t, post.Body, "@@"+strconv.FormatInt(enemy, 10)+"|", "names the voter")
	require.Contains(t, post.Body, "@@"+strconv.FormatInt(prep, 10)+"|", "names the proposer")

	code, body = h.post(enemyIdx, warRoute(planID, "vote-peace"), vote)
	require.Equalf(t, http.StatusOK, code, "vote-peace accept again: %v", body)
	count := 0
	for _, p := range warSystemPosts(t, h.q, h.tg.Game.ID) {
		if strings.Contains(p, "accepted") {
			count++
		}
	}
	require.Equal(t, 1, count, "a repeated accept must not post a second line")
}

// twoWarsFixture is what twoWarsOwing seeds: war A (the harness's, between the focus
// player and the next) and a younger war B between two other players, on the row after
// both began, so both owe the cost of battle.
type twoWarsFixture struct {
	planID, originB   int64
	prepIdx, enemyIdx int
	warA, warB        dbgen.War
	bDecl, bEnemy     dbgen.Player
	warRow            int16
}

func twoWarsOwing(t *testing.T, h *planLifecycle) twoWarsFixture {
	t.Helper()
	ctx := context.Background()
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	bDecl := h.tg.Players[(prepIdx+2)%len(h.tg.Players)]
	bEnemy := h.tg.Players[(prepIdx+3)%len(h.tg.Players)]
	origin := createPlanOnRow(t, h.q, &h.tg.Game, &bDecl, model.PlanMakeWar, model.CategoryPower, warRow)
	require.NoError(t, h.q.SetPlanStatus(ctx, dbgen.SetPlanStatusParams{ID: origin.ID, Status: model.PlanResolved}))
	warB, err := h.q.CreateWar(
		ctx,
		dbgen.CreateWarParams{GameID: h.tg.Game.ID, OriginPlanID: origin.ID, StartedAtRow: warRow},
	)
	require.NoError(t, err)
	for p, side := range map[int64]int16{bDecl.ID: game.WarSideDeclarer, bEnemy.ID: game.WarSideEnemy} {
		require.NoError(t, h.q.AddWarParticipant(ctx, dbgen.AddWarParticipantParams{
			WarID: warB.ID, PlayerID: p, Side: side, JoinedAtRow: warRow,
		}))
	}
	warA, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	h.jumpToRow(warRow + 1)
	return twoWarsFixture{
		planID: planID, originB: origin.ID, prepIdx: prepIdx, enemyIdx: enemyIdx,
		warA: warA, warB: warB, bDecl: bDecl, bEnemy: bEnemy, warRow: warRow,
	}
}

// TestMakeWarHTTP_TwoWars_PayOneAtATime: the game waits on one step at a time
// (RULINGS, Make War). With two wars owing the cost of battle on the row, the
// older war pays first: Waiting On names that war's next payer alone, the younger
// war's payer and peace proposer are refused (409, saying why), and an open peace
// proposal in the older war holds its own war's turn, so the younger still waits.
// Once the older war is settled the younger war's payer is owed.
func TestMakeWarHTTP_TwoWars_PayOneAtATime(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	f := twoWarsOwing(t, h)
	planID, prepIdx, enemyIdx, originB := f.planID, f.prepIdx, f.enemyIdx, f.originB
	warA, warB, bEnemy := f.warA, f.warB, f.bEnemy

	// One payer in all: the older war's. (Before this, each war named its own.)
	frontA, frontB := warFrontPayer(t, h, warA.ID), warFrontPayer(t, h, warB.ID)
	require.NotEqual(t, frontA, frontB, "the two wars owe different payers")
	h.assertWaitees("older war pays first", model.RowStateAwaitBattleCost, frontA)
	require.NotNil(t, h.rowState().WarID)
	assert.Equal(t, warA.ID, *h.rowState().WarID, "the row state names the older war")

	// The younger war's payer and proposer are refused while the older war owes.
	bIdx := pdPlayerIdx(t, h, frontB)
	code, body := h.post(bIdx, warRoute(originB, "pay-battle-cost"),
		map[string]any{"opponent_id": h.tg.Players[(bIdx+1)%5].ID, "choice": "break_asset"})
	require.Equalf(t, http.StatusConflict, code, "younger war pays first: %v", body)
	assert.Contains(t, body["error"], "older war pays its cost of battle first")
	code, body = h.post(bIdx, warRoute(originB, "propose-peace"), map[string]any{"terms": "A truce."})
	require.Equalf(t, http.StatusConflict, code, "younger war proposes peace first: %v", body)
	assert.Contains(t, body["error"], "older war pays its cost of battle first")

	// An outsider joining the younger war in the cost step stays open: nobody else is
	// owed that move, so it doesn't count as a second step.
	outIdx := (prepIdx + 4) % len(h.tg.Players)
	_, margO := h.seedPeerWithMarginalia(outIdx, "Joiner's peer")
	code, body = h.post(
		outIdx,
		warRoute(originB, "join-war"),
		joinBody(game.WarSideDeclarer, breakPay(bEnemy.ID, margO)),
	)
	require.Equalf(t, http.StatusOK, code, "an outsider joins the younger war while the older pays: %v", body)
	h.assertWaitees("still the older war's payer", model.RowStateAwaitBattleCost, frontA)

	// An open proposal in the older war holds its own war's turn: its voters are
	// owed, the younger war's payer still isn't.
	code, body = h.post(prepIdx, warRoute(planID, "propose-peace"), map[string]any{"terms": "A truce."})
	require.Equalf(t, http.StatusOK, code, "propose-peace in the older war: %v", body)
	proposalID := int64(body["proposal_id"].(float64))
	h.assertWaitees("older war voting", model.RowStateAwaitBattleCost, h.tg.Players[enemyIdx].ID)

	// Peace ends the older war; only then is the younger war's payer owed.
	code, body = h.post(
		enemyIdx,
		warRoute(planID, "vote-peace"),
		map[string]any{"proposal_id": proposalID, "accepted": true},
	)
	require.Equalf(t, http.StatusOK, code, "vote-peace accept: %v", body)
	h.assertWaitees("older war settled", model.RowStateAwaitBattleCost, frontB)
	assert.Equal(t, warB.ID, *h.rowState().WarID)
}

// warFrontPayer is the player first in a war's reverse-power payment queue this
// row — the only one the pay route will take a payment from.
func warFrontPayer(t *testing.T, h *planLifecycle, warID int64) int64 {
	t.Helper()
	game, err := h.q.GetGameByID(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	owed, err := mwOutstandingCostsForGame(context.Background(), h.q, h.tg.Game.ID, game.CurrentRow)
	require.NoError(t, err)
	require.NotEmpty(t, owed[warID], "the war owes a payment this row")
	return owed[warID][0].PayerID
}

// ── Action-log gaps ─────────────────────────────────────────────────────────

// TestMakeWarHTTP_DelayRevealIsAnnounced: the faces and the resulting delay are
// logged when the reveal closes. Before, the table watched a hidden vote and
// was never told what it revealed or why the war lands where it does.
func TestMakeWarHTTP_DelayRevealIsAnnounced(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	before, err := h.q.GetGameByID(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	_, _, _, warRow := seedActiveWar(t, h) // both players reveal a 2 → delay 2

	post := findWarPost(t, h.q, h.tg.Game.ID, "The delay is revealed")
	require.Equal(t, 2, strings.Count(post.Body, "showed 2"), "both faces are listed: %s", post.Body)
	require.Contains(t, post.Body, "delay of 2")
	require.Contains(t, post.Body, "row "+strconv.Itoa(int(warRow)))
	require.NotNil(t, post.RowNumber)
	require.Equal(t, before.CurrentRow, *post.RowNumber, "the reveal happened on the row being played")
}

// TestMakeWarHTTP_CostOfBattlePostsAnchorToThePaidRow: the cost is paid on a
// row long after the war's own, so its post belongs there. Anchoring to
// plan.RowNumber filed every later payment under the declaration row.
func TestMakeWarHTTP_CostOfBattlePostsAnchorToThePaidRow(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	_, marg := h.seedPeerWithMarginalia(prepIdx, "Frontline asset")

	paidRow := warRow + 3 // well after the war began
	h.jumpToRow(paidRow)
	code, body := h.post(prepIdx, warRoute(planID, "pay-battle-cost"), map[string]any{
		"opponent_id": h.tg.Players[enemyIdx].ID, "choice": "break_asset", "marginalia_id": marg,
	})
	require.Equalf(t, http.StatusOK, code, "pay-battle-cost: %v", body)

	post := findWarPost(t, h.q, h.tg.Game.ID, "to pay the cost of battle")
	require.NotNil(t, post.RowNumber)
	require.Equal(t, paidRow, *post.RowNumber)
	require.NotEqual(t, warRow, *post.RowNumber, "not the war's own row")
}

// A proposal left open in a younger war (a game parked before this rule) is not voted
// on while an older war pays: it holds nobody's turn, so the vote is refused and nobody
// in it is named. Once the older war is settled its voters are owed, and may vote.
func TestMakeWarHTTP_TwoWars_YoungerProposalWaits(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	f := twoWarsOwing(t, h)
	frontA := warFrontPayer(t, h, f.warA.ID)

	prop, err := h.q.CreatePeaceProposal(ctx, dbgen.CreatePeaceProposalParams{
		WarID: f.warB.ID, ProposerID: f.bDecl.ID, Terms: "A truce.",
	})
	require.NoError(t, err)
	require.NoError(t, h.q.UpsertPeaceVote(ctx, dbgen.UpsertPeaceVoteParams{
		ProposalID: prop.ID, PlayerID: f.bDecl.ID, Accepted: true,
	}))
	bEnemyIdx := pdPlayerIdx(t, h, f.bEnemy.ID)

	h.assertWaitees("only the older war's payer", model.RowStateAwaitBattleCost, frontA)
	code, body := h.post(
		bEnemyIdx,
		warRoute(f.originB, "vote-peace"),
		map[string]any{"proposal_id": prop.ID, "accepted": true},
	)
	require.Equalf(t, http.StatusConflict, code, "the younger war's vote waits: %v", body)
	assert.Contains(t, body["error"], "older war pays its cost of battle first")
	state, err := buildWarState(ctx, h.q, f.warB)
	require.NoError(t, err)
	assert.True(t, state.WaitsOnOlderWar, "the younger war's state says it waits")

	// The older war ends in peace; the younger war's open proposal now holds the turn.
	code, body = h.post(f.prepIdx, warRoute(f.planID, "propose-peace"), map[string]any{"terms": "Another."})
	require.Equalf(t, http.StatusOK, code, "propose-peace in the older war: %v", body)
	code, body = h.post(f.enemyIdx, warRoute(f.planID, "vote-peace"),
		map[string]any{"proposal_id": int64(body["proposal_id"].(float64)), "accepted": true})
	require.Equalf(t, http.StatusOK, code, "older war's peace: %v", body)
	h.assertWaitees("the younger war's voters", model.RowStateAwaitBattleCost, f.bEnemy.ID)
	code, body = h.post(
		bEnemyIdx,
		warRoute(f.originB, "vote-peace"),
		map[string]any{"proposal_id": prop.ID, "accepted": true},
	)
	require.Equalf(t, http.StatusOK, code, "the vote is open now: %v", body)
}

// mwOutstandingCostsForGame is the costs still owed on a row, reading the active
// wars itself.
func mwOutstandingCostsForGame(
	ctx context.Context,
	q *dbgen.Queries,
	gameID int64,
	row int16,
) (map[int64][]game.BattleCostKey, error) {
	wars, err := q.ListActiveWarsByGame(ctx, gameID)
	if err != nil {
		return nil, err
	}
	return mwOutstandingCostsForWars(ctx, q, gameID, wars, row)
}

// mwOutstandingSurrenderClaimsForGame is the surrender claims that still hold the
// row, reading the open claims itself.
func mwOutstandingSurrenderClaimsForGame(
	ctx context.Context,
	q *dbgen.Queries,
	gameID int64,
) ([]dbgen.WarSurrenderClaim, error) {
	claims, err := q.ListOpenSurrenderClaimsByGame(ctx, gameID)
	if err != nil {
		return nil, err
	}
	return mwFulfillableSurrenderClaims(ctx, q, claims)
}
