//go:build integration

package handler

// Spread Propaganda's and Spread Rumors' moves each happen in one transaction under the
// plan's row lock. These tests send two at once, change the board while a move is under
// way, and stop the server (or fail a read) at each statement a move runs.

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// ── setups ───────────────────────────────────────────────────────────────────

// spMarWith is a Spread Propaganda marred with budget to spare, its options chosen.
func spMarWith(t *testing.T, h *planLifecycle, choices ...string) (planID int64, prepIdx int) {
	t.Helper()
	plan, prepIdx := spPrepareToMar(t, h)
	spStripRetinue(t, h, prepIdx)
	roll, err := h.q.GetDiceRollByPlanID(context.Background(), &plan.ID)
	require.NoError(t, err)
	_, err = h.pool.Exec(context.Background(), `UPDATE dice_rolls SET difficulty = 6 WHERE id = $1`, roll.ID)
	require.NoError(t, err)
	h.makeChoice(plan.ID, "mar", choices)
	return plan.ID, prepIdx
}

func spMade(t *testing.T, h *planLifecycle) (planID int64, prepIdx int) {
	t.Helper()
	plan, prepIdx := spPrepared(t, h)
	roll := h.resolveAndCast(plan.ID)
	require.NotNil(t, roll)
	h.forceRoll(roll.ID, makeOutcome, roll.Difficulty)
	return plan.ID, prepIdx
}

func givePeer(h *planLifecycle, prepIdx int, planID, peer int64) func() (int, map[string]any) {
	return srCall(h, prepIdx, planID, "give-peer", map[string]any{
		"peer_asset_id": peer, "to_player_id": h.tg.Players[(prepIdx+1)%len(h.tg.Players)].ID,
	})
}

func breakSelf(h *planLifecycle, prepIdx int, planID, asset, marg int64) func() (int, map[string]any) {
	return srCall(h, prepIdx, planID, "break-self", map[string]any{"asset_id": asset, "marginalia_id": marg})
}

func createArtifact(h *planLifecycle, prepIdx int, planID int64) func() (int, map[string]any) {
	return srCall(h, prepIdx, planID, "create-artifact", map[string]any{
		"narration": "Everything changes.", "name": "A statue", "marginalia": []string{"tall"},
	})
}

func forfeit(h *planLifecycle, prepIdx int, planID int64, step string) func() (int, map[string]any) {
	return srCall(h, prepIdx, planID, "sp-forfeit-step", map[string]any{"step": step})
}

// twoNotes is an asset of players[idx] with two marginalia.
func twoNotes(t *testing.T, h *planLifecycle, idx int) (asset, first, second int64) {
	t.Helper()
	asset, first = h.seedPeerWithMarginalia(idx, "a proud peer")
	m, err := h.q.CreateMarginalia(context.Background(), dbgen.CreateMarginaliaParams{
		AssetID: asset, Position: 2, Text: "another note",
	})
	require.NoError(t, err)
	return asset, first, m.ID
}

// ── looking at what was saved ────────────────────────────────────────────────

func ownerOfAsset(t *testing.T, h *planLifecycle, id int64) int64 {
	t.Helper()
	a, err := h.q.GetAssetByID(context.Background(), id)
	require.NoError(t, err)
	return a.OwnerID
}

func tornNotes(h *planLifecycle, asset int64) int {
	return h.count(`SELECT count(*) FROM marginalia WHERE asset_id = $1 AND is_torn`, asset)
}

// boardOf is everything a move on a plan can write, as one string: two equal ones mean
// nothing was saved in between.
func boardOf(t *testing.T, h *planLifecycle) string {
	t.Helper()
	var out strings.Builder
	for _, q := range []string{
		`SELECT id, status, coalesce(result::text, ''), coalesce(resolution_data, ''),
			coalesce(preparation_notes, '') FROM plans WHERE game_id = $1 ORDER BY id`,
		`SELECT id, owner_id, is_destroyed, is_leveraged FROM assets WHERE game_id = $1 ORDER BY id`,
		`SELECT m.id, m.is_torn FROM marginalia m JOIN assets a ON a.id = m.asset_id
			WHERE a.game_id = $1 ORDER BY m.id`,
		`SELECT count(*) FROM scene_posts WHERE game_id = $1`,
		`SELECT count(*) FROM rumors WHERE game_id = $1`,
		`SELECT count(*) FROM truths WHERE game_id = $1`,
		`SELECT count(*) FROM secrets s JOIN assets a ON a.id = s.asset_id WHERE a.game_id = $1`,
		`SELECT count(*) FROM asset_news WHERE game_id = $1`,
		`SELECT count(*) FROM dice_rolls WHERE game_id = $1`,
	} {
		rows, err := h.pool.Query(context.Background(), q, h.tg.Game.ID)
		require.NoError(t, err)
		for rows.Next() {
			vals, err := rows.Values()
			require.NoError(t, err)
			fmt.Fprintln(&out, vals...)
		}
		require.NoError(t, rows.Err())
		rows.Close()
	}
	return out.String()
}

