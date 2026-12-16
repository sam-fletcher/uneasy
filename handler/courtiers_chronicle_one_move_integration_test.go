//go:build integration

package handler

// Exchange Courtiers' moves and Chronicle Histories' make-step are each one transaction
// under the plan's row lock. These tests send them twice at once, send two that contradict
// each other, stop the server at each statement, and then read what the table is left with.

import (
	"context"
	"fmt"
	"net/http"
	"slices"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// ── setups ───────────────────────────────────────────────────────────────────

type ecTable struct {
	plan                      dbgen.Plan
	prep, target              int // player indices
	targetPeer, requestedPeer int64
}

// ecFairTradeOffered is a resolving Exchange Courtiers with the target's offer made and the
// preparer's answer owed.
func ecFairTradeOffered(t *testing.T, h *planLifecycle) ecTable {
	t.Helper()
	tb := ecFairTradeOpen(t, h)
	code, body := ecOffer(t, h, tb.target, tb.plan.ID, tb.requestedPeer)
	require.Equalf(t, http.StatusOK, code, "offer: %v", body)
	return tb
}

// ecFairTradeOpen is the same before any offer.
func ecFairTradeOpen(t *testing.T, h *planLifecycle) ecTable {
	t.Helper()
	prep := h.focusPlayerIdx()
	target := (prep + 1) % len(h.tg.Players)
	targetPeer := h.seedPeer(target, "coveted peer")
	requested := h.seedPeer(prep, "requested peer")
	notes := "exchange"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanExchangeCourtiers,
		TargetPlayerID:   &h.tg.Players[target].ID,
		TargetAssetID:    &targetPeer,
		PreparationNotes: &notes,
	})
	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))
	return ecTable{plan: plan, prep: prep, target: target, targetPeer: targetPeer, requestedPeer: requested}
}

// ecMessyOwed is a made Courtiers whose preparer chose "messy": the target owes a break on
// one of the preparer's peers, which carries two notes.
func ecMessyOwed(t *testing.T, h *planLifecycle) (ecTable, []int64) {
	t.Helper()
	plan, prep, target, targetPeer, requested, rollID, difficulty := ecToRoll(t, h)
	h.forceRoll(rollID, "make", int16(difficulty))
	h.makeChoiceAs(prep, plan.ID, makeOutcome, []string{"messy"})
	margs := addNotes(t, h, requested, "a soft voice", "a sharp eye")
	return ecTable{plan, prep, target, targetPeer, requested}, margs
}

// ecRiposteOwed is a marred Courtiers whose target chose "riposte": the preparer may break
// the requested peer, which carries three notes, or surrender it.
func ecRiposteOwed(t *testing.T, h *planLifecycle) (ecTable, []int64) {
	t.Helper()
	plan, prep, target, targetPeer, requested := ecToMarWithRequest(t, h)
	margs := addNotes(t, h, requested, "a soft voice", "a sharp eye", "a long memory")
	code, body := ecMakeChoice(t, h, target, plan.ID, []string{"riposte"})
	require.Equalf(t, http.StatusOK, code, "riposte: %v", body)
	return ecTable{plan, prep, target, targetPeer, requested}, margs
}

func addNotes(t *testing.T, h *planLifecycle, assetID int64, texts ...string) []int64 {
	t.Helper()
	var ids []int64
	for i, text := range texts {
		m, err := h.q.CreateMarginalia(context.Background(), dbgen.CreateMarginaliaParams{
			AssetID: assetID, Position: int16(i + 1), Text: text,
		})
		require.NoError(t, err)
		ids = append(ids, m.ID)
	}
	return ids
}

func ecCall(h *planLifecycle, idx int, planID int64, route string, body any) func() (int, map[string]any) {
	return func() (int, map[string]any) { return postConcurrently(h, idx, planPath(planID, route), body) }
}

func acceptBody() map[string]any { return map[string]any{"action": "accept"} }

func declineBody() map[string]any { return map[string]any{"action": "decline"} }

func offerBody(assetID int64) map[string]any {
	return map[string]any{"action": "offer", "offered_asset_id": assetID}
}

