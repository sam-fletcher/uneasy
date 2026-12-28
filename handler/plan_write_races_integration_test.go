//go:build integration

package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
)

// Two requests that read a plan's resolution_data, change it and save it back used
// to overwrite each other: the second save kept only its own change. These tests
// fire the requests at once (or hold one half-done) against the routes that were
// fixed — Propose Decree's join/decline-council and Propose Duel's bout-declare and
// bout-respond — each on a fresh game, and check what the table is left with.

// raceRounds is how many fresh games each "at once" test plays. The lost write
// happened in 12 of 12 rounds of the original reproduction; a few rounds make an
// unlucky pass of a broken route very unlikely without slowing the suite.
const raceRounds = 6

type raceResult struct {
	code int
	body map[string]any
}

// fireTogether releases every call at the same instant and returns their results
// in call order. The assertions stay on the test's goroutine: require must not be
// called from another.
func fireTogether(calls ...func() (int, map[string]any)) []raceResult {
	out := make([]raceResult, len(calls))
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i, call := range calls {
		wg.Go(func() {
			<-start
			code, body := call()
			out[i] = raceResult{code, body}
		})
	}
	close(start)
	wg.Wait()
	return out
}

// postConcurrently is h.post without the board guard. The guard brackets a request with
// two whole-board snapshots and blames the request for any change between them, which
// is right for one request at a time; with another request running beside it, the
// refused one is blamed for the winner's writes ("banked die added, nothing logged").
// What a concurrent refusal must not do is checked here instead: assertPaidIffSeated and
// the bout counts show it changed nothing.
func postConcurrently(h *planLifecycle, playerIdx int, path string, body any) (int, map[string]any) {
	var rdr io.Reader
	if body != nil {
		buf, err := json.Marshal(body)
		if err != nil {
			panic(err)
		}
		rdr = bytes.NewReader(buf)
	}
	req := httptest.NewRequest(http.MethodPost, path, rdr)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[playerIdx]})
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	h.router.ServeHTTP(rec, req)
	out := map[string]any{}
	if rec.Body.Len() > 0 {
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
	}
	return rec.Code, out
}

func joinCall(h *planLifecycle, playerIdx int, planID int64, assetIDs ...int64) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		return postConcurrently(h, playerIdx, "/api/plans/"+strconv.FormatInt(planID, 10)+"/join-council",
			map[string]any{"asset_ids": assetIDs})
	}
}

func declineCall(h *planLifecycle, playerIdx int, planID int64) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		return postConcurrently(h, playerIdx, "/api/plans/"+strconv.FormatInt(planID, 10)+"/decline-council", nil)
	}
}

func assetIsLeveraged(t *testing.T, h *planLifecycle, assetID int64) bool {
	t.Helper()
	a, err := h.q.GetAssetByID(context.Background(), assetID)
	require.NoError(t, err)
	return a.IsLeveraged
}

func unspentDice(t *testing.T, h *planLifecycle, playerIdx int) int64 {
	t.Helper()
	n, err := h.q.CountUnspentBankedDiceByPlayer(context.Background(), dbgen.CountUnspentBankedDiceByPlayerParams{
		GameID: h.tg.Game.ID, PlayerID: h.tg.Players[playerIdx].ID,
	})
	require.NoError(t, err)
	return n
}

// assertPaidIffSeated is the invariant of a join: a player's asset is leveraged
// and their council die minted exactly when they hold the seat, and the council
// list names that asset.
func assertPaidIffSeated(t *testing.T, h *planLifecycle, planID int64, playerIdx int, assetIDs ...int64) {
	t.Helper()
	pd := pdData(t, h, planID)
	id := h.tg.Players[playerIdx].ID
	seated := slices.Contains(pd.SignatoryPlayerIDs, id)
	leveraged := 0
	for _, a := range assetIDs {
		if assetIsLeveraged(t, h, a) {
			leveraged++
		}
	}
	if seated {
		assert.Equalf(t, 1, leveraged, "player %d holds a seat, so exactly one asset paid for it", playerIdx)
		assert.Equalf(
			t,
			int64(1),
			unspentDice(t, h, playerIdx),
			"player %d holds a seat, so one council die",
			playerIdx,
		)
		assert.Containsf(
			t,
			pd.CouncilLeverage,
			game.CouncilLeverage{PlayerID: id, AssetID: pdPaidAsset(t, h, assetIDs...)},
			"the seat's asset is on the council list",
		)
		return
	}
	assert.Zerof(t, leveraged, "player %d has no seat, so no asset may be leveraged", playerIdx)
	assert.Zerof(t, unspentDice(t, h, playerIdx), "player %d has no seat, so no council die", playerIdx)
}

