// demandHand.ts
// Whether a plan shows the red demand hand beside the picks that give its preparer an asset, and
// whose demand it is. Pure, so the rule is tested without mounting anything.
//
// The rule (owner, docs/decisions/screen-anatomy/a-demand-on-someone-elses-plan.md): the hand is
// drawn when a finished demand holds "keep assets" for someone other than the player who would
// otherwise gain the asset. If that player holds it themself, nothing is redirected and nothing is
// drawn. Which picks get one is the table in assetGains.ts. Which demand it is comes from
// `keptDemand` (plans/shared.ts, mirroring the server), never worked out a second way: it is not
// always one made on this plan (a festival duel's is the festivity's).

import type { Plan } from '#lib/api/index.js';
import { keptDemand } from '../shared';
import { demandLineFacts } from './demandLine';

export interface DemandHandFacts {
	/** The Make Demands winner whose demand the hand opens. */
	demanderID: number;
	/** The plan that demand was made against: what the card reads. */
	planID: number;
}

/** What the hand on `plan` opens, or null when the plan shows no hand. `claim` is the way a duel
 *  went, for its claim step. */
export function demandHandFor(plan: Plan, plans: Plan[], claim?: 'make' | 'mar'): DemandHandFacts | null {
	const demand = keptDemand(plan, plans, claim);
	const demanded = demand && plans.find((p) => p.id === demand.targeted_plan_id);
	const facts = demanded ? demandLineFacts(demanded, plans) : null;
	return facts ? { demanderID: facts.demanderID, planID: demanded!.id } : null;
}
