//go:build integration

package handler

// The redelay reveal has one write route, the liaison's own, and its faces are read
// by seat.

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
)

// A tab older than the liaison's own route still posts a redelay to the shared one,
// which refuses it whatever it sends: it must never be finished as a delay vote.
func TestLiaise_Redelay_TheSharedRouteRefusesIt(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	m, revealID := clDriveToRedelay(t, h)
	path := "/api/reveals/" + strconv.FormatInt(revealID, 10) + "/submit"
	quiet := h.quiet(t)

	for name, body := range map[string]map[string]any{
		"parting ways":  {"face": 0},
		"a face":        {"face": 3},
		"naming a seat": {"face": 3, "seat": h.tg.Players[0].ID},
	} {
		code, answer := h.post(0, path, body)
		require.Equalf(t, http.StatusConflict, code, "%s: %v", name, answer)
		assert.Equalf(t, "This die is sent another way now. Reload the page.", answer["error"], name)
	}

	assert.Zero(t, h.count(
		`SELECT count(*) FROM simultaneous_reveal_entries WHERE reveal_id=$1 AND revealed_at IS NOT NULL`,
		revealID))
	assert.Equal(t, LiaiseWhenWillISeeYouAgain, clLiaiseData(t, h, m.plan.ID).Phase)
	quiet()
}

// A face that is in stays in, and a player with one seat who sends again once the
// reveal is over is told it is over.
func TestLiaise_Redelay_ASecondFaceIsRefused(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	m, _ := clDriveToRedelay(t, h)
	path := clPath(m.plan.ID, "redelay-reveal")
	clPostRedelay(t, h, m.plan.ID, 0, 2)

	code, body := h.post(0, path, map[string]any{"face": 5})
	require.Equalf(t, http.StatusConflict, code, "%v", body)
	assert.Equal(t, "you have already submitted your reveal", body["error"])

	clPostRedelay(t, h, m.plan.ID, 1, 1)
	code, body = h.post(0, path, map[string]any{"face": 2})
	require.Equalf(t, http.StatusConflict, code, "%v", body)
	assert.Equal(t, "reveal is already complete", body["error"])
}

// Which seats a viewer fills is read when the reveal is; a read that fails shows no
// face, not even the viewer's own.
func TestLiaise_Redelay_AFailedSeatReadShowsNoFace(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	m, revealID := clDriveToRedelay(t, h)
	clPostRedelay(t, h, m.plan.ID, 1, 4)
	path := "/api/reveals/" + strconv.FormatInt(revealID, 10)
	partner := h.tg.Players[1].ID
	require.EqualValues(t, 4, clFacesSeen(t, h, 1, revealID)[partner], "their own face, when the reads work")

	for _, query := range []string{"GetPlanByID", "GetPlansTargeting"} {
		broken := &failingQuery{pool: h.pool, name: query}
		router := mountedRouter(&db.Store{Pool: h.pool, Q: dbgen.New(broken)}, h.manager)
		req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, path, nil)
		req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[1]})
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)

		require.Truef(t, broken.ran, "%s never ran, so this tests nothing: %s", query, rec.Body)
		require.Equalf(t, http.StatusOK, rec.Code, "%s: %s", query, rec.Body)
		assert.NotContainsf(t, rec.Body.String(), `"face":4`, "%s failed", query)
	}
}
