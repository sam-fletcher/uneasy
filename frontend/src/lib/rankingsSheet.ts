// rankingsSheet.ts — the rules of the Rankings sheet that aren't drawing.
//
// Ruled in round 15 of the design boards (private decisions file, "Screen
// anatomy" → "Rankings"): a podium button in the title bar opens one sheet; while
// a ranking update is ahead it has two chips, "Now" and "After row N"; from row
// 13 it is the Now board alone.

import type { Game, ProjectedRankings, Ranking } from '$lib/api/types';

/** The podium is there once all three tracks are set: the Prologue's closing,
 *  and every phase after it. Absent, not disabled, before that. */
export function podiumShown(game: Pick<Game, 'phase' | 'prologue_ranking_step'> | null): boolean {
	if (!game) return false;
	switch (game.phase) {
		case 'main_event':
		case 'shake_up':
		case 'ended':
			return true;
		case 'prologue':
			return game.prologue_ranking_step === 'closing';
		default:
			return false;
	}
}

export type RankingsTab = 'now' | 'after';

/** Which board the sheet draws. It opens on Now and stays there until the
 *  player picks After for THIS update: when the update lands and the next one
 *  is the one after (row 4 → row 8), a pick made for the old one lapses, so a
 *  player who looked at "After row 4" sees what changed (Now) and not a board
 *  that quietly became a different guess. With no update ahead (row 13) there
 *  is only Now, whatever was picked. */
export function shownTab(
	picked: { tab: RankingsTab; afterRow: number | null },
	projected: ProjectedRankings | null,
): RankingsTab {
	if (!projected) return 'now';
	return picked.tab === 'after' && picked.afterRow === projected.after_row ? 'after' : 'now';
}

export function afterLabel(afterRow: number): string {
	return `After row ${afterRow}`;
}

/** The warning under the After board. The next update falls after row N, so the
 *  plans that can still change it are those prepared before row N+1. */
export function afterWarning(afterRow: number): string {
	return `This can change if anyone prepares another plan before row ${afterRow + 1}.`;
}

/** The After board's rows. The server builds them from the persisted shape but
 *  they are no stored rows, so each gets a stable negative id for the keyed
 *  loops that expect one (the Now board draws the live rankings as they are). */
export function withBoardIDs(rankings: Ranking[]): Ranking[] {
	return rankings.map((r, i) => ({ ...r, id: -(i + 1) }));
}

const PLACE_WORD: Record<number, string> = { 1: 'one place', 2: 'two places', 3: 'three places', 4: 'four places' };

/** What an arrow on the After board says to a screen reader. */
export function moveName(who: string, mark: 'up' | 'down', shift: number): string {
	const places = PLACE_WORD[shift] ?? `${shift} places`;
	return `${who} ${mark === 'up' ? 'climbs' : 'falls'} ${places} at the next rank update`;
}