// boardState is everything a move could have half done: the plan's status, result and state,
// every asset's owner and fate, the torn notes, and the lines on the record.
func boardState(t *testing.T, h *planLifecycle, planID int64) string {
	t.Helper()
	var state string
	require.NoError(t, h.pool.QueryRow(context.Background(), `
		SELECT concat_ws(' | ',
		  (SELECT concat_ws(' ', status, result, resolution_data) FROM plans WHERE id = $2),
		  (SELECT string_agg(concat_ws(':', id, owner_id, is_destroyed, is_main_character), ',' ORDER BY id)
		     FROM assets WHERE game_id = $1),
		  (SELECT string_agg(m.id::text, ',' ORDER BY m.id) FROM marginalia m
		     JOIN assets a ON a.id = m.asset_id WHERE a.game_id = $1 AND m.is_torn),
		  (SELECT count(*) FROM scene_posts WHERE game_id = $1),
		  (SELECT count(*) FROM secret_visibility v JOIN secrets s ON s.id = v.secret_id
		     JOIN assets a ON a.id = s.asset_id WHERE a.game_id = $1),
		  (SELECT count(*) FROM asset_news WHERE game_id = $1))`,
		h.tg.Game.ID, planID).Scan(&state))
	return state
}

func ownerOf(t *testing.T, h *planLifecycle, assetID int64) int64 {
	t.Helper()
	a, err := h.q.GetAssetByID(context.Background(), assetID)
	require.NoError(t, err)
	return a.OwnerID
}

// linesContaining counts the action-log lines that contain text.
func linesContaining(t *testing.T, h *planLifecycle, text string) int {
	t.Helper()
	return h.count(`SELECT count(*) FROM scene_posts WHERE game_id = $1 AND system_code IS NOT NULL
		AND position($2 in body) > 0`, h.tg.Game.ID, text)
}

func requireFirstWins(t *testing.T, res []raceResult, loserCode int, loserWords string) {
	t.Helper()
	require.Equalf(t, http.StatusOK, res[0].code, "the first: %v", res[0].body)
	require.Equalf(t, loserCode, res[1].code, "the second: %v", res[1].body)
	assert.Contains(t, fmt.Sprint(res[1].body["error"]), loserWords)
}

// ── two at once ──────────────────────────────────────────────────────────────

func TestOneMove_AnOfferSentTwiceAtOnceIsOneLine(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	tb := ecFairTradeOpen(t, h)
	offer := ecCall(h, tb.target, tb.plan.ID, "fair-trade", offerBody(tb.requestedPeer))

	res := raceHeld(t, h, tb.plan.ID, offer, offer)

	require.Equalf(t, http.StatusOK, res[0].code, "%v", res[0].body)
	require.Equalf(t, http.StatusOK, res[1].code, "%v", res[1].body)
	assert.Equal(t, 1, linesContaining(t, h, "proposed a fair trade"), "one line for one offer")
}

func TestOneMove_ATradeAcceptedTwiceAtOnceSwapsOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	tb := ecFairTradeOffered(t, h)
	accept := ecCall(h, tb.prep, tb.plan.ID, "fair-trade", acceptBody())

	res := raceHeld(t, h, tb.plan.ID, accept, accept)

	requireFirstWins(t, res, http.StatusConflict, "plan is not in resolving status")
	assert.Equal(t, h.tg.Players[tb.prep].ID, ownerOf(t, h, tb.targetPeer))
	assert.Equal(t, h.tg.Players[tb.target].ID, ownerOf(t, h, tb.requestedPeer))
	assert.Equal(t, 1, linesContaining(t, h, "accepted the fair trade"))
	assert.Equal(t, 1, systemPosts(t, h, "plan.resolved.make"))
}

func TestOneMove_AcceptAndDeclineAtOnceTakeOneAnswer(t *testing.T) {
	for _, tc := range []struct {
		name          string
		first, second map[string]any
		code          int
		words         string
		rolled        int
	}{
		{"accept first", acceptBody(), declineBody(), http.StatusConflict, "plan is not in resolving status", 0},
		{"decline first", declineBody(), acceptBody(), http.StatusConflict, "the dice have already been cast", 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			tb := ecFairTradeOffered(t, h)

			res := raceHeld(t, h, tb.plan.ID,
				ecCall(h, tb.prep, tb.plan.ID, "fair-trade", tc.first),
				ecCall(h, tb.prep, tb.plan.ID, "fair-trade", tc.second))

			requireFirstWins(t, res, tc.code, tc.words)
			assert.Equal(t, tc.rolled, h.rollCount(tb.plan.ID))
			wantTargetOwner := h.tg.Players[tb.prep].ID
			if tc.rolled == 1 {
				wantTargetOwner = h.tg.Players[tb.target].ID
				assert.Equal(t, model.PlanResolving, mustGetPlan(t, h, tb.plan.ID).Status,
					"the plan waits on its dice")
			}
			assert.Equal(t, wantTargetOwner, ownerOf(t, h, tb.targetPeer))
		})
	}
}

