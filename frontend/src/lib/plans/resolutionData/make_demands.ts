// make_demands.ts — typed resolution_data view for Make Demands.

import type { DiceRoll, Plan } from '#lib/api/index.js';
import { parseResolutionData } from '#lib/components/plans/shared.js';

export interface DraftChoice {
	player_id: number;
	option: string;
}

export interface MakeDemandsResolutionData {
	/** The demand's own narration (why the demander wants control and how they are taking
	 *  it) has been said and the roll opened. Named "narration", not "pre-roll": the
	 *  control-leverage and keep-or-change windows are Make Demands' "pre-roll", on the
	 *  TARGET plan's roll. Absent on a demand that rolled before the step existed, so
	 *  "past it" is read by `demandNarrationOpen`, never from this flag alone. */
	narration_done?: boolean;
	/** The roll's recorded outcome, written the moment the dice land. */
	outcome?: 'make' | 'mar';
	draft_choices?: DraftChoice[];
	counter_demand_placed?: boolean;
}

export function parseMakeDemandsData(
	plan: Plan | null | undefined
): MakeDemandsResolutionData {
	return parseResolutionData(plan).make_demands ?? {};
}

/**
 * Whether the demand is waiting on its narration, from the stored state alone: it is
 * resolving and nothing says it is past that point. A roll for the plan, a recorded
 * outcome, a draft pick or a placed counter each do, so a demand that was parked
 * mid-resolution before the step existed (its roll already made, no flag) is never
 * pulled back into a narration. Mirrors the server's mdNarrationOpen
 * (handler/plan_make_demands_narration.go), which also reads the roll table; a client
 * is told of a roll by `roll` (the plan's own open or last roll), so `roll` must be
 * the plan's, not another plan's (`ownRoll`).
 */
export function demandNarrationOpen(plan: Plan, roll: DiceRoll | null): boolean {
	if (plan.status !== 'resolving' || roll != null) return false;
	const rd = parseResolutionData(plan);
	if (rd.reaim?.owed) return false;
	const md = rd.make_demands ?? {};
	return !(md.narration_done || md.outcome || (md.draft_choices ?? []).length > 0 || md.counter_demand_placed);
}
