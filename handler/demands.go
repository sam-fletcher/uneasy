package handler

// handler/demands.go — DB-backed Make Demands lookups.
//
// These query Postgres (GetPlansTargeting) so they live in the imperative
// shell, not game/. The pure Make Demands helpers (difficulty, placement,
// draft pickers, the DemandOptionWinners type and option-key constants) stay
// in game/demands.go. Relocated here to keep game/ free of dbgen.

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

// AssetRecipientForPlan returns the player who should receive an asset that
// would otherwise be awarded to plan.PreparerID during this plan's
// resolution. If a resolved, made Make Demands plan targets this plan and
// its keep_assets winner is set, that winner is returned; otherwise the
// plan's own preparer.
//
// Safe to call for any plan — returns plan.PreparerID for plans with no
// outstanding demand against them.
func AssetRecipientForPlan(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
) (int64, error) {
	_, winners, err := DemandWinnersForTargetPlan(ctx, q, plan)
	if err != nil {
		return 0, err
	}
	if winner, ok := winners[game.DemandOptionKeepAssets]; ok && winner != 0 {
		return winner, nil
	}
	return plan.PreparerID, nil
}

// performStepsWinner returns the player who holds the perform_steps option of a
// resolved, made Make Demands against plan — i.e. who drives this plan's make/mar
// resolution steps in the preparer's stead. Returns 0 when there is no such
// demand (so the preparer performs their own steps as usual). The winner may
// itself be the preparer (if they won the draft), in which case authority is
// unchanged.
//
// A failed read is an error: 0 would let the preparer act in the stand-in's place.
// Whatever decides who may act, or writes who did, answers it (lookupErr).
func performStepsWinner(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) (int64, error) {
	_, winners, err := DemandWinnersForTargetPlan(ctx, q, plan)
	if err != nil {
		return 0, err
	}
	return winners[game.DemandOptionPerformSteps], nil
}

// performStepsWinnerShown is performStepsWinner for the Waiting On bar and the
// log, which only say who: a failed read is logged and names no stand-in. Never
// use it to decide who may act.
func performStepsWinnerShown(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) int64 {
	winner, err := performStepsWinner(ctx, q, plan)
	if err != nil {
		logFailure(ctx, "read failed", err, "otherwise", "no stand-in named")
	}
	return winner
}

// pendingPerformStepsChooser returns the "perform_steps" demand winner who owes
// the make/mar choice on a plan targeted by a made Make Demands, while that
// choice is still outstanding — and ok=false otherwise.
//
// When a demand's perform_steps option is won by someone other than the target
// plan's preparer, that winner (not the preparer) drives the target plan's
// make-choice. During the post-roll window before they submit, the generic
// plan_resolving case would otherwise name the preparer; this lets it name the
// actual chooser instead. Once they submit (MakeMarChoices populated) the
// preparer completes, so this returns ok=false and the bar falls back to them.
func pendingPerformStepsChooser(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) (int64, bool) {
	winnerID := performStepsWinnerShown(ctx, q, plan)
	if winnerID == 0 || winnerID == plan.PreparerID {
		return 0, false
	}
	// Only once the roll has resolved (the chooser can't act before then) and
	// only while the choice is still outstanding.
	roll, err := q.GetDiceRollByPlanID(ctx, &plan.ID)
	if err != nil || roll.Outcome == nil {
		return 0, false
	}
	resData := loadPlanResolutionData(plan)
	if resData.ChoicesCommitted() {
		return 0, false
	}
	return winnerID, true
}

// pendingControlLeverageChooser returns the "control_leverage" demand winner who
// still owes the leverage decision on a plan targeted by a made Make Demands,
// while that decision is still outstanding — and 0 otherwise.
//
// When a demand's control_leverage option is won by someone other than the
// target plan's preparer, that winner (not the preparer) decides how many of the
// preparer's own assets are leveraged onto the target plan's roll — including
// none, to guarantee the roll's failure. Because "leverage none" leaves zero
// demand-leveraged dice (indistinguishable from "hasn't acted yet"), the winner
// must explicitly finalize; until they do, they block the roll. This names them
// so the pre-roll wait isn't mis-attributed to the preparer, mirroring the
// post-roll pendingPerformStepsChooser handoff.
//
// Returns 0 when: there is no such demand; the winner is the preparer (no
// handoff — they leverage their own assets directly); they have already
// finalized; the target plan's roll is no longer open (the window has closed);
// or the target plan type has no preparer-owned roll at all, where the option
// is inert and must not touch someone else's roll (mdTargetHasPreparerRoll).
func pendingControlLeverageChooser(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) int64 {
	if !mdTargetHasPreparerRoll(plan.PlanType) {
		return 0
	}
	return pendingDemandChooser(ctx, q, plan, game.DemandOptionControlLeverage,
		loadPlanResolutionData(plan).DemandLeverageFinalized)
}

