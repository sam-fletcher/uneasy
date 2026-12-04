package handler

// handler/plan_make_demands_narration.go — the demand's own narration step, before
// its roll (RULINGS, Make Demands, owner 2026-12-03; book p.62 "Pre-roll: demand that
// the target player allows you to take charge of their upcoming plan. Explain why
// your character wants this and what they're doing to try to take control").
//
// Names, because the two are easy to confuse. In Make Demands' code "pre-roll"
// already means the control-leverage and keep-or-change-target windows
// (plan_make_demands_leverage.go, demands.go): decisions a drafted-option winner takes
// on the TARGET plan's open roll, after this demand has finished. This step is the
// demand's OWN, and comes first of all, so it is the "narration" everywhere: the
// state field is NarrationDone, the route is demand-narrate, the helper below is
// mdNarrationOpen. The order between the two needs no ruling: the windows belong to
// the target plan, which only starts resolving once the demand has completed.
//
// Shape, as in Spread Rumors (plan_preroll.go): OnResolve parks the plan in
// 'resolving' with no roll; demand-narrate posts the demander's words for the table
// and only then opens the roll, so the target's preparer and everyone else read it
// before deciding whether to help or interfere (design principle 1).
//
// Who acts: the demander, who prepared the demand. This is ruled (RULINGS, perform-steps):
// a perform_steps stand-in holds the POST-roll steps only, and everything before the roll
// stays with the preparer, as in the duel's bouts and every other plan's pre-roll
// (plan_preroll.go). So requirePreRollOpen's strict preparer check is the right one. The
// client's planActors(...).deciderID names the same player here for a second, independent
// reason: no demand can be drafted on another demand (ValidatePreparation refuses it), so
// a demand plan never has a stand-in to begin with.

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// mdNarrationDoneMsg is the 409 for a second narration (a double tap, or a stale tab).
const mdNarrationDoneMsg = "the demand has already been narrated and its dice cast"

// mdNarrationTargetLostMsg is the 409 when the plan demanded against was lost while the
// demand waited on its narration: the demand is now paused for a re-aim (or closed, if
// nothing is left to aim at) and nothing was posted.
const mdNarrationTargetLostMsg = "the plan this demand was made against is no longer waiting to resolve; choose a new target first"

// mdNarrationOpen reports whether a demand is waiting on its narration: resolving,
// not paused for a re-aim, and not yet past it. "Past it" is read from the stored
// state, never from the flag alone, so a demand that was parked mid-resolution
// before this step existed (its roll already made, no flag) is never pulled back
// into a narration: a roll for the plan, a recorded outcome, a draft pick or a
// placed counter each say it is past. The only roll-less demand a deploy can find
// is one paused for a re-aim, and that one has not rolled, so it narrates once the
// preparer re-aims it, as the book has it.
func mdNarrationOpen(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, resData *ResolutionData) bool {
	if plan.Status != model.PlanResolving || resData.ReAim.ReAimOwed() {
		return false
	}
	if md := resData.MakeDemands; md != nil &&
		(md.NarrationDone || md.Outcome != "" || len(md.DraftChoices) > 0 || md.CounterDemandPlaced) {
		return false
	}
	// The roll's existence is the authority, as in requirePreRollOpen.
	if existing, err := q.GetDiceRollByPlanID(ctx, &plan.ID); err == nil && existing.ID != 0 {
		return false
	}
	return true
}

// mdNarrateHandler handles POST /api/plans/:planId/demand-narrate.
//
// Request body: {"narration": "..."}
//
// One transaction under the plan's row lock: two taps at once cannot both pass the
// "still open" check, so the narration is posted once and the roll made once (the
// second request finds the step closed and gets a 409 before it posts anything).
// The post and the roll commit together and are announced after the commit.
func mdNarrateHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePreRollOpen(w, r, deps.Q, model.PlanMakeDemands)
		if !ok {
			return
		}
		var body struct {
			Narration string `json:"narration"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		narration, ok := textField(w, "narration", body.Narration, maxLongTextLen)
		if !ok {
			return
		}
		if narration == "" {
			respondErr(w, http.StatusBadRequest,
				"say why your character wants control and what they are doing to take it before the dice are cast")
			return
		}

		ctx := r.Context()
		var roll *dbgen.DiceRoll
		var held bool
		err := deps.InTx(ctx, func(tx *PlanDeps) error {
			locked, err := tx.Q.LockPlanForUpdate(ctx, plan.ID)
			if err != nil {
				return fmt.Errorf("lock plan: %w", err)
			}
			resData := loadResolutionData(locked.ResolutionData)
			if !mdNarrationOpen(ctx, tx.Q, &locked, &resData) {
				return httpErr(http.StatusConflict, mdNarrationDoneMsg)
			}
			// The target was checked when the demand started (OnResolve), but the roll and
			// its difficulty are built from it HERE, possibly much later. Ask again under
			// the lock: a target lost in between sends the demand to the re-aim path
			// (plan_reaim.go) instead of rolling against a plan that is gone. The hold's
			// writes commit with this transaction; the narration is not posted.
			if held, err = reaimHoldAtResolve(ctx, tx, &locked, mdHandler{}); err != nil {
				return err
			}
			if held {
				return nil
			}
			difficulty, err := mdHandler{}.ComputeDifficulty(ctx, tx.Q, &locked, &resData)
			if err != nil {
				return fmt.Errorf("compute difficulty: %w", err)
			}
			// Post BEFORE the roll exists: the narration is what the table reads to decide
			// whether to help or interfere, so it is on the record first.
			postPlanNarration(ctx, tx, &locked, player.ID, narration)
			roll, err = openPreRollRoll(ctx, tx, &locked, difficulty)
			if err != nil {
				return fmt.Errorf("create dice roll: %w", err)
			}
			resData.EnsureMakeDemands().NarrationDone = true
			if err = saveResolutionData(ctx, tx.Q, locked.ID, resData); err != nil {
				return fmt.Errorf("close narration step: %w", err)
			}
			return nil
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		if held {
			respondErr(w, http.StatusConflict, mdNarrationTargetLostMsg)
			return
		}
		respond(w, http.StatusOK, map[string]any{"plan_id": plan.ID, "roll": roll})
	}
}
