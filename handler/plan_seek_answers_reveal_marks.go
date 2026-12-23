package handler

import (
	"net/http"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// GetSeekRevealMarks handles GET /api/plans/:planId/seek-reveal-marks.
//
// A Make Demands perform-steps winner who stands in for the preparer picks which
// asset's secrets Seek Answers reveals, but the secrets are granted to the preparer's
// seat, not to the stand-in (breakerFor). The stand-in's client holds only its own
// readable set, so it cannot tell which assets the preparer already reads in full; it
// asks here and marks them in the picker. The picker still lists every asset that holds
// a secret and still lets the stand-in pick a marked one: wasting the reveal is the
// demander's move to make (owner, 2026-12-19, design principle 9 "Who a step may be
// aimed at"; the same shape as GetLiaiseLookMarks, "mark, don't filter", 2026-12-08).
//
// Hidden information: who reads which asset's secrets is already public (every grant
// and every new secret is broadcast with its asset and player ids), so one yes/no per
// asset reveals nothing new. The answer carries no text and no count (the response is
// the Liaise one, liaiseLookMarksResponse). It is limited to whoever fills the
// preparer's seat, and only while a reveal pick is still owed.
func GetSeekRevealMarks(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, s.Q)
		if !ok {
			return
		}
		if !requirePlanType(w, plan, model.PlanSeekAnswers) {
			return
		}
		ctx := r.Context()
		if acts, err := actsForPreparer(ctx, s.Q, plan, player.ID); err != nil || !acts {
			respondLookup(ctx, w, err, http.StatusForbidden,
				"only whoever fills the preparer's seat can ask which secrets the preparer already reads")
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}
		// The same gate as the reveal route (reveal-secret already completed -> 409), so
		// a former stand-in has no business reading the preparer's read-state afterwards.
		rd := loadPlanResolutionData(plan)
		done := 0
		if rd.SeekAnswers != nil {
			done = int(rd.SeekAnswers.RevealSecretDone)
		}
		if done >= pickedChoiceCount(&rd, saStepRevealSecret) {
			respondErr(w, http.StatusConflict, "no reveal pick is open")
			return
		}
		seat := plan.PreparerID
		totals, err := s.Q.CountSecretsByGame(ctx, plan.GameID)
		if err != nil {
			respondInternalErr(w, r, "could not count secrets", err)
			return
		}
		readable, err := s.Q.ListVisibleSecretsByGame(ctx, dbgen.ListVisibleSecretsByGameParams{
			GameID:   plan.GameID,
			PlayerID: seat,
		})
		if err != nil {
			respondInternalErr(w, r, "could not load secrets", err)
			return
		}
		respond(w, http.StatusOK, liaiseLookMarks(seat, totals, readable))
	}
}
