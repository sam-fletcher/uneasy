//go:build integration

package handler

// A Shake-Up roll settles in one transaction: the dice, the tokens, the roll's line and the next
// roller's roll (or the spending) all land, or none does, and the table hears of it only then
// (finalizeShakeUpRoll).

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
)

// openShakeUpRoll is the open roll and the index of the player rolling it.
func (h *shakeUpRollsHarness) openShakeUpRoll(t *testing.T) (dbgen.DiceRoll, int) {
	t.Helper()
	roll, err := h.q.GetOpenShakeUpRollByGame(context.Background(), h.gameID())
	require.NoError(t, err)
	return roll, h.playerIdxByID(t, roll.ActorID)
}

// holdPlayerRow locks a player's row, which parks a settling roll at its token grant.
func (h *shakeUpRollsHarness) holdPlayerRow(t *testing.T, playerID int64) (release func()) {
	t.Helper()
	ctx := context.Background()
	tx, err := h.pool.Begin(ctx)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, "SELECT id FROM players WHERE id = $1 FOR NO KEY UPDATE", playerID)
	require.NoError(t, err)
	var once sync.Once
	release = func() { once.Do(func() { require.NoError(t, tx.Commit(ctx)) }) }
	t.Cleanup(func() { once.Do(func() { _ = tx.Rollback(ctx) }) })
	return release
}

func (h *shakeUpRollsHarness) tokensOf(t *testing.T, playerID int64) int16 {
	t.Helper()
	p, err := h.q.GetPlayerByID(context.Background(), playerID)
	require.NoError(t, err)
	return p.ShakeUpTokens
}

func (h *shakeUpRollsHarness) rollCount(t *testing.T) int {
	t.Helper()
	rolls, err := h.q.ListDiceRollsByGame(context.Background(), h.gameID())
	require.NoError(t, err)
	return len(rolls)
}

// The server stops after the dice are rolled and before the tokens are given, or after every effect
// and before the commit. Before, the roll was resolved as soon as its dice were down, so a stop
// there left no tokens and no next roll, and nothing could move the Shake-Up on again.
func TestShakeUpSettle_AStopLeavesTheRollOpen(t *testing.T) {
	for _, where := range []string{"after the dice", "after every effect"} {
		t.Run(where, func(t *testing.T) {
			h := newShakeUpRollsHarness(t, 3)
			ctx := context.Background()
			roll, _ := h.openShakeUpRoll(t)

			frames := captureFrames(t, h.manager, h.gameID(), h.seeded.Players[0])
			mark := len(eventTypes(t, frames()))
			q := h.q
			if where == "after the dice" {
				stop := &stopAt{pool: h.pool, query: "AddShakeUpTokens", onTx: true, onPool: true}
				stop.armed.Store(true)
				q = dbgen.New(stop)
			} else {
				fail := func() error { return errServerStopped }
				failTxAfterCallback.Store(&fail)
				t.Cleanup(func() { failTxAfterCallback.Store(nil) })
			}
			err := finalizeRoll(ctx, q, h.manager, &roll)
			failTxAfterCallback.Store(nil)
			require.ErrorIs(t, err, errServerStopped)
			assert.Empty(t, eventTypes(t, frames())[mark:], "nothing of the stopped settling was announced")

			after, err := h.q.GetDiceRollByID(ctx, roll.ID)
			require.NoError(t, err)
			assert.False(t, after.ResolvedAt.Valid, "the roll is still open")
			assert.Zero(t, h.tokensOf(t, roll.ActorID), "and no tokens were given")

			// The next ready settles it from the start.
			rollID, _ := h.readyAsActor(t)
			assert.Equal(t, roll.ID, rollID)
			after, err = h.q.GetDiceRollByID(ctx, roll.ID)
			require.NoError(t, err)
			require.NotNil(t, after.Result)
			assert.Equal(t, *after.Result, h.tokensOf(t, roll.ActorID))
			next, _ := h.openShakeUpRoll(t)
			assert.NotEqual(t, roll.ID, next.ID)
		})
	}
}

