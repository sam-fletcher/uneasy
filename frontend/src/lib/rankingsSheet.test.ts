import { describe, expect, it } from 'vitest';
import { adoptProjected, createLatestWins, marksOf, markKey } from './projectedRankings';
import { afterLabel, afterWarning, podiumShown, shownTab, withBoardIDs } from './rankingsSheet';
import type { ProjectedRankings } from '$lib/api';

const projected = (afterRow: number): ProjectedRankings => ({ after_row: afterRow, rankings: [], moves: [] });

describe('podiumShown', () => {
	it('is absent before all three tracks are set, and there from the Prologue\'s closing on', () => {
		expect(podiumShown(null)).toBe(false);
		expect(podiumShown({ phase: 'lobby', prologue_ranking_step: null })).toBe(false);
		expect(podiumShown({ phase: 'prologue', prologue_ranking_step: null })).toBe(false);
		for (const step of [
			'declare_power', 'place_set_asides_power', 'declare_knowledge',
			'place_set_asides_knowledge', 'declare_esteem', 'place_set_asides_esteem',
		] as const) {
			expect(podiumShown({ phase: 'prologue', prologue_ranking_step: step }), step).toBe(false);
		}
		expect(podiumShown({ phase: 'prologue', prologue_ranking_step: 'closing' })).toBe(true);
		for (const phase of ['main_event', 'shake_up', 'ended'] as const) {
			expect(podiumShown({ phase, prologue_ranking_step: null }), phase).toBe(true);
		}
	});
});

describe('which board the sheet shows', () => {
	it('opens on Now', () => {
		expect(shownTab({ tab: 'now', afterRow: null }, projected(4))).toBe('now');
	});

	it('shows After once picked, for the update it was picked for', () => {
		expect(shownTab({ tab: 'after', afterRow: 4 }, projected(4))).toBe('after');
	});

	it('goes back to Now when the update it was picked for has landed', () => {
		expect(shownTab({ tab: 'after', afterRow: 4 }, projected(8))).toBe('now');
	});

	it('is Now alone once no update is ahead (row 13), whatever was picked', () => {
		expect(shownTab({ tab: 'after', afterRow: 12 }, null)).toBe('now');
	});
});

describe('the After board\'s words', () => {
	it('names the update, and warns until the row after it', () => {
		expect(afterLabel(4)).toBe('After row 4');
		expect(afterWarning(4)).toBe('This can change if anyone prepares another plan before row 5.');
		expect(afterWarning(8)).toContain('before row 9.');
		expect(afterWarning(12)).toContain('before row 13.');
	});
});

describe('marks and ids', () => {
	it('keys a mark by track and player', () => {
		const marks = marksOf([
			{ player_id: 3, category: 'power', mark: 'up', shift: 2 },
			{ player_id: 3, category: 'esteem', mark: 'down', shift: 1 },
		]);
		expect(marks.get(markKey('power', 3))).toEqual({ mark: 'up', shift: 2 });
		expect(marks.get(markKey('esteem', 3))).toEqual({ mark: 'down', shift: 1 });
		expect(marks.get(markKey('knowledge', 3))).toBeUndefined();
	});

	it('gives projected rows distinct negative ids', () => {
		const rows = withBoardIDs([
			{ id: 0, game_id: 1, player_id: 1, category: 'power', rank: 1 },
			{ id: 0, game_id: 1, player_id: null, category: 'power', rank: 2 },
		]);
		expect(rows.map(r => r.id)).toEqual([-1, -2]);
	});
});

describe('latest wins', () => {
	it('only the most recently taken number is current', () => {
		const g = createLatestWins();
		const a = g.next();
		const b = g.next();
		expect(g.isCurrent(a)).toBe(false);
		expect(g.isCurrent(b)).toBe(true);
	});
});

describe('adopting a response (the resync and the WS refetch both go through it)', () => {
	const board = (afterRow: number): ProjectedRankings => ({ after_row: afterRow, rankings: [], moves: [] });

	it('a resync read before a plan was prepared does not roll back the refetch that followed it', () => {
		const guard = createLatestWins();
		let shown: ProjectedRankings | null = null;
		const apply = (b: ProjectedRankings | null) => { shown = b; };

		const resync = guard.next(); // GET /state goes out…
		const refetch = guard.next(); // …plan.prepared asks again…
		expect(adoptProjected(guard, refetch, board(8), apply)).toBe(true);
		expect(adoptProjected(guard, resync, board(4), apply), 'the older read lands late').toBe(false);
		expect(shown).toEqual(board(8));
	});

	it('null clears the board; undefined (a failed read, an older server) changes nothing', () => {
		const guard = createLatestWins();
		let shown: ProjectedRankings | null = board(4);
		const apply = (b: ProjectedRankings | null) => { shown = b; };
		expect(adoptProjected(guard, guard.next(), undefined, apply)).toBe(false);
		expect(shown).toEqual(board(4));
		expect(adoptProjected(guard, guard.next(), null, apply)).toBe(true);
		expect(shown).toBeNull();
	});
});
