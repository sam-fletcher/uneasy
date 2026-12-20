/**
 * The label over the re-aim form's asset picker. A Liaise has its own peer picker and a duel's aim
 * has no asset, so only two plans reach this one, and the server requires the asset for both
 * (each plan's ValidatePreparation, which mdJudgeAim runs on a re-aim):
 *  - Exchange Courtiers: `validateExchangeCourtiersPlan` ("requires target_player_id and
 *    target_asset_id"), and the asset must be a peer.
 *  - Spread Rumors: `srHandler.ValidatePreparation` ("spread_rumors requires target_asset_id"); the
 *    rumor's subject is any asset, not only a peer.
 */
export function retargetAssetLabel(planType: string): string {
	return planType === 'exchange_courtiers' ? 'Target peer (required)' : 'Target asset (required)';
}
