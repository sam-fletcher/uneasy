//go:build integration

package handler

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// The two delay reveals (Clandestinely Liaise and Make War: the dice that decide which
// row a plan lands on) are submitted through POST /api/reveals/:id/submit. Each seat's
// request used to record its face and then count "faces in" against "faces expected"
// with no lock, so two seats submitting together could each count one face (the plan
// never landed on a row and the table waited for ever) or each count two (the delay
// result was applied twice and the focus passed twice). These tests fire both seats at
// once, a fresh game per round, and check the plan landed exactly once.

// delayCase is one of the two delay reveals.
type delayCase struct {
	name string
	// prepare declares the plan as the focus player against the next seat and returns
	// it with the reveal and the notes its log lines carry.
	prepare func(t *testing.T, h *planLifecycle, notes string) dbgen.Plan
	// revealID reads the delay reveal's id out of the plan.
	revealID func(plan dbgen.Plan) *int64
	// revealType is simultaneous_reveals.reveal_type.
	revealType string
}

var delayCases = []delayCase{
	{
		name: "liaise",
		prepare: func(t *testing.T, h *planLifecycle, notes string) dbgen.Plan {
			t.Helper()
			prepIdx := h.focusPlayerIdx()
			partnerIdx := (prepIdx + 1) % len(h.tg.Players)
			preparerPeer, _ := h.seedPeerWithMarginalia(prepIdx, "preparer's confidant")
			partnerPeer, _ := h.seedPeerWithMarginalia(partnerIdx, "partner's confidant")
			partnerID := h.tg.Players[partnerIdx].ID
			return h.prepare(PreparePlanRequest{
				PlanType:         model.PlanClandestinelyLiaise,
				TargetPlayerID:   &partnerID,
				PreparerPeerID:   &preparerPeer,
				PartnerPeerID:    &partnerPeer,
				PreparationNotes: &notes,
			})
		},
		revealID: func(plan dbgen.Plan) *int64 {
			rd := loadResolutionData(plan.ResolutionData)
			return rd.EnsureLiaise().DelayRevealID
		},
		revealType: revealTypeLiaiseDelay,
	},
	{
		name: "make_war",
		prepare: func(t *testing.T, h *planLifecycle, notes string) dbgen.Plan {
			t.Helper()
			prepIdx := h.focusPlayerIdx()
			enemyID := h.tg.Players[(prepIdx+1)%len(h.tg.Players)].ID
			return h.prepare(PreparePlanRequest{
				PlanType:         model.PlanMakeWar,
				EnemyPlayerIDs:   []int64{enemyID},
				PreparationNotes: &notes,
			})
		},
		revealID: func(plan dbgen.Plan) *int64 {
			rd := loadResolutionData(plan.ResolutionData)
			return rd.EnsureMakeWar().DelayRevealID
		},
		revealType: revealTypeMakeWarDelay,
	},
}

// delayScene is a prepared plan with its delay reveal open.
type delayScene struct {
	plan     dbgen.Plan
	revealID int64
	prepIdx  int // the preparer's seat
	otherIdx int // the partner's / enemy's seat
	startRow int16
	notes    string
	preparer int64
	// declared is how many log lines already carry the notes (the declaration itself).
	declared int
}

func newDelayScene(t *testing.T, h *planLifecycle, c delayCase) delayScene {
	t.Helper()
	prepIdx := h.focusPlayerIdx()
	notes := "zz-delay-race-" + c.name
	plan := c.prepare(t, h, notes)
	id := c.revealID(plan)
	require.NotNil(t, id, "the delay reveal is created at prepare")
	require.Nil(t, plan.RowNumber, "no row until the reveal closes")
	game, err := h.q.GetGameByID(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	return delayScene{
		plan:     plan,
		revealID: *id,
		prepIdx:  prepIdx,
		otherIdx: (prepIdx + 1) % len(h.tg.Players),
		startRow: game.CurrentRow,
		notes:    notes,
		preparer: h.tg.Players[prepIdx].ID,
		declared: logContaining(t, h, notes),
	}
}

func revealSubmitPath(revealID int64) string {
	return "/api/reveals/" + strconv.FormatInt(revealID, 10) + "/submit"
}

func delaySubmitCall(h *planLifecycle, idx int, revealID int64, face int16) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		return postConcurrently(h, idx, revealSubmitPath(revealID), map[string]any{"face": face})
	}
}

