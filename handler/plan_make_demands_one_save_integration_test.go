//go:build integration

// handler/plan_make_demands_one_save_integration_test.go — each Make Demands move is
// one transaction under one plan lock: draft-choice, counter-demand, the held
// counter-demand a preparation answers, demand-leverage and demand-retarget. These
// stop the server at each write of a move, send a move twice at once, and change the
// board while a move waits for its lock.

package handler

import (
	"context"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// ── helpers ──────────────────────────────────────────────────────────────────

// mdState is every row a Make Demands move can write, as one string.
func mdState(t *testing.T, h *planLifecycle) string {
	t.Helper()
	var s string
	require.NoError(t, h.pool.QueryRow(context.Background(), `
		SELECT coalesce(string_agg(kind || ' ' || state, E'\n' ORDER BY kind, state), '') FROM (
			SELECT 'plan' AS kind, to_jsonb(p)::text AS state FROM plans p WHERE game_id = $1
			UNION ALL SELECT 'roll', to_jsonb(r)::text FROM dice_rolls r WHERE game_id = $1
			UNION ALL SELECT 'die', to_jsonb(d)::text FROM dice_roll_dice d
				JOIN dice_rolls r ON r.id = d.roll_id WHERE r.game_id = $1
			UNION ALL SELECT 'asset', to_jsonb(a)::text FROM assets a WHERE game_id = $1
			UNION ALL SELECT 'held', to_jsonb(c)::text FROM pending_counter_demands c WHERE game_id = $1
			UNION ALL SELECT 'post', id::text || ' ' || body FROM scene_posts WHERE game_id = $1
		) rows`, h.tg.Game.ID).Scan(&s))
	return s
}

// mdMove is one request on a freshly seeded game, and how to tell it landed whole.
type mdMove struct {
	h    *planLifecycle
	idx  int
	path string
	body any
	done func(t *testing.T)
}

// stopAtEachWrite sends the move with the server stopping at its first write, then its
// second, and so on until a run makes them all. A request that fails must have written
// nothing, and the same request again makes the whole move; a request that succeeds must
// have made the whole move, whatever was stopped after the commit.
func stopAtEachWrite(t *testing.T, seed func(t *testing.T) mdMove) {
	t.Helper()
	for i := 0; ; i++ {
		require.Less(t, i, 60, "a move with this many writes is not ending")
		m := seed(t)
		before := mdState(t, m.h)
		stop := newStopAt(m.h, anyWrite, true, true)
		stop.poison = true
		stop.pass.Store(int32(i))
		stop.armed.Store(true)
		code, resp := postVia(t, m.h, stoppedRouter(m.h, stop), m.idx, m.path, m.body)
		switch {
		case code >= http.StatusInternalServerError:
			require.Equalf(t, before, mdState(t, m.h), "stopped at write %d: a failed move wrote something", i+1)
			code, resp = m.h.post(m.idx, m.path, m.body)
			require.Lessf(t, code, 300, "retry after a stop at write %d: %v", i+1, resp)
			m.done(t)
		default:
			require.Lessf(t, code, 300, "stopped at write %d: %v", i+1, resp)
			m.done(t)
		}
		if t.Failed() || stop.hits.Load() == 0 {
			require.Positive(t, i, "the move made no write through the stopped database")
			return
		}
	}
}

// postParked sends the request while another transaction holds the plan's row, runs
// change in that transaction once the request is waiting for it, and commits: what a
// request finds when another move got in first.
func postParked(
	t *testing.T,
	h *planLifecycle,
	planID int64,
	idx int,
	path string,
	body any,
	change func(q *dbgen.Queries),
) (int, map[string]any) {
	t.Helper()
	ctx := context.Background()
	tx, err := h.pool.Begin(ctx)
	require.NoError(t, err)
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	_, err = tx.Exec(ctx, "SELECT id FROM plans WHERE id = $1 FOR NO KEY UPDATE", planID)
	require.NoError(t, err)

	done := make(chan raceResult, 1)
	go func() {
		code, resp := postConcurrently(h, idx, path, body)
		done <- raceResult{code, resp}
	}()
	waitForBlockedWriters(t, h, 1)
	change(dbgen.New(tx))
	require.NoError(t, tx.Commit(ctx))
	got := <-done
	return got.code, got.body
}

// sendTwo holds the plan's row, sends both requests, and lets them go once both wait.
func sendTwo(
	t *testing.T, h *planLifecycle, planID int64, a, b func() (int, map[string]any),
) (codes []int, bodies []map[string]any) {
	t.Helper()
	release := holdPlanLock(t, h, planID)
	done := make(chan raceResult, 2)
	for _, call := range []func() (int, map[string]any){a, b} {
		go func() {
			code, resp := call()
			done <- raceResult{code, resp}
		}()
	}
	waitForBlockedWriters(t, h, 2)
	release()
	for range 2 {
		got := <-done
		codes = append(codes, got.code)
		bodies = append(bodies, got.body)
	}
	return codes, bodies
}

func call(h *planLifecycle, idx int, planID int64, route string, body map[string]any) func() (int, map[string]any) {
	return func() (int, map[string]any) { return postConcurrently(h, idx, planPath(planID, route), body) }
}

func mdPlan(t *testing.T, h *planLifecycle, id int64) dbgen.Plan {
	t.Helper()
	p, err := h.q.GetPlanByID(context.Background(), id)
	require.NoError(t, err)
	return p
}

// mdData is a plan's stored resolution_data.
func mdData(t *testing.T, h *planLifecycle, id int64) ResolutionData {
	t.Helper()
	return loadResolutionData(mdPlan(t, h, id).ResolutionData)
}

// demandsOn lists the demands aimed at a plan.
func demandsOn(t *testing.T, h *planLifecycle, targetID int64) []dbgen.Plan {
	t.Helper()
	rows, err := h.q.GetPlansTargeting(context.Background(), &targetID)
	require.NoError(t, err)
	return rows
}

func openHeld(t *testing.T, h *planLifecycle, demandingIdx int) []dbgen.PendingCounterDemand {
	t.Helper()
	rows, err := h.q.ListOpenPendingCounterDemandsForPlayer(context.Background(), h.tg.Players[demandingIdx].ID)
	require.NoError(t, err)
	return rows
}

// ── seeds ────────────────────────────────────────────────────────────────────

var mdPickOrder = []string{
	game.DemandOptionControlLeverage,
	game.DemandOptionKeepOrChangeTarget,
	game.DemandOptionKeepAssets,
	game.DemandOptionPerformSteps,
}

// seedDraft is a made demand of player 0 against player 1 with the first n picks made.
func seedDraft(t *testing.T, n int) (*planLifecycle, dbgen.Plan) {
	t.Helper()
	h := newPlanLifecycle(t, 3)
	return h, seedDraftOn(t, h, n)
}

func seedDraftOn(t *testing.T, h *planLifecycle, n int) dbgen.Plan {
	t.Helper()
	_, demand := seedResolvingDemand(t, h.q, &h.tg, 0, 1, makeOutcome)
	for i := range n {
		code, resp := h.post(i%2, planPath(demand.ID, "draft-choice"), map[string]any{"option": mdPickOrder[i]})
		require.Equalf(t, http.StatusOK, code, "pick %d: %v", i+1, resp)
	}
	return demand
}

// seedMarred is a marred demand of player 0 against player 1, and a plan of player 0's
// two rows ahead for the counter to aim at.
func seedMarred(t *testing.T) (h *planLifecycle, demand, counterTarget dbgen.Plan) {
	t.Helper()
	h = newPlanLifecycle(t, 3)
	demand, counterTarget = seedMarredOn(t, h)
	return h, demand, counterTarget
}

func seedMarredOn(t *testing.T, h *planLifecycle) (demand, counterTarget dbgen.Plan) {
	t.Helper()
	_, demand = seedResolvingDemand(t, h.q, &h.tg, 0, 1, marOutcome)
	counterTarget = createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[0],
		model.PlanProposeDecree, model.CategoryPower, h.tg.Game.CurrentRow+2)
	return demand, counterTarget
}

