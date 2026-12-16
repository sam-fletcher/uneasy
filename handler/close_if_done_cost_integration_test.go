//go:build integration

package handler

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/model"
)

// A move that leaves its plan open does not read the roll's outcome under the plan's lock: whether the plan
// owes nothing is decided from its state, and only a plan that does is asked for its result. Each query held
// under the lock is about 25 ms of every other player's wait in production.
func TestCloseInOneTransaction_AMoveThatLeavesThePlanOpenDoesNotReadTheRoll(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, preparerIdx, _ := saPrepareToRoll(t, h, "make", 2)
	h.makeChoice(plan.ID, "make", []string{"declare_truth", "declare_truth"})

	stop := newStopAt(h, "GetDiceRollByPlanID", true, true)
	stop.armed.Store(true)
	code, body := postVia(t, h, stoppedRouter(h, stop), preparerIdx, planPath(plan.ID, "declare-truth"),
		map[string]any{"text": "The crown is bankrupt."})

	require.Equalf(t, http.StatusOK, code, "the first of two truths lands: %v", body)
	assert.Zero(t, stop.hits.Load(), "and the roll was not read")
	assert.Equal(t, model.PlanResolving, mustGetPlan(t, h, plan.ID).Status)
}
