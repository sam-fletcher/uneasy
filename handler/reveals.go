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
// Every submission is one transaction under the reveal's plan's row lock, so the
// "all submitted" count is taken after any face submitted together with it and only
// the last face in closes the reveal: the delay reveals here (submitDelayFace), the
// liaison's redelay reveal in plan_clandestinely_liaise_helpers.go (clSubmitRedelay).
// What a closed delay reveal does to its plan, and the focus pass, follow the commit.

// Routes (mounted in main.go):
//   POST /api/reveals/:revealId/submit   Submit a die face.
//   GET  /api/reveals/:revealId          Read reveal state (faces hidden until complete).

import (
	"context"
	"encoding/json"
	"fmt"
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

// Simultaneous reveal types, stored in simultaneous_reveals.reveal_type. When a delay
// vote completes, its type finds the plan that applies it (delayRevealPlan).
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
func SubmitReveal(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		reveal, player, ok := requireRevealAccess(w, r, s.Q)
		if !ok {
			return
		}
		var body struct {
			Face int16 `json:"face"`
			// Seat is for the liaison's redelay reveal alone (clSubmitRedelay).
			Seat *int64 `json:"seat"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		// A named seat may be the second copy of the face that completed the reveal.
		namedSeat := body.Seat != nil && reveal.RevealType == revealTypeLiaiseRedelay
		if reveal.IsComplete && !namedSeat {
			respondErr(w, http.StatusConflict, "reveal is already complete")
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

		// Every simultaneous reveal is created for a plan, in that plan's own preparation
		// or resolution, and is submitted under that plan's row lock (below). One with no
		// plan has nothing to lock and nothing to finish.
		if reveal.PlanID == nil {
			respondErr(w, http.StatusConflict, "reveal is not attached to a plan")
			return
		}
		deps := &PlanDeps{Store: s, Manager: manager}

		// The redelay reveal is keyed by liaison SEAT, not by the caller: seats are
		// held by whoever clSeatsFor says (a Make Demands perform_steps winner holds the
		// preparer's seat without being a registered participant, and the preparer they
		// replaced is registered but locked out), and the second face in finishes the
		// liaison, which must happen once. It has its own transaction under the plan's
		// row lock, shared with the plan's redelay-reveal route (clSubmitRedelay).
		if reveal.RevealType == revealTypeLiaiseRedelay {
			submitLiaiseRedelay(w, r, s, manager, reveal, player.ID, body.Face, body.Seat)
			return
		}

		res, err := submitDelayFace(ctx, deps, reveal.ID, *reveal.PlanID, player.ID, body.Face)
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		// The face is committed, placement included. Everything from here on owes the
		// table what the commit did, whether or not this client is still connected: a
		// phone that backgrounds just after the last face cancels the request's context,
		// and the focus pass would then fail its first read. So it runs on a context that
		// outlives the request (as plan_announce.go does for its flush), and on a request
		// carrying it.
		if afterDelayFaceCommitHook != nil {
			afterDelayFaceCommitHook()
		}
		r = r.WithContext(context.WithoutCancel(ctx))
		ctx = r.Context()
		if !res.finalized {
			// This submitter drops out of await_delay_reveal's pending-submitters acting
			// set.
			broadcastRowState(ctx, s.Q, manager, reveal.GameID)
			respond(w, http.StatusOK, map[string]any{
				"reveal_id":       reveal.ID,
				"submitted_count": res.submitted,
				"total_count":     res.total,
				"is_complete":     false,
			})
			return
		}

		// The second face in closed the reveal AND placed the plan (or let it fall
		// through) in its own transaction, so the table never has a completed reveal
		// with nowhere for the plan to go. Only the focus pass is left for after the
		// commit; it depends on the placement, and a failed one is retried by
		// /pass-focus (see passFocusAfterDelayReveal).
		if _, ok := delayRevealPlan(reveal.RevealType); ok {
			passFocusAfterDelayReveal(r, s, manager, *reveal.PlanID)
		}
		broadcastRowState(ctx, s.Q, manager, reveal.GameID)
		respond(w, http.StatusOK, map[string]any{
			"reveal_id":    reveal.ID,
			"result_delay": res.resultDelay,
			"entries":      res.entryResults,
			"is_complete":  true,
		})
	}
}

// afterDelayFaceCommitHook, when set (by a test only), runs between a delay face's commit and
// the work that follows it, so a test can cancel the request's context at exactly that moment.
var afterDelayFaceCommitHook func()

// delayFaceResult is what a committed delay-reveal face leaves for the response and
// the announcements.
type delayFaceResult struct {
	submitted int64
	total     int64
	// finalized is true when this face was the last one in, so the same transaction
	// closed the reveal; resultDelay and entryResults are then set.
	finalized    bool
	revealType   string
	resultDelay  int16
	entryResults []model.RevealEntryResult
	after        afterWrites
}

// submitDelayFace is one seat's face in a delay reveal (Clandestinely Liaise or Make
// War) as one transaction under the plan's row lock, the shape the liaison's redelay
// reveal has (clSubmitRedelay). The face write, both counts and SetRevealComplete are
// inside it, and the counts are taken under the lock, so of two faces submitted
// together the second always sees the first and is the one that closes the reveal:
// once, never neither and never both. A refusal rolls the whole request back.
//
// The last face in also places the plan (or lets it fall through) in the same
// transaction, through the delay result for the reveal's type, on the transaction's own
// queries and held Manager. A failed placement is an error that rolls the face back
// with it: the player sees the error and submits again, and the reveal never completes
// without a placed plan. Before, the placement ran after the commit, so a crash or a
// database error in that gap left a completed reveal, a plan with no row and nobody
// left to submit. The focus pass stays the caller's, after the commit.
func submitDelayFace(
	ctx context.Context, deps *PlanDeps, revealID, planID, callerID int64, face int16,
) (delayFaceResult, error) {
	var res delayFaceResult
	err := deps.InTx(ctx, func(tx *PlanDeps) error {
		var inErr error
		res, inErr = submitDelayFaceInTx(ctx, tx.Q, revealID, planID, callerID, face)
		if inErr != nil {
			return inErr
		}
		res.after.run(ctx, tx)
		if !res.finalized {
			return nil
		}
		// After the reveal's own announcements, so the events keep the order they had
		// when the placement ran after the commit.
		if d, ok := delayRevealPlan(res.revealType); ok {
			return d.ApplyDelayResult(ctx, tx, planID, res.resultDelay)
		}
		return nil
	})
	return res, err
}

func submitDelayFaceInTx(
	ctx context.Context, q *dbgen.Queries, revealID, planID, callerID int64, face int16,
) (delayFaceResult, error) {
	// The lock first: everything below decides from what is read after it, never from
	// the reveal the route loaded before the transaction began.
	if _, err := q.LockPlanForUpdate(ctx, planID); err != nil {
		return delayFaceResult{}, fmt.Errorf("lock plan: %w", err)
	}
	reveal, err := q.GetSimultaneousReveal(ctx, revealID)
	if err != nil {
		return delayFaceResult{}, fmt.Errorf("load reveal: %w", err)
	}
	if reveal.IsComplete {
		return delayFaceResult{}, httpErr(http.StatusConflict, "reveal is already complete")
	}

	// Verify this player is a registered participant who has not yet submitted.
	entry, err := q.GetRevealEntry(ctx, dbgen.GetRevealEntryParams{RevealID: revealID, PlayerID: callerID})
	if err != nil {
		return delayFaceResult{}, lookupErr(ctx, err, http.StatusForbidden, "you are not a participant in this reveal")
	}
	if entry.RevealedAt.Valid {
		return delayFaceResult{}, httpErr(http.StatusConflict, "you have already submitted your reveal")
	}
	if err = q.SetRevealEntryFace(ctx, dbgen.SetRevealEntryFaceParams{
		RevealID: revealID,
		PlayerID: callerID,
		Face:     &face,
	}); err != nil {
		return delayFaceResult{}, fmt.Errorf("could not record your reveal: %w", err)
	}

	var res delayFaceResult
	res.after.add(func(_ context.Context, deps *PlanDeps) {
		// The face stays hidden until the reveal completes.
		broadcastEvent(ctx, deps.Manager, reveal.GameID, model.EventRevealSubmitted, model.RevealSubmittedPayload{
			RevealID: revealID,
			PlayerID: callerID,
		})
	})
	if res.submitted, err = q.CountRevealEntriesSubmitted(ctx, revealID); err != nil {
		return delayFaceResult{}, fmt.Errorf("could not check reveal status: %w", err)
	}
	if res.total, err = q.CountRevealEntries(ctx, revealID); err != nil {
		return delayFaceResult{}, fmt.Errorf("could not count reveal entries: %w", err)
	}
	if res.submitted < res.total {
		return res, nil
	}

	// All submitted: the delay reveals use the ceil-average of the faces. (The liaison's
	// redelay reveal, where a 0 cancels, has its own finish: see clFinishRedelayInTx.)
	entries, err := q.ListRevealEntries(ctx, revealID)
	if err != nil {
		return delayFaceResult{}, fmt.Errorf("could not load reveal entries: %w", err)
	}
	res.resultDelay = revealCeilAverage(entries)
	if err = q.SetRevealComplete(ctx, dbgen.SetRevealCompleteParams{
		ID:          revealID,
		ResultDelay: &res.resultDelay,
	}); err != nil {
		return delayFaceResult{}, fmt.Errorf("could not complete reveal: %w", err)
	}
	res.finalized = true
	res.revealType = reveal.RevealType
	res.entryResults = make([]model.RevealEntryResult, 0, len(entries))
	for _, e := range entries {
		var f int16
		if e.Face != nil {
			f = *e.Face
		}
		res.entryResults = append(res.entryResults, model.RevealEntryResult{PlayerID: e.PlayerID, Face: f})
	}
	results, resultDelay := res.entryResults, res.resultDelay
	res.after.add(func(_ context.Context, deps *PlanDeps) {
		broadcastEvent(ctx, deps.Manager, reveal.GameID, model.EventRevealComplete, model.RevealCompletePayload{
			RevealID:    revealID,
			Entries:     results,
			ResultDelay: resultDelay,
		})
	})
	return res, nil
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
	seat *int64,
) {
	ctx := r.Context()
	deps := &PlanDeps{Store: s, Manager: manager}
	res, err := clSubmitRedelay(ctx, deps, *reveal.PlanID, callerID, face, seat, true)
	if err != nil {
		respondHTTPErr(w, r, err)
		return
	}
	if res.repeat {
		respond(w, http.StatusOK, map[string]any{"reveal_id": reveal.ID, "is_complete": res.complete})
		return
	}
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
//
// It runs inside the transaction that closed the reveal (submitDelayFace), on that
// transaction's tx: its queries, and a Manager that holds every event until the
// commit. An error is returned, never swallowed, so a failed placement rolls the
// last face back with it: the reveal is never complete without a placed plan.
func applyLiaiseDelayResult(
	ctx context.Context,
	tx *PlanDeps,
	planID int64,
	resultDelay int16,
) error {
	q := tx.Q
	plan, err := q.GetPlanByID(ctx, planID)
	if err != nil {
		return fmt.Errorf("load plan: %w", err)
	}
	game, err := q.GetGameByID(ctx, plan.GameID)
	if err != nil {
		return fmt.Errorf("load game: %w", err)
	}

	targetRow := game.CurrentRow + resultDelay

	if targetRow > publicRecordRowCount {
		collapses, oErr := delayRevealOverflow(ctx, q, tx.Manager, &game, &plan)
		if oErr != nil {
			return oErr
		}
		if !collapses {
			return planFellThrough(ctx, q, tx.Manager, plan)
		}
		targetRow = publicRecordRowCount
	}

	_, err = placePlanOnRow(ctx, tx, plan, targetRow)
	return err
}

// placePlanOnRow sets a delay plan's row and its order on that row, then announces
// it as prepared, and returns the plan as placed. Shared by the two delay results. Inside the delay face's
// transaction (tx), so the events wait for the commit.
func placePlanOnRow(ctx context.Context, tx *PlanDeps, plan dbgen.Plan, targetRow int16) (dbgen.Plan, error) {
	q := tx.Q
	// Compute row_order at placement time — without this the plan keeps its
	// creation-time placeholder of 0 and would land before any plans already
	// on the target row.
	rowOrder, err := q.CountPlansOnRow(ctx, dbgen.CountPlansOnRowParams{
		GameID:    plan.GameID,
		RowNumber: new(targetRow),
	})
	if err != nil {
		return dbgen.Plan{}, fmt.Errorf("count plans on row %d: %w", targetRow, err)
	}
	if err = setPlanRowAndOrder(ctx, q, dbgen.SetPlanRowAndOrderParams{
		ID:        plan.ID,
		RowNumber: new(targetRow),
		RowOrder:  int16(rowOrder),
	}); err != nil {
		return dbgen.Plan{}, fmt.Errorf("place plan on row %d: %w", targetRow, err)
	}

	// Refresh the plan to get the updated row_number for the boundary anchor, and
	// for consumers of EventPlanPrepared that need the real row.
	placed, err := q.GetPlanByID(ctx, plan.ID)
	if err != nil {
		return dbgen.Plan{}, fmt.Errorf("reload placed plan: %w", err)
	}
	broadcastEvent(ctx, tx.Manager, placed.GameID, model.EventPlanPrepared, model.PlanPayload{Plan: placed})
	EmitPlanPrepared(ctx, q, tx.Manager, placed)
	return placed, nil
}

// delayRevealPlan is the plan whose delay vote is stored as revealType
// (DelayRevealPlan).
func delayRevealPlan(revealType string) (DelayRevealPlan, bool) {
	for _, h := range AllHandlers() {
		if d, ok := h.(DelayRevealPlan); ok && d.DelayRevealType() == revealType {
			return d, true
		}
	}
	return nil, false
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
		respondLookup(r.Context(), w, err, http.StatusNotFound, "reveal not found")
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
