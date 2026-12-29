package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

// ── Redelay Reveal ────────────────────────────────────────────────────────────

// clRedelayRevealHandler handles POST /api/plans/:planId/redelay-reveal.
//
// Phase 4 — When Will I See You Again?: both players submit a die face (1–6)
// or 0 to cancel the future meeting. The table's own panel submits through
// POST /api/reveals/:revealId/submit instead, which runs the same transaction
// (clSubmitRedelay); this route is the plan-addressed twin.
//
// Request body: {"face": N, "seat": P}  (0 = cancel, 1–6 = schedule new meeting; seat: see clSubmitRedelay)
func clRedelayRevealHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanClandestinelyLiaise {
			respondErr(w, http.StatusBadRequest, "redelay-reveal is only for Clandestinely Liaise")
			return
		}
		var body struct {
			Face int16  `json:"face"`
			Seat *int64 `json:"seat"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Face < 0 || body.Face > 6 {
			respondErr(w, http.StatusBadRequest, "face must be 0–6 (0 = cancel)")
			return
		}

		ctx := r.Context()
		res, err := clSubmitRedelay(ctx, deps, plan.ID, player.ID, body.Face, body.Seat, false)
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		// A submission narrows the acting set (the submitter no longer owes a
		// face), and the final submission finalizes the liaise — both change
		// ComputeRowState's result. RevealSubmitted/Complete drive a plan
		// refetch on clients, not a row-state recompute, so broadcast it here.
		if !res.repeat {
			broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		}

		respond(w, http.StatusOK, map[string]any{
			"plan_id":   plan.ID,
			"player_id": res.seat,
			"face":      body.Face,
		})
	}
}

// clRedelayResult is what a committed redelay submission leaves for the response and
// the announcements.
type clRedelayResult struct {
	seat      int64
	submitted int64
	total     int64
	// finalized is true when this submission was the second face in, so the same
	// transaction completed the reveal and finished the liaison.
	finalized bool
	// repeat: the seat the page named already holds this face, so nothing was written, and
	// complete says whether the reveal is over.
	repeat, complete bool
	resultDelay      int16
	entryResults     []model.RevealEntryResult
	after            afterWrites
}

// clSubmitRedelay is one seat's face in "When will I see you again?", from either
// route that takes it, as one transaction under the plan's row lock. The "both are in"
// count is taken under the lock, so of two faces submitted together the second always
// sees the first and is the one that finalizes: the reveal completes, the follow-up
// meeting is scheduled (or not), the liaison is marked done and the plan resolved,
// once, in the same commit. Their announcements are in res.after, to run after it.
//
// resubmitRefused is the generic reveal route's rule (a seat that has submitted
// cannot submit again); the plan route lets a seat change its face until both are in.
// A refusal comes back as an *httpError, which rolls everything back.
//
// seat is the one the page filled, sent by a player who holds both (nil otherwise, and from
// an older tab): without it, the second copy of a face whose answer was lost would fill the
// other seat.
func clSubmitRedelay(
	ctx context.Context, deps *PlanDeps, planID, callerID int64, face int16, seat *int64, resubmitRefused bool,
) (clRedelayResult, error) {
	var res clRedelayResult
	err := deps.InTx(ctx, func(tx *PlanDeps) error {
		var inErr error
		res, inErr = clSubmitRedelayInTx(ctx, tx.Q, planID, callerID, face, seat, resubmitRefused)
		if inErr != nil {
			return inErr
		}
		res.after.run(ctx, tx)
		return nil
	})
	return res, err
}

// clRedelayLanded says whether seat, one of the caller's, already holds this face: asked
// before the plan's status, so the face that ended the liaison is answered too.
func clRedelayLanded(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, ld *LiaiseResolutionData,
	callerID, seat int64, face int16,
) (landed, complete bool, err error) {
	seats, err := clSeatsOrErr(ctx, q, plan, ld, callerID, "redelay-reveal")
	if err != nil {
		return false, false, err
	}
	if !slices.Contains(seats, seat) {
		return false, false, httpErr(http.StatusForbidden,
			"only the partner, and whoever holds the preparer's slot, may submit redelay-reveal")
	}
	if ld.RedelayRevealID == nil {
		return false, false, nil
	}
	entry, err := q.GetRevealEntry(ctx, dbgen.GetRevealEntryParams{RevealID: *ld.RedelayRevealID, PlayerID: seat})
	if err != nil {
		return false, false, lookupErr(ctx, err, http.StatusForbidden, "you are not a participant in this reveal")
	}
	if !entry.RevealedAt.Valid || entry.Face == nil || *entry.Face != face {
		return false, false, nil
	}
	reveal, err := q.GetSimultaneousReveal(ctx, *ld.RedelayRevealID)
	if err != nil {
		return false, false, fmt.Errorf("load redelay reveal: %w", err)
	}
	return true, reveal.IsComplete, nil
}

func clSubmitRedelayInTx(
	ctx context.Context, q *dbgen.Queries, planID, callerID int64, face int16, shown *int64, resubmitRefused bool,
) (clRedelayResult, error) {
	plan, err := q.LockPlanForUpdate(ctx, planID)
	if err != nil {
		return clRedelayResult{}, fmt.Errorf("lock plan: %w", err)
	}
	resData := loadResolutionData(plan.ResolutionData)
	ld := resData.EnsureLiaise()
	if shown != nil {
		landed, complete, lErr := clRedelayLanded(ctx, q, &plan, ld, callerID, *shown, face)
		if lErr != nil {
			return clRedelayResult{}, lErr
		}
		if landed {
			return clRedelayResult{seat: *shown, repeat: true, complete: complete}, nil
		}
	}
	if plan.Status != model.PlanResolving {
		return clRedelayResult{}, httpErr(http.StatusConflict, "plan is not in resolving status")
	}

	if ld.Phase != LiaiseWhenWillISeeYouAgain {
		return clRedelayResult{}, httpErr(http.StatusConflict,
			fmt.Sprintf("redelay-reveal requires phase %q", LiaiseWhenWillISeeYouAgain))
	}
	seats, err := clSeatsOrErr(ctx, q, &plan, ld, callerID, "redelay-reveal")
	if err != nil {
		return clRedelayResult{}, err
	}
	if ld.RedelayRevealID == nil {
		return clRedelayResult{}, httpErr(http.StatusConflict, "redelay reveal not initialised")
	}
	revealID := *ld.RedelayRevealID
	reveal, err := q.GetSimultaneousReveal(ctx, revealID)
	if err != nil {
		return clRedelayResult{}, fmt.Errorf("load redelay reveal: %w", err)
	}
	if reveal.IsComplete {
		return clRedelayResult{}, httpErr(http.StatusConflict, "reveal is already complete")
	}

	// The reveal's entries are keyed by seat (the preparer's and the partner's
	// own ids), so a stand-in submits under the seat they hold, not their own id.
	var seat int64
	if shown != nil {
		seat = *shown
	} else {
		seat = clOpenSeat(seats, liaiseRedelaySubmitters(ctx, q, ld))
	}
	if resubmitRefused {
		entry, eErr := q.GetRevealEntry(ctx, dbgen.GetRevealEntryParams{RevealID: revealID, PlayerID: seat})
		if eErr != nil {
			return clRedelayResult{}, lookupErr(
				ctx,
				eErr,
				http.StatusForbidden,
				"you are not a participant in this reveal",
			)
		}
		if entry.RevealedAt.Valid {
			return clRedelayResult{}, httpErr(http.StatusConflict, "you have already submitted your reveal")
		}
	}

	if err = q.SetRevealEntryFace(ctx, dbgen.SetRevealEntryFaceParams{
		RevealID: revealID,
		PlayerID: seat,
		Face:     &face,
	}); err != nil {
		return clRedelayResult{}, fmt.Errorf("could not record redelay reveal: %w", err)
	}
	res := clRedelayResult{seat: seat}
	res.after.add(func(_ context.Context, deps *PlanDeps) {
		broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventRevealSubmitted, model.RevealSubmittedPayload{
			RevealID: revealID,
			PlayerID: seat,
		})
	})

	if res.submitted, err = q.CountRevealEntriesSubmitted(ctx, revealID); err != nil {
		return clRedelayResult{}, fmt.Errorf("could not check reveal status: %w", err)
	}
	if res.total, err = q.CountRevealEntries(ctx, revealID); err != nil {
		return clRedelayResult{}, fmt.Errorf("could not count reveal entries: %w", err)
	}
	if res.submitted < res.total {
		return res, nil
	}
	if err = clFinishRedelayInTx(ctx, q, &plan, &resData, revealID, &res); err != nil {
		return clRedelayResult{}, err
	}
	return res, nil
}

// clFinishRedelayInTx is the "both submitted" branch of the redelay reveal, in the
// caller's transaction: it computes the result delay (or detects a cancellation),
// marks the reveal complete, schedules the follow-up Clandestinely Liaise meeting
// unless the pair cancelled with a 0 (the delay is non-positive, or there is no
// room left on the record), marks the liaise done and resolves the plan.
//
// The liaison auto-resolves here — there is no make/mar roll and no preparer
// decision left to make, so it never goes through the manual CompletePlan
// endpoint (which requires a roll outcome or stored result CL never has). This
// mirrors Exchange Courtiers' fair-trade path, which likewise resolves directly
// with a "make" outcome. The phase-change broadcast still fires because clients
// refetch the plan on liaise.phase_changed (reveal.complete only refreshes the
// reveal widget); the row-state recompute is left to the callers.
//
// It writes rows only; every event, log line and the plan-resolved announcement are
// queued on res.after, which the transaction runs last. The follow-up meeting is now
// part of the commit: if it cannot be created the whole submission fails (and the seat
// may submit again) rather than the pair being told they "arranged to meet again" about
// a meeting that was never made.
func clFinishRedelayInTx(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	resData *ResolutionData,
	revealID int64,
	res *clRedelayResult,
) error {
	ld := resData.EnsureLiaise()
	entries, err := q.ListRevealEntries(ctx, revealID)
	if err != nil {
		return fmt.Errorf("could not load reveal entries: %w", err)
	}

	cancelled := false
	var resultDelay int16
	for _, e := range entries {
		if e.Face == nil || *e.Face == 0 {
			cancelled = true
			break
		}
	}
	if !cancelled {
		resultDelay = revealCeilAverage(entries)
	}
	if err = q.SetRevealComplete(ctx, dbgen.SetRevealCompleteParams{
		ID:          revealID,
		ResultDelay: &resultDelay,
	}); err != nil {
		return fmt.Errorf("could not complete redelay reveal: %w", err)
	}

	res.finalized = true
	res.resultDelay = resultDelay
	res.entryResults = make([]model.RevealEntryResult, 0, len(entries))
	for _, e := range entries {
		var f int16
		if e.Face != nil {
			f = *e.Face
		}
		res.entryResults = append(res.entryResults, model.RevealEntryResult{PlayerID: e.PlayerID, Face: f})
	}
	gameID := plan.GameID
	results := res.entryResults
	res.after.add(func(_ context.Context, deps *PlanDeps) {
		broadcastEvent(ctx, deps.Manager, gameID, model.EventRevealComplete, model.RevealCompletePayload{
			RevealID:    revealID,
			Entries:     results,
			ResultDelay: resultDelay,
		})
	})

	line, err := clScheduleFollowUp(ctx, q, plan, ld, resultDelay, cancelled, res)
	if err != nil {
		return err
	}
	planCopy := *plan
	res.after.add(func(ctx context.Context, deps *PlanDeps) {
		clLog(ctx, deps, &planCopy, model.SeverityDefault, line)
	})

	ld.Phase = LiaiseDone
	if err = saveResolutionData(ctx, q, plan.ID, *resData); err != nil {
		return fmt.Errorf("could not save liaise phase: %w", err)
	}
	res.after.add(func(_ context.Context, deps *PlanDeps) {
		broadcastEvent(ctx, deps.Manager, gameID, model.EventLiaisePhaseChanged,
			model.LiaisePhaseChangedPayload{PlanID: planCopy.ID, Phase: string(LiaiseDone)})
	})

	// Resolve the plan outright (status → resolved) in the same commit. A liaison
	// always "makes": it carries no roll and no failure path. The announcement waits
	// for the commit and reads the plan as stored.
	result := makeOutcome
	if err = setPlanResult(ctx, q, dbgen.SetPlanResultParams{ID: plan.ID, Result: &result}); err != nil {
		return fmt.Errorf("could not resolve the liaison: %w", err)
	}
	res.after.add(func(ctx context.Context, deps *PlanDeps) {
		refreshed, gErr := deps.Q.GetPlanByID(ctx, planCopy.ID)
		if gErr != nil {
			loggerFromContext(ctx).WarnContext(ctx,
				"resolved plan could not be reloaded; announcing the stale copy",
				"plan_id", planCopy.ID, "err", gErr)
			refreshed = planCopy
		}
		announcePlanResolved(ctx, deps.Q, deps.Manager, refreshed, result)
	})
	return nil
}

// clScheduleFollowUp is the redelay's "will they meet again?" step, in the caller's
// transaction: it schedules the follow-up Clandestinely Liaise plan unless the pair
// cancelled with a 0, the delay is non-positive, or there is no room left on the record,
// queues the new plan's announcement on res.after, and returns the line the log should
// carry.
func clScheduleFollowUp(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	ld *LiaiseResolutionData,
	resultDelay int16,
	cancelled bool,
	res *clRedelayResult,
) (string, error) {
	scheduled := false
	// overflowed separates "the pair chose not to" (a face of 0) from "they
	// chose a delay the record has no room for": both leave no meeting planned,
	// but only the second needs a cause, or it reads as a deliberate parting.
	overflowed := false
	if !cancelled && resultDelay > 0 && ld.PartnerID != nil {
		if g, gerr := q.GetGameByID(ctx, plan.GameID); gerr == nil {
			newRow := g.CurrentRow + resultDelay
			if newRow <= publicRecordRowCount {
				newPlan, sErr := clScheduleNewMeeting(ctx, q, plan, newRow, g.CurrentRow, *ld.PartnerID)
				if sErr != nil {
					return "", sErr
				}
				scheduled = true
				gameID := plan.GameID
				res.after.add(func(ctx context.Context, deps *PlanDeps) {
					broadcastEvent(ctx, deps.Manager, gameID, model.EventPlanPrepared, model.PlanPayload{Plan: newPlan})
					EmitPlanPrepared(ctx, deps.Q, deps.Manager, newPlan)
				})
			} else {
				overflowed = true
			}
		}
	}
	switch {
	case scheduled:
		return "The pair arranged to meet again.", nil
	case overflowed:
		// The cause is worded as the fell-through plan post words its own
		// ("the chosen delay landed past row 13").
		return "The pair parted ways with no future meeting planned: the chosen delay landed past row 13.", nil
	default:
		return "The pair parted ways with no future meeting planned.", nil
	}
}

// clEnsureRedelayReveal creates the "When will I see you again?" redelay
// simultaneous reveal and registers both participants, if it does not already
// exist. Mutates ld.RedelayRevealID; the caller is responsible for persisting
// resolution_data. No-op when the reveal already exists or the partner is unset.
// q may be a transaction's.
func clEnsureRedelayReveal(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, ld *LiaiseResolutionData,
) error {
	if ld.RedelayRevealID != nil || ld.PartnerID == nil {
		return nil
	}
	redelayReveal, err := q.CreateSimultaneousReveal(ctx, dbgen.CreateSimultaneousRevealParams{
		GameID:     plan.GameID,
		PlanID:     &plan.ID,
		RevealType: revealTypeLiaiseRedelay,
	})
	if err != nil {
		return fmt.Errorf("create redelay reveal: %w", err)
	}
	if err := q.CreateRevealEntry(ctx, dbgen.CreateRevealEntryParams{
		RevealID: redelayReveal.ID,
		PlayerID: plan.PreparerID,
	}); err != nil {
		return fmt.Errorf("register preparer in redelay reveal: %w", err)
	}
	if err := q.CreateRevealEntry(ctx, dbgen.CreateRevealEntryParams{
		RevealID: redelayReveal.ID,
		PlayerID: *ld.PartnerID,
	}); err != nil {
		return fmt.Errorf("register partner in redelay reveal: %w", err)
	}
	ld.RedelayRevealID = &redelayReveal.ID
	return nil
}

// ── Seats ─────────────────────────────────────────────────────────────────────
//
// A liaison has exactly two SEATS — the partner's and the preparer's — and every
// submission step (keep-secret, a Things We Share pick, a redelay face) fills
// one. A seat is named by the player it belongs to, and that is what the record
// keys on (kept_secrets, share_submitter_ids, liaise_choices, the reveal's
// entries), never by whoever happened to be typing.
//
// The distinction matters because Make Demands can hand someone else the
// preparer's controls: a resolved, made demand's perform_steps winner stands in
// for the preparer (actsForPreparer) and the preparer is locked out. A guard that
// asks only "is this caller the preparer or the partner?" refuses the winner AND
// — since the preparer is locked out — everyone else, so the step is performed by
// nobody and the row cannot finish. Asking "which seats may this caller fill?"
// admits whoever actually holds each one.
//
// Two shapes follow from that. A caller may hold NO seat (a spectator, or the
// locked-out preparer). And a caller may hold BOTH: the demander can be the
// liaison's own partner (Make Demands only forbids demanding against your own
// plan), so they fill their own seat and the preparer's.

// clSeatsFor returns the seats playerID may fill in this liaison, partner's
// first. The partner always fills their own; the preparer's belongs to the
// resolution actor — the preparer, unless a perform_steps winner stands in.
func clSeatsFor(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	ld *LiaiseResolutionData,
	playerID int64,
) ([]int64, error) {
	var seats []int64
	if ld.PartnerID != nil && *ld.PartnerID == playerID {
		seats = append(seats, playerID)
	}
	acts, err := actsForPreparer(ctx, q, plan, playerID)
	if err != nil {
		return nil, err
	}
	if acts {
		seats = append(seats, plan.PreparerID)
	}
	return seats, nil
}

// clSeatsOrErr is clSeatsFor as a guard: an *httpError 403, naming step, when the
// caller holds no seat. For use inside a transaction.
func clSeatsOrErr(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	ld *LiaiseResolutionData,
	playerID int64,
	step string,
) ([]int64, error) {
	seats, err := clSeatsFor(ctx, q, plan, ld, playerID)
	if err != nil || len(seats) == 0 {
		return nil, lookupErr(ctx, err, http.StatusForbidden,
			"only the partner, and whoever holds the preparer's slot, may submit "+step)
	}
	return seats, nil
}

// clOpenSeat picks which of a caller's seats a seatless submission (a redelay
// face carries no asset to tell the seats apart by) is for: the first that has
// not submitted yet, else the first. A one-seat caller has no choice to make.
func clOpenSeat(seats []int64, submitted map[int64]bool) int64 {
	for _, seat := range seats {
		if !submitted[seat] {
			return seat
		}
	}
	return seats[0]
}

// clPreparerSeatHolder is whoever fills the preparer's seat right now: the
// perform_steps winner if a demand handed it over, else the preparer.
func clPreparerSeatHolder(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) int64 {
	if winner := performStepsWinnerShown(ctx, q, plan); winner != 0 {
		return winner
	}
	return plan.PreparerID
}

// clRevealSeatsFor is clSeatsFor for a reveal row: the seats viewerID fills in
// the redelay reveal. It is nil both for a viewer who holds none and for any
// other reveal type, so callers must check the type first (reveals.go does) before
// reading nil as "no seat". Only liaise_redelay can have a stand-in — it happens
// mid-resolution, after a demand can have resolved against the plan, whereas the
// delay reveal at prep time precedes any row to demand on. reveals.go uses it so
// the generic submit/get routes agree with this file's.
func clRevealSeatsFor(
	ctx context.Context,
	q *dbgen.Queries,
	reveal *dbgen.SimultaneousReveal,
	viewerID int64,
) []int64 {
	if reveal.RevealType != revealTypeLiaiseRedelay || reveal.PlanID == nil {
		return nil
	}
	plan, err := q.GetPlanByID(ctx, *reveal.PlanID)
	if err != nil {
		return nil
	}
	resData := loadResolutionData(plan.ResolutionData)
	// Its one caller decides which faces the viewer sees early, so a failed read
	// shows none.
	seats, err := clSeatsFor(ctx, q, &plan, resData.EnsureLiaise(), viewerID)
	if err != nil {
		logFailure(ctx, "read failed", err, "otherwise", "no seat held")
	}
	return seats
}

// clShareSeat picks the seat a Things We Share submission is for. Every option
// targets the OTHER seat's assets, so for a caller holding both seats the target's
// owner settles it: a partner's asset means the preparer's seat is acting, and
// vice versa. ok is false when a two-seat caller named no target, or one owned by
// neither side — there is nothing to tell the seats apart by, and the plain
// target validation would only reject it anyway.
func clShareSeat(
	ctx context.Context,
	q *dbgen.Queries,
	seats []int64,
	plan *dbgen.Plan,
	ld *LiaiseResolutionData,
	targetAssetID *int64,
) (int64, bool) {
	if len(seats) == 1 {
		return seats[0], true
	}
	if targetAssetID == nil || ld.PartnerID == nil {
		return 0, false
	}
	target, err := q.GetAssetByID(ctx, *targetAssetID)
	if err != nil {
		return 0, false
	}
	switch target.OwnerID {
	case *ld.PartnerID:
		return plan.PreparerID, true
	case plan.PreparerID:
		return *ld.PartnerID, true
	default:
		return 0, false
	}
}

// clOtherParticipantID returns the participant who is NOT playerID (the
// partner from playerID's perspective). Returns 0 if it can't be determined.
func clOtherParticipantID(plan *dbgen.Plan, playerID int64, ld LiaiseResolutionData) int64 {
	if playerID == plan.PreparerID {
		if ld.PartnerID != nil {
			return *ld.PartnerID
		}
		return 0
	}
	return plan.PreparerID
}

// clPartnerMeetingPeerID returns the meeting peer of playerID's PARTNER — the
// peer the other player brought to the liaison. From the preparer's seat that's
// PartnerPeerID; from the partner's seat it's PreparerPeerID. Returns nil if
// the relevant peer was never set.
func clPartnerMeetingPeerID(plan *dbgen.Plan, playerID int64, ld LiaiseResolutionData) *int64 {
	if playerID == plan.PreparerID {
		return ld.PartnerPeerID
	}
	return ld.PreparerPeerID
}

// clValidateShareTarget enforces that a Things We Share choice targets the
// partner's assets per the rules (all five options are second-person — "your
// partner's …"). Returns (0, "") when valid, or an HTTP status + message.
//
//   - look_at_secret / leverage_partner: any partner-owned, non-destroyed asset.
//   - take_gift:                          a partner-owned, non-destroyed NON-peer.
//   - update_peer / break_peer:           ANY non-destroyed peer the partner owns, the
//     main character included — whoever updates or breaks the partner's peer
//     chooses which (owner, 2026-12-06, rulebook p.69). The meeting peer is no
//     longer special. Both require an untorn marginalia on the chosen peer:
//     break_peer tears it; update_peer rewrites it (and so also requires
//     non-empty updateText).
func clValidateShareTarget(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	partnerID int64,
	choice string,
	targetAssetID, targetMargID *int64,
	updateText string,
) (status int, msg string) {
	if partnerID == 0 {
		return http.StatusConflict, "liaison partner is not set"
	}
	if targetAssetID == nil {
		return http.StatusBadRequest, fmt.Sprintf("target_asset_id is required for choice %q", choice)
	}
	asset, err := q.GetAssetByID(ctx, *targetAssetID)
	if err != nil {
		return lookupStatus(ctx, err, http.StatusNotFound, "target asset not found")
	}
	if asset.GameID != plan.GameID {
		return http.StatusBadRequest, "target asset does not belong to this game"
	}
	if asset.OwnerID != partnerID {
		return http.StatusForbidden, "Things We Share options target the other player's assets"
	}
	if asset.IsDestroyed {
		return http.StatusBadRequest, "target asset is destroyed"
	}

	switch choice {
	case liaiseChoiceTakeGift:
		if asset.AssetType == model.AssetPeer {
			return http.StatusBadRequest, "a gift must be a non-peer asset"
		}
	case liaiseChoiceUpdatePeer, liaiseChoiceBreakPeer:
		if asset.AssetType != model.AssetPeer {
			return http.StatusBadRequest, fmt.Sprintf("%q targets a peer asset", choice)
		}
		// Both update_peer and break_peer act on a specific marginalia of the
		// chosen peer. break_peer tears it; update_peer rewrites it.
		if targetMargID == nil {
			verb := "the marginalia to tear"
			if choice == liaiseChoiceUpdatePeer {
				verb = "the marginalia to rewrite"
			}
			return http.StatusBadRequest, fmt.Sprintf("%s requires target_marginalia_id (%s)", choice, verb)
		}
		m, err := q.GetMarginaliaByID(ctx, *targetMargID)
		if err != nil {
			return lookupStatus(ctx, err, http.StatusNotFound, "marginalia not found")
		}
		if m.AssetID != *targetAssetID {
			return http.StatusBadRequest, "marginalia does not belong to the target peer"
		}
		if m.IsTorn {
			return http.StatusConflict, "marginalia is already torn"
		}
		if choice == liaiseChoiceUpdatePeer && updateText == "" {
			return http.StatusBadRequest, "update_peer requires update_text (the rewritten marginalia)"
		}
	}
	return 0, ""
}

// clScheduleNewMeeting creates a new Clandestinely Liaise plan for the re-delay meeting,
// through q (a transaction's, in the redelay path) and announcing nothing: the caller
// sends plan.prepared and the prepared line once the commit has happened. Any failure
// is returned, because inside a transaction a failed statement aborts the rest.
// preparedAtRow is the row the game is on now: the meeting is prepared today and
// resolves on targetRow.
func clScheduleNewMeeting(
	ctx context.Context,
	q *dbgen.Queries,
	originalPlan *dbgen.Plan,
	targetRow int16,
	preparedAtRow int16,
	partnerID int64,
) (dbgen.Plan, error) {
	count, err := q.CountPlansOnRow(ctx, dbgen.CountPlansOnRowParams{
		GameID:    originalPlan.GameID,
		RowNumber: new(targetRow),
	})
	if err != nil {
		return dbgen.Plan{}, fmt.Errorf("count plans on the follow-up's row: %w", err)
	}

	newPlan, err := q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID:           originalPlan.GameID,
		PlanType:         model.PlanClandestinelyLiaise,
		Category:         model.CategoryKnowledge,
		PreparerID:       originalPlan.PreparerID,
		TargetPlayerID:   &partnerID,
		RowNumber:        new(targetRow),
		RowOrder:         int16(count),
		PreparedAtRow:    preparedAtRow,
		PreparationNotes: originalPlan.PreparationNotes,
	})
	if err != nil {
		return dbgen.Plan{}, fmt.Errorf("create the follow-up meeting: %w", err)
	}

	// Initialise resolution data for the new plan. Carry forward the original
	// meeting peers — the same two peers reconvene. If either has been destroyed
	// by the time the follow-up resolves, Things We Share handles it gracefully.
	origLD := game.LoadLiaiseData(originalPlan.ResolutionData)
	newResData := ResolutionData{
		Liaise: &LiaiseResolutionData{
			PartnerID:      &partnerID,
			PreparerPeerID: origLD.PreparerPeerID,
			PartnerPeerID:  origLD.PartnerPeerID,
		},
	}
	if err := saveResolutionData(ctx, q, newPlan.ID, newResData); err != nil {
		return dbgen.Plan{}, fmt.Errorf("save the follow-up meeting's state: %w", err)
	}
	return newPlan, nil
}