func logContaining(t *testing.T, h *planLifecycle, needle string) int {
	t.Helper()
	n := 0
	for _, b := range allLogBodies(t, h) {
		if strings.Contains(b, needle) {
			n++
		}
	}
	return n
}

// assertLandedOnce checks the plan sits on startRow+delay, in the first slot of that
// row, was announced once, and had the focus passed once (to a different player).
func assertLandedOnce(t *testing.T, h *planLifecycle, round int, s delayScene, delay int16) {
	t.Helper()
	plan := planOf(t, h, s.plan.ID)
	require.NotNilf(t, plan.RowNumber, "round %d: the plan landed on a row", round)
	assert.Equalf(t, s.startRow+delay, *plan.RowNumber, "round %d: at the held row plus the delay", round)
	assert.EqualValuesf(t, 0, plan.RowOrder, "round %d: placed once, in the first slot", round)
	assert.NotEqualf(t, model.PlanCancelled, plan.Status, "round %d: not fallen through", round)
	assert.Equalf(t, s.declared+1, logContaining(t, h, s.notes), "round %d: the landing is announced once", round)
	assert.Equalf(t, 1, logContaining(t, h, "passes the focus"), "round %d: the focus is passed once", round)
	game, err := h.q.GetGameByID(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	require.NotNil(t, game.FocusPlayerID)
	assert.NotEqualf(t, s.preparer, *game.FocusPlayerID, "round %d: the preparer's turn is spent", round)
	reveal, err := h.q.GetSimultaneousReveal(context.Background(), s.revealID)
	require.NoError(t, err)
	assert.Truef(t, reveal.IsComplete, "round %d: the reveal completed", round)
}

// Both seats show their face in the same instant. The second face in must close the
// reveal and land the plan, once: before the fix each request could count one face (the
// plan never landed) or both counted two (landed, announced and passed twice).
func TestDelayReveal_TwoFacesAtOnce_PlanLandsOnce(t *testing.T) {
	for _, c := range delayCases {
		t.Run(c.name, func(t *testing.T) {
			for round := range raceRounds {
				h := newPlanLifecycle(t, 3)
				s := newDelayScene(t, h, c)
				res := fireTogether(
					delaySubmitCall(h, s.prepIdx, s.revealID, 2),
					delaySubmitCall(h, s.otherIdx, s.revealID, 2),
				)
				require.Equalf(t, http.StatusOK, res[0].code, "round %d, preparer: %v", round, res[0].body)
				require.Equalf(t, http.StatusOK, res[1].code, "round %d, other seat: %v", round, res[1].body)
				completes := 0
				for _, r := range res {
					if r.body["is_complete"] == true {
						completes++
					}
				}
				assert.Equalf(t, 1, completes, "round %d: exactly one request closed the reveal", round)
				assertLandedOnce(t, h, round, s, 2)
			}
		})
	}
}

// One seat taps twice at once. One face is recorded, the other request is refused, and
// since the other seat has not shown theirs the reveal stays open with the plan off the
// record.
func TestDelayReveal_SameSeatTwiceAtOnce_OneFace(t *testing.T) {
	for _, c := range delayCases {
		t.Run(c.name, func(t *testing.T) {
			for round := range raceRounds {
				h := newPlanLifecycle(t, 3)
				s := newDelayScene(t, h, c)
				res := fireTogether(
					delaySubmitCall(h, s.prepIdx, s.revealID, 2),
					delaySubmitCall(h, s.prepIdx, s.revealID, 5),
				)
				assert.ElementsMatchf(t, []int{http.StatusOK, http.StatusConflict},
					[]int{res[0].code, res[1].code}, "round %d: one lands, one is refused (%v, %v)",
					round, res[0].body, res[1].body)
				n, err := h.q.CountRevealEntriesSubmitted(context.Background(), s.revealID)
				require.NoError(t, err)
				assert.EqualValuesf(t, 1, n, "round %d: one face recorded", round)
				reveal, err := h.q.GetSimultaneousReveal(context.Background(), s.revealID)
				require.NoError(t, err)
				assert.Falsef(t, reveal.IsComplete, "round %d: the other seat has not shown theirs", round)
				assert.Nilf(t, planOf(t, h, s.plan.ID).RowNumber, "round %d: no row yet", round)
				assert.Equalf(t, s.declared, logContaining(t, h, s.notes), "round %d: nothing more announced", round)
			}
		})
	}
}

// A seat that submits after the reveal has completed gets a clean 409; the plan is not
// placed or announced a second time and the focus does not move again.
func TestDelayReveal_SubmitAfterComplete_Refused(t *testing.T) {
	for _, c := range delayCases {
		t.Run(c.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			s := newDelayScene(t, h, c)
			for _, idx := range []int{s.prepIdx, s.otherIdx} {
				code, body := h.post(idx, revealSubmitPath(s.revealID), map[string]any{"face": 3})
				require.Equalf(t, http.StatusOK, code, "submit: %v", body)
			}
			assertLandedOnce(t, h, 0, s, 3)
			before := planOf(t, h, s.plan.ID)
			logsBefore := len(allLogBodies(t, h))

			for _, idx := range []int{s.prepIdx, s.otherIdx} {
				code, body := postConcurrently(h, idx, revealSubmitPath(s.revealID), map[string]any{"face": 6})
				assert.Equalf(t, http.StatusConflict, code, "after completion: %v", body)
			}
			after := planOf(t, h, s.plan.ID)
			assert.Equal(t, before.RowNumber, after.RowNumber, "the row is unchanged")
			assert.Equal(t, before.RowOrder, after.RowOrder)
			assert.Len(t, allLogBodies(t, h), logsBefore, "nothing more is announced")
			reveal, err := h.q.GetSimultaneousReveal(context.Background(), s.revealID)
			require.NoError(t, err)
			require.NotNil(t, reveal.ResultDelay)
			assert.EqualValues(t, 3, *reveal.ResultDelay, "the result delay is the first two faces'")
		})
	}
}

