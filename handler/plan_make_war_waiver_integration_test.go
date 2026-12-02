//go:build integration

package handler

// plan_make_war_waiver_integration_test.go — a cost-of-battle payment owed by a
// payer who owns nothing is waived, and the log says so once (RULINGS, Make War,
// owner 2026-12-01). The payer is re-derived as owning nothing on every read; the
// log line posts once however many readers and writers get there at the same time.

import (
	"context"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

const waiverPhrase = "nothing left to give"

// waiverFixture is a war of three: the preparer (declarer) against two enemies, with
// ranks pinned so the preparer pays first, then the second enemy, then the first.
type waiverFixture struct {
	planID                int64
	prepIdx, e1Idx, e2Idx int
	prep, e1, e2          int64
	firstOpp, secondOpp   int64 // the preparer's payments, in the order owed (ascending id)
	warRow                int16
}

func seedWaiverWar(t *testing.T, h *planLifecycle) waiverFixture {
	t.Helper()
	prepIdx := h.focusPlayerIdx()
	e1Idx, e2Idx := (prepIdx+1)%len(h.tg.Players), (prepIdx+2)%len(h.tg.Players)
	prep, e1, e2 := h.tg.Players[prepIdx].ID, h.tg.Players[e1Idx].ID, h.tg.Players[e2Idx].ID

	notes := "The realm shall burn"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanMakeWar,
		EnemyPlayerIDs:   []int64{e1, e2},
		PreparationNotes: &notes,
	})
	pinPowerRank(t, h, prep, 5)
	pinPowerRank(t, h, e1, 1)
	pinPowerRank(t, h, e2, 2)

	mw := game.LoadMakeWarData(plan.ResolutionData)
	require.NotNil(t, mw.DelayRevealID)
	revPath := "/api/reveals/" + strconv.FormatInt(*mw.DelayRevealID, 10) + "/submit"
	for _, idx := range []int{prepIdx, e1Idx, e2Idx} {
		code, body := h.post(idx, revPath, map[string]any{"face": 2})
		require.Equalf(t, http.StatusOK, code, "reveal submit: %v", body)
	}
	refreshed, err := h.q.GetPlanByID(context.Background(), plan.ID)
	require.NoError(t, err)
	require.NotNil(t, refreshed.RowNumber)

	f := waiverFixture{
		planID: plan.ID, prepIdx: prepIdx, e1Idx: e1Idx, e2Idx: e2Idx,
		prep: prep, e1: e1, e2: e2, warRow: *refreshed.RowNumber,
		firstOpp: min(e1, e2), secondOpp: max(e1, e2),
	}
	return f
}

// strip destroys everything players[idx] owns, main character included (a board
// the play can reach once a row's cost of battle has taken it).
func (h *planLifecycle) strip(idx int) {
	h.t.Helper()
	owned, err := h.q.ListAssetsByOwner(context.Background(), h.tg.Players[idx].ID)
	require.NoError(h.t, err)
	for _, a := range owned {
		require.NoError(h.t, h.q.DestroyAsset(context.Background(), a.ID))
	}
}

// waiverPosts returns the war-log lines that say a payment was waived.
func waiverPosts(t *testing.T, h *planLifecycle) []string {
	t.Helper()
	var out []string
	for _, p := range warSystemPosts(t, h.q, h.tg.Game.ID) {
		if strings.Contains(p, waiverPhrase) {
			out = append(out, p)
		}
	}
	return out
}

func markOf(id int64) string { return "@@" + strconv.FormatInt(id, 10) + "|" }

// refused counts a 403 or a 409 as the one refusal: either says "not yours to pay".
func isRefusal(code int) bool { return code == http.StatusForbidden || code == http.StatusConflict }

func (h *planLifecycle) payBreak(idx int, planID, opponentID, marginaliaID int64) (int, map[string]any) {
	return h.post(idx, warRoute(planID, "pay-battle-cost"), map[string]any{
		"opponent_id": opponentID, "choice": "break_asset", "marginalia_id": marginaliaID,
	})
}

