// propose_decree.ts — typed resolution_data view for Propose Decree.

import type { Plan } from '#lib/api/index.js';
import { parseResolutionData } from '#lib/components/plans/shared.js';

export interface ProposeDecreeResolutionData {
	signatory_player_ids?: number[];
	/** The asset each council JOINER leveraged to join (one each). Auto-seated members have no entry, and
	 *  neither does a joiner from before the server recorded it: read a missing entry as "asset unknown". */
	council_leverage?: { player_id: number; asset_id: number }[];
	/** Eligible players who explicitly declined to join the council. */
	declined_player_ids?: number[];
	/** True once the preparer has finalized the text and opened the debate. */
	debate_started?: boolean;
	/** The applied roll outcome ("make"/"mar"); set means the decree was passed. */
	outcome?: string;
	signatory_id?: number | null;
	addendum?: string;
	addendum_connector?: string;
	addendum_placed?: boolean;
	/** Who typed the addendum: the signatory, or the player standing in for them. */
	addendum_author_id?: number;
	/** Mar: non-preparer council amenders, lowest power first. */
	amendment_order?: number[];
	/** Mar: players who have already taken their amend turn. */
	amended_by?: number[];
	/** Set only once the addendum is placed (enactment); the law row's id. */
	law_id?: number | null;
	/** Current working law body (staged in resolution_data until enactment). */
	law_text?: string;
	/** The text as the debate opened, which amendments never rewrite. A debate opened before it was
	 * kept has none: see DebateText in game/plan_propose_decree_data.go. */
	debate_text?: string;
	/** Resource asset created (already named) by a made decree at enactment. */
	resource_asset_id?: number | null;
}

export function parseProposeDecreeData(plan: Plan | null | undefined): ProposeDecreeResolutionData {
	return parseResolutionData(plan).propose_decree ?? {};
}
