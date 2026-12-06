//go:build integration

package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// Two step-5 calls from the focus holder at once. Each passes the row-state gate
// on its own read, before either writes, so without a lock across the write and
// the focus move both land: two plans, or a plan and a refresh, in one turn. Only
// the call that moves the marker may write.
//
// Each race runs several rounds on a fresh table, because whether two requests
// really overlap is up to the scheduler.

const step5Rounds = 4

// racePost sends one request from a goroutine: it takes no *testing.T, so a
// failure shows up as the status code the caller checks.
func (h *planLifecycle) racePost(playerIdx int, path string, body []byte) int {
	req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(body))
	req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[playerIdx]})
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.router.ServeHTTP(rec, req)
	return rec.Code
}

// raceTwo releases two calls at the same moment and returns their status codes.
func raceTwo(fire1, fire2 func() int) (int, int) {
	var wg sync.WaitGroup
	var c1, c2 int
	start := make(chan struct{})
	wg.Go(func() { <-start; c1 = fire1() })
	wg.Go(func() { <-start; c2 = fire2() })
	close(start)
	wg.Wait()
	return c1, c2
}

// countCodes counts the 2xx answers and the refusals among the codes. A loser may be
// refused two ways: 409 from the step-5 check under the row lock, or 403 from
// requireFocusPlayer when it starts after the first call has already passed the
// marker. Either one means nothing was written.
func countCodes(codes ...int) (succeeded, refused int) {
	for _, c := range codes {
		switch {
		case c >= 200 && c < 300:
			succeeded++
		case c == http.StatusConflict, c == http.StatusForbidden:
			refused++
		}
	}
	return succeeded, refused
}

// The step-5 lock must not block inserts that reference the game. Every row with a
// foreign key to games takes a KEY SHARE lock on that game's row, and FOR UPDATE
// conflicts with it: a FOR UPDATE here would hang this insert until the deadline.
// FOR NO KEY UPDATE, which the lock uses, lets it through.
func TestStepFiveLock_DoesNotBlockReferencingInserts(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	ctx := context.Background()

	tx, err := h.pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback(ctx) }()
	_, err = h.q.WithTx(tx).LockGameForTurnEnd(ctx, h.tg.Game.ID)
	require.NoError(t, err)

	// From another connection, while the lock is held.
	insertCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	_, err = h.q.CreateAsset(insertCtx, dbgen.CreateAssetParams{
		GameID: h.tg.Game.ID, OwnerID: h.tg.Players[0].ID, CreatorID: h.tg.Players[0].ID,
		AssetType: model.AssetPeer, Name: "Lock probe",
	})
	require.NoError(t, err, "an insert that references the game must not wait on the step-5 lock")
}

// prepareBody is the JSON body of a prepare-plan call.
func prepareBody(t *testing.T, req PreparePlanRequest) []byte {
	t.Helper()
	buf, err := json.Marshal(req)
	require.NoError(t, err)
	return buf
}

// stepFiveTurnStart puts player 0 at the step-5 action: the scene is over and
// nothing else waits on the table.
func (h *planLifecycle) stepFiveTurnStart() {
	h.t.Helper()
	h.setFocus(0)
	h.finishTurnScene(0)
	h.assertWaitees("scene over", model.RowStatePostSceneAction, h.tg.Players[0].ID)
}