// demandRetargetPlans is the one list of plan types a keep_or_change_target
// winner can act on: the plans that have a "who" (design principle 9). On every
// other plan the option is a plain dud: no roll-hold, no retarget form, and the
// route answers 409. The frontend's RETARGETABLE mirrors this list, and
// TestDemandRetargetPlans_MatchesFrontend fails if the two differ.
var demandRetargetPlans = []model.PlanType{
	model.PlanExchangeCourtiers,
	model.PlanSpreadRumors,
	model.PlanProposeDuel,
	model.PlanClandestinelyLiaise,
}

// demandCanRetarget reports whether keep_or_change_target is live on t.
func demandCanRetarget(t model.PlanType) bool {
	return slices.Contains(demandRetargetPlans, t)
}

// demandAimSettlesFirst reports the retargetable plans with no roll of the
// preparer's to hold (Propose Duel, Clandestinely Liaise). Their Make Demands
// winner settles the aim before the plan's first step instead, and the form and
// route close once they have.
func demandAimSettlesFirst(t model.PlanType) bool {
	return t == model.PlanProposeDuel || t == model.PlanClandestinelyLiaise
}

// pendingDemandRetargetChooser is pendingControlLeverageChooser's
// keep_or_change_target twin: the winner who still owes their keep-or-re-aim
// call on a plan targeted by a made Make Demands, or 0.
//
// Same shape, same reason. "Keep the current target" is a legitimate choice the
// rules hand the winner, and it leaves the plan's target columns untouched —
// indistinguishable from having never acted. So the winner must explicitly
// finalize, and until they do they hold the plan up (audit D5).
//
// What they hold depends on the plan. Exchange Courtiers and Spread Rumors have
// a roll of the preparer's own: the Make Demands winner is seeded unready on it and blocks it
// while it is open. Propose Duel and Clandestinely Liaise have no such roll: the
// plan waits before its first step, from the moment it starts resolving.
//
// Returns 0 when: the option is a dud on this plan type; there is no such
// demand; the Make Demands winner is the preparer (no handoff — they re-aim their own plan
// directly, or do nothing, which means keep); they have already finalized; or
// the hold is over (the roll is no longer open).
func pendingDemandRetargetChooser(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) int64 {
	if !demandCanRetarget(plan.PlanType) {
		return 0
	}
	finalized := loadPlanResolutionData(plan).DemandRetargetFinalized
	if demandAimSettlesFirst(plan.PlanType) {
		if plan.Status != model.PlanResolving {
			return 0
		}
		// A plan already under way (a game that was mid-duel when this shipped) is
		// held up by nobody: the route is closed, so waiting would be a deadlock.
		rd := loadPlanResolutionData(plan)
		if demandAimLocked(ctx, q, plan, &rd) {
			return 0
		}
		return pendingDemandWinner(ctx, q, plan, game.DemandOptionKeepOrChangeTarget, finalized)
	}
	return pendingDemandChooser(ctx, q, plan, game.DemandOptionKeepOrChangeTarget, finalized)
}

// requireDemandAimSettled writes a 409 and returns false while a Make Demands
// keep_or_change_target winner still has to settle the aim of a Propose Duel or
// Clandestinely Liaise. Every first-step route of those plans calls it, so the
// wait the Waiting On bar shows is a wait the server enforces.
func requireDemandAimSettled(w http.ResponseWriter, r *http.Request, q *dbgen.Queries, plan *dbgen.Plan) bool {
	if !demandAimSettlesFirst(plan.PlanType) {
		return true
	}
	if pendingDemandRetargetChooser(r.Context(), q, plan) == 0 {
		return true
	}
	respondErr(w, http.StatusConflict, "the Make Demands winner has not yet settled where this plan is aimed")
	return false
}

// demandAimLocked reports whether a Propose Duel or Clandestinely Liaise has
// begun its first step, so its aim can no longer change. Once locked the
// retarget form and route close for everyone, a preparer who won the option
// included. A plan that has not started resolving has no phase yet (the struct
// exists from preparation, the phase is set in OnResolve), so an empty phase
// means "not begun". For a duel a stake already laid also locks it, even though
// the duel stays in setup until both sides have staked and champion election is
// optional: re-aiming then would strand that stake. On a database error it
// answers "locked", the safe side for a one-way change.
func demandAimLocked(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, resData *ResolutionData) bool {
	switch plan.PlanType { //nolint:exhaustive // only the two aim-first plans lock
	case model.PlanProposeDuel:
		d := resData.Duel
		if d == nil {
			return false
		}
		if (d.Phase != "" && d.Phase != duelPhaseSetup) || d.PreparerChampionDeclared || d.TargetChampionDeclared {
			return true
		}
		stakes, err := q.ListDuelStakesByPlan(ctx, plan.ID)
		return err != nil || len(stakes) > 0
	case model.PlanClandestinelyLiaise:
		l := resData.Liaise
		return l != nil && l.Phase != "" && l.Phase != LiaiseTogetherAtLast
	default:
		return false
	}
}

