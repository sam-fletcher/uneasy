// demandLine.ts
// The demand as one finished line on the plan it was made against: who holds each of the four
// draws, and which of them do nothing on this plan. Pure, so the words and the order are tested
// without mounting anything. A record, so it names players and never says "you" (design
// principle 10); who it says it of is the same on every screen.
//
// Source: the owner's ruling "A demand on someone else's plan" (docs/decisions/screen-anatomy/),
// boards ST2-00 to ST2-03: the four draws in the order of the open list (choices, assets,
// leverage, target), a draw that does nothing here reads "N/A" open and is left out of the shut
// sentence, and the Make Demands winner's draws are joined with "and".

import type { Plan } from '#lib/api/index.js';
import { activeDemandAgainst, demandOptionInertReason, demandWinnersFromPlan, type DemandOption } from '../shared';

/** The four draws, in the order the open line lists them. */
export const DEMAND_ROWS = [
	{ option: 'perform_steps', label: 'Choices after the roll', clause: 'choices' },
	{ option: 'keep_assets', label: 'Keeps the assets', clause: 'assets' },
	{ option: 'control_leverage', label: 'Leverage on the roll', clause: 'leverage' },
	{ option: 'keep_or_change_target', label: 'The target', clause: 'target' },
] as const satisfies readonly { option: DemandOption; label: string; clause: string }[];

export type DemandClause = (typeof DEMAND_ROWS)[number]['clause'];

export interface DemandLineRow {
	clause: DemandClause;
	label: string;
	/** The player who drew it. */
	holderID: number;
	/** The draw does nothing on this plan. */
	na: boolean;
}

export interface DemandLineFacts {
	/** The Make Demands winner: whose demand it is. */
	demanderID: number;
	rows: DemandLineRow[];
	/** The draws the demander holds that do something here, in the open list's order. Empty: "nothing changes here". */
	demanderClauses: DemandClause[];
}

/** The line's facts for `plan`, or null when no demand has been made against it or the draft is not finished.
 *  `handPlanID` is for a hand's card: when the hand sits somewhere else than on the demanded plan (a
 *  festival duel's plan, or null for a delayed newcomer's arrival, which is no plan's step), only
 *  keep-assets reaches it, so the other draws do nothing there. */
export function demandLineFacts(
	plan: Plan,
	plans: Plan[],
	handPlanID: number | null = plan.id,
): DemandLineFacts | null {
	const demand = activeDemandAgainst(plan, plans);
	if (!demand) return null;
	const winners = demandWinnersFromPlan(demand);
	const rows: DemandLineRow[] = [];
	for (const r of DEMAND_ROWS) {
		const holderID = winners[r.option];
		if (holderID == null) return null; // the draft is not finished
		rows.push({
			clause: r.clause,
			label: r.label,
			holderID,
			na:
				(handPlanID !== plan.id && r.option !== 'keep_assets') ||
				demandOptionInertReason(r.option, plan.plan_type) != null,
		});
	}
	const demanderID = demand.preparer_id;
	return {
		demanderID,
		rows,
		demanderClauses: rows.filter((r) => r.holderID === demanderID && !r.na).map((r) => r.clause),
	};
}
