package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// ── draft-choice ─────────────────────────────────────────────────────────────
//
// Demander and target-plan preparer alternate draft picks. Body:
//
//	{"option": "control_leverage" | "keep_or_change_target" |
//	           "keep_assets"      | "perform_steps"}
//

func mdDraftChoiceHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if !requirePlanType(w, plan, model.PlanMakeDemands) {
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}
		ctx := r.Context()
		if outcome := mdRollOutcome(ctx, deps.Q, plan.ID); outcome != makeOutcome {
			respondErr(w, http.StatusConflict, "draft is only open after a made demand")
			return
		}
		if plan.TargetedPlanID == nil {
			respondInternalErr(w, r, "demand has no targeted plan", fmt.Errorf("plan %d has none", plan.ID))
			return
		}

		var body struct {
			Option string `json:"option"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if !validDemandOption(body.Option) {
			respondErr(w, http.StatusBadRequest, "unknown draft option")
			return
		}

		target, err := deps.Q.GetPlanByID(ctx, *plan.TargetedPlanID)
		if err != nil {
			respondInternalErr(w, r, "could not load target plan", err)
			return
		}
		if player.ID != plan.PreparerID && player.ID != target.PreparerID {
			respondErr(w, http.StatusForbidden, "only the demander or target preparer may draft")
			return
		}

		resData := loadResolutionData(plan.ResolutionData)
		md := resData.EnsureMakeDemands()
		if len(md.DraftChoices) >= 4 {
			respondErr(w, http.StatusConflict, "all four options have already been drafted")
			return
		}
		for _, c := range md.DraftChoices {
			if c.Option == body.Option {
				respondErr(w, http.StatusConflict, "that option has already been picked")
				return
			}
		}

		first, second, err := mdDraftPickers(ctx, deps.Q, plan.GameID, plan.PreparerID, target.PreparerID)
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		expected := first
		if len(md.DraftChoices)%2 == 1 {
			expected = second
		}
		if player.ID != expected {
			respondErr(w, http.StatusConflict, "it is not your turn to pick")
			return
		}

		md.DraftChoices = append(md.DraftChoices, gamepkg.DraftChoice{
			PlayerID: player.ID,
			Option:   body.Option,
		})
		if err := saveResolutionData(ctx, deps.Q, plan.ID, resData); err != nil {
			respondInternalErr(w, r, "could not save draft pick", err)
			return
		}

		broadcastEvent(ctx, deps.Manager, plan.GameID, demandEventDraftPick, map[string]any{
			"plan_id":    plan.ID,
			"player_id":  player.ID,
			"option":     body.Option,
			"pick_index": len(md.DraftChoices),
		})
		// A draft is spoken aloud pick by pick; the summary only appears once the
		// fourth lands, so a draft left half-finished would otherwise be silent.
		mdLog(ctx, deps, plan, model.SeverityDefault, fmt.Sprintf(
			"%s drafted %s.", playerDisplayName(ctx, deps.Q, player.ID), mdDemandOptionLabels[body.Option]))

		if err := mdFinishPick(ctx, deps, plan, md); err != nil {
			respondInternalErr(w, r, "could not finish the draft pick", err)
			return
		}

		// Each pick alternates the acting player; the final pick clears
		// the override entirely. Broadcast so the WaitingOnBar updates.
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)

		respond(w, http.StatusOK, map[string]any{
			"plan_id":        plan.ID,
			"option":         body.Option,
			"picks_done":     len(md.DraftChoices),
			"draft_complete": len(md.DraftChoices) == 4,
		})
	}
}

// mdFinishPick is what follows a saved pick: once all four are placed, persist the winners map on the
// demand plan (so the target plan's resolution can consult it cheaply) and resolve
// the demand. A finished draft is the end of a made demand: nothing is left to
// decide, so it resolves here instead of waiting on a "Complete plan" click.
func mdFinishPick(
	ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, md *gamepkg.MakeDemandsResolutionData,
) error {
	if len(md.DraftChoices) != 4 {
		return nil
	}
	if err := mdPersistDraftWinners(ctx, deps, plan, md.DraftChoices); err != nil {
		return err
	}
	return autoCompleteIfDone(ctx, deps.Q, deps.Manager, plan.ID)
}

// ── counter-demand (Stage 5) ─────────────────────────────────────────────────
//
// Mounted on the *demand* plan: POST /api/plans/:demandPlanId/counter-demand
// with body {"target_plan_id": int64 | null}. Callable only by the target of a
// marred demand (= the preparer of the plan the demand targeted).
//
//   - If target_plan_id is set, synthesizes a free Make Demands plan targeting
//     that plan immediately, bypassing token / eligibility / peer checks. It is
//     placed like any other demand — same row as its target, taking the
//     target's row_order so it resolves first (see game.DemandPlacement).
//   - If target_plan_id is null, records a pending_counter_demands row. The
//     original demander's next PreparePlan will consume it and synthesize the
//     counter then.
//
// Either path marks the demand's CounterDemandPlaced flag so the demand plan
// can be completed.
func mdCounterDemandHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if !requirePlanType(w, plan, model.PlanMakeDemands) {
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "demand is not in resolving status")
			return
		}
		ctx := r.Context()
		if outcome := mdRollOutcome(ctx, deps.Q, plan.ID); outcome != marOutcome {
			respondErr(w, http.StatusConflict, "counter-demand is only open after a marred demand")
			return
		}
		if plan.TargetedPlanID == nil {
			respondInternalErr(w, r, "demand has no targeted plan", fmt.Errorf("plan %d has none", plan.ID))
			return
		}

		targetOfDemand, err := deps.Q.GetPlanByID(ctx, *plan.TargetedPlanID)
		if err != nil {
			respondInternalErr(w, r, "could not load target plan", err)
			return
		}
		if player.ID != targetOfDemand.PreparerID {
			respondErr(w, http.StatusForbidden, "only the target of the demand may counter-demand")
			return
		}

		resData := loadResolutionData(plan.ResolutionData)
		md := resData.EnsureMakeDemands()
		if md.CounterDemandPlaced {
			respondErr(w, http.StatusConflict, "counter-demand has already been placed or deferred")
			return
		}

		var body struct {
			TargetPlanID *int64 `json:"target_plan_id"`
		}
		if err = json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}

		game, err := deps.Q.GetGameByID(ctx, plan.GameID)
		if err != nil {
			respondInternalErr(w, r, "could not load game", err)
			return
		}

		var counterPlanID *int64
		if body.TargetPlanID != nil {
			counter, errMsg, status := synthesizeCounterDemand(
				ctx, deps, &game, player.ID, plan.PreparerID, *body.TargetPlanID)
			if errMsg != "" {
				respondErr(w, status, errMsg)
				return
			}
			counterPlanID = &counter.ID
		} else {
			pending, err := deps.Q.CreatePendingCounterDemand(ctx, dbgen.CreatePendingCounterDemandParams{
				GameID:            plan.GameID,
				DemandingPlayerID: plan.PreparerID,
				TargetPlayerID:    player.ID,
				OriginPlanID:      plan.ID,
			})
			if err != nil {
				respondInternalErr(w, r, "could not record pending counter-demand", err)
				return
			}
			broadcastEvent(ctx, deps.Manager, plan.GameID, demandEventCounterPending, map[string]any{
				"plan_id":          plan.ID,
				"pending_id":       pending.ID,
				"demanding_player": plan.PreparerID,
				"target_player":    player.ID,
			})
		}

		md.CounterDemandPlaced = true
		if err := saveResolutionData(ctx, deps.Q, plan.ID, resData); err != nil {
			respondInternalErr(w, r, "could not save counter-demand state", err)
			return
		}

		counterer := playerDisplayName(ctx, deps.Q, player.ID)
		if counterPlanID != nil {
			broadcastEvent(ctx, deps.Manager, plan.GameID, demandEventCounterPlaced, map[string]any{
				"plan_id":         plan.ID,
				"counter_plan_id": *counterPlanID,
			})
			mdLog(ctx, deps, plan, model.SeverityImportant,
				fmt.Sprintf("%s answered the marred demand with a counter-demand.", counterer))
		} else {
			mdLog(ctx, deps, plan, model.SeverityDefault,
				fmt.Sprintf("%s deferred their counter-demand to their next plan.", counterer))
		}
		// The counter placed or deferred is the last thing a marred demand waits
		// on: it resolves here rather than leaving the rebuffed demander to click
		// "Complete plan" with nothing to decide.
		if err := autoCompleteIfDone(ctx, deps.Q, deps.Manager, plan.ID); err != nil {
			respondInternalErr(w, r, "could not complete the demand", err)
			return
		}
		// CounterDemandPlaced just flipped, so the row transitions out of
		// await_demand_counter back to plan_resolving (until the demand
		// is completed).
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)

		respond(w, http.StatusOK, map[string]any{
			"plan_id":         plan.ID,
			"counter_plan_id": counterPlanID,
			"deferred":        body.TargetPlanID == nil,
		})
	}
}

// consumePendingCounterDemandFor checks whether a pending counter-demand is
// waiting on newPlan.PreparerID. If so, synthesizes a Make Demands plan owned
// by the deferred target and targeting the newly-created plan, then marks the
// pending row resolved. Returns the new counter-demand plan's ID, or nil if
// no pending row existed (or if synthesis failed — errors are swallowed so a
// pending-row glitch never breaks the preparer's own successful plan
// creation).
func consumePendingCounterDemandFor(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	game *dbgen.Game,
	newPlan *dbgen.Plan,
) *int64 {
	pending, err := q.ConsumePendingCounterDemand(ctx, newPlan.PreparerID)
	if err != nil {
		return nil
	}
	deps := &PlanDeps{Store: &db.Store{Q: q}, Manager: manager}
	// The pending row is keyed on the demander, and it is their plan that just
	// landed, so newPlan.PreparerID == pending.DemandingPlayerID by construction
	// — the demander restriction is satisfied here rather than enforced.
	counter, errMsg, _ := synthesizeCounterDemand(
		ctx, deps, game, pending.TargetPlayerID, pending.DemandingPlayerID, newPlan.ID)
	if errMsg != "" {
		return nil
	}
	if err := q.ResolvePendingCounterDemand(ctx, dbgen.ResolvePendingCounterDemandParams{
		ID:             pending.ID,
		ResolvedPlanID: &counter.ID,
	}); err != nil {
		return nil
	}
	broadcastEvent(ctx, manager, game.ID, demandEventCounterPlaced, map[string]any{
		"plan_id":         pending.OriginPlanID,
		"counter_plan_id": counter.ID,
		"triggered_by":    newPlan.ID,
	})

	// Mark the origin demand's CounterDemandPlaced so it can be completed.
	if origin, err := q.GetPlanByID(ctx, pending.OriginPlanID); err == nil {
		resData := loadResolutionData(origin.ResolutionData)
		resData.EnsureMakeDemands().CounterDemandPlaced = true
		if err := saveResolutionData(ctx, q, origin.ID, resData); err != nil {
			loggerFromContext(ctx).ErrorContext(ctx, "could not mark the demand's counter-demand as placed",
				"plan_id", origin.ID, "game_id", origin.GameID, "err", err)
		}
	}

	return &counter.ID
}

// synthesizeCounterDemand creates a Make Demands plan owned by preparerID
// targeting targetPlanID, bypassing token / eligibility / peer checks.
//
// demanderID is the player who made the demand that was marred — the ONLY
// player whose plans a counter may be aimed at. The rules are explicit: "They
// may immediately prepare Make Demands on one of YOUR plans on the public
// record, or elect to Make Demands on the next plan you prepare"
// (MAKE_DEMANDS_ALL_RULES.md §Mar). MakeDemandsPanel has always filtered its
// picker to that player's plans, but the server accepted any plan in the game,
// so a hand-rolled POST could counter an uninvolved third party (audit D3).
//
// Returns (plan, "", 0) on success, or (_, errMsg, httpStatus) on failure.
func synthesizeCounterDemand(
	ctx context.Context,
	deps *PlanDeps,
	game *dbgen.Game,
	preparerID int64,
	demanderID int64,
	targetPlanID int64,
) (*dbgen.Plan, string, int) {
	target, err := deps.Q.GetPlanByID(ctx, targetPlanID)
	if err != nil {
		status, msg := lookupStatus(ctx, err, http.StatusBadRequest, "target plan not found")
		return nil, msg, status
	}
	if target.GameID != game.ID {
		return nil, "target plan is not in this game", http.StatusBadRequest
	}
	if target.PreparerID != demanderID {
		return nil, "a counter-demand may only target a plan prepared by " +
			playerPlainName(ctx, deps.Q, demanderID), http.StatusBadRequest
	}
	if target.Status == model.PlanResolved || target.Status == model.PlanCancelled {
		return nil, "target plan is already resolved or cancelled", http.StatusConflict
	}
	if target.PlanType == model.PlanMakeWar {
		return nil, "Make War cannot be the target of a demand", http.StatusBadRequest
	}
	// Same restriction as ValidatePreparation: the Stage-4 winner routes
	// cannot service a demand whose target is itself a demand.
	if target.PlanType == model.PlanMakeDemands {
		return nil, "demanding against another demand is not supported", http.StatusBadRequest
	}
	// Unreachable while demanderID != preparerID (the counterer is the target of
	// the demand, who by ValidatePreparation is never its preparer), so the
	// demander check above already implies this. Kept as a cheap invariant guard
	// with a clearer message if that ever stops holding.
	if target.PreparerID == preparerID {
		return nil, "you cannot demand against your own plan", http.StatusBadRequest
	}
	existing, err := deps.Q.GetPlansTargeting(ctx, &target.ID)
	if err != nil {
		return nil, "could not check existing demands", failedStatus(ctx, "could not check existing demands", err)
	}
	if mdAlreadyDemanded(existing) {
		return nil, "another demand already targets that plan", http.StatusConflict
	}

	if target.RowNumber == nil {
		return nil, "target plan has not been assigned a row yet (its delay reveal is still open)", http.StatusConflict
	}
	if target.Status == model.PlanResolving {
		return nil, "target plan is already resolving — a counter-demand cannot slot in before it", http.StatusConflict
	}
	row, rowOrder := gamepkg.DemandPlacement(*target.RowNumber, target.RowOrder)
	if row > publicRecordRowCount {
		return nil, "counter-demand would be placed past row 13", http.StatusConflict
	}

	if err := deps.Q.ShiftRowOrderAtOrAfter(ctx, dbgen.ShiftRowOrderAtOrAfterParams{
		GameID:    game.ID,
		RowNumber: new(row),
		RowOrder:  rowOrder,
	}); err != nil {
		return nil, "could not shift row order", failedStatus(ctx, "could not shift row order", err)
	}

	plan, err := deps.Q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID:        game.ID,
		PlanType:      model.PlanMakeDemands,
		Category:      model.CategoryPower,
		PreparerID:    preparerID,
		RowNumber:     new(row),
		RowOrder:      rowOrder,
		PreparedAtRow: game.CurrentRow,
	})
	if err != nil {
		return nil, "could not create counter-demand plan", failedStatus(
			ctx,
			"could not create counter-demand plan",
			err,
		)
	}
	err = setPlanTargetedPlan(ctx, deps.Q, dbgen.SetPlanTargetedPlanParams{
		ID:             plan.ID,
		TargetedPlanID: &target.ID,
	})
	if err != nil {
		return nil, "could not persist counter-demand target", failedStatus(
			ctx,
			"could not persist counter-demand target",
			err,
		)
	}
	refreshed, err := deps.Q.GetPlanByID(ctx, plan.ID)
	if err == nil {
		plan = refreshed
	}

	if h, ok := deps.Manager.Get(game.ID); ok {
		h.SendEvent(ctx, model.EventPlanPrepared, model.PlanPayload{Plan: plan})
		h.SendEvent(ctx, demandEventPrepared, model.PlanPayload{Plan: plan})
	}
	EmitPlanPrepared(ctx, deps.Q, deps.Manager, plan)
	return &plan, "", 0
}