// loadAsEveryReader touches the paths a player's browser does: the row state, the
// table state and the war list.
func (h *planLifecycle) loadAsEveryReader(idx int) {
	h.t.Helper()
	gid := strconv.FormatInt(h.tg.Game.ID, 10)
	for _, p := range []string{"/state", "/wars"} {
		code, _ := h.get(idx, "/api/tables/"+gid+p)
		require.Equal(h.t, http.StatusOK, code, p)
	}
	_ = h.rowState()
}

func (h *planLifecycle) requireRowAdvances(want int16) {
	h.t.Helper()
	g, err := h.q.GetGameByID(context.Background(), h.tg.Game.ID)
	require.NoError(h.t, err)
	newRow, ended, err := advanceRowInner(context.Background(), h.q, h.manager, nil, &g)
	require.NoError(h.t, err, "the row advances once every payment is made or waived")
	require.False(h.t, ended)
	require.Equal(h.t, want, newRow)
}

// The last asset breaks on the first of the preparer's two payments, and the second is
// waived: the log says so once, Waiting On moves straight to the next payer, and the row
// can advance once everyone else has paid.
func TestMakeWarWaiver_LastAssetBreaksOnTheFirstOfTwoPayments(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	f := seedWaiverWar(t, h)
	h.strip(f.prepIdx)
	_, marg := h.seedPeerWithMarginalia(f.prepIdx, "Last holding")
	_, margE2 := h.seedPeerWithMarginalia(f.e2Idx, "Second enemy's holding")
	_, margE1 := h.seedPeerWithMarginalia(f.e1Idx, "First enemy's holding")
	h.jumpToRow(f.warRow + 1)

	h.assertWaitees("the preparer pays first", model.RowStateAwaitBattleCost, f.prep)
	assert.Empty(t, waiverPosts(t, h), "nothing is waived while the preparer still has an asset")

	code, body := h.payBreak(f.prepIdx, f.planID, f.firstOpp, marg)
	require.Equalf(t, http.StatusOK, code, "the first payment: %v", body)

	h.assertWaitees("past the waived payer", model.RowStateAwaitBattleCost, f.e2)
	lines := waiverPosts(t, h)
	require.Len(t, lines, 1, "one line, for the one payment waived: %v", lines)
	assert.Contains(t, lines[0], markOf(f.prep), "names the payer")
	assert.Contains(t, lines[0], markOf(f.secondOpp), "names the opponent they would have paid")
	assert.NotContains(t, lines[0], markOf(f.firstOpp), "not the opponent they did pay")

	// Every reader gets the same answer, and none of them posts it again.
	for _, idx := range []int{f.prepIdx, f.e1Idx, f.e2Idx, (f.e2Idx + 1) % 5} {
		h.loadAsEveryReader(idx)
	}
	require.Len(t, waiverPosts(t, h), 1, "loading the table never repeats the line")

	// The preparer can't pay the waived payment, and the war still counts them in.
	code, body = h.payBreak(f.prepIdx, f.planID, f.secondOpp, marg)
	require.Truef(t, isRefusal(code), "a waived payment is refused: %d %v", code, body)
	side, in := warParticipantSide(t, h, mustWarID(t, h, f.planID), f.prep)
	require.True(t, in)
	require.Equal(t, game.WarSideDeclarer, side)

	for _, pay := range []struct {
		idx  int
		marg int64
	}{{f.e2Idx, margE2}, {f.e1Idx, margE1}} {
		code, body = h.payBreak(pay.idx, f.planID, f.prep, pay.marg)
		require.Equalf(t, http.StatusOK, code, "an enemy pays the preparer: %v", body)
	}
	require.Len(t, waiverPosts(t, h), 1)
	h.requireRowAdvances(f.warRow + 2)
}

