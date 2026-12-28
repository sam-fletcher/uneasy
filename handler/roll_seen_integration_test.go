//go:build integration

// handler/roll_seen_integration_test.go — who has seen which roll:
// the roll that waits for a player, the rolls they haven't seen, and marking one
// seen.

package handler

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// waiting is `waiting` on GET /rolls/active for seat idx: nil when nothing waits.
func (h *planLifecycle) waiting(idx int) map[string]any {
	h.t.Helper()
	code, body := h.get(idx, fmt.Sprintf("/api/tables/%d/rolls/active", h.tg.Game.ID))
	require.Equalf(h.t, http.StatusOK, code, "rolls/active: %v", body)
	require.Containsf(h.t, body, "waiting", "%v", body)
	if body["waiting"] == nil {
		return nil
	}
	return asMap(h.t, body, "waiting")
}

// waitingRoll is the id of the roll that waits for seat idx, 0 for none.
func (h *planLifecycle) waitingRoll(idx int) int64 {
	h.t.Helper()
	waiting := h.waiting(idx)
	if waiting == nil {
		return 0
	}
	return asInt64(h.t, asMap(h.t, waiting, "roll")["id"])
}

// unseenRolls is the unseen half of GET /seen/rolls for seat idx, seenRolls the seen one.
func (h *planLifecycle) unseenRolls(idx int) []int64 {
	h.t.Helper()
	return h.rollList(idx, "unseen_roll_ids")
}

func (h *planLifecycle) seenRolls(idx int) []int64 {
	h.t.Helper()
	return h.rollList(idx, "seen_roll_ids")
}

func (h *planLifecycle) rollList(idx int, key string) []int64 {
	h.t.Helper()
	code, body := h.get(idx, fmt.Sprintf("/api/tables/%d/seen/rolls", h.tg.Game.ID))
	require.Equalf(h.t, http.StatusOK, code, "seen/rolls: %v", body)
	raw, ok := body[key].([]any)
	require.Truef(h.t, ok, "%s is a list, never null: %v", key, body)
	ids := make([]int64, len(raw))
	for i, v := range raw {
		ids[i] = asInt64(h.t, v)
	}
	return ids
}

// markRollAt PUTs seat idx's mark on a roll at this game's table and returns the status.
func (h *planLifecycle) markRollAt(gameID int64, idx int, rollID int64) int {
	h.t.Helper()
	requireMounted(h.t, h.router, http.MethodPut, markPath(gameID, rollID))
	return h.sendMark(gameID, idx, rollID)
}

func markPath(gameID, rollID int64) string {
	return fmt.Sprintf("/api/tables/%d/seen/rolls/%d", gameID, rollID)
}

// sendMark is markRollAt without the check that stops the test, so a goroutine
// may call it.
func (h *planLifecycle) sendMark(gameID int64, idx int, rollID int64) int {
	h.t.Helper()
	req := httptest.NewRequest(http.MethodPut, markPath(gameID, rollID), nil)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[idx]})
	rec := httptest.NewRecorder()
	serveGuarded(h.t, h.router, rec, req)
	return rec.Code
}

func (h *planLifecycle) markRoll(idx int, rollID int64) int {
	h.t.Helper()
	return h.markRollAt(h.tg.Game.ID, idx, rollID)
}

// A festivity has a roll for each guest, in one plan that stays resolving.
func TestRollSeen_AFestivityOffersOnlyTheNewestMissedRoll(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	plan, hostIdx := hfPrepareToSocializing(t, h)
	g1, g2, g3, away := (hostIdx+1)%4, (hostIdx+2)%4, (hostIdx+3)%4, hostIdx

	require.Zero(t, h.waitingRoll(away), "nothing rolled yet")
	require.Empty(t, h.unseenRolls(away))

	hfGuestRoll(t, h, plan.ID, g1, "mar", "accept_duels", nil)
	first := h.unseenRolls(away)
	require.Len(t, first, 1)
	hfGuestRoll(t, h, plan.ID, g2, "mar", "accept_duels", nil)
	missed := h.unseenRolls(away)
	require.Len(t, missed, 2, "both, oldest first")
	require.Equal(t, first[0], missed[0])
	newest := missed[1]
	require.Equal(t, newest, h.waitingRoll(away), "the newest, though two were missed")

	// The waiting roll comes with its dice, as GET /rolls/{id} gives it.
	waiting := h.waiting(away)
	_, byID := h.get(away, fmt.Sprintf("/api/rolls/%d", newest))
	assert.Equal(t, byID, waiting)
	assert.NotEmpty(t, waiting["dice"])

	// While the third guest's roll is open, the missed one still waits.
	open := hfStartRoll(t, h, plan.ID, g3)
	assert.Equal(t, newest, h.waitingRoll(away), "an open roll hides nothing")
	assert.Equal(t, missed, h.unseenRolls(away), "an open roll is not yet one to see")
	require.Equal(t, http.StatusConflict, h.markRoll(away, open), "an unresolved roll is refused")

	// Seeing the newest leaves the older one in the list, and offers nothing: not even
	// the older one.
	require.Equal(t, http.StatusNoContent, h.markRoll(away, newest))
	require.Equal(t, http.StatusNoContent, h.markRoll(away, newest), "a repeat is accepted")
	assert.Zero(t, h.waitingRoll(away))
	assert.Equal(t, first, h.unseenRolls(away))

	// One player's mark leaves the others' alone.
	assert.Equal(t, newest, h.waitingRoll(g3), "g3 has not seen it")
	assert.Equal(t, missed, h.unseenRolls(g1))

	// Once the plan closes, nothing waits, and the lines still need their marks.
	h.forceRoll(open, "mar", 0)
	require.Equal(t, open, h.waitingRoll(away))
	require.NoError(t, h.q.SetPlanStatus(context.Background(), dbgen.SetPlanStatusParams{
		ID: plan.ID, Status: model.PlanResolved,
	}))
	assert.Zero(t, h.waitingRoll(away), "the plan has closed")
	assert.Equal(t, []int64{first[0], open}, h.unseenRolls(away))
}