// ── two at once ──────────────────────────────────────────────────────────────

// raceOnRow is raceHeld with another row held: the calls park where they meet it (or behind
// the first of them on the plan row), and run when it is released.
func raceOnRow(
	t *testing.T, h *planLifecycle, table string, id int64, calls ...func() (int, map[string]any),
) []raceResult {
	t.Helper()
	release := holdRow(t, h, fmt.Sprintf("SELECT 1 FROM %s WHERE id = %d FOR UPDATE", table, id))
	order := make([]chan raceResult, len(calls))
	for i, call := range calls {
		order[i] = make(chan raceResult, 1)
		go func() {
			code, body := call()
			order[i] <- raceResult{code, body}
		}()
		waitForBlockedWriters(t, h, i+1)
	}
	release()
	out := make([]raceResult, len(calls))
	for i := range calls {
		out[i] = <-order[i]
	}
	return out
}

func holdRow(t *testing.T, h *planLifecycle, lock string) (release func()) {
	t.Helper()
	tx, err := h.pool.Begin(context.Background())
	require.NoError(t, err)
	_, err = tx.Exec(context.Background(), lock)
	require.NoError(t, err)
	done := false
	release = func() {
		done = true
		require.NoError(t, tx.Commit(context.Background()))
	}
	t.Cleanup(func() {
		if !done {
			_ = tx.Rollback(context.Background())
		}
	})
	return release
}

// oneLands asserts the first call answered 200 and the second was refused with these words.
func oneLands(t *testing.T, res []raceResult, code int, words string) {
	t.Helper()
	require.Equalf(t, http.StatusOK, res[0].code, "the first: %v", res[0].body)
	require.Equalf(t, code, res[1].code, "the second: %v", res[1].body)
	assert.Contains(t, res[1].body["error"], words)
}

func bothLand(t *testing.T, res []raceResult) {
	t.Helper()
	require.Equalf(t, http.StatusOK, res[0].code, "the first: %v", res[0].body)
	require.Equalf(t, http.StatusOK, res[1].code, "the second: %v", res[1].body)
}

const notResolving = "plan is not in resolving status"

func TestSpreadOneSave_GivePeerAtOnce(t *testing.T) {
	setup := func(t *testing.T, picks int) (h *planLifecycle, planID int64, prep int, a, b int64) {
		h = newPlanLifecycle(t, 3)
		choices := []string{spOptGivePeer}
		if picks == 2 {
			choices = append(choices, spOptGivePeer)
		}
		planID, prep = spMarWith(t, h, choices...)
		a, b = h.seedPeer(prep, "Ann"), h.seedPeer(prep, "Bet")
		return h, planID, prep, a, b
	}

	t.Run("the same peer twice is given once", func(t *testing.T) {
		h, planID, prep, a, _ := setup(t, 2)
		tap := givePeer(h, prep, planID, a)
		res := raceOnRow(t, h, "assets", a, tap, tap)
		oneLands(t, res, http.StatusForbidden, "peer must be one of the preparer's assets")
		assert.Equal(t, 1, h.resolutionData(planID).SpreadPropaganda.GivePeerDone)
		assert.Equal(t, 1, logLines(t, h, "lost the peer"))
	})
	t.Run("two peers for two picks are both counted, and the plan closes", func(t *testing.T) {
		h, planID, prep, a, b := setup(t, 2)
		bothLand(t, raceHeld(t, h, planID, givePeer(h, prep, planID, a), givePeer(h, prep, planID, b)))
		assert.Equal(t, 2, h.resolutionData(planID).SpreadPropaganda.GivePeerDone)
		assert.Equal(t, model.PlanResolved, mustGetPlan(t, h, planID).Status)
		assert.Equal(t, 1, systemPosts(t, h, "plan.resolved.mar"))
	})
	t.Run("two peers for one pick: only one leaves", func(t *testing.T) {
		h, planID, prep, a, b := setup(t, 1)
		res := raceHeld(t, h, planID, givePeer(h, prep, planID, a), givePeer(h, prep, planID, b))
		oneLands(t, res, http.StatusConflict, notResolving)
		assert.Equal(t, h.tg.Players[prep].ID, ownerOfAsset(t, h, b), "the second stayed")
		assert.Equal(t, 1, logLines(t, h, "lost the peer"))
	})
}