// A payer who owns nothing when the row begins owes neither payment: the row state skips
// them, each waived payment is logged once, they are refused if they try to pay, and they
// still sit on their side (a peace vote is theirs to give).
func TestMakeWarWaiver_APayerWhoOwnsNothingAtTheStartOfTheRow(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	f := seedWaiverWar(t, h)
	h.strip(f.prepIdx)
	_, margE2 := h.seedPeerWithMarginalia(f.e2Idx, "Second enemy's holding")
	_, margE1 := h.seedPeerWithMarginalia(f.e1Idx, "First enemy's holding")
	h.jumpToRow(f.warRow + 1)

	h.assertWaitees("the first payer who has something to give", model.RowStateAwaitBattleCost, f.e2)
	lines := waiverPosts(t, h)
	require.Len(t, lines, 2, "one line per waived payment: %v", lines)
	for _, opp := range []int64{f.e1, f.e2} {
		assert.Truef(t, slices.ContainsFunc(lines, func(l string) bool {
			return strings.Contains(l, markOf(f.prep)) && strings.Contains(l, markOf(opp))
		}), "a line names the payer and %d", opp)
	}
	h.loadAsEveryReader(f.prepIdx)
	h.loadAsEveryReader(f.e1Idx)
	require.Len(t, waiverPosts(t, h), 2, "a second load posts nothing")

	code, body := h.payBreak(f.prepIdx, f.planID, f.firstOpp, 0)
	require.Truef(t, isRefusal(code), "they have nothing to pay with, and nothing owed: %d %v", code, body)

	// They remain a voter on a peace proposal the front payer makes.
	code, body = h.post(f.e2Idx, warRoute(f.planID, "propose-peace"), map[string]any{"terms": "A truce."})
	require.Equalf(t, http.StatusOK, code, "propose-peace: %v", body)
	h.assertWaitees("the waived payer still votes", model.RowStateAwaitBattleCost, f.prep, f.e1)
	propID := int64(body["proposal_id"].(float64))
	code, body = h.post(f.prepIdx, warRoute(f.planID, "vote-peace"), map[string]any{"proposal_id": propID, "accepted": false})
	require.Equalf(t, http.StatusOK, code, "the waived payer rejects: %v", body)
	h.assertWaitees("one rejection ends the vote; payment goes on", model.RowStateAwaitBattleCost, f.e2)

	code, body = h.payBreak(f.e2Idx, f.planID, f.prep, margE2)
	require.Equalf(t, http.StatusOK, code, "e2 pays: %v", body)
	code, body = h.payBreak(f.e1Idx, f.planID, f.prep, margE1)
	require.Equalf(t, http.StatusOK, code, "e1 pays: %v", body)
	require.Len(t, waiverPosts(t, h), 2)
	h.requireRowAdvances(f.warRow + 2)
}

// With two wars the older pays first, and a waiver in the older war lets the younger war's
// payer go next. Its lines are posted once, and the younger war is not held up by them.
func TestMakeWarWaiver_TwoWars_TheOlderWarsWaiverLetsTheYoungerPay(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	f := twoWarsOwing(t, h)
	// Both of the older war's payers own nothing.
	h.strip(f.prepIdx)
	h.strip(f.enemyIdx)
	frontB := warFrontPayer(t, h, f.warB.ID)
	frontBIdx := pdPlayerIdx(t, h, frontB)
	otherB := f.bDecl.ID
	if otherB == frontB {
		otherB = f.bEnemy.ID
	}
	_, margB := h.seedPeerWithMarginalia(frontBIdx, "Younger war's holding")

	h.assertWaitees("the older war is waived, so the younger war's payer is next", model.RowStateAwaitBattleCost, frontB)
	require.NotNil(t, h.rowState().WarID)
	assert.Equal(t, f.warB.ID, *h.rowState().WarID, "the row state now names the younger war")
	lines := waiverPosts(t, h)
	require.Len(t, lines, 2, "both of the older war's payments, once each: %v", lines)
	h.loadAsEveryReader(frontBIdx)
	require.Len(t, waiverPosts(t, h), 2)

	// The younger war is not refused for waiting on the older.
	code, body := h.payBreak(frontBIdx, f.originB, otherB, margB)
	require.Equalf(t, http.StatusOK, code, "the younger war's payer pays: %v", body)
}

