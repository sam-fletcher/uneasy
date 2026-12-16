//go:build integration

package handler

// A plan's make/mar choice is made once. MakeChoice used to check on a copy of the plan read
// before any lock, apply the effects, and save the whole state afterwards, so two requests for
// one plan (a double tap, a second tab, a retry after a slow answer) both passed the same checks
// and both applied: a duel's winner took three stakes on a budget of two, Exchange Courtiers
// forfeited and traded at once, a marred rumor was written twice, Spread Propaganda opened two
// counter-propaganda plans, and later picks replaced the first ones. The choice now runs in
// updatePlanLocked and refuses one already made (errChoiceAlreadyMade).
//
// Each test parks its requests at the plan row (raceHeld), so they overlap whatever the
// scheduler does. For each plan the same shapes: the same pick twice at once, two different
// picks at once, one more after the first has landed.

import (
	"context"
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

// choiceCall is a make-choice request as one player, for raceHeld.
func choiceCall(
	h *planLifecycle,
	idx int,
	planID int64,
	result string,
	choices ...string,
) func() (int, map[string]any) {
	if choices == nil {
		choices = []string{}
	}
	return func() (int, map[string]any) {
		return postConcurrently(h, idx, "/api/plans/"+itoa(planID)+"/make-choice",
			map[string]any{"result": result, "choices": choices})
	}
}

// requireOneChoiceWins asserts that, of two overlapping choices, the first through the lock was
// answered 200 and the other refused 409, whichever way round they ran: as already made, or, when
// the first choice also closed the plan in its own transaction (a duel's claim, Exchange
// Courtiers' choice), as a plan that is no longer resolving. The tests assert what the refusal
// protects (stakes taken once, one line) apart from this.
func requireOneChoiceWins(t *testing.T, res []raceResult) (winner int) {
	t.Helper()
	winner = requireOneWins(t, res)
	assert.Regexp(t, "already chosen|not in resolving status", res[1-winner].body["error"])
	return winner
}

// requireOneWins asserts that, of two overlapping requests, one answered 200 and the other 409,
// and returns which one won.
func requireOneWins(t *testing.T, res []raceResult) (winner int) {
	t.Helper()
	require.Len(t, res, 2)
	codes := []int{res[0].code, res[1].code}
	require.ElementsMatchf(t, []int{http.StatusOK, http.StatusConflict}, codes,
		"one choice lands and the other is refused as already made: %v / %v", res[0].body, res[1].body)
	if res[0].code == http.StatusOK {
		return 0
	}
	return 1
}

// requireRefused asserts one more choice, after the first has landed, is a 409.
func requireRefused(t *testing.T, call func() (int, map[string]any)) {
	t.Helper()
	code, body := call()
	require.Equalf(t, http.StatusConflict, code, "a choice after the choice was made: %v", body)
}

// committed reports whether the plan's make/mar choice is recorded.
func committed(h *planLifecycle, planID int64) bool {
	rd := h.resolutionData(planID)
	return rd.ChoicesCommitted()
}

// logLines counts the action-log posts whose body contains text.
func logLines(t *testing.T, h *planLifecycle, text string) int {
	t.Helper()
	return strings.Count(saAllLogBodies(t, h), text)
}

// ── Spread Rumors (a mar writes a rumor and leverages) ───────────────────────

func TestChoiceMadeOnce_SpreadRumors_Mar(t *testing.T) {
	picks := []string{"break_target", "leverage_target"}
	setup := func(t *testing.T) (h *planLifecycle, planID int64, actorIdx int) {
		h = newPlanLifecycle(t, 3)
		plan, _, actorIdx, _, _ := srMar(t, h)
		code, body := h.post(actorIdx, srPath(plan.ID, "sr-counter-rumor"),
			map[string]any{"text": "Her accuser keeps a second set of books."})
		require.Equalf(t, http.StatusOK, code, "counter-rumor: %v", body)
		return h, plan.ID, actorIdx
	}
	rumors := func(t *testing.T, h *planLifecycle) int {
		r, err := h.q.ListRumors(context.Background(), h.tg.Game.ID)
		require.NoError(t, err)
		return len(r)
	}

	t.Run("the same pick twice at once makes one rumor", func(t *testing.T) {
		h, planID, actor := setup(t)
		before := rumors(t, h)
		requireOneChoiceWins(t, raceHeld(t, h, planID,
			choiceCall(h, actor, planID, "mar", picks...), choiceCall(h, actor, planID, "mar", picks...)))
		require.Equal(t, before+1, rumors(t, h), "the marred rumor is on the record once")
		requireRefused(t, choiceCall(h, actor, planID, "mar", picks...))
		require.Equal(t, before+1, rumors(t, h), "a repeat adds no third")
	})

	t.Run("two different picks at once: the first one stands", func(t *testing.T) {
		h, planID, actor := setup(t)
		res := raceHeld(t, h, planID,
			choiceCall(h, actor, planID, "mar", picks...), choiceCall(h, actor, planID, "mar", "break_target"))
		winner := requireOneChoiceWins(t, res)
		stored := loadResolutionData(mustPlan(t, h, planID).ResolutionData).MakeMarChoices
		if winner == 0 {
			require.Len(t, stored, 2, "the winner's picks are the stored ones")
		} else {
			require.Len(t, stored, 1, "the winner's picks are the stored ones")
		}
	})
}

// A consented take commits the same choice as make-choice (srCommitTakeConsent), so it takes
// the same lock and meets the same refusal.
func TestChoiceMadeOnce_SpreadRumors_ConsentedTake(t *testing.T) {
	rumors := func(h *planLifecycle) int {
		return h.count(`SELECT count(*) FROM rumors WHERE game_id = $1`, h.tg.Game.ID)
	}
	ownerOf := func(t *testing.T, h *planLifecycle, id int64) int64 {
		a, err := h.q.GetAssetByID(context.Background(), id)
		require.NoError(t, err)
		return a.OwnerID
	}

	t.Run("agreed to twice at once: one rumor, the asset taken once", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		plan, prep, victim, loot := srTakeRequest(t, h)
		before := rumors(h)
		agree := srCall(h, victim, plan.ID, "respond-take-consent", map[string]any{"agree": true})

		res := raceHeld(t, h, plan.ID, agree, agree)

		requireOneWins(t, res)
		require.Equal(t, before+1, rumors(h), "the rumor is on the record once")
		require.Equal(t, h.tg.Players[prep].ID, ownerOf(t, h, loot), "the asset went to the preparer")
		require.Equal(t, 1, logLines(t, h, "took"), "the take is announced once")
	})
}

