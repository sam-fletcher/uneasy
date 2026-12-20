//go:build integration

// handler/plan_seek_answers_reveal_marks_integration_test.go — the stand-in's
// reveal list marks what the preparer already reads (owner, 2026-12-19, design
// principle 9 "Who a step may be aimed at").
//
// The reveal's secrets go to the preparer's seat, so a Make Demands perform-steps
// winner picking the asset needs to know which assets the preparer already reads
// in full. The server answers one yes/no per asset, to the seat's actor only.

package handler

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
)

func TestStandIn_SeekAnswers_RevealMarksNameWhatThePreparerReads(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 2)
	standIdx, thirdIdx := (prepIdx+1)%3, (prepIdx+2)%3
	demanderWins(h, plan.ID, standIdx)
	marks := func(idx int) (int, map[string]any) {
		return h.get(idx, planPath(plan.ID, "seek-reveal-marks"))
	}

	// Nothing is owed until the reveal is among the picked options.
	code, body := marks(standIdx)
	assert.Equalf(t, http.StatusConflict, code, "before a reveal is picked: %v", body)
	h.makeChoiceAs(standIdx, plan.ID, "make", []string{"reveal_secret"})

	ctx := t.Context()
	preparer, standIn := h.tg.Players[prepIdx].ID, h.tg.Players[standIdx].ID
	grant := func(secretID, playerID int64) {
		t.Helper()
		require.NoError(t, h.q.AddSecretVisibility(ctx, dbgen.AddSecretVisibilityParams{
			SecretID: secretID, PlayerID: playerID,
		}))
	}
	// The preparer reads this one in full; the stand-in does not.
	readByPreparer := h.seedPeer(thirdIdx, "read by the preparer")
	grant(h.seedSecret(readByPreparer, thirdIdx, "the preparer already knows this"), preparer)
	// The stand-in reads this one; the preparer does not (the point of asking the seat).
	readByStandIn := h.seedPeer(thirdIdx, "read by the stand-in")
	grant(h.seedSecret(readByStandIn, thirdIdx, "only the stand-in knows this"), standIn)
	// Two secrets, the preparer reads one: not in full, so not marked.
	half := h.seedPeer(thirdIdx, "half read")
	grant(h.seedSecret(half, thirdIdx, "half: read"), preparer)
	h.seedSecret(half, thirdIdx, "half: unread")

	code, body = marks(standIdx)
	require.Equalf(t, http.StatusOK, code, "the stand-in asks: %v", body)
	assert.EqualValues(t, preparer, body["seat_id"], "the answer is about the seat the reveal is for")
	marked := body["reads_all_asset_ids"]
	assert.Contains(t, marked, float64(readByPreparer), "the asset the preparer reads in full is marked")
	assert.NotContains(t, marked, float64(readByStandIn), "what only the stand-in reads is not the preparer's")
	assert.NotContains(t, marked, float64(half), "half read is not read in full")
	// One yes/no per asset: nothing but the seat and the ids, so no text and no count.
	assert.Len(t, body, 2)
	raw, err := json.Marshal(body)
	require.NoError(t, err)
	for _, secret := range []string{"already knows", "only the stand-in", "half:"} {
		assert.NotContains(t, string(raw), secret)
	}

	// Only whoever fills the preparer's seat may ask: the locked-out preparer and an
	// uninvolved player are refused.
	for name, idx := range map[string]int{"the preparer": prepIdx, "an uninvolved player": thirdIdx} {
		code, body = marks(idx)
		assert.Equalf(t, http.StatusForbidden, code, "%s is refused: %v", name, body)
	}

	// Once the pick is spent there is nothing to mark, and a former stand-in has no business here.
	code, body = h.post(standIdx, planPath(plan.ID, "reveal-secret"), map[string]any{"asset_id": half})
	require.Equalf(t, http.StatusOK, code, "the stand-in reveals: %v", body)
	code, body = marks(standIdx)
	assert.Equalf(t, http.StatusConflict, code, "after the reveal: %v", body)
}

// With nobody standing in, the preparer fills their own seat; the route is the same
// and refuses everyone else.
func TestStandIn_SeekAnswers_RevealMarksWithoutADemand(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 2)
	h.makeChoice(plan.ID, "make", []string{"reveal_secret"})
	code, body := h.get(prepIdx, planPath(plan.ID, "seek-reveal-marks"))
	require.Equalf(t, http.StatusOK, code, "the preparer asks: %v", body)
	assert.NotNil(t, body["reads_all_asset_ids"], "a list, never null")
	code, _ = h.get((prepIdx+1)%3, planPath(plan.ID, "seek-reveal-marks"))
	assert.Equal(t, http.StatusForbidden, code, "another player has no say here")
}
