// The plans: preparing, resolving and every step between.

import type { Plan } from '#lib/api/index.js';
import type { WSContext } from './context.js';

/**
 * Mirror a plan onto the public record's per-row plan list so its chip
 * appears/updates without a full reload. `row_number` is null while a
 * variable-delay plan (Make War / Clandestinely Liaise) awaits its delay
 * reveal; the reveal closing assigns the real row and re-broadcasts the plan,
 * so we upsert into the assigned row and drop any stale copy from another row.
 */
export function upsertPlanIntoRecord(ctx: WSContext, plan: Plan) {
	if (plan.row_number == null) return;
	const targetRow = plan.row_number;
	ctx.recordRows = ctx.recordRows.map((row) => {
		const without = row.plans.filter((p) => p.id !== plan.id);
		if (row.row_number === targetRow) {
			// Insert by row_order so the live record matches resolution order
			// (and a reload, which sorts by row_order). Appending instead would
			// show plans in arrival order — e.g. a Make Demands plan slotted in
			// before its target, or a delay-reveal war landing on a busy row,
			// would display out of sequence until the next full reload.
			return { ...row, plans: [...without, plan].sort((a, b) => a.row_order - b.row_order) };
		}
		// Leave untouched rows referentially stable to avoid needless rerenders.
		return without.length === row.plans.length ? row : { ...row, plans: without };
	});
}