// The consented take and a plain choice both commit the plan's choice, and the request holds the
// row on its owner, so the two are ordered by the lock, and an answer is decided on the locked row.
func TestChoiceMadeOnce_SpreadRumors_ConsentRequestAndChoice(t *testing.T) {
	rumors := func(h *planLifecycle) int {
		return h.count(`SELECT count(*) FROM rumors WHERE game_id = $1`, h.tg.Game.ID)
	}
	ownerOf := func(t *testing.T, h *planLifecycle, id int64) int64 {
		a, err := h.q.GetAssetByID(context.Background(), id)
		require.NoError(t, err)
		return a.OwnerID
	}

	t.Run("a choice made while a request is open is refused, and the Agree still lands", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		plan, prep, victim, loot := srTakeRequest(t, h)
		before := rumors(h)

		code, body := choiceCall(h, prep, plan.ID, "make", srOptHideSource)()
		require.Equalf(t, http.StatusConflict, code, "a choice around the open request: %v", body)
		require.False(t, committed(h, plan.ID), "nothing was recorded")
		h.assertWaitees("the row still waits on the victim", model.RowStateAwaitTakeConsent, h.tg.Players[victim].ID)

		code, body = srCall(h, victim, plan.ID, "respond-take-consent", map[string]any{"agree": true})()
		require.Equalf(t, http.StatusOK, code, "the agreement: %v", body)
		require.Equal(t, before+1, rumors(h))
		require.Equal(t, h.tg.Players[prep].ID, ownerOf(t, h, loot))
	})

	t.Run("a game left with a choice made and a request open: Agree frees the row", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		plan, _, victim, loot := srTakeRequest(t, h)
		// The state a game could be in when this change deployed: the choice recorded, the request
		// still open, the row waiting on the victim.
		rd := h.resolutionData(plan.ID)
		rd.MakeMarChoices = []Choice{{Option: srOptHideSource}}
		require.NoError(t, saveResolutionData(context.Background(), h.q, plan.ID, rd))
		before := rumors(h)

		code, body := srCall(h, victim, plan.ID, "respond-take-consent", map[string]any{"agree": true})()

		require.Equalf(t, http.StatusConflict, code, "the take is not made on a plan already chosen: %v", body)
		require.Nil(t, h.resolutionData(plan.ID).SpreadRumors.PendingTakeConsent, "the request no longer holds the row")
		require.Equal(t, before, rumors(h), "no second rumor")
		require.Equal(t, h.tg.Players[victim].ID, ownerOf(t, h, loot), "nothing was taken")
		require.True(t, committed(h, plan.ID), "the choice stands")
	})

	t.Run("a refusal and an agreement at once, refusal first: the refusal stands", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		plan, _, victim, loot := srTakeRequest(t, h)
		before := rumors(h)
		res := raceHeld(t, h, plan.ID,
			srCall(h, victim, plan.ID, "respond-take-consent", map[string]any{"agree": false}),
			srCall(h, victim, plan.ID, "respond-take-consent", map[string]any{"agree": true}))

		require.Equalf(t, http.StatusOK, res[0].code, "the refusal: %v", res[0].body)
		require.Equalf(t, http.StatusConflict, res[1].code, "the agreement, after the request closed: %v", res[1].body)
		require.Equal(t, before, rumors(h), "no rumor")
		require.Equal(t, h.tg.Players[victim].ID, ownerOf(t, h, loot), "the asset stayed")
		require.Equal(t, 1, logLines(t, h, "refused"))
		require.Zero(t, logLines(t, h, "took"))
	})

	t.Run("an agreement and a refusal at once, agreement first: the choice is not wiped", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		plan, prep, victim, loot := srTakeRequest(t, h)
		before := rumors(h)
		res := raceHeld(t, h, plan.ID,
			srCall(h, victim, plan.ID, "respond-take-consent", map[string]any{"agree": true}),
			srCall(h, victim, plan.ID, "respond-take-consent", map[string]any{"agree": false}))

		require.Equalf(t, http.StatusOK, res[0].code, "the agreement: %v", res[0].body)
		require.Equalf(t, http.StatusConflict, res[1].code, "the refusal, after the take: %v", res[1].body)
		require.Equal(t, before+1, rumors(h), "the rumor is written once")
		require.Equal(t, h.tg.Players[prep].ID, ownerOf(t, h, loot), "the asset was taken")
		require.True(t, committed(h, plan.ID), "the choice was not wiped by the later save")
	})
}

