//go:build integration

package handler

// reaim_one_move_integration_test.go: re-aiming a plan is one move. The new aim, the
// pause lifted, the line and the resumed kickoff commit together under the plan's lock.

import (
	"context"
	"net/http"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// pausedCourtiers is an Exchange Courtiers paused for a new target, with two peers of a
// third player to aim at.
type pausedCourtiers struct {
	h                *planLifecycle
	planID, thirdID  int64
	prepIdx          int
	fresh, freshTwin int64
}

func pauseCourtiers(t *testing.T, h *planLifecycle) pausedCourtiers {
	t.Helper()
	plan, prepIdx, _, thirdIdx, doomed := ecPrepared(t, h)
	p := pausedCourtiers{
		h: h, planID: plan.ID, prepIdx: prepIdx, thirdID: h.tg.Players[thirdIdx].ID,
		fresh: h.seedPeer(thirdIdx, "fresh courtier"), freshTwin: h.seedPeer(thirdIdx, "other courtier"),
	}
	h.destroyAssets(doomed)
	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolveAndCast(plan.ID))
	owed, _ := h.reaimOwed(plan.ID)
	require.True(t, owed)
	return p
}

func (p pausedCourtiers) pick(assetID int64) map[string]any {
	return map[string]any{"target_player_id": p.thirdID, "target_asset_id": assetID}
}

// pausedDemand is a Make Demands paused because its target is off the record, with two
// other plans on its row to aim at.
func pausedDemand(t *testing.T, h *planLifecycle) (demand dbgen.Plan, demanderIdx int, first, second dbgen.Plan) {
	t.Helper()
	ctx := context.Background()
	target, demand, demanderIdx, targetPrepIdx, thirdIdx := mdPrepared(t, h)
	first = createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[thirdIdx],
		model.PlanSeekAnswers, model.CategoryEsteem, *demand.RowNumber)
	second = createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[targetPrepIdx],
		model.PlanChronicleHistories, model.CategoryKnowledge, *demand.RowNumber)
	require.NoError(t, h.q.SetPlanStatus(ctx, dbgen.SetPlanStatusParams{ID: target.ID, Status: model.PlanCancelled}))
	h.jumpToRow(*demand.RowNumber)
	require.Nil(t, h.resolveAndCast(demand.ID))
	owed, _ := h.reaimOwed(demand.ID)
	require.True(t, owed)
	return demand, demanderIdx, first, second
}

func reaimLines(t *testing.T, h *planLifecycle, planType model.PlanType) int {
	t.Helper()
	n := 0
	for _, body := range h.logBodies("plan." + string(planType)) {
		if anyContains([]string{body}, "re-aimed their") {
			n++
		}
	}
	return n
}

func TestReAimOneMove_TwoPicksAtOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	p := pauseCourtiers(t, h)
	res := heldWhile(t, h, lockRow("plans", p.planID, "FOR UPDATE"), nil,
		sending(h, p.prepIdx, reaimPath(p.planID), p.pick(p.fresh)),
		sending(h, p.prepIdx, reaimPath(p.planID), p.pick(p.freshTwin)))
	oneLands(t, res, http.StatusConflict, "nothing to re-aim")
	assert.Equal(t, p.fresh, *mustGetPlan(t, h, p.planID).TargetAssetID)
	assert.Equal(t, 1, reaimLines(t, h, model.PlanExchangeCourtiers))
}

// A pick that dies while the request waits, with others left, leaves the plan paused as
// it was: it is not re-aimed and then paused again.
func TestReAimOneMove_APickThatGoesStaleLeavesThePlanAsItWas(t *testing.T) {
	cases := map[string]func(t *testing.T, h *planLifecycle) (planID int64, call func() (int, map[string]any),
		lock string, kill func(pgx.Tx)){
		"a courtier destroyed": func(t *testing.T, h *planLifecycle) (int64, func() (int, map[string]any),
			string, func(pgx.Tx)) {
			p := pauseCourtiers(t, h)
			return p.planID, sending(h, p.prepIdx, reaimPath(p.planID), p.pick(p.fresh)),
				lockRow("assets", p.fresh, "FOR UPDATE"),
				func(tx pgx.Tx) {
					_, err := tx.Exec(context.Background(),
						"UPDATE assets SET is_destroyed = TRUE WHERE id = $1", p.fresh)
					require.NoError(t, err)
				}
		},
		"a demanded plan gone": func(t *testing.T, h *planLifecycle) (int64, func() (int, map[string]any),
			string, func(pgx.Tx)) {
			demand, idx, first, _ := pausedDemand(t, h)
			return demand.ID, sending(h, idx, reaimPath(demand.ID), map[string]any{"target_plan_id": first.ID}),
				lockRow("plans", demand.ID, "FOR UPDATE"),
				func(tx pgx.Tx) {
					_, err := tx.Exec(context.Background(),
						"UPDATE plans SET status = 'cancelled' WHERE id = $1", first.ID)
					require.NoError(t, err)
				}
		},
	}
	for name, setup := range cases {
		t.Run(name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			planID, call, lock, kill := setup(t, h)
			before := mustGetPlan(t, h, planID)
			lines := len(logBodiesInOrder(t, h))
			res := heldWhile(t, h, lock, kill, call)
			require.Equalf(t, http.StatusBadRequest, res[0].code, "%v", res[0].body)
			assert.Contains(t, res[0].body["error"], "not a valid new target")
			after := mustGetPlan(t, h, planID)
			assert.Equal(t, before.TargetAssetID, after.TargetAssetID)
			assert.Equal(t, before.TargetedPlanID, after.TargetedPlanID)
			assert.JSONEq(t, *before.ResolutionData, *after.ResolutionData, "still paused, for the same reason")
			assert.Len(t, logBodiesInOrder(t, h), lines, "and nothing said")
		})
	}
}

