// shared.ts
// The facts about one Make Demands plan that more than one step reads — the target plan,
// whose turn it is to pick in the draft, which options are left and what each does
// against this target, who holds what, and whether the demand can be completed. Worked
// out once from the plan context and the plan and handed to each step as `scene`.
//
// Plain data, no runes: the panel calls it inside a template `{const}` tag, so it is
// recomputed whenever the context or the plan changes, as the `$derived`s it replaces
// were.

import type { Plan } from '#lib/api/index.js';
import {
	parseResolutionData,
	demandedPlanIDs,
	DEMAND_OPTIONS,
	DEMAND_OPTION_LABELS,
	draftOptionViews,
	type DemandOption,
	type DraftOptionView,
} from '../shared';
import { TARGET_SLOT, demandOptionLine } from '#lib/plans/buffets.js';
import type { PlanContext } from '../types';

// The labels read "Title — what it does". A card gives the title a line of its
// own and the effect the smaller line under it; a finished pick is the title.
export function optionParts(opt: DemandOption): { title: string; effect: string } {
	const [title, ...rest] = DEMAND_OPTION_LABELS[opt].split(' — ');
	const effect = rest.join(' — ');
	return { title, effect: effect.charAt(0).toUpperCase() + effect.slice(1) };
}

/** One card of the draft: an option's view, and who holds it once it is taken. */
export interface DraftCard extends DraftOptionView {
	takenBy: number | null;
}

export function demandScene(ctx: PlanContext, plan: Plan) {
	const { rankings, currentPlayerID, plans, rollOutcome } = ctx;

	const rd = parseResolutionData(plan).make_demands ?? {};
	const draftChoices = rd.draft_choices ?? [];
	const counterPlaced = rd.counter_demand_placed ?? false;
	const draftComplete = draftChoices.length === 4;

	const targetPlan = plan.targeted_plan_id == null ? null : (plans.find((p) => p.id === plan.targeted_plan_id) ?? null);

	function powerRank(playerID: number | null | undefined): number | null {
		if (playerID == null) return null;
		return rankings.find((r) => r.category === 'power' && r.player_id === playerID)?.rank ?? null;
	}

	// Higher power rank (lower rank number) picks first.
	let draftOrder: number[] = [];
	if (targetPlan) {
		const dID = plan.preparer_id;
		const tID = targetPlan.preparer_id;
		const dRank = powerRank(dID);
		const tRank = powerRank(tID);
		draftOrder = dRank == null || tRank == null ? [dID, tID] : dRank < tRank ? [dID, tID] : [tID, dID];
	}

	const nextPickerID = draftComplete ? null : (draftOrder[draftChoices.length % 2] ?? null);
	const amNextPicker = currentPlayerID != null && currentPlayerID === nextPickerID;

	const taken = new Set(draftChoices.map((c) => c.option));
	const remainingOptions: DemandOption[] = DEMAND_OPTIONS.filter((o) => !taken.has(o));

	// Options that would do nothing against this target are shown, greyed, with
	// the reason — see draftOptionViews for when they stay pickable.
	const optionViews = targetPlan
		? draftOptionViews(remainingOptions, targetPlan.plan_type)
		: remainingOptions.map((option) => ({ option, reason: null, disabled: false }));
	const allRemainingInert = optionViews.length > 0 && optionViews.every((v) => v.reason != null);

	const winners: Partial<Record<DemandOption, number>> = {};
	for (const c of draftChoices) {
		if ((DEMAND_OPTIONS as string[]).includes(c.option)) {
			winners[c.option as DemandOption] = c.player_id;
		}
	}

	// All four options in the draft's fixed order, so a taken one keeps its place: greyed and
	// disabled, with who holds it. An untaken one is the view `optionViews` gives it.
	const draftCards: DraftCard[] = DEMAND_OPTIONS.map((option) => {
		const holder = winners[option];
		if (holder != null) return { option, reason: null, disabled: true, takenBy: holder };
		const view = optionViews.find((v) => v.option === option);
		return { option, reason: view?.reason ?? null, disabled: view?.disabled ?? false, takenBy: null };
	});

	// What an option does against THIS target, or that it does nothing and why: the same line as the
	// "What can happen" before the dice. The generic effect is only the fallback for a target plan that
	// is not on this client. The picker and a watcher's mirror both say it with this. The target's
	// name is a `{target}` slot, which <SlotText> draws as a <PlayerName> (`slotIDs` fills it).
	function optionLine(opt: DemandOption): string {
		return targetPlan ? demandOptionLine(opt, targetPlan.plan_type, TARGET_SLOT) : optionParts(opt).effect;
	}
	const slotIDs = {
		demander: plan.preparer_id ?? null,
		target: targetPlan?.preparer_id ?? null,
	};

	// Counter-demand (mar) may target only the original demander's plans (per spec)
	// — and only their currently unresolved, non-Make-War, non-self plans (the
	// usual demand-target rules, applied with the *target preparer* as the
	// nominal player). The "Defer" option attaches the counter to the next
	// plan the original demander prepares.
	let counterTargetablePlans: Plan[] = [];
	if (targetPlan) {
		const targetedSet = demandedPlanIDs(plans);
		counterTargetablePlans = plans.filter(
			(p) =>
				p.preparer_id === plan.preparer_id && // original demander's plans only
				p.plan_type !== 'make_war' &&
				p.plan_type !== 'make_demands' &&
				p.status !== 'resolved' &&
				p.status !== 'cancelled' &&
				!targetedSet.has(p.id),
		);
	}
	const amCounterTarget = targetPlan != null && currentPlayerID === targetPlan.preparer_id;

	// Gated on the ROLL outcome, not plan.result: plan.result stays null for the
	// whole of a plan's 'resolving' life (the server writes it in the same
	// statement that marks the plan resolved), so gating on it meant this button
	// never rendered and the demand could never be completed. The backend's
	// CanComplete had the same bug and now reads the outcome recorded in
	// resolution_data — see adr/MAKE_DEMANDS_AUDIT.md, D1.
	const canComplete = rollOutcome === 'make' ? draftComplete : rollOutcome === 'mar' ? counterPlaced : false;

	return {
		draftChoices,
		counterPlaced,
		draftComplete,
		targetPlan,
		nextPickerID,
		amNextPicker,
		optionViews,
		draftCards,
		allRemainingInert,
		winners,
		optionLine,
		slotIDs,
		counterTargetablePlans,
		amCounterTarget,
		canComplete,
	};
}

export type DemandScene = ReturnType<typeof demandScene>;

/** Which body the panel draws under its card, read by its `{#if}` chain: the card settles the next one
 *  in when this changes right after the viewer's own move (shared/StepCell.svelte). '' is none of its
 *  own, as while the dice are out. A finished pick leaves it as it was. */
export function demandBody(narrating: boolean, rollOutcome: 'make' | 'mar' | null) {
	if (narrating) return 'cast';
	if (rollOutcome === 'make') return 'draft';
	return rollOutcome === 'mar' ? 'counter' : '';
}
