//go:build integration

// handler/prologue_declare_race_integration_test.go — the declare steps under concurrent requests.
// Resolving a track happens in SetPrologueDone, and placing ranks in CommitTrackHearts; both run under
// the game's row lock (LockGameForTurnEnd), as the claim does. Each test here starts its requests at
// one instant behind a gate, many times over, and fails without the lock.

package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
)

// declareTogether sends the requests at the same instant (each after its own lag) and returns each
// result in order. The goroutines only send; the caller asserts.
func declareTogether(t *testing.T, router http.Handler, reqs ...sendReq) []*httpResult {
	t.Helper()
	out := make([]*httpResult, len(reqs))
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := range reqs {
		wg.Go(func() {
			<-start
			time.Sleep(reqs[i].lag)
			rec := sendJSON(t, router, reqs[i].path, reqs[i].tok, reqs[i].raw)
			out[i] = &httpResult{code: rec.Code, body: rec.Body.String()}
		})
	}
	close(start)
	wg.Wait()
	return out
}

func declareReq(t *testing.T, q *dbgen.Queries, p dbgen.Player, path string, body any, lag time.Duration) sendReq {
	t.Helper()
	raw, err := json.Marshal(body)
	require.NoError(t, err)
	return sendReq{path: path, tok: sessionCookie(t, q, p), raw: raw, lag: lag}
}

// The last two Dones at once resolve the track exactly once. Both players hold a heart, so both are
// waited for. Without the lock each transaction reads the other's Done as not yet written, neither
// sees "everyone is done", and the track is never resolved: the step stays on Power with every
// player done and nobody left who can move it.
func TestSetPrologueDone_TwoLastDonesAtOnceResolveOnce(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)
	for i := range 30 {
		tg := newTestGame(t, q, 2)
		parkAtRankingStep(t, q, tg.Game.ID, gamepkg.PrologueStepDeclarePower)
		for j, p := range tg.Players {
			dealCard(t, q, tg.Game.ID, p.ID, "C", []string{"K", "Q"}[j])
			dealCard(t, q, tg.Game.ID, p.ID, "H", []string{"K", "Q"}[j])
			dealCard(t, q, tg.Game.ID, p.ID, "H", []string{"A", "J"}[j])
		}
		manager := hub.NewManager()
		manager.GetOrCreate(tg.Game.ID)
		router := declareRouter(store, manager)

		body := map[string]any{"track": "power", "done": true}
		res := declareTogether(t, router,
			declareReq(t, q, tg.Players[0], donePath(tg.Game.ID), body, 0),
			declareReq(t, q, tg.Players[1], donePath(tg.Game.ID), body, 0),
		)
		for _, r := range res {
			require.Equalf(t, http.StatusOK, r.code, "game %d: %s", i, r.body)
		}
		assert.Equalf(t, gamepkg.PrologueStepDeclareKnowledge, rankingStep(t, q, tg.Game.ID),
			"game %d: the last Dones resolved Power", i)
		assert.Equalf(t, 1, countSystemPosts(t, q, tg.Game.ID, "prologue.track_ranked"),
			"game %d: and only once", i)
	}
}

// A commit that races the resolve is refused, never lost. p1 is already Done; p0's Done is the last,
// and p1 commits a heart to Power at the same moment. If the commit runs first it un-readies p1, so
// p0's Done resolves nothing and the heart is placed on a live track. If the Done runs first the track
// resolves, and the commit must be refused: placed after the resolve, the heart would sit on a
// settled track, locked into it and out of p1's hand for the next one.
func TestCommitTrackHearts_ACommitRacingTheResolveIsRefusedNotLost(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)
	lags := []time.Duration{0, 3 * time.Millisecond, -1}
	refused, placed := 0, 0
	for i := range 45 {
		tg := newTestGame(t, q, 2)
		parkAtRankingStep(t, q, tg.Game.ID, gamepkg.PrologueStepDeclarePower)
		heart := dealCard(t, q, tg.Game.ID, tg.Players[1].ID, "H", "Q")
		dealCard(t, q, tg.Game.ID, tg.Players[0].ID, "H", "K")
		dealCard(t, q, tg.Game.ID, tg.Players[0].ID, "C", "K")
		dealCard(t, q, tg.Game.ID, tg.Players[1].ID, "C", "Q")
		manager := hub.NewManager()
		manager.GetOrCreate(tg.Game.ID)
		router := declareRouter(store, manager)

		// p1 is done, with nothing placed. p0's Done is then the last one.
		rec := postJSON(
			t,
			q,
			router,
			donePath(tg.Game.ID),
			tg.Players[1],
			map[string]any{"track": "power", "done": true},
		)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

		// The lag tilts which of the two reaches the lock first, so both orders are seen.
		var doneLag, commitLag time.Duration
		switch lags[i%len(lags)] {
		case 0:
		case -1:
			commitLag = 3 * time.Millisecond
		default:
			doneLag = 3 * time.Millisecond
		}
		res := declareTogether(
			t,
			router,
			declareReq(
				t,
				q,
				tg.Players[0],
				donePath(tg.Game.ID),
				map[string]any{"track": "power", "done": true},
				doneLag,
			),
			declareReq(t, q, tg.Players[1], commitHeartsPath(tg.Game.ID),
				map[string]any{"track": "power", "card_ids": []int64{heart.ID}, "slot_any_ids": []int64{}}, commitLag),
		)
		require.Equalf(t, http.StatusOK, res[0].code, "game %d: the Done is never refused: %s", i, res[0].body)

		step := rankingStep(t, q, tg.Game.ID)
		committed, err := q.ListCommittedHeartsByGame(context.Background(), tg.Game.ID)
		require.NoError(t, err)
		switch res[1].code {
		case http.StatusOK:
			placed++
			assert.Equalf(t, gamepkg.PrologueStepDeclarePower, step,
				"game %d: a commit that was accepted left Power unresolved, with the heart placed on it", i)
			assert.Lenf(t, committed, 1, "game %d", i)
		case http.StatusConflict:
			refused++
			assert.Equalf(
				t,
				gamepkg.PrologueStepDeclareKnowledge,
				step,
				"game %d: refused because Power had resolved",
				i,
			)
			assert.Emptyf(t, committed, "game %d: a refused commit placed nothing", i)
		default:
			t.Fatalf("game %d: commit answered %d: %s", i, res[1].code, res[1].body)
		}
	}
	t.Logf("%d commits placed, %d refused", placed, refused)
}