func pdPaidAsset(t *testing.T, h *planLifecycle, assetIDs ...int64) int64 {
	t.Helper()
	for _, a := range assetIDs {
		if assetIsLeveraged(t, h, a) {
			return a
		}
	}
	t.Fatal("no asset was leveraged")
	return 0
}

// Two players tap Join in the same instant. Both must be on the council with
// their own asset on the list, and each must have paid exactly one asset and
// received one die. Before the fix the second save dropped the first joiner's
// seat — after their asset was leveraged and their die minted.
func TestProposeDecree_TwoJoinsAtOnce_BothSeated(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		plan := pdPrepareAndResolve(t, h, 0) // players 1 and 2 are the eligible joiners
		a1 := h.seedPeer(1, "Salt ledger")
		a2 := h.seedPeer(2, "Harbor writ")

		res := fireTogether(joinCall(h, 1, plan.ID, a1), joinCall(h, 2, plan.ID, a2))
		require.Equalf(t, http.StatusOK, res[0].code, "round %d, first join: %v", round, res[0].body)
		require.Equalf(t, http.StatusOK, res[1].code, "round %d, second join: %v", round, res[1].body)

		pd := pdData(t, h, plan.ID)
		assert.Containsf(t, pd.SignatoryPlayerIDs, h.tg.Players[1].ID, "round %d: first joiner seated", round)
		assert.Containsf(t, pd.SignatoryPlayerIDs, h.tg.Players[2].ID, "round %d: second joiner seated", round)
		assert.ElementsMatchf(t, []game.CouncilLeverage{
			{PlayerID: h.tg.Players[1].ID, AssetID: a1},
			{PlayerID: h.tg.Players[2].ID, AssetID: a2},
		}, pd.CouncilLeverage, "round %d: both assets recorded", round)
		assertPaidIffSeated(t, h, plan.ID, 1, a1)
		assertPaidIffSeated(t, h, plan.ID, 2, a2)
	}
}

// One player double-taps with two different assets. Exactly one join may land;
// the other is refused and must cost nothing — before the fix both passed the
// "already joined" guard on the same copy of the plan and both assets were spent
// on one seat.
func TestProposeDecree_SamePlayerJoinsTwiceAtOnce_PaysOnce(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		plan := pdPrepareAndResolve(t, h, 0)
		a1 := h.seedPeer(1, "Salt ledger")
		a2 := h.seedPeer(1, "Harbor writ")

		res := fireTogether(joinCall(h, 1, plan.ID, a1), joinCall(h, 1, plan.ID, a2))
		codes := []int{res[0].code, res[1].code}
		assert.ElementsMatchf(t, []int{http.StatusOK, http.StatusConflict}, codes,
			"round %d: one join lands, the other is refused (%v, %v)", round, res[0].body, res[1].body)
		assertPaidIffSeated(t, h, plan.ID, 1, a1, a2)
		assert.Lenf(t, pdData(t, h, plan.ID).CouncilLeverage, 1, "round %d: one seat, one entry", round)
	}
}

// A join and a decline from different players at once. Each decision must be
// recorded: before the fix whichever saved last erased the other's.
func TestProposeDecree_JoinAndDeclineAtOnce_BothRecorded(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		plan := pdPrepareAndResolve(t, h, 0)
		a1 := h.seedPeer(1, "Salt ledger")

		res := fireTogether(joinCall(h, 1, plan.ID, a1), declineCall(h, 2, plan.ID))
		require.Equalf(t, http.StatusOK, res[0].code, "round %d, join: %v", round, res[0].body)
		require.Equalf(t, http.StatusOK, res[1].code, "round %d, decline: %v", round, res[1].body)

		pd := pdData(t, h, plan.ID)
		assert.Containsf(t, pd.SignatoryPlayerIDs, h.tg.Players[1].ID, "round %d: the joiner is seated", round)
		assert.Containsf(t, pd.DeclinedPlayerIDs, h.tg.Players[2].ID, "round %d: the decliner is recorded", round)
		assertPaidIffSeated(t, h, plan.ID, 1, a1)
		// Nobody is left owing a decision, so the signatory may close the council.
		pending, err := pdPendingDeciders(context.Background(), h.q, planOf(t, h, plan.ID), &pd)
		require.NoError(t, err)
		assert.Emptyf(t, pending, "round %d: both eligible players have decided", round)
	}
}