func TestSpreadOneSave_BreakSelfAtOnce(t *testing.T) {
	setup := func(t *testing.T, picks int) (h *planLifecycle, planID int64, prep int, asset, m1, m2 int64) {
		h = newPlanLifecycle(t, 3)
		choices := []string{spOptBreakSelf}
		if picks == 2 {
			choices = append(choices, spOptBreakSelf)
		}
		planID, prep = spMarWith(t, h, choices...)
		asset, m1, m2 = twoNotes(t, h, prep)
		return h, planID, prep, asset, m1, m2
	}

	t.Run("the same note twice is torn and counted once", func(t *testing.T) {
		h, planID, prep, asset, m1, _ := setup(t, 2)
		tap := breakSelf(h, prep, planID, asset, m1)
		res := raceOnRow(t, h, "marginalia", m1, tap, tap)
		oneLands(t, res, http.StatusConflict, "marginalia is already torn")
		assert.Equal(t, 1, h.resolutionData(planID).SpreadPropaganda.BreakSelfDone)
		assert.Equal(t, 1, logLines(t, h, "broke their own"))
	})
	t.Run("two notes for two picks are both counted", func(t *testing.T) {
		h, planID, prep, asset, m1, m2 := setup(t, 2)
		bothLand(t, raceHeld(t, h, planID,
			breakSelf(h, prep, planID, asset, m1), breakSelf(h, prep, planID, asset, m2)))
		assert.Equal(t, 2, h.resolutionData(planID).SpreadPropaganda.BreakSelfDone)
		assert.Equal(t, model.PlanResolved, mustGetPlan(t, h, planID).Status)
	})
	t.Run("two notes for one pick: only one tears", func(t *testing.T) {
		h, planID, prep, asset, m1, m2 := setup(t, 1)
		res := raceHeld(t, h, planID,
			breakSelf(h, prep, planID, asset, m1), breakSelf(h, prep, planID, asset, m2))
		oneLands(t, res, http.StatusConflict, notResolving)
		assert.Equal(t, 1, tornNotes(h, asset))
	})
}

// Two different steps of one plan sent together: both are kept, so the plan finishes.
func TestSpreadOneSave_DifferentStepsAtOnce(t *testing.T) {
	t.Run("a peer given and a self broken", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		planID, prep := spMarWith(t, h, spOptGivePeer, spOptBreakSelf)
		peer := h.seedPeer(prep, "Ann")
		asset, m1, _ := twoNotes(t, h, prep)
		bothLand(t, raceHeld(t, h, planID,
			givePeer(h, prep, planID, peer), breakSelf(h, prep, planID, asset, m1)))
		sp := h.resolutionData(planID).SpreadPropaganda
		assert.Equal(t, 1, sp.GivePeerDone)
		assert.Equal(t, 1, sp.BreakSelfDone)
		assert.Equal(t, model.PlanResolved, mustGetPlan(t, h, planID).Status)
	})
	t.Run("both steps forfeited", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		planID, prep := spMarWith(t, h, spOptGivePeer, spOptBreakSelf)
		bothLand(t, raceHeld(t, h, planID,
			forfeit(h, prep, planID, spOptGivePeer), forfeit(h, prep, planID, spOptBreakSelf)))
		assert.Equal(t, model.PlanResolved, mustGetPlan(t, h, planID).Status)
	})
}

func TestSpreadOneSave_ForfeitAtOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, prep := spMarWith(t, h, spOptGivePeer, spOptBreakSelf)
	tap := forfeit(h, prep, planID, spOptGivePeer)
	res := raceHeld(t, h, planID, tap, tap)
	oneLands(t, res, http.StatusConflict, "no remaining picks to forfeit for this step")
	assert.Equal(t, 1, logLines(t, h, "had no eligible"))
}

func TestSpreadOneSave_CreateArtifactAtOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, prep := spMade(t, h)
	artifacts := func() int {
		return h.count(`SELECT count(*) FROM assets WHERE game_id = $1 AND asset_type = 'artifact'`, h.tg.Game.ID)
	}
	before := artifacts()
	tap := createArtifact(h, prep, planID)
	res := raceHeld(t, h, planID, tap, tap)
	oneLands(t, res, http.StatusConflict, notResolving)
	assert.Equal(t, before+1, artifacts(), "one artifact")
	assert.Len(t, saTruths(t, h), 1, "one truth")
	assert.Equal(t, 1, logLines(t, h, "authored a new artifact"))
}

