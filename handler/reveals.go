package handler

// handler/reveals.go — Simultaneous Reveals endpoints (Phase 3c).
//
// Simultaneous reveals coordinate multi-player "all submit before any see"
// die reveal. Used by:
//   - Clandestinely Liaise delay (liaise_delay)
//   - Clandestinely Liaise re-delay (liaise_redelay)
//   - Make War delay (make_war_delay, Phase 3d)
//
// When a player submits, the server broadcasts reveal.submitted with no face.
// When ALL participants have submitted, the server marks the reveal complete,
// broadcasts reveal.complete with all faces, and triggers any downstream
// effects (e.g. updating the linked plan's row_number for liaise_delay).
//
// Routes (mounted in main.go):
//   POST /api/reveals/:revealId/submit   Submit a die face.
//   GET  /api/reveals/:revealId          Read reveal state (faces hidden until complete).

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// Simultaneous reveal types. Stored in simultaneous_reveals.reveal_type and
// switched on to dispatch the right downstream effect when a reveal completes.
const (
	revealTypeLiaiseDelay   = "liaise_delay"
	revealTypeLiaiseRedelay = "liaise_redelay"
	revealTypeMakeWarDelay  = "make_war_delay"
)

// ── GetReveal ─────────────────────────────────────────────────────────────────

// GetReveal handles GET /api/reveals/:revealId.
//
// Returns the reveal state. Faces are hidden (null) until is_complete = true.
func GetReveal(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		reveal, viewer, ok := requireRevealAccess(w, r, s.Q)
		if !ok {
			return
		}

		ctx := r.Context()
		entries, err := s.Q.ListRevealEntries(ctx, reveal.ID)
		if err != nil {
			respondInternalErr(w, r, "could not load reveal entries", err)
			return
		}

		// Build response: a flat object matching the frontend SimultaneousReveal
		// type. Faces stay hidden (null) until the reveal is complete, but
		// revealed_at is populated as soon as a participant submits — that's how
		// clients tell who is still pending without leaking the hidden faces.
		type entryView struct {
			PlayerID   int64   `json:"player_id"`
			Face       *int16  `json:"face"`        // null until the reveal completes
			RevealedAt *string `json:"revealed_at"` // submission time, or null if not yet in
		}
		// Whose face the viewer may see early ("their own"). Normally the entry under
		// their id — but the redelay reveal is keyed by liaison SEAT, so there it is
		// the seats they hold: a perform_steps winner sees the face they chose for the
		// preparer's seat, and the locked-out preparer does not (see clSeatsFor).
		redelay := reveal.RevealType == revealTypeLiaiseRedelay
		heldSeats := clRevealSeatsFor(ctx, s.Q, reveal, viewer.ID)
		isOwnEntry := func(playerID int64) bool {
			if redelay {
				return slices.Contains(heldSeats, playerID)
			}
			return playerID == viewer.ID
		}
		views := make([]entryView, 0, len(entries))
		for _, e := range entries {
			ev := entryView{PlayerID: e.PlayerID}
			if e.RevealedAt.Valid {
				ts := e.RevealedAt.Time.Format(time.RFC3339)
				ev.RevealedAt = &ts
			}
			// Faces are hidden until the reveal completes — except a viewer may
			// always see their OWN face (they chose it; it leaks nothing), so the
			// UI can keep their pick highlighted across reloads.
			if e.Face != nil && (reveal.IsComplete || isOwnEntry(e.PlayerID)) {
				ev.Face = e.Face
			}
			views = append(views, ev)
		}

		respond(w, http.StatusOK, map[string]any{
			"id":           reveal.ID,
			"game_id":      reveal.GameID,
			"plan_id":      reveal.PlanID,
			"reveal_type":  reveal.RevealType,
			"is_complete":  reveal.IsComplete,
			"result_delay": reveal.ResultDelay,
			"entries":      views,
		})
	}
}

// ── SubmitReveal ──────────────────────────────────────────────────────────────

// SubmitReveal handles POST /api/reveals/:revealId/submit.
//
// A participant submits their die face. For liaise_delay and make_war_delay,
// face must be 1–6. For liaise_redelay, face may be 0 (cancel).
//
// When all participants have submitted, the reveal is marked complete, all
// faces are broadcast, and any linked plan effects are applied.
//
// Request body: {"face": N}
//