// The same player joins and declines at once. One decision stands and the other
// is refused; a refused join pays nothing, and the player is never both seated
// and declined.
func TestProposeDecree_SamePlayerJoinsAndDeclinesAtOnce_OneStands(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		plan := pdPrepareAndResolve(t, h, 0)
		a1 := h.seedPeer(1, "Salt ledger")

		res := fireTogether(joinCall(h, 1, plan.ID, a1), declineCall(h, 1, plan.ID))
		assert.ElementsMatchf(t, []int{http.StatusOK, http.StatusConflict}, []int{res[0].code, res[1].code},
			"round %d: one decision stands, the other is refused (%v, %v)", round, res[0].body, res[1].body)

		pd := pdData(t, h, plan.ID)
		id := h.tg.Players[1].ID
		assert.Falsef(t, slices.Contains(pd.SignatoryPlayerIDs, id) && slices.Contains(pd.DeclinedPlayerIDs, id),
			"round %d: never both seated and declined", round)
		assertPaidIffSeated(t, h, plan.ID, 1, a1)
	}
}

func planOf(t *testing.T, h *planLifecycle, planID int64) *dbgen.Plan {
	t.Helper()
	p, err := h.q.GetPlanByID(context.Background(), planID)
	require.NoError(t, err)
	return &p
}

// holdPlanLock takes the plan's row lock in a transaction of the test's own and
// returns the function that releases it. It stands in for "another request is
// mid-write on this plan", so a test can park a route at its first write to the
// plan row and decide what runs while it waits. (Raw SQL, so the test does not
// depend on the routes' own lock query.)
func holdPlanLock(t *testing.T, h *planLifecycle, planID int64) (release func()) {
	t.Helper()
	ctx := context.Background()
	tx, err := h.pool.Begin(ctx)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, "SELECT id FROM plans WHERE id = $1 FOR NO KEY UPDATE", planID)
	require.NoError(t, err)
	var once sync.Once
	release = func() {
		once.Do(func() { require.NoError(t, tx.Commit(ctx)) })
	}
	t.Cleanup(func() { once.Do(func() { _ = tx.Rollback(ctx) }) })
	return release
}

// waitForBlockedWriters waits until n statements are waiting on a lock, then
// returns. The server cannot be asked "has this request reached its write", so
// the test asks the database who is queued: in this database only, as another
// suite on the same Postgres server has waiters of its own.
func waitForBlockedWriters(t *testing.T, h *planLifecycle, n int) {
	t.Helper()
	waitForBlockedWritersIn(t, h.pool, n)
}

// waitForBlockedWritersIn is waitForBlockedWriters for a test with no planLifecycle.
func waitForBlockedWritersIn(t *testing.T, pool *pgxpool.Pool, n int) {
	t.Helper()
	ctx := context.Background()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		// A deadline of its own: with every pool connection held by the lock and the parked
		// requests, the count would wait for one for ever.
		var waiting int
		qctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		err := pool.QueryRow(qctx, `SELECT count(*) FROM pg_locks l JOIN pg_stat_activity a USING (pid)
			WHERE a.datname = current_database() AND NOT l.granted AND l.locktype IN ('transactionid','tuple')`,
		).Scan(&waiting)
		cancel()
		require.NoErrorf(
			t,
			err,
			"could not count the queued statements; if no connection was free, the pool (%d) is too small for %d parked",
			pool.Config().MaxConns,
			n,
		)
		if waiting >= n {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %d statements to block on the plan row", n)
}

// seedDuelInBouts is a duel in its bouts phase with two stakes a side, so a bout
// can resolve without ending the duel. Returns the plan and the two seats:
// declarer holds initiative, responder answers.
func seedDuelInBouts(t *testing.T, h *planLifecycle) (planID int64, declIdx, respIdx int) {
	t.Helper()
	prepIdx0 := h.focusPlayerIdx()
	targIdx := (prepIdx0 + 1) % len(h.tg.Players)
	prepStakes := []int64{h.seedPeer(prepIdx0, "Preparer stake one"), h.seedPeer(prepIdx0, "Preparer stake two")}
	targStakes := []int64{h.seedPeer(targIdx, "Target stake one"), h.seedPeer(targIdx, "Target stake two")}
	planID, declIdx = seedDuelToBouts(t, h, targIdx, prepStakes, targStakes)
	return planID, declIdx, targIdx
}

func declareCall(h *planLifecycle, idx int, planID, stakeID int64) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		return postConcurrently(h, idx, duelRoute(planID, "bout-declare"),
			map[string]any{"stake_id": stakeID, "declaration": "high"})
	}
}