// srReadyToTake is a Spread Rumors plan on a made roll with a budget of one, before anything is
// asked: the rumor's target and the loot belong to the victim, or to the preparer when selfOwned
// (a take from yourself, which needs no one's agreement).
func srReadyToTake(t *testing.T, h *planLifecycle, selfOwned bool) (plan dbgen.Plan, prep, victim int, loot int64) {
	t.Helper()
	prep = h.focusPlayerIdx()
	victim = (prep + 1) % len(h.tg.Players)
	if selfOwned {
		victim = prep
	}
	target := h.seedPeer(victim, "rumor target")
	loot = h.seedPeer(victim, "Crown Jewels")
	notes := "the king is a fraud"
	plan = h.prepare(PreparePlanRequest{
		PlanType: model.PlanSpreadRumors, TargetAssetID: &target, PreparationNotes: &notes,
	})
	h.jumpToRow(*plan.RowNumber)
	roll := h.resolveAndCast(plan.ID)
	require.NotNil(t, roll)
	h.forceRoll(roll.ID, makeOutcome, 1)
	return plan, prep, victim, loot
}

// A take request saves under the plan's lock too: before, one that landed just after a choice
// saved the state it had read before it, wiping the choice, and the victim's Agree then wrote a
// second rumor. In either order exactly one of the two lands and nothing is wiped.
func TestChoiceMadeOnce_SpreadRumors_TakeRequestAndChoiceAtOnce(t *testing.T) {
	rumors := func(h *planLifecycle) int {
		return h.count(`SELECT count(*) FROM rumors WHERE game_id = $1`, h.tg.Game.ID)
	}
	request := func(h *planLifecycle, prep int, planID, loot int64) func() (int, map[string]any) {
		return srCall(h, prep, planID, "request-take-consent", map[string]any{
			"result": makeOutcome, "choices": []string{"take_asset"}, "take_asset_ids": []int64{loot},
		})
	}

	t.Run("the choice first: the request is refused and the choice stands", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		plan, prep, _, loot := srReadyToTake(t, h, false)
		res := raceHeld(t, h, plan.ID,
			choiceCall(h, prep, plan.ID, "make", srOptHideSource), request(h, prep, plan.ID, loot))

		require.Equalf(t, http.StatusOK, res[0].code, "the choice: %v", res[0].body)
		require.Equalf(t, http.StatusConflict, res[1].code, "the request, after the choice: %v", res[1].body)
		require.True(t, committed(h, plan.ID), "the choice was not wiped by the request's save")
		require.Nil(t, h.resolutionData(plan.ID).SpreadRumors.PendingTakeConsent, "no request is holding the row")
		require.Equal(t, 1, rumors(h), "the choice's rumor, and no second one")
	})

	t.Run("the request first: the choice is refused while it waits", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		plan, prep, victim, loot := srReadyToTake(t, h, false)
		res := raceHeld(t, h, plan.ID,
			request(h, prep, plan.ID, loot), choiceCall(h, prep, plan.ID, "make", srOptHideSource))

		require.Equalf(t, http.StatusOK, res[0].code, "the request: %v", res[0].body)
		require.Equalf(t, http.StatusConflict, res[1].code, "the choice, around the open request: %v", res[1].body)
		require.False(t, committed(h, plan.ID), "no choice is recorded")
		require.Zero(t, rumors(h))

		code, body := srCall(h, victim, plan.ID, "respond-take-consent", map[string]any{"agree": true})()
		require.Equalf(t, http.StatusOK, code, "the agreement lands: %v", body)
		require.Equal(t, 1, rumors(h), "one rumor in the end")
	})
}