// ── Refusals and rollback ─────────────────────────────────────────────────────

// A refused submission writes nothing: not a seat outside the reveal, not a face out of
// range, and not a repeat from a seat that already submitted.
func TestDelayReveal_RefusedSubmit_LeavesNothingBehind(t *testing.T) {
	for _, c := range delayCases {
		t.Run(c.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			s := newDelayScene(t, h, c)
			outsider := (s.prepIdx + 2) % len(h.tg.Players)

			code, body := h.post(s.prepIdx, revealSubmitPath(s.revealID), map[string]any{"face": 4})
			require.Equalf(t, http.StatusOK, code, "first face: %v", body)
			logsBefore := len(allLogBodies(t, h))
			entriesBefore, err := h.q.ListRevealEntries(context.Background(), s.revealID)
			require.NoError(t, err)

			for name, call := range map[string]func() (int, map[string]any){
				"outsider":     delaySubmitCall(h, outsider, s.revealID, 3),
				"out of range": delaySubmitCall(h, s.otherIdx, s.revealID, 7),
				"zero":         delaySubmitCall(h, s.otherIdx, s.revealID, 0),
				"repeat":       delaySubmitCall(h, s.prepIdx, s.revealID, 1),
			} {
				code, body := call()
				assert.GreaterOrEqualf(t, code, http.StatusBadRequest, "%s refused: %v", name, body)
				assert.Lessf(t, code, http.StatusInternalServerError, "%s is a refusal, not a failure: %v", name, body)
			}

			entriesAfter, err := h.q.ListRevealEntries(context.Background(), s.revealID)
			require.NoError(t, err)
			assert.Equal(t, entriesBefore, entriesAfter, "no entry changed")
			reveal, err := h.q.GetSimultaneousReveal(context.Background(), s.revealID)
			require.NoError(t, err)
			assert.False(t, reveal.IsComplete)
			assert.Nil(t, planOf(t, h, s.plan.ID).RowNumber)
			assert.Len(t, allLogBodies(t, h), logsBefore, "nothing announced")
		})
	}
}

