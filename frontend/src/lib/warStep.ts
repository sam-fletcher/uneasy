// warStep.ts — the step of a war that the panel's error line speaks of (#lib/plans/stepLine): the line
// goes once this player's own part in the war moves on, and stays while it doesn't.
import type { WarStateResponse } from '#lib/api/index.js';

/** It moves when the player pays, votes, takes a surrendered asset, joins or surrenders, when terms open
 *  or close, and with the row. Another player's payment, vote or join leaves it as it was. */
export function warStepKey(
	war: Pick<WarStateResponse, 'current_row' | 'participants' | 'battle_costs' | 'open_claims' | 'open_proposal'> | null,
	playerID: number | null,
): string {
	// Never '': a line filed under no step is one that is not drawn.
	if (!war) return 'none';
	const part = war.participants.find((p) => p.player_id === playerID);
	const paid = war.battle_costs.filter((c) => c.payer_id === playerID && c.row_number === war.current_row).length;
	const claims = war.open_claims.filter((c) => c.claimant_id === playerID).map((c) => c.id);
	const vote = war.open_proposal?.votes.find((v) => v.player_id === playerID)?.accepted;
	return [war.current_row, paid, claims.join(), war.open_proposal?.id, vote, part?.side, part?.surrendered_at_row].join(
		':',
	);
}