// seedLeverage is a plan of player 1's resolving with its roll open, player 0 holding
// control of its leverage, and one peer of player 1's to spend.
func seedLeverage(t *testing.T) (h *planLifecycle, target dbgen.Plan, peer, rollID int64) {
	t.Helper()
	h = newPlanLifecycle(t, 3)
	target, peer, rollID = seedLeverageOn(t, h)
	return h, target, peer, rollID
}

func seedLeverageOn(t *testing.T, h *planLifecycle) (target dbgen.Plan, peer, rollID int64) {
	t.Helper()
	ctx := context.Background()
	target = createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[1],
		model.PlanProposeDecree, model.CategoryPower, h.tg.Game.CurrentRow)
	require.NoError(t, h.q.SetPlanStatus(ctx, dbgen.SetPlanStatusParams{ID: target.ID, Status: model.PlanResolving}))
	h.seedMadeDemand(0, target.ID, game.DemandOptionWinners{game.DemandOptionControlLeverage: h.tg.Players[0].ID})
	peer = h.seedPeer(1, "the ledger clerk")
	roll, err := createPlanRoll(ctx, h.q, hub.NewManager(), &h.tg.Game, &target, 4, h.tg.Players[1].ID)
	require.NoError(t, err)
	return target, peer, roll.ID
}