// Declining goes on to the dice, so the offer it answered can no longer be changed or
// taken: the forfeit and riposte of a marred roll take the peer that was named.
func TestOneMove_AnOfferRacingADeclineCannotChangeTheRequestedPeer(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	tb := ecFairTradeOffered(t, h)
	other := h.seedPeer(tb.prep, "another peer")

	res := raceHeld(t, h, tb.plan.ID,
		ecCall(h, tb.prep, tb.plan.ID, "fair-trade", declineBody()),
		ecCall(h, tb.target, tb.plan.ID, "fair-trade", offerBody(other)))

	requireFirstWins(t, res, http.StatusConflict, "the dice have already been cast")
	ec := h.resolutionData(tb.plan.ID).ExchangeCourtiers
	require.NotNil(t, ec)
	require.NotNil(t, ec.FairTradeAssetID)
	assert.Equal(t, tb.requestedPeer, *ec.FairTradeAssetID)
	require.NotNil(t, ec.FairTradeAccepted)
	assert.False(t, *ec.FairTradeAccepted, "the decline is still on the record")
}

func TestOneMove_ADeclineSentTwiceAtOnceCastsOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	tb := ecFairTradeOffered(t, h)
	decline := ecCall(h, tb.prep, tb.plan.ID, "fair-trade", declineBody())

	res := raceHeld(t, h, tb.plan.ID, decline, decline)

	requireFirstWins(t, res, http.StatusConflict, "the dice have already been cast")
	assert.Equal(t, 1, h.rollCount(tb.plan.ID))
	assert.Equal(t, 1, linesContaining(t, h, "declined the fair trade"))
}

// The pair the tracker reports: a forfeit and a fair trade both applying. A trade can no
// longer be accepted once it was declined, so the forfeit is the one that moves a peer.
func TestOneMove_AcceptAgainstAForfeitMovesOnePeer(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prep, target, targetPeer, requested := ecToMarWithRequest(t, h)

	res := raceHeld(t, h, plan.ID,
		ecCall(h, target, plan.ID, "make-choice", map[string]any{"result": "mar", "choices": []string{"forfeit"}}),
		ecCall(h, prep, plan.ID, "fair-trade", acceptBody()))

	requireFirstWins(t, res, http.StatusConflict, "plan is not in resolving status")
	assert.Equal(t, h.tg.Players[target].ID, ownerOf(t, h, requested))
	assert.Equal(t, h.tg.Players[target].ID, ownerOf(t, h, targetPeer), "the targeted peer did not move")
}

// The decline has landed and nothing else has: an accept or a new offer from a page that
// has not heard is refused, and the dice stay open.
func TestOneMove_AfterADeclineTheTradeIsClosed(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	tb := ecFairTradeOffered(t, h)
	other := h.seedPeer(tb.prep, "another peer")
	code, body := h.post(tb.prep, planPath(tb.plan.ID, "fair-trade"), declineBody())
	require.Equalf(t, http.StatusOK, code, "%v", body)
	before := boardState(t, h, tb.plan.ID)

	code, body = h.post(tb.prep, planPath(tb.plan.ID, "fair-trade"), acceptBody())
	require.Equalf(t, http.StatusConflict, code, "accept: %v", body)
	assert.Contains(t, fmt.Sprint(body["error"]), "the dice have already been cast")

	code, body = h.post(tb.target, planPath(tb.plan.ID, "fair-trade"), offerBody(other))
	require.Equalf(t, http.StatusConflict, code, "offer: %v", body)
	assert.Contains(t, fmt.Sprint(body["error"]), "the dice have already been cast")
	assert.Equal(t, before, boardState(t, h, tb.plan.ID))
}