// Two readies at once settle the roll once: one grant, one next roll.
func TestShakeUpSettle_TwoReadiesAtOnceGrantOnce(t *testing.T) {
	h := newShakeUpRollsHarness(t, 3)
	ctx := context.Background()
	roll, _ := h.openShakeUpRoll(t)
	rolls := h.rollCount(t)

	release := h.holdPlayerRow(t, roll.ActorID)
	var wg sync.WaitGroup
	errs := make([]error, 2)
	for i := range errs {
		wg.Go(func() {
			r := roll
			errs[i] = finalizeRoll(ctx, h.q, h.manager, &r)
		})
		waitForBlockedWritersIn(t, h.pool, i+1)
	}
	release()
	wg.Wait()
	require.NoError(t, errs[0])
	require.NoError(t, errs[1])

	after, err := h.q.GetDiceRollByID(ctx, roll.ID)
	require.NoError(t, err)
	require.NotNil(t, after.Result)
	assert.Equal(t, *after.Result, h.tokensOf(t, roll.ActorID), "the tokens once")
	assert.Equal(t, rolls+1, h.rollCount(t), "one next roll")
	assert.Len(t, postsWithCode(t, h.q, h.gameID(), "shake_up.rolled"), 1, "and one line")
}

// roll.resolved goes out only once what comes next is stored, so a page that reads on hearing it
// finds what followed: the next roller's roll, or the spending after a category's last. Before, it
// went out as soon as the dice were down.
func TestShakeUpSettle_TheRollIsAnnouncedOnlyWithWhatComesNext(t *testing.T) {
	h := newShakeUpRollsHarness(t, 3)
	ctx := context.Background()
	frames := captureFrames(t, h.manager, h.gameID(), h.seeded.Players[0])
	read := func(rollID int64) map[string]any {
		status, body := h.do(t, 0, "GET", fmt.Sprintf("/api/rolls/%d", rollID), nil)
		require.Equal(t, http.StatusOK, status, body)
		return body
	}

	var order []int64
	var line []dbgen.ScenePost
	for i := range 3 {
		roll, _ := h.openShakeUpRoll(t)
		order = append(order, roll.ActorID)
		mark := len(eventTypes(t, frames()))

		release := h.holdPlayerRow(t, roll.ActorID)
		done := make(chan error, 1)
		go func() {
			r := roll
			done <- finalizeRoll(ctx, h.q, h.manager, &r)
		}()
		waitForBlockedWritersIn(t, h.pool, 1)
		assert.NotContains(t, eventTypes(t, frames())[mark:], "roll.resolved", "not before it is stored")
		assert.NotContains(t, read(roll.ID), "shake_up_next", "an open roll has nothing after it")
		release()
		require.NoError(t, <-done)
		assert.Contains(t, eventTypes(t, frames())[mark:], "roll.resolved")

		next := asMap(t, read(roll.ID), "shake_up_next")
		if i < 2 {
			open, _ := h.openShakeUpRoll(t)
			assert.Equal(t, open.ActorID, asInt64(t, next["player_id"]), "the next roller")
			assert.Equal(t, false, next["spending"])
		} else {
			assert.Equal(t, order[0], asInt64(t, next["player_id"]), "the spending starts with the first")
			assert.Equal(t, true, next["spending"])
			game, err := h.q.GetGameByID(ctx, h.gameID())
			require.NoError(t, err)
			assert.Equal(t, gamepkg.ShakeUpStepSpending, *game.ShakeUpStep)
			actor, err := currentShakeUpActor(ctx, h.q, h.gameID(), gamepkg.ShakeUpCategoryEsteem)
			require.NoError(t, err)
			assert.Equal(t, order[0], actor, "the seat the server asks to spend")
		}

		// The roll's line carries its id, for "See the dice".
		line = postsWithCode(t, h.q, h.gameID(), "shake_up.rolled")
		var data map[string]any
		require.NoError(t, json.Unmarshal(line[len(line)-1].SystemData, &data))
		assert.Equal(t, float64(roll.ID), data["roll_id"])
	}
}