// Two requests at once: the second would replace the first, so a victim's Agree meant for one
// asset gave away the other. The lock decides which asks first; the other is refused.
func TestChoiceMadeOnce_SpreadRumors_TwoTakeRequestsAtOnce(t *testing.T) {
	ask := func(h *planLifecycle, prep int, planID, loot int64) func() (int, map[string]any) {
		return srCall(h, prep, planID, "request-take-consent", map[string]any{
			"result": makeOutcome, "choices": []string{"take_asset"}, "take_asset_ids": []int64{loot},
		})
	}
	ownerOf := func(t *testing.T, h *planLifecycle, id int64) int64 {
		a, err := h.q.GetAssetByID(context.Background(), id)
		require.NoError(t, err)
		return a.OwnerID
	}

	t.Run("the same request twice: one asks, one is refused, one line", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		plan, prep, _, loot := srReadyToTake(t, h, false)
		tap := ask(h, prep, plan.ID, loot)

		res := raceHeld(t, h, plan.ID, tap, tap)

		winner := requireOneWins(t, res)
		require.Contains(t, res[1-winner].body["error"], "waiting for its owner")
		require.Equal(t, 1, logLines(t, h, "asked"), "the ask is on the record once")
	})

	t.Run("two different assets: the first stays, and Agree gives that one", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		plan, prep, victim, loot := srReadyToTake(t, h, false)
		other := h.seedPeer(victim, "Second Heirloom")
		calls := []func() (int, map[string]any){ask(h, prep, plan.ID, loot), ask(h, prep, plan.ID, other)}
		asked := []int64{loot, other}

		winner := requireOneWins(t, raceHeld(t, h, plan.ID, calls[0], calls[1]))

		pending := h.resolutionData(plan.ID).SpreadRumors.PendingTakeConsent
		require.NotNil(t, pending)
		require.Equal(t, []int64{asked[winner]}, pending.AssetIDs, "the request that asked first is the one standing")
		code, body := srCall(h, victim, plan.ID, "respond-take-consent", map[string]any{"agree": true})()
		require.Equalf(t, http.StatusOK, code, "the agreement: %v", body)
		require.Equal(t, h.tg.Players[prep].ID, ownerOf(t, h, asked[winner]), "the asset asked for was taken")
		require.Equal(t, h.tg.Players[victim].ID, ownerOf(t, h, asked[1-winner]), "the other stayed")
	})
}

// What the request checked before it took the lock is checked again on the locked row: an asset
// that changed hands while the request waited for the lock is refused, and nothing is stored.
func TestChoiceMadeOnce_SpreadRumors_TakeRequestRechecksItsAssetsUnderTheLock(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan, prep, _, loot := srReadyToTake(t, h, false)
	bystander := (prep + 2) % len(h.tg.Players)

	release := holdPlanLock(t, h, plan.ID)
	done := make(chan raceResult, 1)
	go func() {
		code, body := srCall(h, prep, plan.ID, "request-take-consent", map[string]any{
			"result": makeOutcome, "choices": []string{"take_asset"}, "take_asset_ids": []int64{loot},
		})()
		done <- raceResult{code, body}
	}()
	waitForBlockedWriters(t, h, 1)
	require.NoError(t, h.q.TransferAsset(ctx, dbgen.TransferAssetParams{ID: loot, OwnerID: h.tg.Players[bystander].ID}))
	release()

	res := <-done
	require.Equalf(t, http.StatusConflict, res.code, "the request for an asset that moved: %v", res.body)
	require.Nil(t, h.resolutionData(plan.ID).SpreadRumors.PendingTakeConsent, "nothing was stored")
}

// Who may ask is decided again on the locked row: a request parked behind the lock answers 403 when,
// while it waited, a Make Demands winner took over the preparer's steps (a make) or the rumor's
// target asset changed owner (a mar), and stores nothing.
func TestChoiceMadeOnce_SpreadRumors_TakeRequestRechecksWhoMayAskUnderTheLock(t *testing.T) {
	parkedRequest := func(
		t *testing.T, h *planLifecycle, planID int64, askerIdx int, body map[string]any, whileParked func(),
	) raceResult {
		release := holdPlanLock(t, h, planID)
		done := make(chan raceResult, 1)
		go func() {
			code, resp := srCall(h, askerIdx, planID, "request-take-consent", body)()
			done <- raceResult{code, resp}
		}()
		waitForBlockedWriters(t, h, 1)
		whileParked()
		release()
		return <-done
	}

	t.Run("a make: a stand-in takes over the preparer's steps", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		plan, prep, _, loot := srReadyToTake(t, h, false)
		standIn := (prep + 2) % len(h.tg.Players)
		body := map[string]any{
			"result":         makeOutcome,
			"choices":        []string{"take_asset"},
			"take_asset_ids": []int64{loot},
		}

		res := parkedRequest(t, h, plan.ID, prep, body, func() {
			h.seedMadeDemand(standIn, plan.ID, game.DemandOptionWinners{
				game.DemandOptionPerformSteps: h.tg.Players[standIn].ID,
			})
		})

		require.Equalf(
			t,
			http.StatusForbidden,
			res.code,
			"the preparer's request after the stand-in took over: %v",
			res.body,
		)
		require.Nil(t, h.resolutionData(plan.ID).SpreadRumors.PendingTakeConsent, "nothing was stored")
	})

	t.Run("a mar: the rumor's target asset changes owner", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		plan, prep, actor, subject, _ := srMar(t, h)
		newOwner := (prep + (actor-prep+3)%3 + 1) % 3 // neither the preparer nor the actor
		require.NotContains(t, []int{prep, actor}, newOwner)
		code, body := h.post(actor, srPath(plan.ID, "sr-counter-rumor"),
			map[string]any{"text": "Her accuser keeps a second set of books."})
		require.Equalf(t, http.StatusOK, code, "counter-rumor: %v", body)
		prepAsset := h.seedPeer(prep, "the cook")
		req := map[string]any{
			"result":         marOutcome,
			"choices":        []string{"take_asset"},
			"take_asset_ids": []int64{prepAsset},
		}

		res := parkedRequest(t, h, plan.ID, actor, req, func() {
			require.NoError(t, h.q.TransferAsset(context.Background(),
				dbgen.TransferAssetParams{ID: subject, OwnerID: h.tg.Players[newOwner].ID}))
		})

		require.Equalf(t, http.StatusForbidden, res.code, "the old owner's request after the asset moved: %v", res.body)
		require.Nil(t, h.resolutionData(plan.ID).SpreadRumors.PendingTakeConsent, "nothing was stored")
	})
}

