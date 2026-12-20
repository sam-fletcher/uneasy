import type { PlanType } from '#lib/api/index.js';

/**
 * The label over the re-aim form's asset picker. An exchange is aimed at one peer, and the server
 * refuses a Courtiers aim with no asset (`validateExchangeCourtiersPlan`), so there it is required;
 * for a rumor it stays optional.
 */
export function retargetAssetLabel(planType: PlanType | string): string {
	return planType === 'exchange_courtiers' ? 'Target peer (required)' : 'Target asset (optional)';
}