// A Shake-Up roll is its roller's alone: unseen for them until marked, seen for everyone else, and
// never the roll that waits.
func TestRollSeen_ADuelsFinalRollCountsAsSeenAndAShakeUpRollIsItsRollersAlone(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	prepIdx := h.focusPlayerIdx()
	targIdx := (prepIdx + 1) % 5
	planID, _ := seedDuelToRoll(t, h, targIdx,
		[]int64{h.seedPeer(prepIdx, "Preparer stake")}, []int64{h.seedPeer(targIdx, "Target stake")})
	duelRoll, err := h.q.GetDiceRollByPlanID(context.Background(), &planID)
	require.NoError(t, err)
	require.True(t, duelRoll.ResolvedAt.Valid)
	// This duel had nothing left to claim and closed itself. Reopen it, or its
	// plan's status alone would keep the roll from waiting.
	require.NoError(t, h.q.SetPlanStatus(context.Background(), dbgen.SetPlanStatusParams{
		ID: planID, Status: model.PlanResolving,
	}))
	assert.Zero(t, h.waitingRoll(targIdx))
	assert.Empty(t, h.unseenRolls(targIdx))
	assert.Equal(t, []int64{duelRoll.ID}, h.seenRolls(targIdx))

	category := "esteem"
	shakeUp, err := h.q.CreateShakeUpDiceRoll(context.Background(), dbgen.CreateShakeUpDiceRollParams{
		GameID: h.tg.Game.ID, ActorID: h.tg.Players[prepIdx].ID, ShakeUpCategory: &category,
	})
	require.NoError(t, err)
	result := int16(2)
	require.NoError(t, h.q.ResolveDiceRoll(context.Background(), dbgen.ResolveDiceRollParams{
		ID: shakeUp.ID, Result: &result,
	}))
	assert.Zero(t, h.waitingRoll(targIdx))
	assert.Empty(t, h.unseenRolls(targIdx), "another player's")
	assert.Equal(t, []int64{duelRoll.ID, shakeUp.ID}, h.seenRolls(targIdx))
	assert.Zero(t, h.waitingRoll(prepIdx), "the roller's own never waits either")
	assert.Equal(t, []int64{shakeUp.ID}, h.unseenRolls(prepIdx))
	assert.Equal(t, http.StatusNoContent, h.markRoll(prepIdx, shakeUp.ID))
	assert.Empty(t, h.unseenRolls(prepIdx))

	// Either may still be marked: the check is only that it has been rolled.
	assert.Equal(t, http.StatusNoContent, h.markRoll(targIdx, duelRoll.ID))
}

// A duel's final roll is left out of "newest" too: the roll before it still waits.
func TestRollSeen_ADuelsRollDoesNotHideTheRollBeforeIt(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	ctx := context.Background()
	plan, hostIdx := hfPrepareToSocializing(t, h)
	guest, away := (hostIdx+1)%4, (hostIdx+2)%4
	hfGuestRoll(t, h, plan.ID, guest, "mar", "accept_duels", nil)
	guestRoll := h.waitingRoll(away)
	require.NotZero(t, guestRoll)

	duel, err := h.q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID: h.tg.Game.ID, PreparerID: h.tg.Players[hostIdx].ID,
		PlanType: model.PlanProposeDuel, Category: model.CategoryEsteem,
	})
	require.NoError(t, err)
	roll, err := h.q.CreateDiceRoll(ctx, dbgen.CreateDiceRollParams{
		GameID: h.tg.Game.ID, PlanID: &duel.ID, ActorID: duel.PreparerID, Difficulty: 1, Stage: stageLeverage,
	})
	require.NoError(t, err)
	h.forceRollRow(roll.ID)

	assert.Equal(t, guestRoll, h.waitingRoll(away))
	assert.Equal(t, []int64{guestRoll}, h.unseenRolls(away))
}

