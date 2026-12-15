//go:build integration

package handler

// A cast checks its guards twice: once outside the transaction, for a cheap early answer, and
// again on the plan's locked row, which is the authority. These tests park a cast at the lock,
// change what the guard looks at (or cast twice), release it, and expect the refusal. Without
// the second check the cast goes on from a copy that was true when it was read.

import (
	"context"
	"net/http"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
)

// castWhileHeld holds lockPlanID's row, runs change inside that transaction, sends call and waits
// until it is parked at the row, then commits the change and returns the call's answer: the cast
// meets the world as change left it, after it read the earlier one.
func castWhileHeld(
	t *testing.T, h *planLifecycle, lockPlanID int64, change func(tx pgx.Tx),
	call func() (int, map[string]any),
) raceResult {
	t.Helper()
	ctx := context.Background()
	tx, err := h.pool.Begin(ctx)
	require.NoError(t, err)
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	_, err = tx.Exec(ctx, "SELECT id FROM plans WHERE id = $1 FOR NO KEY UPDATE", lockPlanID)
	require.NoError(t, err)
	change(tx)

	done := make(chan raceResult, 1)
	go func() {
		code, body := call()
		done <- raceResult{code, body}
	}()
	waitForBlockedWriters(t, h, 1)
	require.NoError(t, tx.Commit(ctx))
	return <-done
}

// Two casts of one plan at once (a double tap): the second finds the roll the first made.
func TestCast_ADoubleCastMakesOneRollAndRefusesTheOther(t *testing.T) {
	for _, c := range castCases() {
		t.Run(c.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			planID, idx, path, body, _ := c.setup(t, h)
			call := func() (int, map[string]any) { return postConcurrently(h, idx, path, body) }

			got := raceHeld(t, h, planID, call, call)

			codes := []int{got[0].code, got[1].code}
			assert.ElementsMatchf(t, []int{c.okCode, http.StatusConflict}, codes, "one casts, one is refused: %v", got)
			assert.Equal(t, 1, h.rollCount(planID), "one roll")
		})
	}
}

// Propose Decree: the signatory is checked again on the locked row. Parked at the lock while the
// signature passes to someone else, the old signatory's call is refused and rolls nothing.
func TestCast_ADecreeCallIsRefusedIfTheSignatoryChangedWhileItWaited(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, idx, path, body, _ := castCases()[4].setup(t, h)
	other := h.tg.Players[(idx+1)%len(h.tg.Players)].ID
	call := func() (int, map[string]any) { return postConcurrently(h, idx, path, body) }

	got := castWhileHeld(t, h, planID, func(tx pgx.Tx) {
		q := dbgen.New(tx)
		plan, err := q.GetPlanByID(context.Background(), planID)
		require.NoError(t, err)
		data := loadResolutionData(plan.ResolutionData)
		data.ProposeDecree.SignatoryID = &other
		require.NoError(t, saveResolutionData(context.Background(), q, planID, data))
	}, call)

	assert.Equalf(t, http.StatusForbidden, got.code, "no longer the signatory: %v", got.body)
	assert.Zero(t, h.rollCount(planID), "no roll")
}

// A counter-propaganda waits for its parent's steps. Parked at the lock while the parent takes on
// a step it owes, the interferer's cast is refused, with no post and no roll.
func TestCast_ACounterIsRefusedIfItsParentOwesAStepByTheTimeItHasTheLock(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	parent, child, idx := spCounterPropToPreRoll(t, h)
	path := spPath(child.ID, "sp-cast-roll")
	body := map[string]any{"narration": "Our own message."}
	posts := h.count(`SELECT count(*) FROM scene_posts WHERE plan_id = $1`, child.ID)
	call := func() (int, map[string]any) { return postConcurrently(h, idx, path, body) }

	got := castWhileHeld(t, h, child.ID, func(tx pgx.Tx) {
		// The parent is taken back to resolving with an artifact still owed.
		data := loadResolutionData(parent.ResolutionData)
		data.EnsureSpreadPropaganda().ArtifactRequired = true
		require.NoError(t, saveResolutionData(context.Background(), dbgen.New(tx), parent.ID, data))
		_, err := tx.Exec(context.Background(), `UPDATE plans SET status = 'resolving' WHERE id = $1`, parent.ID)
		require.NoError(t, err)
	}, call)

	assert.Equalf(t, http.StatusConflict, got.code, "the parent owes a step: %v", got.body)
	assert.Zero(t, h.rollCount(child.ID), "no roll")
	assert.Equal(t, posts, h.count(`SELECT count(*) FROM scene_posts WHERE plan_id = $1`, child.ID), "no post")
}