func TestOneMove_AMessyBreakSentTwiceAtOnceTearsOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	tb, margs := ecMessyOwed(t, h)

	res := raceHeld(t, h, tb.plan.ID,
		ecCall(h, tb.target, tb.plan.ID, "messy-break", map[string]any{"marginalia_id": margs[0]}),
		ecCall(h, tb.target, tb.plan.ID, "messy-break", map[string]any{"marginalia_id": margs[1]}))

	requireFirstWins(t, res, http.StatusConflict, "plan is not in resolving status")
	assert.Equal(t, 1, tornCount(t, h, margs))
	assert.Equal(t, 1, linesContaining(t, h, "in the mess"))
	assert.Equal(t, 1, systemPosts(t, h, "plan.resolved.make"))
}

// The make path has no riposte, so a riposte sent against a messy break is refused, and
// leaves the break as the one move owed.
func TestOneMove_ARiposteAgainstAMessyBreakIsRefused(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	tb, margs := ecMessyOwed(t, h)

	code, body := h.post(tb.prep, planPath(tb.plan.ID, "riposte-break"), map[string]any{"action": "skip"})
	require.Equalf(t, http.StatusConflict, code, "%v", body)
	code, body = h.post(tb.target, planPath(tb.plan.ID, "messy-break"), map[string]any{"marginalia_id": margs[0]})
	require.Equalf(t, http.StatusOK, code, "%v", body)
	assert.Equal(t, h.tg.Players[tb.prep].ID, ownerOf(t, h, tb.requestedPeer), "nothing was surrendered")
}

func TestOneMove_ARiposteSentTwiceAtOnceActsOnce(t *testing.T) {
	for _, tc := range []struct {
		name   string
		second func(margs []int64) map[string]any
		first  func(margs []int64) map[string]any
		torn   int
	}{
		{
			"two breaks",
			func(m []int64) map[string]any { return map[string]any{"marginalia_id": m[1]} },
			func(m []int64) map[string]any { return map[string]any{"marginalia_id": m[0]} },
			1,
		},
		{
			"break then surrender",
			func([]int64) map[string]any { return map[string]any{"action": "skip"} },
			func(m []int64) map[string]any { return map[string]any{"marginalia_id": m[0]} },
			1,
		},
		{
			"two surrenders",
			func([]int64) map[string]any { return map[string]any{"action": "skip"} },
			func([]int64) map[string]any { return map[string]any{"action": "skip"} },
			0,
		},
		{
			"surrender then break",
			func(m []int64) map[string]any { return map[string]any{"marginalia_id": m[0]} },
			func([]int64) map[string]any { return map[string]any{"action": "skip"} },
			0,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			tb, margs := ecRiposteOwed(t, h)

			res := raceHeld(t, h, tb.plan.ID,
				ecCall(h, tb.prep, tb.plan.ID, "riposte-break", tc.first(margs)),
				ecCall(h, tb.prep, tb.plan.ID, "riposte-break", tc.second(margs)))

			requireFirstWins(t, res, http.StatusConflict, "plan is not in resolving status")
			assert.Equal(t, tc.torn, tornCount(t, h, margs))
			assert.Equal(t, h.tg.Players[tb.target].ID, ownerOf(t, h, tb.requestedPeer))
			assert.Equal(t, 1, linesContaining(t, h, "surrender"), "one surrender line (plus the choice's)")
			assert.Equal(t, 1, systemPosts(t, h, "plan.resolved.mar"))
		})
	}
}

// A double tap on a make-step is one pick though the budget has room for more: the page
// says how many picks it had seen. The same pick again is answered; a different one at a
// step already taken is refused.
func TestOneMove_AChronicleStepSentTwiceAtOnceIsOnePick(t *testing.T) {
	for _, tc := range []struct {
		name, second string
		code         int
	}{
		{"the same option", "echo_present", http.StatusOK},
		{"a different option", "total_control", http.StatusConflict},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			plan, prep, _ := chPrepareToRoll(t, h, "make", 2)
			step := func(option string) func() (int, map[string]any) {
				return ecCall(h, prep, plan.ID, "make-step", map[string]any{"option": option, "step": 0})
			}

			res := raceHeld(t, h, plan.ID, step("echo_present"), step(tc.second))

			require.Equalf(t, http.StatusOK, res[0].code, "%v", res[0].body)
			require.Equalf(t, tc.code, res[1].code, "%v", res[1].body)
			if tc.code == http.StatusConflict {
				assert.Contains(t, fmt.Sprint(res[1].body["error"]), "already recorded")
			} else {
				assert.InDelta(t, 1, res[1].body["choices_done"], 0, "the answer says the one pick")
			}
			ch := h.resolutionData(plan.ID).ChronicleHistories
			require.NotNil(t, ch)
			assert.Equal(t, int16(1), ch.MakeChoicesDone)
			assert.Len(t, ch.Steps, 1)
			assert.Equal(t, 1, linesContaining(t, h, "cut to the present"))
		})
	}
}