func TestSpreadOneSave_DeclineAndCast(t *testing.T) {
	setup := func(t *testing.T) (h *planLifecycle, child int64, decline, cast func() (int, map[string]any)) {
		h = newPlanLifecycle(t, 3)
		_, c, idx := spCounterPropToPreRoll(t, h)
		return h, c.ID,
			srCall(h, idx, c.ID, "sp-decline-counter", nil),
			srCall(h, idx, c.ID, "sp-cast-roll", map[string]any{"narration": "Hear me."})
	}
	t.Run("declined twice, once on the record", func(t *testing.T) {
		h, child, decline, _ := setup(t)
		res := raceHeld(t, h, child, decline, decline)
		oneLands(t, res, http.StatusConflict, notResolving)
		assert.Equal(t, 1, logLines(t, h, "declined to spread"))
		closed := mustGetPlan(t, h, child)
		assert.Equal(t, model.PlanResolved, closed.Status)
		assert.Nil(t, closed.Result, "a declined counter-propaganda fizzles: no result")
	})
	t.Run("the cast first: the decline is refused and the plan stays", func(t *testing.T) {
		h, child, decline, cast := setup(t)
		res := raceHeld(t, h, child, cast, decline)
		oneLands(t, res, http.StatusConflict, "there is no counter-propaganda to decline")
		assert.Equal(t, model.PlanResolving, mustGetPlan(t, h, child).Status)
		assert.Zero(t, logLines(t, h, "declined to spread"))
	})
	t.Run("the decline first: the cast is refused", func(t *testing.T) {
		h, child, decline, cast := setup(t)
		res := raceHeld(t, h, child, decline, cast)
		oneLands(t, res, http.StatusConflict, notResolving)
		assert.Zero(t, h.rollCount(child))
	})
}

func TestSpreadOneSave_CounterRumorAtOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, _, actor, _, _ := srMar(t, h)
	write := func(text string) func() (int, map[string]any) {
		return srCall(h, actor, plan.ID, "sr-counter-rumor", map[string]any{"text": text})
	}
	res := raceHeld(t, h, plan.ID, write("The first tale."), write("The second tale."))
	oneLands(t, res, http.StatusConflict, "the counter-rumor has already been written")
	assert.Equal(t, "The first tale.", h.resolutionData(plan.ID).SpreadRumors.CounterRumorText)
	assert.Equal(t, 1, logLines(t, h, "The rumor backfired"))
	assert.NotContains(t, strings.Join(h.playerPosts(), "\n"), "The second tale.")
}

// ── the board changing under a move ──────────────────────────────────────────

// whileAnotherChanges runs change in a transaction of its own, which holds the rows it
// wrote, sends the call into them, and commits: the call must see what was committed.
func whileAnotherChanges(
	t *testing.T, h *planLifecycle, change func(tx pgx.Tx), call func() (int, map[string]any),
) raceResult {
	t.Helper()
	tx, err := h.pool.Begin(context.Background())
	require.NoError(t, err)
	t.Cleanup(func() { _ = tx.Rollback(context.Background()) })
	change(tx)
	done := make(chan raceResult, 1)
	go func() {
		code, body := call()
		done <- raceResult{code, body}
	}()
	waitForBlockedWriters(t, h, 1)
	require.NoError(t, tx.Commit(context.Background()))
	return <-done
}

func execIn(t *testing.T, sql string, args ...any) func(pgx.Tx) {
	return func(tx pgx.Tx) {
		t.Helper()
		_, err := tx.Exec(context.Background(), sql, args...)
		require.NoError(t, err)
	}
}

