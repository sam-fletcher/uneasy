// make_war.ts — typed resolution_data view for Make War.

import type { Plan } from '#lib/api/index.js';
import { parseResolutionData } from '#lib/components/plans/shared.js';

export interface MakeWarResolutionData {
	war_id?: number | null;
	delay_reveal_id?: number | null;
	enemy_player_ids?: number[];
}

export function parseMakeWarData(plan: Plan | null | undefined): MakeWarResolutionData {
	return parseResolutionData(plan).make_war ?? {};
}