// The answer to a pick is lost, and the same pick is sent again: it is answered, not spent,
// even when it was the last one the budget allows.
func TestOneMove_AChronicleStepRetriedAfterItLandedIsNotASecondPick(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prep, _ := chPrepareToRoll(t, h, "make", 2) // a result of 5
	send := func(step int, option string) (int, map[string]any) {
		return h.post(prep, planPath(plan.ID, "make-step"),
			map[string]any{"option": option, "narration": "The old keep.", "step": step})
	}
	for i := range 5 {
		code, body := send(i, "echo_present")
		require.Equalf(t, http.StatusOK, code, "pick %d: %v", i+1, body)
		before := boardState(t, h, plan.ID)
		code, body = send(i, "echo_present")
		require.Equalf(t, http.StatusOK, code, "pick %d again: %v", i+1, body)
		assert.InDelta(t, i+1, body["choices_done"], 0)
		assert.Equal(t, before, boardState(t, h, plan.ID), "pick %d again changed nothing", i+1)
	}
	code, body := send(2, "total_control")
	require.Equalf(t, http.StatusConflict, code, "%v", body)
	assert.Contains(t, fmt.Sprint(body["error"]), "already recorded")
	// The same option with other words is not the pick that landed: refused, so the words
	// are not dropped as sent.
	code, body = h.post(prep, planPath(plan.ID, "make-step"),
		map[string]any{"option": "echo_present", "narration": "The new keep.", "step": 2})
	require.Equalf(t, http.StatusConflict, code, "%v", body)
}

// Which note a break tore is part of the pick: a different note at a step already taken is
// not the same pick, and is refused rather than answered as done.
func TestOneMove_ABreakOfAnotherNoteAtATakenStepIsRefused(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	artifact, margs := chSeedArtifact(t, h, 1, "the lost charter", 2)
	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{PlanType: model.PlanChronicleHistories, PreparationNotes: &notes})
	saPinKnowledgeRank(t, h, plan.PreparerID, 3)
	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))
	roll := chCastRoll(t, h, plan.ID, artifact)
	h.forceRoll(roll.ID, "make", roll.Difficulty+1)
	prep := slices.IndexFunc(h.tg.Players, func(pl dbgen.Player) bool { return pl.ID == plan.PreparerID })
	pick := func(marg int64) (int, map[string]any) {
		return h.post(prep, planPath(plan.ID, "make-step"), map[string]any{
			"option": "break_artifact", "asset_id": artifact, "marginalia_id": marg, "step": 0,
		})
	}

	code, body := pick(margs[0])
	require.Equalf(t, http.StatusOK, code, "%v", body)
	code, body = pick(margs[0])
	require.Equalf(t, http.StatusOK, code, "the same note again: %v", body)
	code, body = pick(margs[1])
	require.Equalf(t, http.StatusConflict, code, "another note: %v", body)
	assert.Equal(t, 1, tornCount(t, h, margs))
}

// ── a trade whose peers moved while it waited ────────────────────────────────

// holdAssetWrite makes an uncommitted write to an asset, as a plan moving or destroying it
// would, and returns the function that commits it.
func holdAssetWrite(t *testing.T, h *planLifecycle, sql string, args ...any) (commit func()) {
	t.Helper()
	ctx := context.Background()
	tx, err := h.pool.Begin(ctx)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, sql, args...)
	require.NoError(t, err)
	done := false
	t.Cleanup(func() {
		if !done {
			_ = tx.Rollback(ctx)
		}
	})
	return func() {
		done = true
		require.NoError(t, tx.Commit(ctx))
	}
}