// The second face writes its entry, then completes the reveal. If completing fails (the
// write is injected to), the face goes with it: the entry is as it was, the reveal is
// open, nothing is announced, the plan is off the record, and the seat can submit again
// to close it once.
func TestDelayReveal_CompleteFailing_RollsBackTheFace(t *testing.T) {
	for _, c := range delayCases {
		t.Run(c.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			s := newDelayScene(t, h, c)
			code, body := h.post(s.prepIdx, revealSubmitPath(s.revealID), map[string]any{"face": 2})
			require.Equalf(t, http.StatusOK, code, "first face: %v", body)
			logsBefore := len(allLogBodies(t, h))

			restore := failStatements(t, h, "simultaneous_reveals", "UPDATE")
			code, body = postConcurrently(h, s.otherIdx, revealSubmitPath(s.revealID), map[string]any{"face": 2})
			require.Equalf(t, http.StatusInternalServerError, code, "completing fails: %v", body)
			restore()

			n, err := h.q.CountRevealEntriesSubmitted(context.Background(), s.revealID)
			require.NoError(t, err)
			assert.EqualValues(t, 1, n, "the failed face rolled back; the first stands")
			reveal, err := h.q.GetSimultaneousReveal(context.Background(), s.revealID)
			require.NoError(t, err)
			assert.False(t, reveal.IsComplete)
			assert.Nil(t, planOf(t, h, s.plan.ID).RowNumber)
			assert.Len(t, allLogBodies(t, h), logsBefore, "nothing announced")

			code, body = postConcurrently(h, s.otherIdx, revealSubmitPath(s.revealID), map[string]any{"face": 2})
			require.Equalf(t, http.StatusOK, code, "the seat can submit again: %v", body)
			assertLandedOnce(t, h, 0, s, 2)
		})
	}
}

// The last face closes the reveal and places the plan in one transaction. If the
// placement fails (the write that gives the plan its row is injected to), the whole last
// face goes with it: the face is not recorded, the reveal is open, the plan is off the
// record, nothing is logged and no event is sent. The seat can submit again, and that
// places the plan once. Before, the reveal had already committed as complete when the
// placement ran, so a failure there left it complete with nobody left to submit.
func TestDelayReveal_PlacementFailing_RollsBackTheLastFace(t *testing.T) {
	for _, c := range delayCases {
		t.Run(c.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			s := newDelayScene(t, h, c)
			code, body := h.post(s.prepIdx, revealSubmitPath(s.revealID), map[string]any{"face": 2})
			require.Equalf(t, http.StatusOK, code, "first face: %v", body)
			logsBefore := len(allLogBodies(t, h))
			frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[0])
			mark := len(eventTypes(t, frames()))

			restore := failStatements(t, h, "plans", "UPDATE")
			code, body = postConcurrently(h, s.otherIdx, revealSubmitPath(s.revealID), map[string]any{"face": 2})
			require.Equalf(t, http.StatusInternalServerError, code, "placing fails: %v", body)
			restore()

			assertRevealOpenAndPlanOff(t, h, s, logsBefore)
			assert.Empty(t, eventTypes(t, frames())[mark:], "a rolled-back last face announced nothing")

			code, body = postConcurrently(h, s.otherIdx, revealSubmitPath(s.revealID), map[string]any{"face": 2})
			require.Equalf(t, http.StatusOK, code, "the seat can submit again: %v", body)
			assertLandedOnce(t, h, 0, s, 2)
		})
	}
}