// pendingDemandChooser is the body shared by the two pre-roll demand-option
// gates above: the winner of option holds up plan's roll until finalized flips.
// Returns 0 when there is no demand, no winner, the winner is the plan's own
// preparer (no handoff), they have already finalized, or the roll is closed.
func pendingDemandChooser(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	option string,
	finalized bool,
) int64 {
	winnerID := pendingDemandWinner(ctx, q, plan, option, finalized)
	if winnerID == 0 {
		return 0
	}
	// Only while the target plan's roll is still open: the winner can act only
	// during the pre-roll window, and once the roll resolves the gate is moot.
	roll, err := q.GetDiceRollByPlanID(ctx, &plan.ID)
	if err != nil || !rollIsOpen(&roll) {
		return 0
	}
	return winnerID
}

// pendingDemandWinner is the roll-independent half of pendingDemandChooser: the
// option's winner when they are somebody other than the plan's preparer and have
// not finalized yet, else 0.
func pendingDemandWinner(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	option string,
	finalized bool,
) int64 {
	_, winners, err := DemandWinnersForTargetPlan(ctx, q, plan)
	if err != nil || winners == nil {
		return 0
	}
	winnerID := winners[option]
	if winnerID == 0 || winnerID == plan.PreparerID || finalized {
		return 0
	}
	return winnerID
}

// pendingDemandRollBlockers returns every Make Demands option winner who still
// owes a pre-roll decision on this (target) plan's open roll, and therefore
// keeps it from resolving: the control_leverage winner and the
// keep_or_change_target winner. Empty when nobody is holding the roll.
//
// The roll's stage machine only needs the set, not which option each blocker
// holds — seedRollParticipants seeds them unready, runAutoReadySweep refuses to
// auto-ready them, and advanceToLeverage refuses to short-circuit past them.
func pendingDemandRollBlockers(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) map[int64]bool {
	blockers := map[int64]bool{}
	if id := pendingControlLeverageChooser(ctx, q, plan); id != 0 {
		blockers[id] = true
	}
	if id := pendingDemandRetargetChooser(ctx, q, plan); id != 0 {
		blockers[id] = true
	}
	return blockers
}

// mdTargetHasPreparerRoll reports whether a demand target of this plan type
// resolves through a dice roll of the target *preparer's* own — the thing the
// two pre-roll demand options (control_leverage, keep_or_change_target) attach
// to. Three target types have none, and the option that draws them is inert
// (audit D7):
//
//   - Host Festivity: the host never rolls. Every roll carrying a festivity
//     plan_id belongs to a *guest* (plan_host_festivity.go). GetDiceRollByPlanID
//     is ORDER BY created_at DESC LIMIT 1 over that plan_id, so without this
//     guard a control_leverage winner would block the first guest's roll and
//     /demand-leverage would spend the host's assets into it as interference.
//   - Propose Duel: the final roll is built straight from the accumulated bout
//     dice (plan_propose_duel_bouts.go), bypassing createPlanRoll and therefore
//     seedRollParticipants — so there are no participant rows to ready, and
//     leveraging into a duel result is wrong under the rules anyway.
//   - Clandestinely Liaise: no roll at all, ever.
//
// The rules already expect the four options to land unevenly ("They'll each
// have a different impact depending on which plan is being targeted… at least
// two of them should be juicy"), so an inert option is a legitimate outcome.
// An option that misfires or 500s is not.
func mdTargetHasPreparerRoll(t model.PlanType) bool {
	return t != model.PlanHostFestivity &&
		t != model.PlanProposeDuel &&
		t != model.PlanClandestinelyLiaise
}

// DemandWinnersForTargetPlan returns the resolved made demand (if any) that
// targets the given plan, along with its decoded option-winners map. Returns
// (nil, nil, nil) if no such demand exists. Used by target-plan integration
// paths (leverage, retarget, perform-steps) to check who — if anyone — has
// won a given demand option against this plan.
func DemandWinnersForTargetPlan(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
) (*dbgen.Plan, game.DemandOptionWinners, error) {
	demands, err := q.GetPlansTargeting(ctx, &plan.ID)
	if err != nil {
		return nil, nil, fmt.Errorf("look up demands targeting plan %d: %w", plan.ID, err)
	}
	for i := range demands {
		d := demands[i]
		if d.Status != model.PlanResolved {
			continue
		}
		if d.Result == nil || *d.Result != makeOutcome {
			continue
		}
		if len(d.DemandOptionWinners) == 0 {
			continue
		}
		var winners game.DemandOptionWinners
		if err := json.Unmarshal(d.DemandOptionWinners, &winners); err != nil {
			return nil, nil, fmt.Errorf("decode demand_option_winners for plan %d: %w", d.ID, err)
		}
		return &d, winners, nil
	}
	return nil, nil, nil
}