// The self-consented take is committed by the request itself, so a double tap meets
// srCommitTakeConsent's refusal and nothing else: one rumor, one transfer.
func TestChoiceMadeOnce_SpreadRumors_SelfConsentedTakeTwiceAtOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prep, _, loot := srReadyToTake(t, h, true)
	before := h.count(`SELECT count(*) FROM rumors WHERE game_id = $1`, h.tg.Game.ID)
	tap := srCall(h, prep, plan.ID, "request-take-consent", map[string]any{
		"result": makeOutcome, "choices": []string{"take_asset"}, "take_asset_ids": []int64{loot},
	})

	requireOneWins(t, raceHeld(t, h, plan.ID, tap, tap))

	require.Equal(t, before+1, h.count(`SELECT count(*) FROM rumors WHERE game_id = $1`, h.tg.Game.ID),
		"one rumor, not two")
	require.Equal(t, 1, logLines(t, h, "took"), "the take is announced once")
}

// ── Seek Answers ─────────────────────────────────────────────────────────────

func TestChoiceMadeOnce_SeekAnswers_Make(t *testing.T) {
	setup := func(t *testing.T) (*planLifecycle, int64, int) {
		h := newPlanLifecycle(t, 3)
		plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 1)
		return h, plan.ID, prepIdx
	}
	const line = "Seek Answers succeeded"

	t.Run("the same pick twice at once is logged once", func(t *testing.T) {
		h, planID, prep := setup(t)
		requireOneChoiceWins(t, raceHeld(t, h, planID,
			choiceCall(h, prep, planID, "make", "declare_truth"), choiceCall(h, prep, planID, "make", "declare_truth")))
		require.Equal(t, 1, logLines(t, h, line))
	})

	t.Run("a later pick does not replace the first", func(t *testing.T) {
		h, planID, prep := setup(t)
		code, body := choiceCall(h, prep, planID, "make", "declare_truth")()
		require.Equalf(t, http.StatusOK, code, "first: %v", body)
		requireRefused(t, choiceCall(h, prep, planID, "make", "break_resource"))
		stored := loadResolutionData(mustPlan(t, h, planID).ResolutionData).MakeMarChoices
		require.Len(t, stored, 1)
		require.Equal(t, "declare_truth", stored[0].Option, "the picks still stored are the first's")
	})
}

// ── Spread Propaganda (a mar with counter-propaganda) ────────────────────────

// Counter-propaganda opens a second Spread Propaganda plan, so a choice that ran twice left two.
func TestChoiceMadeOnce_SpreadPropaganda_CounterPropOpensOnePlan(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan, prep := spPrepared(t, h)
	roll := h.resolveAndCast(plan.ID)
	require.NotNil(t, roll, "SP creates its roll on resolve")
	_, err := h.q.CreateDiceRollDie(ctx, dbgen.CreateDiceRollDieParams{
		RollID: roll.ID, PlayerID: h.tg.Players[(prep+1)%len(h.tg.Players)].ID, IsInterference: true,
	})
	require.NoError(t, err)
	h.forceRoll(roll.ID, "mar", 0)
	plansOfType := func() int {
		plans, err := h.q.ListPlansByGame(ctx, h.tg.Game.ID)
		require.NoError(t, err)
		n := 0
		for _, p := range plans {
			if p.PlanType == model.PlanSpreadPropaganda {
				n++
			}
		}
		return n
	}
	before := plansOfType()

	requireOneChoiceWins(t, raceHeld(t, h, plan.ID,
		choiceCall(h, prep, plan.ID, "mar", spOptCounterProp), choiceCall(h, prep, plan.ID, "mar", spOptCounterProp)))
	require.Equal(t, before+1, plansOfType(), "one counter-propaganda plan, not two")
	requireRefused(t, choiceCall(h, prep, plan.ID, "mar", spOptCounterProp))
	require.Equal(t, before+1, plansOfType(), "a later repeat opens no third")
}