// forceRollRow resolves a roll's row and nothing else.
func (h *planLifecycle) forceRollRow(rollID int64) {
	h.t.Helper()
	result, outcome := int16(1), makeOutcome
	require.NoError(h.t, h.q.ResolveDiceRoll(context.Background(), dbgen.ResolveDiceRollParams{
		ID: rollID, Result: &result, Outcome: &outcome,
	}))
}

// The chat takes a roll in neither list for one it hasn't heard of yet, so a
// marked roll is named among the seen, for the player who marked it only, and an
// open roll in neither.
func TestRollSeen_AMarkedRollIsNamedAsSeen(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, hostIdx := hfPrepareToSocializing(t, h)
	guest, away := (hostIdx+1)%3, (hostIdx+2)%3
	rollID := hfStartRoll(t, h, plan.ID, guest)
	assert.Empty(t, h.seenRolls(away))
	assert.Empty(t, h.unseenRolls(away))

	h.forceRoll(rollID, "mar", 0)
	assert.Empty(t, h.seenRolls(away))
	assert.Equal(t, []int64{rollID}, h.unseenRolls(away))

	require.Equal(t, http.StatusNoContent, h.markRoll(away, rollID))
	assert.Equal(t, []int64{rollID}, h.seenRolls(away))
	assert.Empty(t, h.unseenRolls(away))
	assert.Equal(t, []int64{rollID}, h.unseenRolls(hostIdx))
}

func TestRollSeen_OnlyAPlayerAtTheTable(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, hostIdx := hfPrepareToSocializing(t, h)
	rollID := hfStartRoll(t, h, plan.ID, (hostIdx+1)%3)
	h.forceRoll(rollID, "mar", 0)

	// A second table with its own player, and a session for them in this harness.
	other := newTestGame(t, h.q, 2)
	outsider := len(h.tokens)
	h.tokens = append(h.tokens, failedReadSession(t, h.q, other.Players[0].AccountID))

	base := fmt.Sprintf("/api/tables/%d", h.tg.Game.ID)
	for _, path := range []string{base + "/rolls/active", base + "/seen/rolls"} {
		code, body := h.get(outsider, path)
		assert.Equalf(t, http.StatusForbidden, code, "%s: %v", path, body)
	}
	assert.Equal(t, http.StatusForbidden, h.markRoll(outsider, rollID))
	// From their own table, this table's roll is not there to mark.
	assert.Equal(t, http.StatusNotFound, h.markRollAt(other.Game.ID, outsider, rollID))
	assert.Equal(t, http.StatusNotFound, h.markRoll(hostIdx, rollID+1000))

	code, body := h.get(outsider, fmt.Sprintf("/api/tables/%d/seen/rolls", other.Game.ID))
	require.Equalf(t, http.StatusOK, code, "%v", body)
	assert.Equal(t, []any{}, body["unseen_roll_ids"])
}

// A mark never waits on the roll's row, which the transaction that resolves a roll
// holds. Held here the way settleRoll's update holds it: a mark on the open roll is
// refused at once, and one on an older roll that is locked still lands.
func TestRollSeen_AMarkDoesNotWaitOnTheRollsTransaction(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan, hostIdx := hfPrepareToSocializing(t, h)
	hfGuestRoll(t, h, plan.ID, (hostIdx+1)%3, "mar", "accept_duels", nil)
	resolved := h.unseenRolls(hostIdx)[0]
	open := hfStartRoll(t, h, plan.ID, (hostIdx+2)%3)

	tx, err := h.pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback(ctx) }()
	_, err = tx.Exec(ctx, `SELECT 1 FROM plans WHERE id = $1 FOR UPDATE`, plan.ID)
	require.NoError(t, err)
	_, err = tx.Exec(ctx,
		`UPDATE dice_rolls SET result = 1, outcome = 'mar', resolved_at = now(), stage = 'resolved'
		 WHERE id = $1`, open)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `UPDATE dice_rolls SET resolved_at = now() WHERE id = $1`, resolved)
	require.NoError(t, err)

	done := make(chan [2]int, 1)
	go func() {
		done <- [2]int{h.sendMark(h.tg.Game.ID, hostIdx, open), h.sendMark(h.tg.Game.ID, hostIdx, resolved)}
	}()
	select {
	case codes := <-done:
		assert.Equal(t, [2]int{http.StatusConflict, http.StatusNoContent}, codes)
	case <-time.After(10 * time.Second):
		_ = tx.Rollback(ctx) // let the blocked request finish before the next test
		<-done
		t.Fatal("a mark waited on the roll's transaction")
	}
}