func TestOneMove_AcceptingATradeWhosePeerLeftWhileItWaitedIsRefused(t *testing.T) {
	for _, tc := range []struct {
		name  string
		sql   string
		asset func(ecTable) int64
	}{
		{"the offered peer moved", `UPDATE assets SET owner_id = $2 WHERE id = $1`,
			func(tb ecTable) int64 { return tb.requestedPeer }},
		{"the offered peer destroyed", `UPDATE assets SET is_destroyed = TRUE, owner_id = owner_id + $2 - $2 WHERE id = $1`,
			func(tb ecTable) int64 { return tb.requestedPeer }},
		{"the targeted peer moved", `UPDATE assets SET owner_id = $2 WHERE id = $1`,
			func(tb ecTable) int64 { return tb.targetPeer }},
		{"the targeted peer destroyed", `UPDATE assets SET is_destroyed = TRUE, owner_id = owner_id + $2 - $2 WHERE id = $1`,
			func(tb ecTable) int64 { return tb.targetPeer }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			tb := ecFairTradeOffered(t, h)
			third := h.tg.Players[(tb.target+1)%len(h.tg.Players)].ID
			asset := tc.asset(tb)
			commit := holdAssetWrite(t, h, tc.sql, asset, third)

			done := make(chan raceResult, 1)
			go func() {
				code, body := postConcurrently(h, tb.prep, planPath(tb.plan.ID, "fair-trade"), acceptBody())
				done <- raceResult{code, body}
			}()
			waitForBlockedWriters(t, h, 1)
			commit()
			res := <-done

			require.Equalf(t, http.StatusConflict, res.code, "%v", res.body)
			assert.Contains(t, fmt.Sprint(res.body["error"]), "has moved or been destroyed")
			assert.Equal(t, model.PlanResolving, mustGetPlan(t, h, tb.plan.ID).Status)
			assert.Zero(t, linesContaining(t, h, "accepted the fair trade"))
			other := tb.targetPeer
			if asset == tb.targetPeer {
				other = tb.requestedPeer
			}
			wantOwner := h.tg.Players[tb.target].ID
			if other == tb.requestedPeer {
				wantOwner = h.tg.Players[tb.prep].ID
			}
			assert.Equal(t, wantOwner, ownerOf(t, h, other), "neither leg happened")
		})
	}
}

// The preparer's page shows the offer it answers. The target changing it as the preparer
// answers must not swap, or stake on the dice, a peer the preparer never saw.
func TestOneMove_AnswerToAnOfferThatChangedIsRefused(t *testing.T) {
	for _, action := range []string{"accept", "decline"} {
		t.Run(action, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			tb := ecFairTradeOffered(t, h)
			other := h.seedPeer(tb.prep, "another peer")

			res := raceHeld(t, h, tb.plan.ID,
				ecCall(h, tb.target, tb.plan.ID, "fair-trade", offerBody(other)),
				ecCall(h, tb.prep, tb.plan.ID, "fair-trade",
					map[string]any{"action": action, "offered_asset_id": tb.requestedPeer}))

			requireFirstWins(t, res, http.StatusConflict, "the fair trade offer has changed")
			assert.Equal(t, h.tg.Players[tb.prep].ID, ownerOf(t, h, other), "nothing moved")
			assert.Equal(t, h.tg.Players[tb.target].ID, ownerOf(t, h, tb.targetPeer))
			assert.Zero(t, h.rollCount(tb.plan.ID))

			// The same answer to the offer now shown goes through.
			code, body := h.post(tb.prep, planPath(tb.plan.ID, "fair-trade"),
				map[string]any{"action": action, "offered_asset_id": other})
			require.Equalf(t, http.StatusOK, code, "%v", body)
		})
	}
}

// Accept ends the plan and its row state goes out once, not once for the close and again
// when the request ends.
func TestOneMove_AcceptSendsTheRowStateOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	tb := ecFairTradeOffered(t, h)
	frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[0])
	mark := len(eventTypes(t, frames()))

	code, body := h.post(tb.prep, planPath(tb.plan.ID, "fair-trade"), acceptBody())
	require.Equalf(t, http.StatusOK, code, "%v", body)

	sent := eventTypes(t, frames())[mark:]
	count := func(kind string) (n int) {
		for _, e := range sent {
			if e == kind {
				n++
			}
		}
		return n
	}
	assert.Equal(t, 1, count(model.EventRowStateChanged), "%v", sent)
	assert.Equal(t, 1, count(model.EventPlanResolved), "%v", sent)
}