// ── Exchange Courtiers ───────────────────────────────────────────────────────

func TestChoiceMadeOnce_ExchangeCourtiers(t *testing.T) {
	// Who holds the target's peer and the requested peer, by role, once one option has run
	// alone: the reference for what each option does.
	holders := func(t *testing.T, h *planLifecycle, preparer, target int, targetPeer, requestedPeer int64) [2]string {
		role := func(id int64) string {
			a, err := h.q.GetAssetByID(context.Background(), id)
			require.NoError(t, err)
			switch a.OwnerID {
			case h.tg.Players[preparer].ID:
				return "preparer"
			case h.tg.Players[target].ID:
				return "target"
			}
			return "other"
		}
		return [2]string{role(targetPeer), role(requestedPeer)}
	}
	alone := func(t *testing.T, option string) [2]string {
		h := newPlanLifecycle(t, 3)
		plan, prep, target, targetPeer, requestedPeer := ecToMarWithRequest(t, h)
		code, body := choiceCall(h, target, plan.ID, "mar", option)()
		require.Equalf(t, http.StatusOK, code, "%s alone: %v", option, body)
		return holders(t, h, prep, target, targetPeer, requestedPeer)
	}

	t.Run("a forfeit and a fair trade at once: only the one that won applies", func(t *testing.T) {
		want := map[string][2]string{"forfeit": alone(t, "forfeit"), "fair_trade": alone(t, "fair_trade")}
		require.NotEqual(t, want["forfeit"], want["fair_trade"], "the two options leave the peers differently")

		h := newPlanLifecycle(t, 3)
		plan, prep, target, targetPeer, requestedPeer := ecToMarWithRequest(t, h)
		options := []string{"forfeit", "fair_trade"}
		winner := requireOneChoiceWins(t, raceHeld(t, h, plan.ID,
			choiceCall(h, target, plan.ID, "mar", options[0]), choiceCall(h, target, plan.ID, "mar", options[1])))

		require.Equal(t, want[options[winner]], holders(t, h, prep, target, targetPeer, requestedPeer),
			"the peers are where the winning option alone leaves them, whichever way round the two ran")
	})

	t.Run("a messy make is not followed by a legal one", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		p, prep, _, _, _, rollID, diff := ecToRoll(t, h)
		h.forceRoll(rollID, "make", int16(diff)+2)
		code, body := choiceCall(h, prep, p.ID, "make", "messy")()
		require.Equalf(t, http.StatusOK, code, "messy: %v", body)
		requireRefused(t, choiceCall(h, prep, p.ID, "make", "legal"))
		ec := loadResolutionData(mustPlan(t, h, p.ID).ResolutionData).ExchangeCourtiers
		require.True(t, ec.MessyBreakRequired, "the messy break is still owed")
		require.NotEqual(t, "done", string(ec.CurrentPhase()), "a later choice did not close the break that is owed")
	})
}

// ── Propose Duel ─────────────────────────────────────────────────────────────

// duelMakeWithThreeStakes is a duel the preparer wins with a budget of two against a target
// who staked three, so the winner may take two of the three.
func duelMakeWithThreeStakes(t *testing.T) (h *planLifecycle, planID int64, winnerIdx int, stakes []int64) {
	t.Helper()
	h = newPlanLifecycle(t, 5)
	prep := h.focusPlayerIdx()
	targ := (prep + 1) % 5
	stakes = []int64{h.seedPeer(targ, "A"), h.seedPeer(targ, "B"), h.seedPeer(targ, "C")}
	planID, prepIdx := seedDuelToBoutsRanked(t, h, targ, []int64{h.seedPeer(prep, "P")}, stakes, 4)
	pinDuelDice(t, h, planID, prepIdx, targ, preparerSweepsPrep, preparerSweepsTarg)
	runDuelBouts(t, h, planID, prepIdx, targ)
	return h, planID, prepIdx, stakes
}

func TestChoiceMadeOnce_ProposeDuel(t *testing.T) {
	id := func(n int64) string { return strconv.FormatInt(n, 10) }
	taken := func(t *testing.T, h *planLifecycle, winner int, stakes []int64) int {
		n := 0
		for _, s := range stakes {
			a, err := h.q.GetAssetByID(context.Background(), s)
			require.NoError(t, err)
			if a.OwnerID == h.tg.Players[winner].ID {
				n++
			}
		}
		return n
	}

	t.Run("two different claims at once: the winner takes the budget, not more", func(t *testing.T) {
		h, planID, winner, st := duelMakeWithThreeStakes(t)
		requireOneChoiceWins(t, raceHeld(t, h, planID,
			choiceCall(h, winner, planID, "make", id(st[0]), id(st[1])),
			choiceCall(h, winner, planID, "make", id(st[1]), id(st[2]))))
		require.Equal(t, 2, taken(t, h, winner, st), "two stakes changed hands, as the budget allows")
	})

	t.Run("the same claim twice at once is announced once", func(t *testing.T) {
		h, planID, winner, st := duelMakeWithThreeStakes(t)
		requireOneChoiceWins(t, raceHeld(t, h, planID,
			choiceCall(h, winner, planID, "make", id(st[0]), id(st[1])),
			choiceCall(h, winner, planID, "make", id(st[0]), id(st[1]))))
		require.Equal(t, 1, logLines(t, h, "won the duel"))
	})

	t.Run("an empty claim decides nothing, so a real one still lands", func(t *testing.T) {
		h, planID, winner, st := duelMakeWithThreeStakes(t)
		// The claimant still owes which stakes to take: ChoiceSubmitted is set with nothing
		// decided. Counting that as "made" would stick the duel.
		code, _ := choiceCall(h, winner, planID, "make")()
		require.NotEqual(t, http.StatusInternalServerError, code)
		status, _ := planStatusOf(t, h, planID)
		require.Equal(t, model.PlanResolving, status)
		code, body := choiceCall(h, winner, planID, "make", id(st[0]), id(st[1]))()
		require.Equalf(t, http.StatusOK, code, "the real claim after the empty one: %v", body)
		require.Equal(t, 2, taken(t, h, winner, st))
	})
}

