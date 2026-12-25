// rollOwnership.ts — which plan a roll belongs to.
//
// The table keeps ONE active roll per row, and several plans can share a row (a
// Host Festivity spawns a Propose Duel on its own row). So the roll the page holds is
// not always the roll of the plan on screen: a duel must not show, or read an outcome
// from, the festivity guest's resolved roll. PlanPanel is where the roll is handed to
// a plan's panel, so it asks here what that panel may see.

import type { DiceRoll, Plan } from '#lib/api/index.js';
import { parseResolutionData } from '#lib/components/plans/shared.js';

/** The roll, only if it is the plan's own (its `plan_id` is the plan). Anything else
 *  — a roll with no plan, another plan's — is not this plan's to read. */
export function rollOwnedBy(roll: DiceRoll | null | undefined, plan: Plan | null | undefined): DiceRoll | null {
	return roll != null && plan != null && roll.plan_id === plan.id ? roll : null;
}

/** Whether the plan's card may DRAW this roll: its own, the roll of a
 *  counter-propaganda that answers it, or any roll that is still open. A counter-propaganda rolls while the plan it
 *  answers still owes steps, and the table sees that roll in the parent's card — it
 *  has no card of its own for anyone but its preparer. It is drawn, but never read:
 *  its outcome is the counter's, not the parent's. A RESOLVED roll that is no one's
 *  here (another plan's, one with no plan) is a finished step of something else: not drawn. */
export function rollDrawnOn(roll: DiceRoll | null | undefined, plan: Plan | null | undefined, plans: Plan[]): boolean {
	if (roll == null || plan == null) return false;
	// An open roll is always drawn. The card claims the roll step on mount, so the page
	// does not draw it below; a roll the card refused would be drawn nowhere, and its
	// leverage and Ready controls would be gone with nobody able to close it. It is
	// drawn, but the plan still cannot read its outcome (rollOwnedBy).
	if (roll.outcome == null) return true;
	if (roll.plan_id == null) return false;
	if (roll.plan_id === plan.id) return true;
	const rolling = plans.find((p) => p.id === roll.plan_id);
	return (
		rolling != null &&
		rolling.plan_type === 'spread_propaganda' &&
		parseResolutionData(rolling).spread_propaganda?.original_plan_id === plan.id
	);
}
