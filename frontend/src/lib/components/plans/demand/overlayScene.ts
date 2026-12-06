// overlayScene.ts
// The facts about one demand's hold on one plan that more than one part of the demand
// overlay reads — who won each of the four options, who makes the preparer's choices, whether
// the roll or the plan is held for the retarget winner, which forms to show. Worked out once
// and handed to the banner and the two forms as `scene`.
//
// Plain data, no runes: the overlay builds it in a `$derived`, so it is recomputed whenever
// its inputs change, as the individual `$derived`s it replaces were.

import type { DiceRoll, Plan } from '#lib/api/index.js';
import { performStepsWording } from '#lib/plans/buffets.js';
import {
	activeDemandAgainst,
	demandWinnersFromPlan,
	planActors,
	parseResolutionData,
	targetHasPreparerRoll,
	demandOptionInertReason,
	targetIsRetargetable,
	aimSettlesFirst,
	demandAimLocked,
} from '../shared';

export function overlayScene(a: {
	plan: Plan;
	plans: Plan[];
	currentPlayerID: number | null;
	ownStakeLaid: boolean;
	/** The page's active roll (the overlay reads it from context). */
	activeRoll: DiceRoll | null;
}) {
	const { plan, plans, currentPlayerID, ownStakeLaid, activeRoll } = a;

	const demand = activeDemandAgainst(plan, plans);
	const winners = demand ? demandWinnersFromPlan(demand) : {};

	const amKeepOrChangeTargetWinner = currentPlayerID != null && winners.keep_or_change_target === currentPlayerID;
	const amControlLeverageWinner = currentPlayerID != null && winners.control_leverage === currentPlayerID;
	// Who makes the preparer's choices and who receives what they would gain: the one
	// helper every panel uses, so this banner and the panels' own lines cannot disagree.
	const actors = planActors(plan, plans);
	const amDecider = currentPlayerID != null && actors.deciderID === currentPlayerID;

	const draftComplete =
		demand != null &&
		winners.control_leverage != null &&
		winners.keep_or_change_target != null &&
		winners.keep_assets != null &&
		winners.perform_steps != null;

	// Whether this target resolves through a roll of its own preparer's. When it
	// doesn't (Host Festivity, Propose Duel, Clandestinely Liaise) the
	// control_leverage option has nothing to attach to and the server refuses it —
	// the rules expect the four options to land unevenly, so say "dud" plainly
	// rather than offering a picker that 409s.
	const targetRolls = targetHasPreparerRoll(plan.plan_type);

	// The two pre-roll finalize flags, written on THIS plan's resolution_data by
	// /demand-leverage and /demand-retarget. Until each flips, its winner is
	// seeded unready and holds the roll open.
	const targetResData = parseResolutionData(plan);
	const leverageFinalized = targetResData.demand_leverage_finalized === true;
	const retargetFinalized = targetResData.demand_retarget_finalized === true;

	// Whether this plan's own roll has landed. The server refuses both forms
	// once it has (409), so they go with it. A roll that isn't in hand yet counts
	// as open: the retarget route also serves the window before the roll exists.
	const ownRoll = activeRoll != null && activeRoll.plan_id === plan.id ? activeRoll : null;
	const rollClosed = ownRoll != null && ownRoll.outcome != null;
	const rollOpen = ownRoll != null && ownRoll.outcome == null;

	// A winner who is also the plan's preparer has no hand-off: the server never
	// holds the roll for them. They still get the retarget form (the route accepts
	// them, and it is their only way to re-aim), without the "roll waits" copy;
	// their own leverage goes through the ordinary leverage button, so no picker.
	const winnerIsPreparer = (id: number | null | undefined) => id === plan.preparer_id;
	const retargetable = targetIsRetargetable(plan.plan_type);
	const settlesFirst = aimSettlesFirst(plan.plan_type);
	// What the Make Demands winner holds up while they have not decided: the roll on a plan that
	// has one of the preparer's own, the plan's first step on a duel or liaison.
	const retargetHoldsRoll =
		retargetable && !settlesFirst && targetRolls && !winnerIsPreparer(winners.keep_or_change_target);
	const retargetHoldsPlan = settlesFirst && !winnerIsPreparer(winners.keep_or_change_target);
	// A duel or liaison closes its aim for good once the Make Demands winner has settled it (or,
	// for a preparer who won it, once the first step has begun).
	const aimClosed =
		settlesFirst &&
		(demandAimLocked(plan, ownStakeLaid) || (retargetFinalized && !winnerIsPreparer(winners.keep_or_change_target)));
	const showRetargetForm =
		amKeepOrChangeTargetWinner &&
		retargetable &&
		(plan.status === 'pending' || plan.status === 'resolving') &&
		!rollClosed &&
		!aimClosed;
	const showLeverageForm =
		amControlLeverageWinner &&
		!winnerIsPreparer(winners.control_leverage) &&
		plan.status === 'resolving' &&
		!rollClosed &&
		// The route 409s with no open roll; a target with no roll of its own gets
		// the "dud" note instead of a picker, so it needs none.
		(!targetRolls || rollOpen);
	// Seek Answers and Chronicle Histories give their preparer no assets, so
	// there is nothing for the keep_assets winner to take.
	const keepAssetsLive = demandOptionInertReason('keep_assets', plan.plan_type) == null;
	// The perform-steps sentence, the same one the option picker reads (buffets.ts). Its
	// preparer is named with PlayerName, and its subject is "You" or the Make Demands winner's name.
	const stepsWording = performStepsWording(plan.plan_type);

	return {
		demand,
		winners,
		actors,
		amDecider,
		draftComplete,
		targetRolls,
		leverageFinalized,
		retargetFinalized,
		rollClosed,
		retargetable,
		retargetHoldsRoll,
		retargetHoldsPlan,
		aimClosed,
		showRetargetForm,
		showLeverageForm,
		keepAssetsLive,
		stepsWording,
	};
}

export type OverlayScene = ReturnType<typeof overlayScene>;
