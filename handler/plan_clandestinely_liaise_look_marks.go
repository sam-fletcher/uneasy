package handler

import (
	"net/http"
	"slices"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// liaiseLookMarksResponse is GET /api/plans/:planId/liaise-look-marks.
type liaiseLookMarksResponse struct {
	// SeatID is the seat the pick is made for: always the preparer's, because that is
	// the seat whose Things We Share pick a Make Demands stand-in makes (and the seat
	// applyLookAtSecret grants to, via choice.PlayerID).
	SeatID int64 `json:"seat_id"`
	// ReadsAllAssetIDs are the assets that hold a secret and whose secrets that seat
	// already reads in full: one yes/no per asset, never a secret's text, an id or a count.
	ReadsAllAssetIDs []int64 `json:"reads_all_asset_ids"`
}

// GetLiaiseLookMarks handles GET /api/plans/:planId/liaise-look-marks.
//
// A Make Demands perform-steps winner who stands in for the preparer picks "Look at
// partner's secrets" for the preparer's seat, but the secrets are granted to that
// seat, not to the stand-in. The stand-in's client holds only its own readable set,
// so it cannot tell which assets the preparer already reads in full; it asks here and
// marks them in the picker. The picker still lists every asset that holds a secret
// and still lets the stand-in pick a marked one: wasting the look is the demander's
// choice to make (owner, 2026-12-08, RULINGS "Clandestinely Liaise").
//
// Hidden information: who reads which asset's secrets is already public (every grant
// and every new secret is broadcast with its asset and player ids), so one yes/no per
// asset reveals nothing new. The answer carries no text and no count. It is limited to
// whoever fills the preparer's seat, and only while Things We Share is open, so it is only
// ever asked for the seat the caller picks for, and only while the pick is theirs to make. The set covers every asset in the game, not only the partner's, so a take
// mid-step changes who is pickable without changing what this says.
func GetLiaiseLookMarks(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, s.Q)
		if !ok {
			return
		}
		if !requirePlanType(w, plan, model.PlanClandestinelyLiaise) {
			return
		}
		ctx := r.Context()
		if acts, err := actsForPreparer(ctx, s.Q, plan, player.ID); err != nil || !acts {
			respondLookup(ctx, w, err, http.StatusForbidden,
				"only whoever fills the preparer's seat can ask which secrets the preparer already reads")
			return
		}
		// Only while the pick is open: afterwards a former stand-in has no business reading the
		// preparer's read-state. The same two checks as share-choice (clShareChoiceInTx).
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}
		if ld := loadPlanResolutionData(plan).Liaise; ld == nil || ld.Phase != LiaiseThingsWeShare {
			respondErr(w, http.StatusConflict, "the look picker is only open during Things We Share")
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

// liaiseLookMarks marks each asset with a secret whose secrets seat already reads in
// full. Split out so the rule has no database in it.
func liaiseLookMarks(
	seat int64,
	totals []dbgen.CountSecretsByGameRow,
	readable []dbgen.ListVisibleSecretsByGameRow,
) liaiseLookMarksResponse {
	known := map[int64]int64{}
	for _, sec := range readable {
		known[sec.AssetID]++
	}
	ids := []int64{}
	for _, t := range totals {
		if t.SecretCount > 0 && known[t.AssetID] >= t.SecretCount {
			ids = append(ids, t.AssetID)
		}
	}
	slices.Sort(ids)
	return liaiseLookMarksResponse{SeatID: seat, ReadsAllAssetIDs: ids}
}