// With nothing left to aim at, the plan closes with no effect, as it does at kickoff:
// that close stands, where rolling it back would leave the picker empty for good.
func TestReAimOneMove_NothingLeftClosesThePlan(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	demand, idx, first, second := pausedDemand(t, h)
	res := heldWhile(t, h, lockRow("plans", demand.ID, "FOR UPDATE"),
		func(tx pgx.Tx) {
			_, err := tx.Exec(context.Background(),
				"UPDATE plans SET status = 'cancelled' WHERE id IN ($1, $2)", first.ID, second.ID)
			require.NoError(t, err)
		},
		sending(h, idx, reaimPath(demand.ID), map[string]any{"target_plan_id": first.ID}))
	require.Equalf(t, http.StatusOK, res[0].code, "%v", res[0].body)
	assert.Equal(t, model.PlanResolved, mustGetPlan(t, h, demand.ID).Status)
	assert.True(t, anyContains(h.logBodies("plan.make_demands"), "has nothing left to act on"))
}

func TestReAimOneMove_AStopAtAnyStatementLeavesTheMoveWholeOrUndone(t *testing.T) {
	whole := func(h *planLifecycle, planID int64, planType model.PlanType) func(*testing.T) {
		return func(t *testing.T) {
			owed, _ := h.reaimOwed(planID)
			assert.False(t, owed)
			assert.Equal(t, 1, reaimLines(t, h, planType))
		}
	}
	moves := []everyStop{
		{
			name: "exchange courtiers",
			setup: func(t *testing.T) (*planLifecycle, int, string, any, func(*testing.T)) {
				h := newPlanLifecycle(t, 3)
				p := pauseCourtiers(t, h)
				return h, p.prepIdx, reaimPath(p.planID), p.pick(p.fresh),
					whole(h, p.planID, model.PlanExchangeCourtiers)
			},
		},
		{
			name: "spread rumors",
			setup: func(t *testing.T) (*planLifecycle, int, string, any, func(*testing.T)) {
				h := newPlanLifecycle(t, 3)
				plan, prepIdx, otherIdx, subject := srPrepared(t, h, nil)
				next := h.seedPeer(otherIdx, "the Duke")
				h.destroyAssets(subject)
				h.jumpToRow(*plan.RowNumber)
				require.Nil(t, h.resolve(plan.ID))
				return h, prepIdx, reaimPath(plan.ID),
					map[string]any{"target_player_id": plan.TargetPlayerID, "target_asset_id": next},
					whole(h, plan.ID, model.PlanSpreadRumors)
			},
		},
		{
			name: "make demands",
			setup: func(t *testing.T) (*planLifecycle, int, string, any, func(*testing.T)) {
				h := newPlanLifecycle(t, 3)
				demand, idx, first, _ := pausedDemand(t, h)
				return h, idx, reaimPath(demand.ID), map[string]any{"target_plan_id": first.ID},
					whole(h, demand.ID, model.PlanMakeDemands)
			},
		},
	}
	for _, m := range moves {
		t.Run(m.name, func(t *testing.T) { stopAtEveryStatement(t, m) })
	}
}

// reaimHeldCases is the re-aim in the held-route table.
func reaimHeldCases() []heldRouteCase {
	return []heldRouteCase{{
		name: "exchange_courtiers reaim", players: 3,
		setup: func(t *testing.T, h *planLifecycle) heldRoute {
			p := pauseCourtiers(t, h)
			before := warBoard(t, h)
			return heldRoute{
				plan: true,
				idx:  p.prepIdx, path: reaimPath(p.planID), okCode: http.StatusOK, body: p.pick(p.fresh),
				unchanged: func(t *testing.T) { require.JSONEq(t, before, warBoard(t, h)) },
			}
		},
	}}
}
