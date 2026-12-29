//go:build integration

package handler

// Round-trip budgets for the two war views. Every table member reads the war list again at each
// payment of a cost of battle, and at about 25ms a trip in production they wait for all of them.

import (
	"net/http"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The seat and the war views' one batch; the plan's view reads its plan and war first.
const (
	warListTripBudget  = 3
	warStateTripBudget = 5
)

// countWarViewTrips reads the war list, and a war's state, with `wars` wars owing the cost of
// battle and the join window open. Not the most they can ask: a gate above the cost of battle
// that fires over a war that owes reads more (an open roll or an ending vote, 2 trips when the
// roll is on no plan).
func countWarViewTrips(t *testing.T, wars int) (list, one int) {
	t.Helper()
	h, traced := tracedHarness(t, 5)
	var planID int64
	if wars == 1 {
		id, _, _, warRow := seedActiveWar(t, h)
		planID = id
		h.jumpToRow(warRow + 1)
	} else {
		planID = twoWarsOwing(t, h).originB
	}
	get := func(path string) int {
		t.Helper()
		return traced(func() {
			code, body := h.get(0, path)
			require.Equalf(t, http.StatusOK, code, "%s: %v", path, body)
			if listed, ok := body["wars"].([]any); ok {
				require.Len(t, listed, wars)
			}
		}).Trips
	}
	return get("/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/wars"),
		get("/api/plans/" + strconv.FormatInt(planID, 10) + "/war-state")
}

func TestWarViewTrips(t *testing.T) {
	list1, one1 := countWarViewTrips(t, 1)
	list2, one2 := countWarViewTrips(t, 2)

	assertTripBudget(t, "war list, one war", list1, warListTripBudget)
	assertTripBudget(t, "war list, two wars", list2, warListTripBudget)
	assertTripBudget(t, "war state, one war", one1, warStateTripBudget)
	assertTripBudget(t, "war state, two wars", one2, warStateTripBudget)
	assert.Equal(t, list1, list2, "a second war costs no more trips")
}