// seedRetarget is a pending rumor of player 1's about one peer, player 0 holding its
// aim, and a second peer to move it to.
func seedRetarget(t *testing.T) (h *planLifecycle, target dbgen.Plan, from, to int64) {
	t.Helper()
	h = newPlanLifecycle(t, 3)
	target, from, to = seedRetargetOn(t, h)
	return h, target, from, to
}

func seedRetargetOn(t *testing.T, h *planLifecycle) (target dbgen.Plan, from, to int64) {
	t.Helper()
	ctx := context.Background()
	from = h.seedPeer(2, "the miller")
	to = h.seedPeer(2, "the baker")
	target = createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[1],
		model.PlanSpreadRumors, model.CategoryEsteem, h.tg.Game.CurrentRow+2)
	require.NoError(t, h.q.SetPlanTargets(ctx, dbgen.SetPlanTargetsParams{ID: target.ID, TargetAssetID: &from}))
	h.seedMadeDemand(0, target.ID,
		game.DemandOptionWinners{game.DemandOptionKeepOrChangeTarget: h.tg.Players[0].ID})
	return mdPlan(t, h, target.ID), from, to
}

// seedHeld gives the focus player's next plan a counter-demand held by the next player.
func seedHeld(t *testing.T) (h *planLifecycle, focus, other int) {
	t.Helper()
	h = newPlanLifecycle(t, 3)
	ctx := context.Background()
	focus = h.focusPlayerIdx()
	other = (focus + 1) % 3
	origin := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[focus],
		model.PlanMakeDemands, model.CategoryPower, h.tg.Game.CurrentRow+5)
	require.NoError(t, h.q.SetPlanStatus(ctx, dbgen.SetPlanStatusParams{ID: origin.ID, Status: model.PlanCancelled}))
	_, err := h.q.CreatePendingCounterDemand(ctx, dbgen.CreatePendingCounterDemandParams{
		GameID:            h.tg.Game.ID,
		DemandingPlayerID: h.tg.Players[focus].ID,
		TargetPlayerID:    h.tg.Players[other].ID,
		OriginPlanID:      origin.ID,
	})
	require.NoError(t, err)
	h.finishTurnScene(focus)
	return h, focus, other
}

func mdPrepareBody() PreparePlanRequest {
	notes := "a message for the realm"
	return PreparePlanRequest{PlanType: model.PlanSpreadPropaganda, PreparationNotes: &notes}
}

func mdPreparePath(h *planLifecycle) string {
	return "/api/tables/" + itoa(h.tg.Game.ID) + "/prepare-plan"
}

