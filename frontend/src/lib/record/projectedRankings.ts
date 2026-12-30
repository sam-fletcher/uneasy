// projectedRankings.ts — keeping the Rankings sheet's After board on the
// server's latest.
//
// The board is the next ranking update run on the plans already prepared, so it
// changes when a plan is prepared or falls through, when an update lands and
// when the row advances. Two things write it on the page: the full resync
// (GET /state, on load and every reconnect) and the refetch the WebSocket
// handlers make (GET /rankings). A response can land after a newer one was
// asked for — two players preparing within milliseconds, a rank update arriving
// while a resync is out — and applying it would put the board back. Every
// request takes a number first and a response applies only while its number is
// still the latest, the same shape as the plan and roll guards in the
// table page's ws/ folder. The numbers are per page (one guard object), not module-wide,
// so a second table opened in another tab of the SPA doesn't cancel this one.

import type { ProjectedRankings, RankMove, RankingCategory } from '#lib/api/types.js';

export interface LatestWins {
	/** Take the next number. Anything holding an earlier one is now stale. */
	next(): number;
	isCurrent(seq: number): boolean;
}

export function createLatestWins(): LatestWins {
	let latest = 0;
	return {
		next: () => ++latest,
		isCurrent: (seq) => seq === latest,
	};
}

/** The marks the After board draws, by track and player. */
export type RankMarks = Map<string, { mark: RankMove['mark']; shift: number }>;

export function markKey(category: RankingCategory, playerID: number): string {
	return `${category}:${playerID}`;
}

export function marksOf(moves: RankMove[]): RankMarks {
	const out: RankMarks = new Map();
	for (const m of moves) out.set(markKey(m.category, m.player_id), { mark: m.mark, shift: m.shift });
	return out;
}

/** Apply what a response said about the board, if it is still the latest asked
 *  for. Both writers (the WebSocket refetch and the page's resync) go through
 *  here. `undefined` means the response said nothing, from a failed read or a
 *  server that predates the field, and changes nothing; `null` is "no update
 *  is ahead" and clears the board. Returns whether it applied. */
export function adoptProjected(
	guard: LatestWins,
	seq: number,
	projected: ProjectedRankings | null | undefined,
	apply: (board: ProjectedRankings | null) => void,
): boolean {
	if (projected === undefined || !guard.isCurrent(seq)) return false;
	apply(projected);
	return true;
}
