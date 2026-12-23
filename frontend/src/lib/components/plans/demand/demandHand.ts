// demandHand.ts
// Whether a plan shows the red demand hand beside the picks that give its preparer an asset, and
// whose demand it is. Pure, so the rule is tested without mounting anything.
//
// The rule (owner, docs/decisions/screen-anatomy/a-demand-on-someone-elses-plan.md): the hand is
// drawn when a finished demand holds "keep assets" for someone who is NOT the plan's preparer. If
// the preparer holds it themself, nothing is redirected and nothing is drawn. Which picks get one is
// the table in assetGains.ts. The keeper is read from `planActors().recipientID` (it mirrors the
// server's `AssetRecipientForPlan`), never worked out a second way.

import type { Plan } from '#lib/api/index.js';
import { planActors } from '../shared';
import { demandLineFacts } from './demandLine';

/** The Make Demands winner whose demand the hand opens, or null when the plan shows no hand:
 *  no finished demand against it, or the preparer is the keeper. */
export function demandHandFor(plan: Plan, plans: Plan[]): number | null {
	const facts = demandLineFacts(plan, plans);
	if (!facts) return null;
	return planActors(plan, plans).recipientID === plan.preparer_id ? null : facts.demanderID;
}
