// rollOutcomes.ts — "What can happen?" before the roll, on the roll's sheet: the same Make and Mar
// lists each plan shows on Play (DECISIONS "The roll's sheet").

import type { Asset, Plan, Player } from '#lib/api/index.js';
import { EC_BUFFET_TABS } from '#lib/components/plans/courtiers/shared.js';
import { FESTIVITY_BUFFET } from '#lib/components/plans/festivity/options.js';
import { BUFFET_TABS as HISTORIES } from '#lib/components/plans/histories/shared.js';
import { MI_BUFFET_TABS } from '#lib/components/plans/introductions/shared.js';
import { BUFFET_TABS as PROPAGANDA } from '#lib/components/plans/propaganda/shared.js';
import { rumorBuffetBeforeRoll } from '#lib/components/plans/rumors/shared.js';
import { BUFFET_TABS as SEEK } from '#lib/components/plans/seek/shared.js';
import type { BuffetTab } from '#lib/components/plans/shared/Buffet.svelte';
import { DECREE_BUFFET, DEMANDER_SLOT, TARGET_SLOT, demandBuffet } from '#lib/plans/buffets.js';

export interface Outcomes {
	tabs: BuffetTab[];
	/** Who fills each `{name}` slot in the tabs' text. */
	slots: { players: Player[]; assets: Asset[]; ids?: Record<string, number | null> };
}

export function rollOutcomes(plan: Plan, plans: Plan[], players: Player[], assets: Asset[]): Outcomes | null {
	const slots = { players, assets };
	const of = (tabs: BuffetTab[]) => ({ tabs, slots });
	switch (plan.plan_type) {
		case 'seek_answers':
			return of(SEEK);
		case 'chronicle_histories':
			return of(HISTORIES);
		case 'spread_propaganda':
			return of(PROPAGANDA);
		case 'spread_rumors':
			return of(rumorBuffetBeforeRoll(plan, assets));
		case 'exchange_courtiers':
			return of(EC_BUFFET_TABS);
		case 'make_introductions':
			return of(MI_BUFFET_TABS);
		case 'propose_decree':
			return of(DECREE_BUFFET);
		case 'host_festivity':
			return of(FESTIVITY_BUFFET);
		case 'make_demands': {
			const target = plans.find((p) => p.id === plan.targeted_plan_id);
			if (!target) return null;
			return {
				tabs: demandBuffet(target.plan_type, { demander: DEMANDER_SLOT, target: TARGET_SLOT }),
				slots: { ...slots, ids: { demander: plan.preparer_id, target: target.preparer_id } },
			};
		}
		default:
			return null;
	}
}