// ── stopped at a statement ───────────────────────────────────────────────────

// stoppedMove is one tap, the statements it can be stopped at, and the table it needs.
type stoppedMove struct {
	name  string
	setup func(t *testing.T, h *planLifecycle) (planID int64, idx int, route string, body any)
	stops []stopPoint
}

type stopPoint struct {
	query string
	pass  int32
}

func stoppedMoves() []stoppedMove {
	return []stoppedMove{
		{
			name: "fair-trade offer (Propose trade)",
			setup: func(t *testing.T, h *planLifecycle) (int64, int, string, any) {
				tb := ecFairTradeOpen(t, h)
				return tb.plan.ID, tb.target, "fair-trade", offerBody(tb.requestedPeer)
			},
			stops: []stopPoint{{"SetPlanResolutionData", 0}, {"CreateSystemPost", 0}},
		},
		{
			name: "fair-trade accept (Accept — exchange without rolling)",
			setup: func(t *testing.T, h *planLifecycle) (int64, int, string, any) {
				tb := ecFairTradeOffered(t, h)
				return tb.plan.ID, tb.prep, "fair-trade", acceptBody()
			},
			stops: []stopPoint{
				{"TransferAsset", 0},
				{"TransferAsset", 1},
				{"SetPlanResolutionData", 0},
				{"CreateSystemPost", 0},
				{"CreateSystemPost", 2},
				{"SetPlanResultIfResolving", 0},
				{"CreateSystemPost", 3},
			},
		},
		{
			name: "fair-trade decline (Decline — proceed to dice roll)",
			setup: func(t *testing.T, h *planLifecycle) (int64, int, string, any) {
				tb := ecFairTradeOffered(t, h)
				return tb.plan.ID, tb.prep, "fair-trade", declineBody()
			},
			stops: []stopPoint{{"CreateSystemPost", 0}, {"SetPlanResolutionData", 0}},
		},
		{
			name: "messy-break (Break)",
			setup: func(t *testing.T, h *planLifecycle) (int64, int, string, any) {
				tb, margs := ecMessyOwed(t, h)
				return tb.plan.ID, tb.target, "messy-break", map[string]any{"marginalia_id": margs[0]}
			},
			stops: []stopPoint{
				{"TearMarginalia", 0},
				{"CreateSystemPost", 0},
				{"SetPlanResolutionData", 0},
				{"SetPlanResultIfResolving", 0},
				{"CreateSystemPost", 1},
			},
		},
		{
			name: "riposte-break (Break, then surrender)",
			setup: func(t *testing.T, h *planLifecycle) (int64, int, string, any) {
				tb, margs := ecRiposteOwed(t, h)
				return tb.plan.ID, tb.prep, "riposte-break", map[string]any{"marginalia_id": margs[0]}
			},
			stops: []stopPoint{
				{"TearMarginalia", 0},
				{"TransferAsset", 0},
				{"SetPlanResolutionData", 0},
				{"SetPlanResultIfResolving", 0},
			},
		},
		{
			name: "riposte-break skip (Surrender intact)",
			setup: func(t *testing.T, h *planLifecycle) (int64, int, string, any) {
				tb, _ := ecRiposteOwed(t, h)
				return tb.plan.ID, tb.prep, "riposte-break", map[string]any{"action": "skip"}
			},
			stops: []stopPoint{
				{"TransferAsset", 0},
				{"CreateSystemPost", 0},
				{"SetPlanResolutionData", 0},
				{"SetPlanResultIfResolving", 0},
			},
		},
		{
			name: "make-step",
			setup: func(t *testing.T, h *planLifecycle) (int64, int, string, any) {
				plan, prep, _ := chPrepareToRoll(t, h, "make", 2)
				return plan.ID, prep, "make-step", map[string]any{"option": "echo_present", "step": 0}
			},
			stops: []stopPoint{{"SetPlanResolutionData", 0}, {"CreateSystemPost", 0}},
		},
	}
}