// Two prepare-plan calls from the focus holder: exactly one plan exists, the
// loser is refused with nothing written, and the turn passes once.
func TestStepFive_ConcurrentPreparesMakeOnePlan(t *testing.T) {
	for round := range step5Rounds {
		t.Run("round "+strconv.Itoa(round), func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			h.stepFiveTurnStart()
			path := stepFivePath(h, "prepare-plan")
			body := prepareBody(t, PreparePlanRequest{
				PlanType: model.PlanSeekAnswers, PreparationNotes: new("archives"),
			})
			before := h.planCount()

			c1, c2 := raceTwo(
				func() int { return h.racePost(0, path, body) },
				func() int { return h.racePost(0, path, body) },
			)

			ok, refused := countCodes(c1, c2)
			assert.Equalf(t, 1, ok, "exactly one prepare succeeds: %d, %d", c1, c2)
			assert.Equalf(t, 1, refused, "the other is refused (409 or 403): %d, %d", c1, c2)
			assert.Equal(t, before+1, h.planCount(), "exactly one plan is created")
			assert.Len(t, postsWithCode(t, h.q, h.tg.Game.ID, "plan.prepared"), 1, "one plan, one log line")
			assert.Len(t, postsWithCode(t, h.q, h.tg.Game.ID, "scene.focus_passed"), 1, "the turn passes once")
			assert.Equal(t, h.tg.Players[1].ID, h.focusHolder(), "the marker moves on, once")
		})
	}
}

// A prepare-plan and a refresh-assets from the focus holder at once. The turn
// has one step-5 action: one of the two lands, the other is refused.
func TestStepFive_ConcurrentPrepareAndRefreshOneAction(t *testing.T) {
	for round := range step5Rounds {
		t.Run("round "+strconv.Itoa(round), func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			h.stepFiveTurnStart()
			preparePath := stepFivePath(h, "prepare-plan")
			refreshPath := stepFivePath(h, "refresh-assets")
			prepare := prepareBody(t, PreparePlanRequest{
				PlanType: model.PlanSeekAnswers, PreparationNotes: new("archives"),
			})
			refresh := []byte(`{"asset_ids": []}`)
			before := h.planCount()

			cPrepare, cRefresh := raceTwo(
				func() int { return h.racePost(0, preparePath, prepare) },
				func() int { return h.racePost(0, refreshPath, refresh) },
			)

			ok, refused := countCodes(cPrepare, cRefresh)
			assert.Equalf(t, 1, ok, "exactly one step-5 action lands: prepare %d, refresh %d", cPrepare, cRefresh)
			assert.Equalf(
				t,
				1,
				refused,
				"the other is refused (409 or 403): prepare %d, refresh %d",
				cPrepare,
				cRefresh,
			)
			planned := h.planCount() - before
			assert.Equal(t, map[bool]int{true: 1, false: 0}[cPrepare == http.StatusCreated], planned,
				"a plan exists only if the prepare was the one that landed")
			assert.Len(t, postsWithCode(t, h.q, h.tg.Game.ID, "scene.focus_passed"), 1, "the turn passes once")
		})
	}
}

// Two make-war calls from the focus holder. A war holds its turn open until its
// simultaneous reveal settles (the marker does not move), so the marker cannot
// tell the two apart: the turn's row-state lock has to.
func TestStepFive_ConcurrentWarPreparesMakeOneReveal(t *testing.T) {
	for round := range step5Rounds {
		t.Run("round "+strconv.Itoa(round), func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			h.stepFiveTurnStart()
			path := stepFivePath(h, "prepare-plan")
			body := prepareBody(t, PreparePlanRequest{
				PlanType:         model.PlanMakeWar,
				EnemyPlayerIDs:   []int64{h.tg.Players[1].ID},
				PreparationNotes: new("The realm shall burn"),
			})
			before := h.planCount()

			c1, c2 := raceTwo(
				func() int { return h.racePost(0, path, body) },
				func() int { return h.racePost(0, path, body) },
			)

			ok, refused := countCodes(c1, c2)
			assert.Equalf(t, 1, ok, "exactly one war is prepared: %d, %d", c1, c2)
			assert.Equalf(t, 1, refused, "the other is refused (409 or 403): %d, %d", c1, c2)
			assert.Equal(t, before+1, h.planCount(), "exactly one war plan is created")
			assert.Equal(t, h.tg.Players[0].ID, h.focusHolder(), "the war holds the turn open: no pass")
			assert.Empty(t, postsWithCode(t, h.q, h.tg.Game.ID, "scene.focus_passed"), "no pass is logged")
		})
	}
}