func TestSpreadOneSave_TheAssetMovesUnderTheMove(t *testing.T) {
	const transfer = `UPDATE assets SET owner_id = $1 WHERE id = $2`
	const destroy = `UPDATE assets SET is_destroyed = TRUE, destroyed_at = now() WHERE id = $1`

	t.Run("give-peer: the peer was taken by another", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		planID, prep := spMarWith(t, h, spOptGivePeer)
		peer := h.seedPeer(prep, "Ann")
		third := h.tg.Players[(prep+2)%3].ID
		res := whileAnotherChanges(t, h, execIn(t, transfer, third, peer), givePeer(h, prep, planID, peer))
		require.Equalf(t, http.StatusForbidden, res.code, "%v", res.body)
		assert.Equal(t, third, ownerOfAsset(t, h, peer), "the other move's transfer stands")
		assert.Zero(t, h.resolutionData(planID).SpreadPropaganda.GivePeerDone)
	})
	t.Run("give-peer: the peer was destroyed", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		planID, prep := spMarWith(t, h, spOptGivePeer)
		peer := h.seedPeer(prep, "Ann")
		res := whileAnotherChanges(t, h, execIn(t, destroy, peer), givePeer(h, prep, planID, peer))
		require.Equalf(t, http.StatusConflict, res.code, "%v", res.body)
		assert.Equal(t, "that peer is destroyed", res.body["error"])
		assert.Equal(t, h.tg.Players[prep].ID, ownerOfAsset(t, h, peer))
	})
	t.Run("break-self: the note was torn by another", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		planID, prep := spMarWith(t, h, spOptBreakSelf)
		asset, m1, _ := twoNotes(t, h, prep)
		// As every tear is made now: the asset held, then the note.
		res := whileAnotherChanges(t, h, func(tx pgx.Tx) {
			execIn(t, `SELECT 1 FROM assets WHERE id = $1 FOR NO KEY UPDATE`, asset)(tx)
			execIn(t, `UPDATE marginalia SET is_torn = TRUE WHERE id = $1`, m1)(tx)
		}, breakSelf(h, prep, planID, asset, m1))
		require.Equalf(t, http.StatusConflict, res.code, "%v", res.body)
		assert.Equal(t, "marginalia is already torn", res.body["error"])
		assert.Zero(t, h.resolutionData(planID).SpreadPropaganda.BreakSelfDone, "the pick is still owed")
	})
	t.Run("break-self: the asset was taken by another", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		planID, prep := spMarWith(t, h, spOptBreakSelf)
		asset, m1, _ := twoNotes(t, h, prep)
		res := whileAnotherChanges(t, h, execIn(t, transfer, h.tg.Players[(prep+1)%3].ID, asset),
			breakSelf(h, prep, planID, asset, m1))
		require.Equalf(t, http.StatusForbidden, res.code, "%v", res.body)
		assert.Zero(t, tornNotes(h, asset))
	})
	for _, self := range []bool{false, true} {
		name := "take agreed: the asset went to another"
		if self {
			name = "self-consented take: the asset went to another"
		}
		t.Run(name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			plan, prep, victim, loot := srReadyToTake(t, h, self)
			third := h.tg.Players[(prep+2)%3].ID
			ask := srCall(h, prep, plan.ID, "request-take-consent", map[string]any{
				"result": makeOutcome, "choices": []string{"take_asset"}, "take_asset_ids": []int64{loot},
			})
			call := ask
			if !self {
				code, body := ask()
				require.Equalf(t, http.StatusOK, code, "%v", body)
				call = srCall(h, victim, plan.ID, "respond-take-consent", map[string]any{"agree": true})
			}
			res := whileAnotherChanges(t, h, execIn(t, transfer, third, loot), call)
			require.Equalf(t, http.StatusConflict, res.code, "%v", res.body)
			assert.Contains(t, res.body["error"], "changed hands or been destroyed")
			assert.Equal(t, third, ownerOfAsset(t, h, loot), "the other move's transfer stands")
			assert.Zero(t, h.count(`SELECT count(*) FROM rumors WHERE game_id = $1`, h.tg.Game.ID))
		})
	}
}

// What the take request read before the lock is read again on the locked row: who loses the
// assets (the rumor's subject may have changed hands) and whether the roll is a mar.
func TestSpreadOneSave_TakeRequestRereadsOnTheLockedRow(t *testing.T) {
	park := func(t *testing.T, h *planLifecycle, planID int64, call func() (int, map[string]any),
		change string, args ...any,
	) raceResult {
		release := holdPlanLock(t, h, planID)
		done := make(chan raceResult, 1)
		go func() {
			code, body := call()
			done <- raceResult{code, body}
		}()
		waitForBlockedWriters(t, h, 1)
		_, err := h.pool.Exec(context.Background(), change, args...)
		require.NoError(t, err)
		release()
		return <-done
	}
	setup := func(t *testing.T) (*planLifecycle, dbgen.Plan, int, func() (int, map[string]any)) {
		h := newPlanLifecycle(t, 3)
		plan, prep, _, loot := srReadyToTake(t, h, false)
		return h, plan, prep, srCall(h, prep, plan.ID, "request-take-consent", map[string]any{
			"result": makeOutcome, "choices": []string{"take_asset"}, "take_asset_ids": []int64{loot},
		})
	}

	t.Run("the rumor's subject changed hands", func(t *testing.T) {
		h, plan, prep, ask := setup(t)
		res := park(t, h, plan.ID, ask, `UPDATE assets SET owner_id = $1 WHERE id = $2`,
			h.tg.Players[(prep+2)%3].ID, *plan.TargetAssetID)
		require.Equalf(t, http.StatusConflict, res.code, "%v", res.body)
		assert.Nil(t, h.resolutionData(plan.ID).SpreadRumors.PendingTakeConsent, "nothing was stored")
	})
	t.Run("the roll reads as a mar", func(t *testing.T) {
		h, plan, _, ask := setup(t)
		res := park(t, h, plan.ID, ask, `UPDATE dice_rolls SET outcome = 'mar' WHERE plan_id = $1`, plan.ID)
		require.NotEqualf(t, http.StatusOK, res.code, "%v", res.body)
		assert.Nil(t, h.resolutionData(plan.ID).SpreadRumors.PendingTakeConsent, "nothing was stored")
	})
}