// Two clients load the table at the same moment, again and again: each waived payment is
// posted once, not once per client.
func TestMakeWarWaiver_PostsOnceUnderConcurrentLoads(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	f := seedWaiverWar(t, h)
	h.strip(f.prepIdx)
	_, _ = h.seedPeerWithMarginalia(f.e2Idx, "Second enemy's holding")
	h.jumpToRow(f.warRow + 1)

	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := range 12 {
		idx := i % len(h.tg.Players)
		wg.Go(func() {
			<-start
			for range 3 {
				_, err := ComputeRowState(context.Background(), h.q, h.tg.Game.ID)
				assert.NoError(t, err)
				_, _ = h.get(idx, "/api/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+"/state")
			}
		})
	}
	close(start)
	wg.Wait()
	require.Len(t, waiverPosts(t, h), 2, "one line for each of the preparer's two waived payments")
}

// The payment that breaks the last asset and the loads that land while it does: a reader
// must never see the asset gone and the payment still unpaid, or it would waive a payment
// that is being made. Exactly one line, and it is for the second payment.
func TestMakeWarWaiver_PostsOnceWhileThePaymentLands(t *testing.T) {
	const rounds = 4
	for round := range rounds {
		h := newPlanLifecycle(t, 5)
		f := seedWaiverWar(t, h)
		h.strip(f.prepIdx)
		_, marg := h.seedPeerWithMarginalia(f.prepIdx, "Last holding")
		h.jumpToRow(f.warRow + 1)

		stop := make(chan struct{})
		var readers sync.WaitGroup
		for i := range 6 {
			idx := i % len(h.tg.Players)
			readers.Go(func() {
				for {
					select {
					case <-stop:
						return
					default:
					}
					_, err := ComputeRowState(context.Background(), h.q, h.tg.Game.ID)
					assert.NoError(t, err)
					_, _ = h.get(idx, "/api/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+"/wars")
				}
			})
		}
		code, body := h.payBreak(f.prepIdx, f.planID, f.firstOpp, marg)
		close(stop)
		readers.Wait()
		require.Equalf(t, http.StatusOK, code, "round %d: the payment: %v", round, body)

		lines := waiverPosts(t, h)
		require.Lenf(t, lines, 1, "round %d: %v", round, lines)
		assert.Contains(t, lines[0], markOf(f.secondOpp), "round %d: the line is for the second payment", round)
		assert.NotContains(t, lines[0], markOf(f.firstOpp), "round %d: not the one that was paid", round)

		costs, err := h.q.ListBattleCostsByPayerForRow(context.Background(), dbgen.ListBattleCostsByPayerForRowParams{WarID: mustWarID(t, h, f.planID), RowNumber: f.warRow + 1, PayerID: f.prep})
		require.NoError(t, err)
		require.Lenf(t, costs, 1, "round %d: the payment is recorded once", round)
	}
}

// An outsider joins in the cost step while other clients load the table. The join holds the
// war's row lock for its whole transaction and reads the row state inside it, which settles
// waivers; a reader settling the same pair at the same moment must not leave the two
// waiting on each other (the claim's foreign key to the war needs a lock the join holds,
// while the join's own claim waits on the reader's uncommitted one).
func TestMakeWarWaiver_AJoinAndTheLoadsAroundItDoNotDeadlock(t *testing.T) {
	const rounds = 8
	for round := range rounds {
		h := newPlanLifecycle(t, 5)
		f := seedWaiverWar(t, h)
		h.strip(f.prepIdx)
		_, _ = h.seedPeerWithMarginalia(f.e2Idx, "Second enemy's holding")
		outIdx := (f.prepIdx + 3) % len(h.tg.Players)
		_, m1 := h.seedPeerWithMarginalia(outIdx, "Joiner's first holding")
		_, m2 := h.seedPeerWithMarginalia(outIdx, "Joiner's second holding")
		h.jumpToRow(f.warRow + 1)

		var wg sync.WaitGroup
		start := make(chan struct{})
		for i := range 6 {
			idx := i % len(h.tg.Players)
			wg.Go(func() {
				<-start
				for range 3 {
					_, _ = h.get(idx, "/api/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+"/state")
					_, _ = h.get(idx, "/api/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+"/wars")
				}
			})
		}
		var code int
		var body map[string]any
		wg.Go(func() {
			<-start
			code, body = h.post(outIdx, warRoute(f.planID, "join-war"),
				joinBody(game.WarSideDeclarer, breakPay(f.firstOpp, m1), breakPay(f.secondOpp, m2)))
		})
		close(start)
		wg.Wait()
		require.Equalf(t, http.StatusOK, code, "round %d: the join: %v", round, body)
		// Each waived payment is logged once, joiner's pairs included: the preparer owns
		// nothing, so they owe neither enemy, and nobody else's waiver changes.
		require.Lenf(t, waiverPosts(t, h), 2, "round %d: %v", round, waiverPosts(t, h))
	}
}

// The table plays one payment at a time, so a waiver is logged when the queue reaches it,
// not before. Here the preparer owns nothing but is not first to pay: an enemy who is
// ahead of them surrenders, and spoils come before costs, so the preparer takes an asset
// and owes after all. "Nothing left to give" must never have been logged for them, and a
// waived payer is still a claimant and still on their side (the war goes on).
func TestMakeWarWaiver_ALaterPayerWhoSeizesSpoilsIsNeverWaived(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	ctx := context.Background()
	f := seedWaiverWar(t, h)
	allyIdx := (f.prepIdx + 3) % len(h.tg.Players)
	ally := h.tg.Players[allyIdx].ID
	require.NoError(t, h.q.AddWarParticipant(ctx, dbgen.AddWarParticipantParams{
		WarID: mustWarID(t, h, f.planID), PlayerID: ally, Side: game.WarSideDeclarer, JoinedAtRow: f.warRow,
	}))
	// e1 pays first, then the preparer, then the ally, then e2.
	pinPowerRank(t, h, f.e1, 5)
	pinPowerRank(t, h, f.prep, 4)
	pinPowerRank(t, h, ally, 3)
	pinPowerRank(t, h, f.e2, 2)
	h.strip(f.prepIdx)
	_, margE1 := h.seedPeerWithMarginalia(f.e1Idx, "First enemy's holding")
	h.jumpToRow(f.warRow + 1)

	h.assertWaitees("the enemy ahead of them pays first", model.RowStateAwaitBattleCost, f.e1)
	require.Empty(t, waiverPosts(t, h), "the preparer's payments haven't come up: not logged")

	code, body := h.post(f.e1Idx, warRoute(f.planID, "pay-battle-cost"), map[string]any{
		"opponent_id": f.prep, "choice": "break_asset", "marginalia_id": margE1, "surrender": true,
	})
	require.Equalf(t, http.StatusOK, code, "e1 pays and surrenders: %v", body)
	war, err := h.q.GetWarByOriginPlan(ctx, f.planID)
	require.NoError(t, err)
	require.Equal(t, "active", war.Status, "the other enemy is still in it: the war goes on")
	h.assertWaitees("both of the surrendered player's opponents hold a claim, the preparer among them",
		model.RowStateAwaitSurrenderClaim, f.prep, ally)
	require.Empty(t, waiverPosts(t, h))

	owned, err := h.q.ListAssetsByOwner(ctx, f.e1)
	require.NoError(t, err)
	var spoils []int64
	for _, a := range owned {
		if !a.IsDestroyed && !a.IsMainCharacter {
			spoils = append(spoils, a.ID)
		}
	}
	require.GreaterOrEqual(t, len(spoils), 2, "the surrendered player has spoils to take")
	for i, idx := range []int{f.prepIdx, allyIdx} {
		code, body = h.post(idx, warRoute(f.planID, "take-surrender-asset"),
			map[string]any{"surrendered_id": f.e1, "asset_id": spoils[i]})
		require.Equalf(t, http.StatusOK, code, "take the spoils: %v", body)
	}

	// The preparer owns an asset now, so their payment against the other enemy is owed.
	h.assertWaitees("the preparer owes after all", model.RowStateAwaitBattleCost, f.prep)
	require.Empty(t, waiverPosts(t, h), "and it was never logged as waived")
}

// Whichever reader finds a waiver reaches the open tables with it: here the reader is a
// plain GET of the table state, not the request that changed anything.
func TestMakeWarWaiver_ALoadThatFindsAWaiverLogsItLiveToOpenTables(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	f := seedWaiverWar(t, h)
	h.strip(f.prepIdx)
	_, _ = h.seedPeerWithMarginalia(f.e2Idx, "Second enemy's holding")
	h.jumpToRow(f.warRow + 1)
	frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[f.e1Idx])

	code, _ := h.get(f.e1Idx, "/api/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+"/state")
	require.Equal(t, http.StatusOK, code)
	live := 0
	for _, fr := range frames() {
		if strings.Contains(fr, waiverPhrase) {
			live++
		}
	}
	require.Equal(t, 2, live, "both waived payments reached an open table as they were logged")
}

// mwOutstandingCostsForGame aggregates outstanding costs across every active war in the game
// on `row`: war_id → owed payments. Production reads them through the row-state snapshot or
// the advance gate; the tests ask for them directly.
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

// A join reads the row state inside its transaction and can still be refused afterwards
// (here: one note torn for two opponents). A transaction that may roll back must not log or
// broadcast the waivers it reaches, or open tables keep a line that never happened and the
// next reader posts it again: it would show twice until a reload. The load after the refusal
// logs each line once, live.
func TestMakeWarWaiver_ARefusedJoinLogsNothingAndTheNextLoadLogsOnce(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	f := seedWaiverWar(t, h)
	h.strip(f.prepIdx)
	_, _ = h.seedPeerWithMarginalia(f.e2Idx, "Second enemy's holding")
	outIdx := (f.prepIdx + 3) % len(h.tg.Players)
	_, marg := h.seedPeerWithMarginalia(outIdx, "Joiner's holding")
	h.jumpToRow(f.warRow + 1)
	frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[f.e1Idx])
	liveLines := func() int {
		n := 0
		for _, fr := range frames() {
			if strings.Contains(fr, waiverPhrase) {
				n++
			}
		}
		return n
	}

	code, body := h.post(outIdx, warRoute(f.planID, "join-war"),
		joinBody(game.WarSideDeclarer, breakPay(f.firstOpp, marg), breakPay(f.secondOpp, marg)))
	require.Equalf(t, http.StatusConflict, code, "the same note for two opponents is refused: %v", body)
	require.Empty(t, waiverPosts(t, h), "a refused join leaves no waiver line")
	require.Zero(t, liveLines(), "and sent none to an open table")

	code, _ = h.get(f.e1Idx, "/api/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+"/state")
	require.Equal(t, http.StatusOK, code)
	require.Len(t, waiverPosts(t, h), 2, "the next load logs each waived payment once")
	require.Equal(t, 2, liveLines(), "and each reached the open table once")
	h.loadAsEveryReader(f.e2Idx)
	require.Len(t, waiverPosts(t, h), 2)
	require.Equal(t, 2, liveLines())
}