// The same when the delay overshoots row 13 and the plan falls through: the fall-through
// is part of the last face's transaction, not something left to do after it.
func TestDelayReveal_FallThroughFailing_RollsBackTheLastFace(t *testing.T) {
	for _, c := range delayCases {
		t.Run(c.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			s := newDelayScene(t, h, c)
			code, body := h.post(s.prepIdx, revealSubmitPath(s.revealID), map[string]any{"face": 6})
			require.Equalf(t, http.StatusOK, code, "first face: %v", body)
			_, err := h.pool.Exec(context.Background(),
				"UPDATE games SET current_row = $1 WHERE id = $2", publicRecordRowCount, h.tg.Game.ID)
			require.NoError(t, err)
			logsBefore := len(allLogBodies(t, h))

			restore := failStatements(t, h, "plans", "UPDATE")
			code, body = postConcurrently(h, s.otherIdx, revealSubmitPath(s.revealID), map[string]any{"face": 6})
			require.Equalf(t, http.StatusInternalServerError, code, "falling through fails: %v", body)
			restore()

			assertRevealOpenAndPlanOff(t, h, s, logsBefore)
			assert.Equal(t, model.PlanPending, planOf(t, h, s.plan.ID).Status, "not cancelled")

			code, body = postConcurrently(h, s.otherIdx, revealSubmitPath(s.revealID), map[string]any{"face": 6})
			require.Equalf(t, http.StatusOK, code, "the seat can submit again: %v", body)
			plan := planOf(t, h, s.plan.ID)
			assert.Equal(t, model.PlanCancelled, plan.Status, "fell through, once")
			assert.Nil(t, plan.RowNumber)
			reveal, err := h.q.GetSimultaneousReveal(context.Background(), s.revealID)
			require.NoError(t, err)
			assert.True(t, reveal.IsComplete)
		})
	}
}

// assertRevealOpenAndPlanOff checks that a delay reveal is exactly as it was after the
// first face: one face in, not complete, the plan on no row, and nothing new logged.
func assertRevealOpenAndPlanOff(t *testing.T, h *planLifecycle, s delayScene, logsBefore int) {
	t.Helper()
	n, err := h.q.CountRevealEntriesSubmitted(context.Background(), s.revealID)
	require.NoError(t, err)
	assert.EqualValues(t, 1, n, "the failed face rolled back; the first stands")
	reveal, err := h.q.GetSimultaneousReveal(context.Background(), s.revealID)
	require.NoError(t, err)
	assert.False(t, reveal.IsComplete, "the reveal is still open")
	assert.Nil(t, reveal.ResultDelay)
	assert.Nil(t, planOf(t, h, s.plan.ID).RowNumber, "the plan is on no row")
	assert.Len(t, allLogBodies(t, h), logsBefore, "nothing announced")
}

// ── The deploy ────────────────────────────────────────────────────────────────

// A reveal half-submitted on the old code (one seat's face written, nothing else: the
// old route wrote the face and announced it, with no lock to leave behind) finishes
// normally on the new code: the other seat's face is the second in and closes it.
func TestDelayReveal_HalfSubmittedBeforeDeploy_FinishesNormally(t *testing.T) {
	for _, c := range delayCases {
		t.Run(c.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			s := newDelayScene(t, h, c)
			face := int16(4)
			require.NoError(t, h.q.SetRevealEntryFace(context.Background(), dbgen.SetRevealEntryFaceParams{
				RevealID: s.revealID, PlayerID: s.preparer, Face: &face,
			}))

			code, body := h.post(s.otherIdx, revealSubmitPath(s.revealID), map[string]any{"face": 2})
			require.Equalf(t, http.StatusOK, code, "the second face: %v", body)
			assert.Equal(t, true, body["is_complete"])
			assertLandedOnce(t, h, 0, s, 3) // ceil((4+2)/2)
		})
	}
}

// The client that sends the last face can drop the moment the face commits (a phone
// backgrounding cancels the request's context). The plan must still land: the placement,
// the focus pass and the announcements after the commit do not depend on that client being
// there, or the reveal would be complete with the plan on no row and nobody left to submit.
func TestDelayReveal_ClientGoneAfterCommit_PlanStillLands(t *testing.T) {
	for _, c := range delayCases {
		t.Run(c.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			s := newDelayScene(t, h, c)
			code, body := h.post(s.prepIdx, revealSubmitPath(s.revealID), map[string]any{"face": 2})
			require.Equalf(t, http.StatusOK, code, "first face: %v", body)

			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			afterDelayFaceCommitHook = cancel
			t.Cleanup(func() { afterDelayFaceCommitHook = nil })

			req := httptest.NewRequest(http.MethodPost, revealSubmitPath(s.revealID), strings.NewReader(`{"face": 2}`)).
				WithContext(ctx)
			req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[s.otherIdx]})
			req.Header.Set("Content-Type", "application/json")
			h.router.ServeHTTP(httptest.NewRecorder(), req)
			require.Error(t, ctx.Err(), "the client's context was cancelled after the commit")

			assertLandedOnce(t, h, 0, s, 2)
		})
	}
}
