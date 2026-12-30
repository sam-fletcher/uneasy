// rollWords.ts — the head of the roll's sheet: its title and the words the plan is about (DECISIONS
// "The roll's sheet", "What it says").
//
// The words are quoted under the label Play gives them BEFORE the roll, and as they stood then:
// Spread Rumors' label turns to "The rumor that backfired" on a mar, and a council amends a decree's
// text, so either could give the result away, on a first look or a later one. A plan with nothing to
// quote shows its preparation line. Names are slots (lib/slotText.ts). Pure.

import type { DiceRoll, Plan } from '#lib/api/index.js';
import { PLAN_SHORT } from '#lib/components/plans/shared.js';
import { parseProposeDecreeData } from '#lib/plans/resolutionData/propose_decree.js';
import { parseSpreadPropagandaData } from '#lib/plans/resolutionData/spread_propaganda.js';
import { parseSpreadRumorsData } from '#lib/plans/resolutionData/spread_rumors.js';
import { assetSlot, playerSlot, possessiveSlot } from '#lib/slotText.js';

/** "The roll · Seek Answers"; at a festivity, where several guests roll in one plan, whose it is. */
export function rollTitle(plan: Plan, roll: DiceRoll): string {
	const whose = plan.plan_type === 'host_festivity' ? `${possessiveSlot(playerSlot(roll.actor_id))} roll` : 'The roll';
	return `${whose} · ${PLAN_SHORT[plan.plan_type]}`;
}

export type RollWords = { label: string; text: string } | { line: string };

/** "bob prepared Make Demands against alice's Seek Answers (row 5)", as the plan's card says it. */
function preparationLine(plan: Plan, plans: Plan[]): string {
	const line = `${playerSlot(plan.preparer_id)} prepared ${PLAN_SHORT[plan.plan_type]}`;
	if (plan.plan_type === 'make_demands') {
		const target = plans.find((p) => p.id === plan.targeted_plan_id);
		if (!target) return line;
		const row = target.row_number == null ? '' : ` (row ${target.row_number})`;
		return `${line} against ${possessiveSlot(playerSlot(target.preparer_id))} ${PLAN_SHORT[target.plan_type]}${row}`;
	}
	if (plan.plan_type === 'exchange_courtiers' && plan.target_player_id != null && plan.target_asset_id != null) {
		return `${line} for ${possessiveSlot(playerSlot(plan.target_player_id))} ${assetSlot(plan.target_asset_id)}`;
	}
	return line;
}

export function rollWords(plan: Plan, plans: Plan[]): RollWords {
	const preparer = playerSlot(plan.preparer_id);
	const notes = (plan.preparation_notes ?? '').trim();
	const quote = (label: string, text: string | undefined): RollWords | null =>
		text?.trim() ? { label, text: text.trim() } : null;

	const words = ((): RollWords | null => {
		switch (plan.plan_type) {
			case 'seek_answers':
				// The question has no label on Play, so here it gets one.
				return quote(`${preparer} asks`, notes);
			case 'spread_propaganda':
				return (
					quote('The message', parseSpreadPropagandaData(plan).pre_roll_text) ??
					quote('The message, as prepared', notes)
				);
			case 'spread_rumors':
				return quote('The rumor', parseSpreadRumorsData(plan).rumor_text) ?? quote('The rumor', notes);
			case 'propose_decree': {
				const pd = parseProposeDecreeData(plan);
				// A debate opened before its words were kept has none: the law's own are still those until
				// someone amends it.
				const asDebated = pd.debate_text ?? ((pd.amended_by ?? []).length === 0 ? pd.law_text : undefined);
				return quote(`${preparer} proposes`, asDebated);
			}
			default:
				return quote(preparer, notes);
		}
	})();

	return words ?? { line: preparationLine(plan, plans) };
}