// ── a stop, or a failed read, at each statement ──────────────────────────────

type spreadMove struct {
	name string
	// setup plays a fresh game up to the move and returns it, ready to send.
	setup func(t *testing.T, h *planLifecycle) (idx int, path string, body any)
	// writes are stopped as a real database error stops them (the transaction is aborted).
	writes []string
	// reads fail cleanly, so a move that reads a failure as "none" carries on and is caught.
	reads []string
}

func spreadMoves() []spreadMove {
	send := func(h *planLifecycle, idx int, planID int64, route string, body any) (int, string, any) {
		return idx, "/api/plans/" + itoa(planID) + "/" + route, body
	}
	closing := []string{"SetPlanResolutionData", "CreateSystemPost", "SetPlanResultIfResolving"}
	return []spreadMove{
		{
			name: "give-peer",
			setup: func(t *testing.T, h *planLifecycle) (int, string, any) {
				planID, prep := spMarWith(t, h, spOptGivePeer)
				return send(h, prep, planID, "give-peer", map[string]any{
					"peer_asset_id": h.seedPeer(prep, "Ann"), "to_player_id": h.tg.Players[(prep+1)%3].ID,
				})
			},
			writes: append([]string{"TransferAsset"}, closing...),
			reads:  []string{"GetPlansTargeting", "LockAssetsByIDs", "GetPlayerByID"},
		},
		{
			name: "break-self",
			setup: func(t *testing.T, h *planLifecycle) (int, string, any) {
				planID, prep := spMarWith(t, h, spOptBreakSelf)
				asset, m1, _ := twoNotes(t, h, prep)
				return send(h, prep, planID, "break-self", map[string]any{"asset_id": asset, "marginalia_id": m1})
			},
			writes: append([]string{"TearMarginalia"}, closing...),
			reads:  []string{"GetPlansTargeting", "LockAssetsByIDs", "GetMarginaliaByID"},
		},
		{
			name: "create-artifact",
			setup: func(t *testing.T, h *planLifecycle) (int, string, any) {
				planID, prep := spMade(t, h)
				return send(h, prep, planID, "create-artifact", map[string]any{
					"narration": "Everything changes.", "name": "A statue", "marginalia": []string{"tall"},
				})
			},
			writes: append([]string{"CreateAsset", "CreatePlayerMessage", "CreateTruth"}, closing...),
			reads:  []string{"GetPlansTargeting"},
		},
		{
			name: "sp-forfeit-step",
			setup: func(t *testing.T, h *planLifecycle) (int, string, any) {
				planID, prep := spMarWith(t, h, spOptGivePeer)
				return send(h, prep, planID, "sp-forfeit-step", map[string]any{"step": spOptGivePeer})
			},
			writes: closing,
			reads:  []string{"GetPlansTargeting", "ListAssetsByOwner"},
		},
		{
			name: "sp-decline-counter",
			setup: func(t *testing.T, h *planLifecycle) (int, string, any) {
				_, child, idx := spCounterPropToPreRoll(t, h)
				return send(h, idx, child.ID, "sp-decline-counter", nil)
			},
			writes: closing,
			reads:  []string{"GetDiceRollByPlanID", "GetPlanByID"},
		},
		{
			name: "make-choice counter-propaganda",
			setup: func(t *testing.T, h *planLifecycle) (int, string, any) {
				plan, prep := spPrepared(t, h)
				roll := h.resolveAndCast(plan.ID)
				_, err := h.q.CreateDiceRollDie(context.Background(), dbgen.CreateDiceRollDieParams{
					RollID: roll.ID, PlayerID: h.tg.Players[(prep+1)%3].ID, IsInterference: true,
				})
				require.NoError(t, err)
				h.forceRoll(roll.ID, marOutcome, roll.Difficulty-1)
				return send(h, prep, plan.ID, "make-choice",
					map[string]any{"result": marOutcome, "choices": []string{spOptCounterProp}})
			},
			writes: []string{"CreatePlan", "SetPlanStatus", "SetPlanResolutionData", "CreateSystemPost"},
			reads:  []string{"ListInterferenceDiceByRoll", "GetRanking", "CountPlansOnRow"},
		},
		{
			name: "sr-counter-rumor",
			setup: func(t *testing.T, h *planLifecycle) (int, string, any) {
				plan, _, actor, _, _ := srMar(t, h)
				return send(h, actor, plan.ID, "sr-counter-rumor", map[string]any{"text": "Another tale."})
			},
			writes: []string{"SetPlanResolutionData", "CreatePlayerMessage", "CreateSystemPost"},
			reads:  []string{"GetDiceRollByPlanID", "GetAssetByID"},
		},
		{
			name: "self-consented take",
			setup: func(t *testing.T, h *planLifecycle) (int, string, any) {
				plan, prep, _, loot := srReadyToTake(t, h, true)
				return send(h, prep, plan.ID, "request-take-consent", map[string]any{
					"result": makeOutcome, "choices": []string{"take_asset"}, "take_asset_ids": []int64{loot},
				})
			},
			// No TransferAsset: the asset is already the taker's, so nothing moves.
			writes: append([]string{"CreateRumor"}, closing...),
			reads:  []string{"GetDiceRollByPlanID", "LockAssetsByIDs", "ListRumors"},
		},
	}
}