// Stopped anywhere, a move leaves nothing, and the tap that worked before works again.
func TestOneMove_StoppedAtAnyStatementLeavesNothingAndTheSameTapWorks(t *testing.T) {
	for _, m := range stoppedMoves() {
		for _, p := range m.stops {
			t.Run(fmt.Sprintf("%s at %s+%d", m.name, p.query, p.pass), func(t *testing.T) {
				h := newPlanLifecycle(t, 3)
				planID, idx, route, body := m.setup(t, h)
				before := boardState(t, h, planID)

				stop := newStopAt(h, p.query, true, true)
				stop.poison = true
				stop.pass.Store(p.pass)
				stop.armed.Store(true)
				code, resp := postVia(t, h, stoppedRouter(h, stop), idx, planPath(planID, route), body)
				require.Positive(t, stop.hits.Load(), "the move reached %s", p.query)
				require.Equalf(t, http.StatusInternalServerError, code, "%v", resp)
				assert.Equal(t, before, boardState(t, h, planID), "nothing is kept")

				stop.armed.Store(false)
				code, resp = postVia(t, h, stoppedRouter(h, stop), idx, planPath(planID, route), body)
				require.Equalf(t, http.StatusOK, code, "the same tap again: %v", resp)
				assert.NotEqual(t, before, boardState(t, h, planID))
			})
		}
	}
}

// A read that fails is the move's failure, never "none": no roll read as "not finished"
// would save the last step and leave the plan open with no Complete button.
func TestOneMove_AFailedReadIsNotNone(t *testing.T) {
	for _, tc := range []struct {
		name, query string
		move        int // index into stoppedMoves
	}{
		{"the roll, before a messy break's close", "GetDiceRollByPlanID", 3},
		{"the roll, before a riposte's close", "GetDiceRollByPlanID", 5},
		{"the roll, before a make-step", "GetDiceRollByPlanID", 6},
	} {
		for _, poison := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s, poisoned %v", tc.name, poison), func(t *testing.T) {
				m := stoppedMoves()[tc.move]
				h := newPlanLifecycle(t, 3)
				planID, idx, route, body := m.setup(t, h)
				before := boardState(t, h, planID)

				stop := newStopAt(h, tc.query, true, true)
				stop.poison = poison
				stop.armed.Store(true)
				code, resp := postVia(t, h, stoppedRouter(h, stop), idx, planPath(planID, route), body)
				require.Positive(t, stop.hits.Load(), "the move read %s", tc.query)
				require.Equalf(t, http.StatusInternalServerError, code, "%v", resp)
				assert.Equal(t, before, boardState(t, h, planID), "nothing is kept")
			})
		}
	}
}

// The log keeps its order: the move's own lines, then "resolved".
func TestOneMove_TheStepsLineReadsBeforeResolved(t *testing.T) {
	t.Run("fair trade", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		tb := ecFairTradeOffered(t, h)
		code, body := h.post(tb.prep, planPath(tb.plan.ID, "fair-trade"), acceptBody())
		require.Equalf(t, http.StatusOK, code, "%v", body)
		lines := logBodiesInOrder(t, h)
		accepted := indexOfLine(lines, "accepted the fair trade")
		resolved := indexOfLine(lines, "Exchange Courtiers succeeded.")
		require.GreaterOrEqual(t, accepted, 0, "%v", lines)
		assert.Equal(t, resolved, accepted+3, "accepted, the two taken lines, resolved: %v", lines)
	})
	t.Run("messy break", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		tb, margs := ecMessyOwed(t, h)
		code, body := h.post(tb.target, planPath(tb.plan.ID, "messy-break"), map[string]any{"marginalia_id": margs[0]})
		require.Equalf(t, http.StatusOK, code, "%v", body)
		assert.Equal(t, true, body["resolved"])
		lines := logBodiesInOrder(t, h)
		assert.Less(
			t,
			indexOfLine(lines, "in the mess"),
			indexOfLine(lines, "Exchange Courtiers succeeded."),
			"%v",
			lines,
		)
	})
	t.Run("riposte surrender", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		tb, _ := ecRiposteOwed(t, h)
		code, body := h.post(tb.prep, planPath(tb.plan.ID, "riposte-break"), map[string]any{"action": "skip"})
		require.Equalf(t, http.StatusOK, code, "%v", body)
		assert.Equal(t, true, body["resolved"])
		lines := logBodiesInOrder(t, h)
		assert.Less(
			t,
			indexOfLine(lines, "surrendered their"),
			indexOfLine(lines, "Exchange Courtiers marred."),
			"%v",
			lines,
		)
	})
}