func respondCall(h *planLifecycle, idx int, planID, stakeID int64) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		return postConcurrently(h, idx, duelRoute(planID, "bout-respond"), map[string]any{"stake_id": stakeID})
	}
}

// A respond that arrives while a declare is between its writes. The plan row is
// held, so the declare parks at its save; the respond is then fired and queued
// behind it. Before the fix the declare had already created its bout row, the
// respond read the plan with the old counter and later saved it back, and the
// next declare numbered a bout that already existed (a 500). Now the declare's
// writes are one transaction under the plan lock, so the respond waits for all of
// them (and finds the bout), and the counter is right afterwards.
func TestProposeDuel_RespondDuringDeclare_KeepsTheBoutCounter(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	planID, declIdx, respIdx := seedDuelInBouts(t, h)
	declStake := firstUnresolvedStakeID(t, h, planID, h.tg.Players[declIdx].ID)
	respStake := firstUnresolvedStakeID(t, h, planID, h.tg.Players[respIdx].ID)

	release := holdPlanLock(t, h, planID)
	type outcome struct {
		code int
		body map[string]any
	}
	declared := make(chan outcome, 1)
	go func() {
		code, body := declareCall(h, declIdx, planID, declStake)()
		declared <- outcome{code, body}
	}()
	waitForBlockedWriters(t, h, 1) // the declare is parked at its plan write

	responded := make(chan outcome, 1)
	go func() {
		code, body := respondCall(h, respIdx, planID, respStake)()
		responded <- outcome{code, body}
	}()
	// The respond is queued behind it. The test relies on Postgres granting a row's lock
	// to its waiters in the order they queued (first come, first served): the declare was
	// parked first, so it runs first once the lock is released.
	waitForBlockedWriters(t, h, 2)
	release()

	d, r := <-declared, <-responded
	require.Equalf(t, http.StatusOK, d.code, "declare: %v", d.body)
	require.Equalf(t, http.StatusOK, r.code, "respond: %v", r.body)

	plan := planOf(t, h, planID)
	state := game.LoadDuelData(plan.ResolutionData)
	bouts, err := h.q.ListDuelBoutsByPlan(context.Background(), planID)
	require.NoError(t, err)
	require.Len(t, bouts, 1)
	assert.True(t, bouts[0].ResolvedAt.Valid, "the respond resolved the bout")
	assert.Equal(t, int16(1), state.CurrentBout, "the counter says one bout has been declared")
	require.NotNil(t, state.InitiativePlayerID)
	assert.Equal(t, h.tg.Players[respIdx].ID, *state.InitiativePlayerID, "initiative swapped to the responder")

	// The next declare numbers bout 2, not a bout that already exists.
	next := firstUnresolvedStakeID(t, h, planID, h.tg.Players[respIdx].ID)
	code, body := declareCall(h, respIdx, planID, next)()
	require.Equalf(t, http.StatusOK, code, "the next bout declares cleanly: %v", body)
	assert.EqualValues(t, 2, body["bout_number"])
}

// Two declares from the seat that holds initiative, at once. One opens the bout
// and the other is refused with a 409 ("a bout is already in progress"); before
// the fix both passed that check on the same read and the second failed on the
// bout number's unique key (a 500).
func TestProposeDuel_TwoDeclaresAtOnce_OneBoutOneRefusal(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 5)
		planID, declIdx, _ := seedDuelInBouts(t, h)
		stakes, err := h.q.ListDuelStakesByPlanPlayer(context.Background(),
			dbgen.ListDuelStakesByPlanPlayerParams{PlanID: planID, PlayerID: h.tg.Players[declIdx].ID})
		require.NoError(t, err)
		require.Len(t, stakes, 2)

		res := fireTogether(
			declareCall(h, declIdx, planID, stakes[0].ID),
			declareCall(h, declIdx, planID, stakes[1].ID),
		)
		assert.ElementsMatchf(t, []int{http.StatusOK, http.StatusConflict}, []int{res[0].code, res[1].code},
			"round %d: one bout, one refusal (%v, %v)", round, res[0].body, res[1].body)

		bouts, err := h.q.ListDuelBoutsByPlan(context.Background(), planID)
		require.NoError(t, err)
		assert.Lenf(t, bouts, 1, "round %d: one bout row", round)
		state := game.LoadDuelData(planOf(t, h, planID).ResolutionData)
		assert.Equalf(t, int16(1), state.CurrentBout, "round %d: the counter matches", round)
	}
}
