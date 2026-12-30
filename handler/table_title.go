package handler

// handler/table_title.go — what a table's title names in the Main Event.
//
// A table has one title, shown in its title bar and on the profile page's row
// for it: "Row 6 · Seek Answers", "Row 6 · Prepare", "Prologue · Round 2",
// "Lobby", "Game Over". The words are built client-side from a handful of
// fields (frontend/src/lib/table/tableTitle.ts); this file picks the ones that are not
// plain columns of the games row: which step of the row the table is on, and,
// when that step is a plan, which plan.
//
// The rule (owner, 2026-12-25; docs/decisions/screen-anatomy/
// the-title-names-the-rows-step.md): the title names the step of the row, never
// something smaller happening inside that step, so a dice roll or a delay reveal
// keeps its step's title. The one exception is a whole plan resolving inside
// another, which names both, the outer plan first. "Row 6" alone is for when
// nobody has anything to do.
//
// The choice is made here, once, from the row state the gates have just decided,
// and attached to it (RowState.TitleStep, TitlePlanType, TitleOuterPlanType),
// which the table page already receives live and which the profile list already
// computes per table. There is deliberately no client-side twin, and no second
// copy of the gate order.

import (
	"context"
	"slices"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// titleStepFor is the step of the row a row-state kind belongs to. "" is for
// phase_not_main_event alone: every other kind has a step, so that no title
// falls back to a bare "Row 6" for want of one. The switch has no default, so a
// kind added to model fails the linter here until it is given a step.
//
// Two kinds the server moves on from by itself, which a player sees only if
// that move fails (both this session's choice): plan_pending names the plan,
// which is still to be resolved, and finale_row_complete is row_over, drawn as
// a bare "Row 13", since nobody has anything left to do.
//
// An open dice roll is a plan's: every interactive roll is made by one
// (createPlanRoll, the festivity's guest rolls and the duel's last roll). A
// Shake-Up's rolls are no part of the Main Event.
func titleStepFor(kind model.RowStateKind) model.TitleStep {
	switch kind {
	case model.RowStateAwaitBattleCost,
		model.RowStateAwaitSurrenderClaim:
		return model.TitleStepWar

	case model.RowStatePlanPending,
		model.RowStatePlanResolving,
		model.RowStateAwaitDiceRoll,
		model.RowStateAwaitDemandCounter,
		model.RowStateAwaitDemandDraftPick,
		model.RowStateAwaitDemandLeverage,
		model.RowStateAwaitDemandRetarget,
		model.RowStateAwaitPlanReAim,
		model.RowStateAwaitFestivityGuestTurn,
		model.RowStateAwaitFestivityChallengeResponse,
		model.RowStateAwaitDuelStaking,
		model.RowStateAwaitDuelBout,
		model.RowStateAwaitTakeConsent,
		model.RowStateAwaitQuestionAnswer,
		model.RowStateLiaiseResolving,
		model.RowStateAwaitCourtierResponse,
		model.RowStateAwaitIntroductionsMarginalia,
		model.RowStateAwaitChronicleChoices,
		model.RowStateAwaitCounterPropaganda:
		return model.TitleStepPlan

	case model.RowStateAwaitLateArrival:
		return model.TitleStepArrival

	case model.RowStateSceneSetting,
		model.RowStateSceneActive:
		return model.TitleStepScene

	// The step after the scene. A delay reveal is the preparer's step still in
	// flight: the plan is not on a row yet.
	case model.RowStatePostSceneAction,
		model.RowStateAwaitDelayReveal:
		return model.TitleStepPrepare

	case model.RowStateAwaitMainCharacterChoice:
		return model.TitleStepMainCharacter

	case model.RowStateAwaitEndgameVote:
		return model.TitleStepEndingVote

	case model.RowStateFinaleRowComplete:
		return model.TitleStepRowOver

	case model.RowStatePhaseNotMainEvent:
		return ""
	}
	return ""
}

// setRowTitle fills the row state's title fields from the kind the gates chose
// and the same snapshot they read, so a state and its title can never describe
// two different moments.
func setRowTitle(ctx context.Context, rs *model.RowState, reads *rowStateReads) {
	step := titleStepFor(rs.Kind)
	if step != model.TitleStepPlan {
		rs.TitleStep = step
		return
	}
	// The plan the gates named. A dice roll's state names the roll instead, and
	// the roll names its plan.
	planID := rs.PlanID
	if rs.Kind == model.RowStateAwaitDiceRoll && reads.OpenRoll != nil {
		planID = reads.OpenRoll.PlanID
	}
	i := slices.IndexFunc(reads.Plans, func(p dbgen.Plan) bool { return planID != nil && p.ID == *planID })
	if i < 0 {
		// Nothing makes such a state. No step, so the title is the bare row.
		loggerFromContext(ctx).ErrorContext(ctx, "row title: no plan for a plan's step", "kind", rs.Kind)
		return
	}
	plan := reads.Plans[i]
	rs.TitleStep = step
	rs.TitlePlanType = &plan.PlanType
	if outer := planAround(plan, reads.Plans); outer != nil {
		rs.TitleOuterPlanType = &outer.PlanType
	}
}

// planAround is the plan that inner is resolving inside, or nil: the one
// resolving plan paused for this very one (planSuspendedByNested), which today
// is a Host Festivity under the duel accepted at it. A Propose Duel prepared the
// ordinary way has none, whatever else is resolving.
func planAround(inner dbgen.Plan, plans []dbgen.Plan) *dbgen.Plan {
	for i := range plans {
		if plans[i].Status == model.PlanResolving && planSuspendedByNested(&plans[i], []dbgen.Plan{inner}) {
			return &plans[i]
		}
	}
	return nil
}