// A move stopped at any of its statements leaves nothing behind, and the button the player
// pressed still works.
func TestSpreadOneSave_AStopKeepsNothing(t *testing.T) {
	for _, move := range spreadMoves() {
		stops := func(queries []string, poison bool) {
			for _, query := range queries {
				t.Run(move.name+" at "+query, func(t *testing.T) {
					h := newPlanLifecycle(t, 3)
					idx, path, body := move.setup(t, h)
					before := boardOf(t, h)
					// A write is stopped wherever it runs, so a move that writes outside its
					// transaction is caught; a read only inside one, past the early checks.
					s := newStopAt(h, query, true, poison)
					s.poison = poison
					router := stoppedRouter(h, s)

					s.armed.Store(true)
					code, resp := postVia(t, h, router, idx, path, body)

					require.Positivef(t, s.hits.Load(), "the move never ran %s", query)
					require.Equalf(t, http.StatusInternalServerError, code, "%v", resp)
					require.Equal(t, before, boardOf(t, h), "nothing was kept")

					code, resp = h.post(idx, path, body)
					require.Equalf(t, http.StatusOK, code, "the same button again: %v", resp)
				})
			}
		}
		stops(move.writes, true)
		stops(move.reads, false)
	}
}

// A secret rumor's prepare re-reads the plan after hiding its words. A failed re-read is the
// prepare's failure: the copy still in hand holds the secret.
func TestSpreadOneSave_AFailedReReadFailsTheSecretPrepare(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	prep := h.focusPlayerIdx()
	subject := h.seedPeer((prep+1)%3, "the Duchess")
	shelter := h.seedPeer(prep, "the cook")
	h.finishTurnScene(prep)
	notes := "she poisons her own wine"
	req := PreparePlanRequest{
		PlanType: model.PlanSpreadRumors, TargetAssetID: &subject, PreparationNotes: &notes, SecretAssetID: &shelter,
	}
	before := boardOf(t, h)
	s := newStopAt(h, "GetPlanByID", true, false)
	s.armed.Store(true)

	code, resp := postVia(t, h, stoppedRouter(h, s), prep, "/api/tables/"+itoa(h.tg.Game.ID)+"/prepare-plan", req)

	require.Positive(t, s.hits.Load())
	require.Equalf(t, http.StatusInternalServerError, code, "%v", resp)
	require.Equal(t, before, boardOf(t, h), "nothing was kept")
}

// ── the take request ─────────────────────────────────────────────────────────

func takeAsk(h *planLifecycle, prep int, planID, asset int64) func() (int, map[string]any) {
	return srCall(h, prep, planID, "request-take-consent", map[string]any{
		"result": makeOutcome, "choices": []string{"take_asset"}, "take_asset_ids": []int64{asset},
	})
}

// "If they refuse, choose a different option" (book p.59): the server refuses a second
// request, not only the page.
func TestSpreadOneSave_ARefusedTakeStaysRefused(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prep, victim, loot := srReadyToTake(t, h, false)
	other := h.seedPeer(victim, "Second Heirloom")
	code, body := takeAsk(h, prep, plan.ID, loot)()
	require.Equalf(t, http.StatusOK, code, "%v", body)
	code, body = srCall(h, victim, plan.ID, "respond-take-consent", map[string]any{"agree": false})()
	require.Equalf(t, http.StatusOK, code, "%v", body)

	code, body = takeAsk(h, prep, plan.ID, other)()

	require.Equalf(t, http.StatusConflict, code, "%v", body)
	assert.Contains(t, body["error"], "refused a take")
	sr := h.resolutionData(plan.ID).SpreadRumors
	assert.True(t, sr.TakeAssetDenied, "still refused")
	assert.Nil(t, sr.PendingTakeConsent)
}