func SubmitReveal(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		reveal, player, ok := requireRevealAccess(w, r, s.Q)
		if !ok {
			return
		}
		if reveal.IsComplete {
			respondErr(w, http.StatusConflict, "reveal is already complete")
			return
		}

		var body struct {
			Face int16 `json:"face"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}

		// Validate face range by reveal type.
		minFace := int16(1)
		if reveal.RevealType == revealTypeLiaiseRedelay {
			minFace = 0 // 0 means "cancel future meeting"
		}
		if body.Face < minFace || body.Face > 6 {
			respondErr(w, http.StatusBadRequest,
				"face must be between "+strconv.Itoa(int(minFace))+" and 6")
			return
		}

		ctx := r.Context()

		// The redelay reveal is keyed by liaison SEAT, not by the caller: seats are
		// held by whoever clSeatsFor says (a Make Demands perform_steps winner holds the
		// preparer's seat without being a registered participant, and the preparer they
		// replaced is registered but locked out), and the second face in finishes the
		// liaison, which must happen once. It has its own transaction under the plan's
		// row lock, shared with the plan's redelay-reveal route (clSubmitRedelay).
		if reveal.RevealType == revealTypeLiaiseRedelay && reveal.PlanID != nil {
			submitLiaiseRedelay(w, r, s, manager, reveal, player.ID, body.Face)
			return
		}
		entryPlayerID := player.ID

		// Verify this player is a registered participant.
		entry, err := s.Q.GetRevealEntry(ctx, dbgen.GetRevealEntryParams{
			RevealID: reveal.ID,
			PlayerID: entryPlayerID,
		})
		if err != nil {
			respondErr(w, http.StatusForbidden, "you are not a participant in this reveal")
			return
		}
		if entry.RevealedAt.Valid {
			respondErr(w, http.StatusConflict, "you have already submitted your reveal")
			return
		}

		// Record the face.
		face := body.Face
		err = s.Q.SetRevealEntryFace(ctx, dbgen.SetRevealEntryFaceParams{
			RevealID: reveal.ID,
			PlayerID: entryPlayerID,
			Face:     &face,
		})
		if err != nil {
			respondInternalErr(w, r, "could not record your reveal", err)
			return
		}

		// Broadcast that this player submitted (face still hidden).
		broadcastEvent(manager, reveal.GameID, model.EventRevealSubmitted, model.RevealSubmittedPayload{
			RevealID: reveal.ID,
			PlayerID: entryPlayerID,
		})

		// Check if all participants have now submitted.
		submitted, err := s.Q.CountRevealEntriesSubmitted(ctx, reveal.ID)
		if err != nil {
			respondInternalErr(w, r, "could not check reveal status", err)
			return
		}
		total, err := s.Q.CountRevealEntries(ctx, reveal.ID)
		if err != nil {
			respondInternalErr(w, r, "could not count reveal entries", err)
			return
		}

		if submitted < total {
			// Not everyone has submitted yet. This submitter drops out of
			// await_delay_reveal's pending-submitters acting set (a no-op
			// broadcast for reveal types that don't gate row state, e.g.
			// liaise_redelay — harmless).
			broadcastRowState(ctx, s.Q, manager, reveal.GameID)
			respond(w, http.StatusOK, map[string]any{
				"reveal_id":       reveal.ID,
				"submitted_count": submitted,
				"total_count":     total,
				"is_complete":     false,
			})
			return
		}

		// All submitted — complete the reveal and fire its downstream effects.
		resultDelay, entryResults, ok := finalizeReveal(ctx, w, r, s, manager, reveal)
		if !ok {
			return
		}
		respond(w, http.StatusOK, map[string]any{
			"reveal_id":    reveal.ID,
			"result_delay": resultDelay,
			"entries":      entryResults,
			"is_complete":  true,
		})
	}
}

// submitLiaiseRedelay takes a face for the liaison's "When will I see you again?"
// reveal through the plan's locked transaction, then announces what it committed and
// answers in the generic route's shapes.
func submitLiaiseRedelay(
	w http.ResponseWriter,
	r *http.Request,
	s *db.Store,
	manager *hub.Manager,
	reveal *dbgen.SimultaneousReveal,
	callerID int64,
	face int16,
) {
	ctx := r.Context()
	deps := &PlanDeps{Store: s, Manager: manager}
	res, err := clSubmitRedelay(ctx, deps, *reveal.PlanID, callerID, face, true)
	if err != nil {
		respondHTTPErr(w, r, err)
		return
	}
	res.after.run(ctx, deps)
	// A submission drops the submitter from the acting set, and the final one
	// finalizes the liaison; both change row state.
	broadcastRowState(ctx, s.Q, manager, reveal.GameID)
	if !res.finalized {
		respond(w, http.StatusOK, map[string]any{
			"reveal_id":       reveal.ID,
			"submitted_count": res.submitted,
			"total_count":     res.total,
			"is_complete":     false,
		})
		return
	}
	respond(w, http.StatusOK, map[string]any{
		"reveal_id":    reveal.ID,
		"result_delay": res.resultDelay,
		"entries":      res.entryResults,
		"is_complete":  true,
	})
}

// finalizeReveal runs the "all participants submitted" branch of a simultaneous
// reveal: it computes the result delay (honouring a liaise_redelay cancel),
// marks the reveal complete, broadcasts the faces, dispatches the reveal type's
// downstream effect, and recomputes row state. Returns the result delay and the
// per-player faces for the HTTP response, or ok=false after writing an error.
func finalizeReveal(
	ctx context.Context,
	w http.ResponseWriter,
	r *http.Request,
	s *db.Store,
	manager *hub.Manager,
	reveal *dbgen.SimultaneousReveal,
) (resultDelay int16, entryResults []model.RevealEntryResult, ok bool) {
	entries, err := s.Q.ListRevealEntries(ctx, reveal.ID)
	if err != nil {
		respondInternalErr(w, r, "could not load reveal entries", err)
		return 0, nil, false
	}

	// The delay reveals use the ceil-average of the submitted faces. (The liaison's
	// redelay reveal, where a 0 cancels, never comes through here: see
	// submitLiaiseRedelay.)
	resultDelay = revealCeilAverage(entries)
	if err := s.Q.SetRevealComplete(ctx, dbgen.SetRevealCompleteParams{
		ID:          reveal.ID,
		ResultDelay: &resultDelay,
	}); err != nil {
		respondInternalErr(w, r, "could not complete reveal", err)
		return 0, nil, false
	}

	// Build payload with all faces.
	entryResults = make([]model.RevealEntryResult, 0, len(entries))
	for _, e := range entries {
		var f int16
		if e.Face != nil {
			f = *e.Face
		}
		entryResults = append(entryResults, model.RevealEntryResult{
			PlayerID: e.PlayerID,
			Face:     f,
		})
	}
	broadcastEvent(manager, reveal.GameID, model.EventRevealComplete, model.RevealCompletePayload{
		RevealID:    reveal.ID,
		Entries:     entryResults,
		ResultDelay: resultDelay,
	})

	// Dispatch the reveal type's downstream effect. Each either sets a plan's
	// row_number (clearing a delay-reveal gate), lets the plan fall through, or
	// finalizes a liaison — so row state always changes afterwards.
	if reveal.PlanID != nil {
		switch reveal.RevealType {
		case revealTypeLiaiseDelay:
			applyLiaiseDelayResult(ctx, s.Q, manager, *reveal.PlanID, resultDelay)
			passFocusAfterDelayReveal(r, s, manager, *reveal.PlanID)
		case revealTypeMakeWarDelay:
			applyMakeWarDelayResult(ctx, s.Q, manager, *reveal.PlanID, resultDelay)
			passFocusAfterDelayReveal(r, s, manager, *reveal.PlanID)
		}
	}
	broadcastRowState(ctx, s.Q, manager, reveal.GameID)

	return resultDelay, entryResults, true
}

// passFocusAfterDelayReveal completes the focus pass that PreparePlan deferred
// when this plan was declared.
//
// A Make War / Clandestinely Liaise declaration is not a finished preparation:
// it holds no row until every participant has submitted a die, and the result
// may land it past row 13, where it falls through and never happened. So
// PreparePlan holds the focus marker and the pass is made HERE, once the outcome
// is known:
//
//   - the plan landed on a row → the preparation is real, the preparer's step-5
//     action is spent, and the turn moves on exactly as any other prepare would
//     have (including the row-advance evaluation autoPassFocus performs);
//   - the plan fell through → nothing was prepared, so nothing is spent. The
//     preparer keeps focus, lands back in post_scene_action, and may prepare a
//     different plan or refresh assets. Their turn was never really taken.
//
// Best-effort, like every other autoPassFocus call site: the reveal itself has
// already committed, and /pass-focus remains the manual recovery.
func passFocusAfterDelayReveal(
	r *http.Request,
	s *db.Store,
	manager *hub.Manager,
	planID int64,
) {
	ctx := r.Context()
	plan, err := s.Q.GetPlanByID(ctx, planID)
	if err != nil {
		return
	}
	if plan.Status == model.PlanCancelled || plan.RowNumber == nil {
		return // fell through — the turn stays with the preparer
	}
	game, err := s.Q.GetGameByID(ctx, plan.GameID)
	if err != nil {
		return
	}
	// Only pass the marker if it is still the preparer's: anything else means
	// the deferral didn't happen (a plan declared before this behaviour, a dev
	// fixture), and passing would take a turn from whoever holds it now.
	if game.FocusPlayerID == nil || *game.FocusPlayerID != plan.PreparerID {
		return
	}
	if err := autoPassFocus(r, s, manager, &game); err != nil {
		loggerFromContext(ctx).ErrorContext(ctx, "auto pass-focus after delay reveal",
			"plan_id", planID, "err", err)
	}
}

// ── applyLiaiseDelayResult ────────────────────────────────────────────────────

// applyLiaiseDelayResult updates the linked CL plan's row_number after the
// delay reveal completes. If the computed row exceeds row 13, an Explosive
// Finale with the preparer's bonus slot still free collapses it onto row 13
// (spending that slot); otherwise the plan falls through — status 'cancelled',
// which means it never came together, not that anyone cancelled it.
func applyLiaiseDelayResult(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	planID int64,
	resultDelay int16,
) {
	plan, err := q.GetPlanByID(ctx, planID)
	if err != nil {
		return
	}
	game, err := q.GetGameByID(ctx, plan.GameID)
	if err != nil {
		return
	}

	targetRow := game.CurrentRow + resultDelay

	if targetRow > publicRecordRowCount {
		if !delayRevealOverflow(ctx, q, manager, &game, &plan) {
			planFellThrough(ctx, q, manager, plan)
			return
		}
		targetRow = publicRecordRowCount
	}

	// Compute row_order at placement time — without this the plan keeps its
	// creation-time placeholder of 0 and would land before any plans already
	// on the target row.
	rowOrder, _ := q.CountPlansOnRow(ctx, dbgen.CountPlansOnRowParams{
		GameID:    plan.GameID,
		RowNumber: new(targetRow),
	})
	_ = setPlanRowAndOrder(ctx, q, dbgen.SetPlanRowAndOrderParams{
		ID:        planID,
		RowNumber: new(targetRow),
		RowOrder:  int16(rowOrder),
	})

	// Refresh plan to get the updated row_number for the boundary anchor.
	if refreshed, err := q.GetPlanByID(ctx, planID); err == nil {
		plan = refreshed
	}
	broadcastEvent(manager, plan.GameID, model.EventPlanPrepared, model.PlanPayload{Plan: plan})
	EmitPlanPrepared(ctx, q, manager, plan)
}

// ── requireRevealAccess ───────────────────────────────────────────────────────

// requireRevealAccess parses the revealId URL param, loads the reveal, and
// verifies the caller belongs to the same game.
func requireRevealAccess(
	w http.ResponseWriter,
	r *http.Request,
	q *dbgen.Queries,
) (*dbgen.SimultaneousReveal, *dbgen.Player, bool) {
	revealID, err := strconv.ParseInt(chi.URLParam(r, "revealId"), 10, 64)
	if err != nil {
		respondErr(w, http.StatusBadRequest, "invalid reveal id")
		return nil, nil, false
	}
	reveal, err := q.GetSimultaneousReveal(r.Context(), revealID)
	if err != nil {
		respondErr(w, http.StatusNotFound, "reveal not found")
		return nil, nil, false
	}
	player, ok := requirePlayerInGame(w, r, q, reveal.GameID)
	if !ok {
		return nil, nil, false
	}
	return &reveal, player, true
}

// ── revealCeilAverage ─────────────────────────────────────────────────────────

// revealCeilAverage returns ceil(average of submitted faces).
// Entries with nil face (not yet submitted) are excluded.
func revealCeilAverage(entries []dbgen.SimultaneousRevealEntry) int16 {
	faces := make([]int16, 0, len(entries))
	for _, e := range entries {
		if e.Face != nil {
			faces = append(faces, *e.Face)
		}
	}
	return gamepkg.CeilAverage(faces)
}