// ── A failure partway leaves nothing, and a stop before the close is healed ──

func TestChoiceMadeOnce_AFailureLeavesNothingAndTheRetryWorks(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, _, target, targetPeer, requestedPeer := ecToMarWithRequest(t, h)
	posts := logLines(t, h, "")
	before := mustPlan(t, h, plan.ID)

	fail := func() error { return errForcedRollback }
	failTxAfterCallback.Store(&fail)
	code, _ := choiceCall(h, target, plan.ID, "mar", "forfeit")()
	failTxAfterCallback.Store(nil)
	require.NotEqual(t, http.StatusOK, code, "the forced failure fails the request")

	after := mustPlan(t, h, plan.ID)
	require.Equal(t, *before.ResolutionData, *after.ResolutionData, "the choice was not saved")
	require.Equal(t, before.Status, after.Status)
	require.Equal(t, posts, logLines(t, h, ""), "nothing was posted")
	for _, peer := range []int64{targetPeer, requestedPeer} {
		a, err := h.q.GetAssetByID(context.Background(), peer)
		require.NoError(t, err)
		require.False(t, a.IsLeveraged, "no asset was touched")
	}

	code, body := choiceCall(h, target, plan.ID, "mar", "forfeit")()
	require.Equalf(t, http.StatusOK, code, "the retry lands: %v", body)
	require.Equal(t, model.PlanResolved, mustPlan(t, h, plan.ID).Status)
}

// A server that stops between the choice's save and the plan's close leaves a choice made on a
// plan that is still resolving. The player's next tap is refused as already made, and still
// closes the plan: a bare refusal would leave it for good.
func TestChoiceMadeOnce_ARetryAfterAStopBeforeTheCloseClosesThePlan(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan, _, target, _, _ := ecToMarWithRequest(t, h)

	code, body := choiceCall(h, target, plan.ID, "mar", "forfeit")()
	require.Equalf(t, http.StatusOK, code, "forfeit: %v", body)
	require.Equal(t, model.PlanResolved, mustPlan(t, h, plan.ID).Status)
	// What the stop leaves: the choice saved, the plan not closed.
	_, err := h.pool.Exec(ctx, "UPDATE plans SET status = 'resolving', result = NULL WHERE id = $1", plan.ID)
	require.NoError(t, err)

	requireRefused(t, choiceCall(h, target, plan.ID, "mar", "forfeit"))
	require.Equal(t, model.PlanResolved, mustPlan(t, h, plan.ID).Status, "the refused retry closed the plan")
}

// ── What must still be able to finish ────────────────────────────────────────

// A Make Demands winner who performs the preparer's steps makes the choice; the preparer is locked
// out. The stand-in's tap, twice at once, lands once, and the plan still closes.
func TestChoiceMadeOnce_AStandInsChoiceLandsOnceAndThePlanFinishes(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, _, standIn := spWithStandIn(t, h, marOutcome)
	pick := choiceCall(h, standIn, plan.ID, "mar", spOptLayLow)

	requireOneChoiceWins(t, raceHeld(t, h, plan.ID, pick, pick))

	status := mustPlan(t, h, plan.ID).Status
	if status != model.PlanResolved {
		code, body := h.post(standIn, "/api/plans/"+itoa(plan.ID)+"/complete", nil)
		require.Equalf(t, http.StatusOK, code, "the stand-in completes it: %v", body)
	}
	require.Equal(t, model.PlanResolved, mustPlan(t, h, plan.ID).Status)
}

