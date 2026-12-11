// rankingsSheet.ts — the rules of the Rankings sheet that aren't drawing.
//
// Ruled in round 15 of the design boards (private decisions file, "Screen
// anatomy" → "Rankings"): a podium button in the title bar opens one sheet; while
// a ranking update is ahead it has two chips, "Now" and "After row N"; from row
// 13 it is the Now board alone. In the Prologue it is the live board alone (see podiumShown).

import type { Game, ProjectedRankings, Ranking } from '#lib/api/types.js';

/** The podium appears with the Prologue's first round and stays through the Shake-Up and once the game
 *  has ended; never in the lobby. Absent, not disabled, before that.
 *
 *  It used to wait for the main event (round 15, amended 2026-12-01: the closing's Play area showed the
 *  board, so the button would only repeat it). The owner brought it forward on 2026-12-11 ("Prologue
 *  score updates"): a player waiting on the others' claims watches their own standing from the title
 *  bar, from every pane, and it stays through the closing so a button that leaves for one stage and
 *  comes back doesn't read as broken. In the Prologue the sheet is the live board and nothing else
 *  (`prologueSheetBoard`): no Now/After chips and no warning, because no rank update is ahead. */
export function podiumShown(game: Pick<Game, 'phase'> | null): boolean {
	if (!game) return false;
	switch (game.phase) {
		case 'prologue':
		case 'main_event':
		case 'shake_up':
		case 'ended':
			return true;
		default:
			return false;
	}
}

/** Which board the sheet draws in the Prologue: the live standing while the rounds run, the closing's
 *  final board (the persisted rankings with the scores kept when they were written) once its ranking
 *  step has begun, or the plain ladder before the view has published either (the first paint). Never
 *  anything with chips: no rank update is ahead (the first is the main event's, after row 4). */
export function prologueSheetBoard(
	published: { live: unknown | null; scores: unknown | null } | null | undefined,
): 'live' | 'final' | 'ladder' {
	if (published?.live) return 'live';
	if (published?.scores) return 'final';
	return 'ladder';
}

/** The last rank update that has landed in the game, named by the row it falls
 *  after: 0 for the Prologue's, then 4, 8 or 12; null while none has (the lobby
 *  and the Prologue). It is what the podium's blue dot compares the viewer's
 *  marker with.
 *
 *  Mirrors latestRankingUpdate in handler/ranking_latest.go, which is the one the
 *  server clamps the marker with; both are pinned on the same cases. The update
 *  after row L runs when the row advance crosses L, so it has run once
 *  current_row is above L: row 4 is still the Prologue's board, row 5 the first
 *  update's, and row 13 the third's. The Shake-Up and the end hold at 12: its
 *  bumps move ranks but never count (ruled with the Rankings sheet). */
export function latestRankingUpdate(game: Pick<Game, 'phase' | 'current_row'> | null): number | null {
	if (!game) return null;
	switch (game.phase) {
		case 'main_event': {
			let update = 0;
			for (const line of [4, 8, 12]) if (game.current_row > line) update = line;
			return update;
		}
		case 'shake_up':
		case 'ended':
			return 12;
		default:
			return null;
	}
}

/** Whether the podium carries the blue dot: an update has landed and the viewer
 *  hasn't seen it. `seen` is the viewer's marker: null = none seen, undefined =
 *  not known (the table hasn't loaded, or the server predates the marker), which
 *  shows no dot rather than a dot nobody can clear. */
export function rankingsDot(latest: number | null, seen: number | null | undefined): boolean {
	if (latest == null || seen === undefined) return false;
	return seen === null || seen < latest;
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