// preparedPlans lists the focus player's propaganda plans.
func preparedPlans(t *testing.T, h *planLifecycle) []dbgen.Plan {
	t.Helper()
	all, err := h.q.ListPlansByGame(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	var out []dbgen.Plan
	for _, p := range all {
		if p.PlanType == model.PlanSpreadPropaganda {
			out = append(out, p)
		}
	}
	return out
}

// ── stopped at each write ────────────────────────────────────────────────────

func TestMakeDemandsOneSave_APickStoppedAtAnyWriteLeavesNothingHalfDone(t *testing.T) {
	stopAtEachWrite(t, func(t *testing.T) mdMove {
		h, demand := seedDraft(t, 0)
		return mdMove{
			h: h, idx: 0, path: planPath(demand.ID, "draft-choice"),
			body: map[string]any{"option": mdPickOrder[0]},
			done: func(t *testing.T) {
				md := mdData(t, h, demand.ID).MakeDemands
				require.NotNil(t, md)
				assert.Len(t, md.DraftChoices, 1)
				assert.Equal(t, 1, logLines(t, h, "drafted"), "one line for the pick")
			},
		}
	})
}

func TestMakeDemandsOneSave_TheLastPickStoppedAtAnyWriteLeavesNothingHalfDone(t *testing.T) {
	stopAtEachWrite(t, func(t *testing.T) mdMove {
		h, demand := seedDraft(t, 3)
		return mdMove{
			h: h, idx: 1, path: planPath(demand.ID, "draft-choice"),
			body: map[string]any{"option": mdPickOrder[3]},
			done: func(t *testing.T) {
				got := mdPlan(t, h, demand.ID)
				assert.Equal(t, model.PlanResolved, got.Status)
				assert.NotNil(t, got.DemandOptionWinners, "the winners are what the target plan reads")
				assert.Equal(t, 1, logLines(t, h, "draft complete"))
			},
		}
	})
}

func TestMakeDemandsOneSave_ACounterStoppedAtAnyWriteLeavesNothingHalfDone(t *testing.T) {
	stopAtEachWrite(t, func(t *testing.T) mdMove {
		h, demand, x := seedMarred(t)
		return mdMove{
			h: h, idx: 1, path: planPath(demand.ID, "counter-demand"),
			body: map[string]any{"target_plan_id": x.ID},
			done: func(t *testing.T) {
				assert.Equal(t, model.PlanResolved, mdPlan(t, h, demand.ID).Status)
				counters := demandsOn(t, h, x.ID)
				require.Len(t, counters, 1)
				assert.Equal(t, counters[0].RowOrder+1, mdPlan(t, h, x.ID).RowOrder, "the counter resolves first")
				assert.Equal(t, 1, logLines(t, h, "with a counter-demand"))
			},
		}
	})
}

func TestMakeDemandsOneSave_ADeferredCounterStoppedAtAnyWriteLeavesNothingHalfDone(t *testing.T) {
	stopAtEachWrite(t, func(t *testing.T) mdMove {
		h, demand, _ := seedMarred(t)
		return mdMove{
			h: h, idx: 1, path: planPath(demand.ID, "counter-demand"),
			body: map[string]any{"target_plan_id": nil},
			done: func(t *testing.T) {
				assert.Equal(t, model.PlanResolved, mdPlan(t, h, demand.ID).Status)
				assert.Len(t, openHeld(t, h, 0), 1)
				assert.Equal(t, 1, logLines(t, h, "deferred their counter-demand"))
			},
		}
	})
}

func TestMakeDemandsOneSave_ALeverageStoppedAtAnyWriteLeavesNothingHalfDone(t *testing.T) {
	stopAtEachWrite(t, func(t *testing.T) mdMove {
		h, target, peer, rollID := seedLeverage(t)
		return mdMove{
			h: h, idx: 0, path: planPath(target.ID, "demand-leverage"),
			body: map[string]any{"asset_ids": []int64{peer}},
			done: func(t *testing.T) {
				assert.True(t, mdData(t, h, target.ID).DemandLeverageFinalized)
				dice, err := h.q.ListDiceByRoll(context.Background(), rollID)
				require.NoError(t, err)
				n := 0
				for _, d := range dice {
					if d.LeveragedAssetID != nil && *d.LeveragedAssetID == peer {
						n++
					}
				}
				assert.Equal(t, 1, n, "the peer is on the roll once")
				assert.Equal(t, 1, logLines(t, h, "into the roll against them"))
			},
		}
	})
}

func TestMakeDemandsOneSave_ARetargetStoppedAtAnyWriteLeavesNothingHalfDone(t *testing.T) {
	stopAtEachWrite(t, func(t *testing.T) mdMove {
		h, target, _, to := seedRetarget(t)
		return mdMove{
			h: h, idx: 0, path: planPath(target.ID, "demand-retarget"),
			body: map[string]any{"target_asset_id": to},
			done: func(t *testing.T) {
				got := mdPlan(t, h, target.ID)
				require.NotNil(t, got.TargetAssetID)
				assert.Equal(t, to, *got.TargetAssetID)
				assert.True(t, mdData(t, h, target.ID).DemandRetargetFinalized)
			},
		}
	})
}

func TestMakeDemandsOneSave_APreparationStoppedAtAnyWriteKeepsTheHeldCounterWhole(t *testing.T) {
	stopAtEachWrite(t, func(t *testing.T) mdMove {
		h, focus, _ := seedHeld(t)
		return mdMove{
			h: h, idx: focus, path: mdPreparePath(h), body: mdPrepareBody(),
			done: func(t *testing.T) {
				plans := preparedPlans(t, h)
				require.Len(t, plans, 1)
				assert.Len(t, demandsOn(t, h, plans[0].ID), 1, "the held counter landed on it")
				assert.Empty(t, openHeld(t, h, focus))
			},
		}
	})
}

// ── sent twice at once ───────────────────────────────────────────────────────

func TestMakeDemandsOneSave_TwoPicksAtOnceTakeTheTurnOnce(t *testing.T) {
	h, demand := seedDraft(t, 0)
	codes, _ := sendTwo(t, h, demand.ID,
		call(h, 0, demand.ID, "draft-choice", map[string]any{"option": mdPickOrder[0]}),
		call(h, 0, demand.ID, "draft-choice", map[string]any{"option": mdPickOrder[2]}))
	assert.ElementsMatch(t, []int{http.StatusOK, http.StatusConflict}, codes)
	assert.Len(t, mdData(t, h, demand.ID).MakeDemands.DraftChoices, 1)
	assert.Equal(t, 1, logLines(t, h, "drafted"))
}

func TestMakeDemandsOneSave_ACounterSentTwicePlacesOne(t *testing.T) {
	h, demand, x := seedMarred(t)
	body := map[string]any{"target_plan_id": x.ID}
	codes, _ := sendTwo(t, h, demand.ID,
		call(h, 1, demand.ID, "counter-demand", body), call(h, 1, demand.ID, "counter-demand", body))
	assert.ElementsMatch(t, []int{http.StatusOK, http.StatusConflict}, codes)
	assert.Len(t, demandsOn(t, h, x.ID), 1)
	assert.Equal(t, 1, logLines(t, h, "with a counter-demand"))
}

func TestMakeDemandsOneSave_ACounterDeferredTwiceHoldsOne(t *testing.T) {
	h, demand, _ := seedMarred(t)
	body := map[string]any{"target_plan_id": nil}
	codes, _ := sendTwo(t, h, demand.ID,
		call(h, 1, demand.ID, "counter-demand", body), call(h, 1, demand.ID, "counter-demand", body))
	assert.ElementsMatch(t, []int{http.StatusOK, http.StatusConflict}, codes)
	assert.Len(t, openHeld(t, h, 0), 1)
}

func TestMakeDemandsOneSave_ALeverageSentTwiceAddsOneDie(t *testing.T) {
	h, target, peer, rollID := seedLeverage(t)
	body := map[string]any{"asset_ids": []int64{peer}}
	codes, bodies := sendTwo(t, h, target.ID,
		call(h, 0, target.ID, "demand-leverage", body), call(h, 0, target.ID, "demand-leverage", body))
	assert.Equalf(t, []int{http.StatusOK, http.StatusOK}, codes, "a repeat is no error: %v", bodies)
	dice, err := h.q.ListDiceByRoll(context.Background(), rollID)
	require.NoError(t, err)
	n := 0
	for _, d := range dice {
		if d.LeveragedAssetID != nil {
			n++
		}
	}
	assert.Equal(t, 1, n)
	assert.Equal(t, 1, logLines(t, h, "Holding the reins"))
}

func TestMakeDemandsOneSave_TwoLeverageDecisionsAtOnceKeepOne(t *testing.T) {
	h, target, peer, _ := seedLeverage(t)
	codes, bodies := sendTwo(t, h, target.ID,
		call(h, 0, target.ID, "demand-leverage", map[string]any{"asset_ids": []int64{peer}}),
		call(h, 0, target.ID, "demand-leverage", map[string]any{"asset_ids": []int64{}}))
	assert.ElementsMatchf(t, []int{http.StatusOK, http.StatusConflict}, codes, "%v", bodies)
	assert.Equal(t, 1, logLines(t, h, "Holding the reins"))
}

func TestMakeDemandsOneSave_ARetargetSentTwiceLogsOnce(t *testing.T) {
	h, target, _, to := seedRetarget(t)
	body := map[string]any{"target_asset_id": to}
	codes, bodies := sendTwo(t, h, target.ID,
		call(h, 0, target.ID, "demand-retarget", body), call(h, 0, target.ID, "demand-retarget", body))
	assert.Equalf(t, []int{http.StatusOK, http.StatusOK}, codes, "%v", bodies)
	assert.Len(t, mdSystemPosts(t, h.q, h.tg.Game.ID), 1)
}

// ── the leverage decision (book p.19, p.67; RULINGS, Make Demands) ───────────

func TestMakeDemandsOneSave_ASettledLeverageCannotBeChanged(t *testing.T) {
	h, target, peer, _ := seedLeverage(t)
	other := h.seedPeer(1, "the stable boy")
	path := planPath(target.ID, "demand-leverage")

	code, resp := h.post(0, path, map[string]any{"asset_ids": []int64{peer}})
	require.Equalf(t, http.StatusOK, code, "%v", resp)
	settled := mdState(t, h)

	code, resp = h.post(0, path, map[string]any{"asset_ids": []int64{peer}})
	assert.Equalf(t, http.StatusOK, code, "the same decision again: %v", resp)
	assert.Equal(t, settled, mdState(t, h), "and nothing is written")

	for _, ids := range [][]int64{{}, {other}, {peer, other}} {
		code, resp = h.post(0, path, map[string]any{"asset_ids": ids})
		assert.Equalf(t, http.StatusConflict, code, "%v after a settled decision: %v", ids, resp)
		assert.Equal(t, mdLeverageSettledMsg, resp["error"])
	}
	assert.Equal(t, settled, mdState(t, h))
}

func TestMakeDemandsOneSave_LeveragingNoneIsFinalToo(t *testing.T) {
	h, target, peer, _ := seedLeverage(t)
	path := planPath(target.ID, "demand-leverage")
	code, resp := h.post(0, path, map[string]any{"asset_ids": []int64{}})
	require.Equalf(t, http.StatusOK, code, "%v", resp)

	code, resp = h.post(0, path, map[string]any{"asset_ids": []int64{peer}})
	assert.Equalf(t, http.StatusConflict, code, "%v", resp)
	asset, err := h.q.GetAssetByID(context.Background(), peer)
	require.NoError(t, err)
	assert.False(t, asset.IsLeveraged)
}

func TestMakeDemandsOneSave_AnAlreadyLeveragedAssetIsRefused(t *testing.T) {
	h, target, peer, _ := seedLeverage(t)
	require.NoError(t, h.q.SetAssetLeveraged(context.Background(),
		dbgen.SetAssetLeveragedParams{ID: peer, IsLeveraged: true}))
	before := mdState(t, h)

	code, resp := h.post(0, planPath(target.ID, "demand-leverage"), map[string]any{"asset_ids": []int64{peer}})
	assert.Equalf(t, http.StatusConflict, code, "%v", resp)
	assert.Equal(t, "the ledger clerk is already leveraged", resp["error"])
	assert.Equal(t, before, mdState(t, h))
}

func TestMakeDemandsOneSave_AnAssetLeveragedWhileTheDecisionWaitsIsRefused(t *testing.T) {
	h, target, peer, rollID := seedLeverage(t)
	code, resp := postParked(t, h, target.ID, 0, planPath(target.ID, "demand-leverage"),
		map[string]any{"asset_ids": []int64{peer}},
		func(q *dbgen.Queries) {
			require.NoError(t, q.SetAssetLeveraged(context.Background(),
				dbgen.SetAssetLeveragedParams{ID: peer, IsLeveraged: true}))
		})
	assert.Equalf(t, http.StatusConflict, code, "%v", resp)
	dice, err := h.q.ListDiceByRoll(context.Background(), rollID)
	require.NoError(t, err)
	for _, d := range dice {
		assert.Nil(t, d.LeveragedAssetID)
	}
}

func TestMakeDemandsOneSave_ARollThatLandsWhileTheDecisionWaitsRefusesIt(t *testing.T) {
	h, target, peer, rollID := seedLeverage(t)
	code, resp := postParked(t, h, target.ID, 0, planPath(target.ID, "demand-leverage"),
		map[string]any{"asset_ids": []int64{peer}},
		func(q *dbgen.Queries) {
			res, outcome := int16(1), makeOutcome
			require.NoError(t, q.ResolveDiceRoll(context.Background(),
				dbgen.ResolveDiceRollParams{ID: rollID, Result: &res, Outcome: &outcome}))
		})
	assert.Equalf(t, http.StatusConflict, code, "%v", resp)
	assert.Equal(t, "roll is already resolved", resp["error"])
	assert.False(t, mdData(t, h, target.ID).DemandLeverageFinalized)
}

// The decision commits before the roll is released. A stop between the two answers 200
// (the decision is in), and the same request again finishes the release.
func TestMakeDemandsOneSave_AStopAfterTheDecisionIsHealedByARepeat(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan, roll, _, winnerIdx, _ := setupDemandPreRollWindow(t, h, game.DemandOptionControlLeverage)
	path := demandLeveragePath(plan.ID)
	body := map[string]any{"asset_ids": []int64{}}

	stop := newStopAt(h, anyWrite, false, true)
	stop.armed.Store(true)
	code, resp := postVia(t, h, stoppedRouter(h, stop), winnerIdx, path, body)
	require.Equalf(t, http.StatusOK, code, "%v", resp)
	require.Positive(t, stop.hits.Load())
	rl, err := h.q.GetDiceRollByID(ctx, roll.ID)
	require.NoError(t, err)
	require.True(t, rollIsOpen(&rl), "the release was stopped")

	code, resp = h.post(winnerIdx, path, body)
	require.Equalf(t, http.StatusOK, code, "%v", resp)
	rl, err = h.q.GetDiceRollByID(ctx, roll.ID)
	require.NoError(t, err)
	assert.False(t, rollIsOpen(&rl))
}

// ── the aim ──────────────────────────────────────────────────────────────────

func TestMakeDemandsOneSave_ARollThatLandsWhileARetargetWaitsRefusesIt(t *testing.T) {
	h, target, from, to := seedRetarget(t)
	ctx := context.Background()
	require.NoError(t, h.q.SetPlanStatus(ctx, dbgen.SetPlanStatusParams{ID: target.ID, Status: model.PlanResolving}))
	roll, err := createPlanRoll(ctx, h.q, hub.NewManager(), &h.tg.Game, &target, 4, target.PreparerID)
	require.NoError(t, err)

	code, resp := postParked(t, h, target.ID, 0, planPath(target.ID, "demand-retarget"),
		map[string]any{"target_asset_id": to},
		func(q *dbgen.Queries) {
			res, outcome := int16(1), makeOutcome
			require.NoError(t, q.ResolveDiceRoll(ctx,
				dbgen.ResolveDiceRollParams{ID: roll.ID, Result: &res, Outcome: &outcome}))
		})
	assert.Equalf(t, http.StatusConflict, code, "%v", resp)
	assert.Equal(t, from, *mdPlan(t, h, target.ID).TargetAssetID)
}

func TestMakeDemandsOneSave_AFirstStepTakenWhileARetargetWaitsRefusesIt(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	prepIdx := h.focusPlayerIdx()
	targIdx, winnerIdx, newIdx := (prepIdx+1)%5, (prepIdx+2)%5, (prepIdx+3)%5
	planID, _ := seedDuelResolving(t, h, targIdx, winnerIdx)

	code, resp := postParked(t, h, planID, winnerIdx, demandRetargetPath(planID),
		map[string]any{"target_player_id": h.tg.Players[newIdx].ID},
		func(q *dbgen.Queries) {
			plan, err := q.GetPlanByID(context.Background(), planID)
			require.NoError(t, err)
			rd := loadResolutionData(plan.ResolutionData)
			rd.Duel.PreparerChampionDeclared = true
			require.NoError(t, saveResolutionData(context.Background(), q, planID, rd))
		})
	assert.Equalf(t, http.StatusConflict, code, "%v", resp)
	assert.Equal(t, h.tg.Players[targIdx].ID, *mdPlan(t, h, planID).TargetPlayerID)
}

// A settled duel keeps its aim: the same call again is answered and writes nothing, and a
// different one, "keep" included, is refused.
func TestMakeDemandsOneSave_ARepeatOfASettledAimIsNotAnError(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	prepIdx := h.focusPlayerIdx()
	targIdx, winnerIdx, newIdx := (prepIdx+1)%5, (prepIdx+2)%5, (prepIdx+3)%5
	planID, _ := seedDuelResolving(t, h, targIdx, winnerIdx)
	path := demandRetargetPath(planID)
	aim := map[string]any{"target_player_id": h.tg.Players[newIdx].ID}

	code, resp := h.post(winnerIdx, path, aim)
	require.Equalf(t, http.StatusOK, code, "%v", resp)
	settled := mdState(t, h)

	code, resp = h.post(winnerIdx, path, aim)
	assert.Equalf(t, http.StatusOK, code, "the same aim again: %v", resp)
	assert.Equal(t, settled, mdState(t, h))

	for _, body := range []map[string]any{{"keep": true}, {"target_player_id": h.tg.Players[targIdx].ID}} {
		code, resp = h.post(winnerIdx, path, body)
		assert.Equalf(t, http.StatusConflict, code, "%v after a settled re-aim: %v", body, resp)
	}
	assert.Equal(t, settled, mdState(t, h))
}

// ── the counter's target ─────────────────────────────────────────────────────

func TestMakeDemandsOneSave_ATargetThatStartsResolvingWhileACounterWaitsRefusesIt(t *testing.T) {
	h, demand, x := seedMarred(t)
	code, resp := postParked(t, h, demand.ID, 1, planPath(demand.ID, "counter-demand"),
		map[string]any{"target_plan_id": x.ID},
		func(q *dbgen.Queries) {
			require.NoError(t, q.SetPlanStatus(context.Background(),
				dbgen.SetPlanStatusParams{ID: x.ID, Status: model.PlanResolving}))
		})
	assert.Equalf(t, http.StatusConflict, code, "%v", resp)
	assert.Empty(t, demandsOn(t, h, x.ID))
	assert.False(t, mdData(t, h, demand.ID).MakeDemands.CounterDemandPlaced, "they may answer again")
}

// ── the held counter-demand ──────────────────────────────────────────────────

func TestMakeDemandsOneSave_APreparationAnswersTheHeldCounter(t *testing.T) {
	h, focus, other := seedHeld(t)
	code, resp := h.post(focus, mdPreparePath(h), mdPrepareBody())
	require.Equalf(t, http.StatusCreated, code, "%v", resp)

	plans := preparedPlans(t, h)
	require.Len(t, plans, 1)
	counters := demandsOn(t, h, plans[0].ID)
	require.Len(t, counters, 1)
	assert.Equal(t, h.tg.Players[other].ID, counters[0].PreparerID)
	assert.Equal(t, plans[0].RowNumber, counters[0].RowNumber)
	assert.Equal(t, counters[0].RowOrder+1, plans[0].RowOrder, "the counter resolves first")
	assert.Empty(t, openHeld(t, h, focus))

	assert.InDelta(t, counters[0].ID, resp["counter_demand_plan_id"], 0)
	// The page sorts a row by row_order, so the answer must carry the order the plan has now.
	got, ok := resp["plan"].(map[string]any)
	require.True(t, ok, "%v", resp)
	assert.InDelta(t, plans[0].RowOrder, got["row_order"], 0)
}

// The savepoint's last statement reads the prepared plan back. That read failing must come
// out of the savepoint as an error: swallowed, the savepoint cannot be released and the
// whole preparation goes with it. Only the one read fails; the preparation carries on.
func TestMakeDemandsOneSave_AFailedRereadLeavesTheHeldCounterWaiting(t *testing.T) {
	h, focus, _ := seedHeld(t)
	stop := newStopAt(h, "GetPlanByID", true, false)
	stop.inSavepoint, stop.poison = true, true
	stop.armed.Store(true)

	code, resp := postVia(t, h, stoppedRouter(h, stop), focus, mdPreparePath(h), mdPrepareBody())

	require.Positive(t, stop.hits.Load(), "the savepoint never read the plan, so this tests nothing")
	require.Equalf(t, http.StatusCreated, code, "%v", resp)
	assert.NotContains(t, resp, "counter_demand_plan_id")
	plans := preparedPlans(t, h)
	require.Len(t, plans, 1, "the preparation stands")
	assert.Empty(t, demandsOn(t, h, plans[0].ID), "the counter was undone with its savepoint")
	assert.Equal(t, int16(0), plans[0].RowOrder)
	assert.Len(t, openHeld(t, h, focus), 1, "and waits for the next plan")
}

// A real failing statement, not an injected stop: a failed statement aborts the
// transaction up to the savepoint, and only an error that is returned releases it.
func TestMakeDemandsOneSave_AHeldCounterThatCannotBePlacedDoesNotLoseThePreparation(t *testing.T) {
	for name, on := range map[string]string{
		"the counter's plan":  "INSERT ON plans FOR EACH ROW WHEN (NEW.plan_type = 'make_demands')",
		"the row's resolving": "UPDATE ON pending_counter_demands FOR EACH ROW",
	} {
		t.Run(name, func(t *testing.T) {
			h, focus, _ := seedHeld(t)
			ctx := context.Background()
			_, err := h.pool.Exec(ctx, `
				CREATE OR REPLACE FUNCTION md_test_refuse() RETURNS trigger LANGUAGE plpgsql
				AS $$ BEGIN RAISE EXCEPTION 'refused by the test'; END $$`)
			require.NoError(t, err)
			_, err = h.pool.Exec(ctx,
				"CREATE TRIGGER md_test_refuse BEFORE "+on+" EXECUTE FUNCTION md_test_refuse()")
			require.NoError(t, err)
			table := "plans"
			if name == "the row's resolving" {
				table = "pending_counter_demands"
			}
			drop := func() {
				_, dropErr := h.pool.Exec(ctx, "DROP TRIGGER IF EXISTS md_test_refuse ON "+table)
				require.NoError(t, dropErr)
			}
			t.Cleanup(drop)

			code, resp := h.post(focus, mdPreparePath(h), mdPrepareBody())
			require.Equalf(t, http.StatusCreated, code, "%v", resp)
			assert.NotContains(t, resp, "counter_demand_plan_id")
			plans := preparedPlans(t, h)
			require.Len(t, plans, 1, "the preparation stands")
			assert.Empty(t, demandsOn(t, h, plans[0].ID), "with no counter half made")
			assert.Equal(t, int16(0), plans[0].RowOrder, "and its place on the row unshifted")
			assert.Len(t, openHeld(t, h, focus), 1, "which waits for the next plan")
			drop()
		})
	}
}