// An answer names what the victim's page showed. A late retry of an old Agree or Disagree
// meets a request for something else and is refused; a page from before this sends none.
func TestSpreadOneSave_AnAnswerNamesWhatItAnswers(t *testing.T) {
	answer := func(
		h *planLifecycle, yes bool, victim int, planID int64, seen []int64,
	) func() (int, map[string]any) {
		body := map[string]any{"agree": yes}
		if seen != nil {
			body["asset_ids"] = seen
		}
		return srCall(h, victim, planID, "respond-take-consent", body)
	}
	agree := func(h *planLifecycle, victim int, planID int64, seen ...int64) func() (int, map[string]any) {
		return answer(h, true, victim, planID, seen)
	}
	disagree := func(h *planLifecycle, victim int, planID int64, seen ...int64) func() (int, map[string]any) {
		return answer(h, false, victim, planID, seen)
	}
	setup := func(t *testing.T) (h *planLifecycle, planID int64, victim int, first, second int64) {
		h = newPlanLifecycle(t, 3)
		plan, prep, victim, loot := srReadyToTake(t, h, false)
		second = h.seedPeer(victim, "Second Heirloom")
		// The first request lapses (its asset left and came back), and a second is made.
		code, body := takeAsk(h, prep, plan.ID, loot)()
		require.Equalf(t, http.StatusOK, code, "%v", body)
		ctx := context.Background()
		require.NoError(t, h.q.TransferAsset(ctx, dbgen.TransferAssetParams{
			ID: loot, OwnerID: h.tg.Players[prep].ID,
		}))
		code, body = agree(h, victim, plan.ID, loot)()
		require.Equalf(t, http.StatusConflict, code, "the first request lapses: %v", body)
		require.NoError(t, h.q.TransferAsset(ctx, dbgen.TransferAssetParams{
			ID: loot, OwnerID: h.tg.Players[victim].ID,
		}))
		code, body = takeAsk(h, prep, plan.ID, second)()
		require.Equalf(t, http.StatusOK, code, "%v", body)
		return h, plan.ID, victim, loot, second
	}

	t.Run("the old request's ids are refused and the new one still stands", func(t *testing.T) {
		h, planID, victim, first, second := setup(t)
		code, body := agree(h, victim, planID, first)()
		require.Equalf(t, http.StatusPreconditionFailed, code, "%v", body)
		assert.Contains(t, body["error"], "changed since you saw it")
		assert.Equal(t, h.tg.Players[victim].ID, ownerOfAsset(t, h, second), "nothing was taken")
		require.NotNil(t, h.resolutionData(planID).SpreadRumors.PendingTakeConsent)

		code, body = agree(h, victim, planID, second)()
		require.Equalf(t, http.StatusOK, code, "the ids shown now: %v", body)
		assert.NotEqual(t, h.tg.Players[victim].ID, ownerOfAsset(t, h, second))
	})
	t.Run("a Disagree for the old request refuses nothing", func(t *testing.T) {
		h, planID, victim, first, _ := setup(t)
		code, body := disagree(h, victim, planID, first)()
		require.Equalf(t, http.StatusPreconditionFailed, code, "%v", body)
		sr := h.resolutionData(planID).SpreadRumors
		assert.False(t, sr.TakeAssetDenied, "the asker keeps the option")
		require.NotNil(t, sr.PendingTakeConsent, "the new request still stands")
	})
	t.Run("a page that sends none refuses what stands", func(t *testing.T) {
		h, planID, victim, _, _ := setup(t)
		code, body := disagree(h, victim, planID)()
		require.Equalf(t, http.StatusOK, code, "%v", body)
		sr := h.resolutionData(planID).SpreadRumors
		assert.True(t, sr.TakeAssetDenied)
		assert.Nil(t, sr.PendingTakeConsent)
	})
	t.Run("a page that sends none agrees to what stands", func(t *testing.T) {
		h, planID, victim, _, second := setup(t)
		code, body := agree(h, victim, planID)()
		require.Equalf(t, http.StatusOK, code, "%v", body)
		assert.NotEqual(t, h.tg.Players[victim].ID, ownerOfAsset(t, h, second))
	})
}