// A riposte leaves a step owed to the preparer. A second riposte is refused (the choice is made),
// and the step still lands and closes the plan.
func TestChoiceMadeOnce_ARiposteStillOwesItsBreakAndFinishes(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan, prep, target, _, requestedPeer := ecToMarWithRequest(t, h)
	marg, err := h.q.CreateMarginalia(
		ctx,
		dbgen.CreateMarginaliaParams{AssetID: requestedPeer, Position: 1, Text: "note"},
	)
	require.NoError(t, err)
	_, err = h.q.CreateMarginalia(
		ctx,
		dbgen.CreateMarginaliaParams{AssetID: requestedPeer, Position: 2, Text: "second"},
	)
	require.NoError(t, err)

	pick := choiceCall(h, target, plan.ID, "mar", "riposte")
	requireOneChoiceWins(t, raceHeld(t, h, plan.ID, pick, pick))
	require.Equal(t, model.PlanResolving, mustPlan(t, h, plan.ID).Status, "the break is still owed")

	code, body := h.post(prep, "/api/plans/"+itoa(plan.ID)+"/riposte-break", map[string]any{"marginalia_id": marg.ID})
	require.Equalf(t, http.StatusOK, code, "the owed break: %v", body)
	require.Equal(t, model.PlanResolved, mustPlan(t, h, plan.ID).Status)
}

// ── A duel inside a festivity ────────────────────────────────────────────────

// festivityDuelAtItsClaim drives the duel a Host Festivity is paused on through its champions,
// stakes and bouts to the final roll, so make-choice is the next step. The duel's preparer sweeps
// when prepWins (a make), the target when not (a mar).
func festivityDuelAtItsClaim(
	t *testing.T, h *planLifecycle, prepWins bool, prepStakes, targStakes int, targRank int16,
) (festivityID, duelID int64, prepIdx, targIdx int, prepAssets, targAssets []int64, bystander int) {
	t.Helper()
	plan, duelID, _, _, bystander := hfDuelOnFourPlayers(t, h)
	duel := planOf(t, h, duelID)
	require.NotNil(t, duel.TargetPlayerID)
	prepIdx, targIdx = idxOfPlayer(t, h, duel.PreparerID), idxOfPlayer(t, h, *duel.TargetPlayerID)
	pinEsteemRank(t, h, *duel.TargetPlayerID, targRank)
	pinEsteemRank(t, h, duel.PreparerID, 1)
	for i := range prepStakes {
		prepAssets = append(prepAssets, h.seedPeer(prepIdx, "Preparer stake "+strconv.Itoa(i)))
	}
	for i := range targStakes {
		targAssets = append(targAssets, h.seedPeer(targIdx, "Target stake "+strconv.Itoa(i)))
	}
	for _, idx := range []int{prepIdx, targIdx} {
		code, body := h.post(idx, duelRoute(duelID, "elect-champion"), map[string]any{"asset_id": nil})
		require.Equalf(t, http.StatusOK, code, "elect-champion: %v", body)
	}
	for idx, stakes := range map[int][]int64{prepIdx: prepAssets, targIdx: targAssets} {
		code, body := h.post(idx, duelRoute(duelID, "select-stakes"), map[string]any{"asset_ids": stakes})
		require.Equalf(t, http.StatusOK, code, "select-stakes: %v", body)
	}
	prepDie, targDie := preparerSweepsPrep, preparerSweepsTarg
	if !prepWins {
		prepDie, targDie = targetSweepsPrep, targetSweepsTarg
	}
	pinDuelDice(t, h, duelID, prepIdx, targIdx, prepDie, targDie)
	runDuelBouts(t, h, duelID, prepIdx, targIdx)
	return plan.ID, duelID, prepIdx, targIdx, prepAssets, targAssets, bystander
}

// A claim sent twice at once inside a festivity: one lands, the duel closes, and the festivity it
// paused is free again (a guest can act). The existing Close_ tests close the duel directly and
// never go through make-choice.
func TestChoiceMadeOnce_ADuelInAFestivity(t *testing.T) {
	id := func(n int64) string { return strconv.FormatInt(n, 10) }
	finished := func(t *testing.T, h *planLifecycle, festivityID, duelID int64, bystander int) {
		require.Equal(t, model.PlanResolved, planOf(t, h, duelID).Status, "the duel closed")
		require.Nil(t, hfChallengeState(t, h, festivityID).PendingDuelPlanID, "the festivity is no longer paused on it")
		code, body := hfOptOutCall(h, bystander, festivityID)()
		require.Equalf(t, http.StatusOK, code, "a guest can act again: %v", body)
	}

	t.Run("a make", func(t *testing.T) {
		h := newPlanLifecycle(t, 4)
		fest, duel, prep, _, _, targ, bystander := festivityDuelAtItsClaim(t, h, true, 1, 3, 4)
		claim := choiceCall(h, prep, duel, "make", id(targ[0]), id(targ[1]))
		requireOneChoiceWins(t, raceHeld(t, h, duel, claim, claim))
		finished(t, h, fest, duel, bystander)
	})

	t.Run("a mar", func(t *testing.T) {
		h := newPlanLifecycle(t, 4)
		fest, duel, _, targ, prepStakes, _, bystander := festivityDuelAtItsClaim(t, h, false, 2, 1, 5)
		claim := choiceCall(h, targ, duel, "mar", id(prepStakes[0]))
		requireOneChoiceWins(t, raceHeld(t, h, duel, claim, claim))
		finished(t, h, fest, duel, bystander)
	})
}