func TestRollSeen_TwoMarksAtOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, hostIdx := hfPrepareToSocializing(t, h)
	rollID := hfStartRoll(t, h, plan.ID, (hostIdx+1)%3)
	h.forceRoll(rollID, "mar", 0)

	done := make(chan int, 8)
	for range 8 {
		go func() { done <- h.sendMark(h.tg.Game.ID, hostIdx, rollID) }()
	}
	for range 8 {
		assert.Equal(t, http.StatusNoContent, <-done)
	}
	assert.Empty(t, h.unseenRolls(hostIdx))
}

// The backfill migration marks every roll already rolled as seen by everyone at its table,
// so the deploy that ships the sheet opens none and holds no result back. A roll
// still open then is shown when it lands.
func TestBackfillMigration_MarksTheRollsAlreadyMadeAsSeen(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan, hostIdx := hfPrepareToSocializing(t, h)
	g1, g2 := (hostIdx+1)%3, (hostIdx+2)%3
	hfGuestRoll(t, h, plan.ID, g1, "mar", "accept_duels", nil)
	old := h.unseenRolls(hostIdx)
	require.Len(t, old, 1)
	require.Equal(t, http.StatusNoContent, h.markRoll(g1, old[0]), "one seat saw it before the deploy")
	open := hfStartRoll(t, h, plan.ID, g2)

	// A second table's roll is its own players' to have seen.
	other := newTestGame(t, h.q, 2)
	elsewhere, err := h.q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID: other.Game.ID, PreparerID: other.Players[0].ID,
		PlanType: model.PlanMakeIntroductions, Category: model.CategoryEsteem,
	})
	require.NoError(t, err)
	theirs, err := h.q.CreateDiceRoll(ctx, dbgen.CreateDiceRollParams{
		GameID:     other.Game.ID,
		PlanID:     &elsewhere.ID,
		ActorID:    elsewhere.PreparerID,
		Difficulty: 1,
		Stage:      stageLeverage,
	})
	require.NoError(t, err)
	h.forceRollRow(theirs.ID)

	category := "esteem"
	shakeUp, err := h.q.CreateShakeUpDiceRoll(ctx, dbgen.CreateShakeUpDiceRollParams{
		GameID: h.tg.Game.ID, ActorID: h.tg.Players[hostIdx].ID, ShakeUpCategory: &category,
	})
	require.NoError(t, err)
	h.forceRollRow(shakeUp.ID)

	// Down and up again, since a down that does nothing is new here.
	for _, direction := range []string{"up", "down", "up"} {
		sql, readErr := os.ReadFile("../db/migrations/096_rolls_seen_backfill." + direction + ".sql")
		require.NoError(t, readErr)
		_, err = h.pool.Exec(ctx, string(sql))
		require.NoError(t, err, direction)
	}

	for seat := range 3 {
		assert.Zerof(t, h.waitingRoll(seat), "seat %d", seat)
		if seat != hostIdx {
			assert.Emptyf(t, h.unseenRolls(seat), "seat %d", seat)
		}
	}
	var seenBy []int64
	require.NoError(t, h.pool.QueryRow(ctx,
		`SELECT array_agg(player_id ORDER BY player_id) FROM player_roll_seen WHERE roll_id = $1`, theirs.ID,
	).Scan(&seenBy))
	assert.Equal(t, []int64{other.Players[0].ID, other.Players[1].ID}, seenBy)

	var shakeUpMarks int
	require.NoError(t, h.pool.QueryRow(ctx,
		`SELECT count(*) FROM player_roll_seen WHERE roll_id = $1`, shakeUp.ID).Scan(&shakeUpMarks))
	// The Shake-Up's rolls have no backfill: nothing opens or links one made before the sheet, whose
	// line has no id, so its roller's stays unseen and nothing shows it.
	assert.Zero(t, shakeUpMarks)
	assert.Equal(t, []int64{shakeUp.ID}, h.unseenRolls(hostIdx))

	h.forceRoll(open, "mar", 0)
	for seat := range 3 {
		want := []int64{open}
		if seat == hostIdx {
			want = []int64{open, shakeUp.ID}
		}
		assert.Equalf(t, want, h.unseenRolls(seat), "seat %d: rolled after the deploy", seat)
	}
}
