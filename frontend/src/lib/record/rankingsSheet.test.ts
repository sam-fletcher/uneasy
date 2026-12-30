import { describe, expect, it } from 'vitest';
import { adoptProjected, createLatestWins, marksOf, markKey } from './projectedRankings';
import {
	afterLabel,
	afterWarning,
	latestRankingUpdate,
	podiumShown,
	prologueSheetBoard,
	rankingsDot,
	shownTab,
	withBoardIDs,
} from './rankingsSheet';
import type { ProjectedRankings } from '#lib/api/index.js';

const projected = (afterRow: number): ProjectedRankings => ({ after_row: afterRow, rankings: [], moves: [] });

describe('podiumShown', () => {
	it('is absent before the Prologue: the lobby, and before the game has loaded', () => {
		expect(podiumShown(null)).toBe(false);
		expect(podiumShown({ phase: 'lobby' })).toBe(false);
	});

	it('is there from the Prologue on, its closing included (owner, 2026-12-11)', () => {
		for (const phase of ['prologue', 'main_event', 'shake_up', 'ended'] as const) {
			expect(podiumShown({ phase }), phase).toBe(true);
		}
	});
});

describe('prologueSheetBoard', () => {
	it('is the live board while the rounds run, the final board once the closing has its scores, else the plain ladder', () => {
		expect(prologueSheetBoard({ live: { ranked: {} }, scores: null })).toBe('live');
		expect(prologueSheetBoard({ live: null, scores: [] })).toBe('final');
		expect(prologueSheetBoard({ live: null, scores: null })).toBe('ladder');
		expect(prologueSheetBoard(null)).toBe('ladder');
	});

	it('prefers the live board: a view that publishes both has not yet left the choosing', () => {
		expect(prologueSheetBoard({ live: {}, scores: [] })).toBe('live');
	});
});

// The same cases as TestLatestRankingUpdate in handler/ranking_latest_test.go:
// the derivation is written once in each language and must agree.
describe('latestRankingUpdate', () => {
	const at = (phase: 'lobby' | 'prologue' | 'main_event' | 'shake_up' | 'ended', current_row: number) =>
		latestRankingUpdate({ phase, current_row });

	it('is none in the lobby and the Prologue, and before the game has loaded', () => {
		expect(latestRankingUpdate(null)).toBeNull();
		expect(at('lobby', 1)).toBeNull();
		expect(at('prologue', 1)).toBeNull();
	});

	it("is the Prologue's (0) once the main event has begun, until the advance past row 4", () => {
		expect(at('main_event', 1)).toBe(0);
		expect(at('main_event', 4)).toBe(0);
	});

	it('moves on the advance that crosses each engrailed line, not before', () => {
		expect(at('main_event', 5)).toBe(4);
		expect(at('main_event', 8)).toBe(4);
		expect(at('main_event', 9)).toBe(8);
		expect(at('main_event', 12)).toBe(8);
		expect(at('main_event', 13)).toBe(12);
	});

	it('holds at 12 through the Shake-Up and the end: bumps never count', () => {
		expect(at('shake_up', 14)).toBe(12);
		expect(at('ended', 14)).toBe(12);
	});
});

describe('rankingsDot', () => {
	it('lights when an update has landed and none has been seen', () => {
		expect(rankingsDot(0, null)).toBe(true);
	});

	it('lights while the marker is below the latest update, and clears at it', () => {
		expect(rankingsDot(8, 4)).toBe(true);
		expect(rankingsDot(8, 8)).toBe(false);
		expect(rankingsDot(0, 0)).toBe(false);
	});

	it("lights on row 1 for a new player: the Prologue's update has landed and they have seen none", () => {
		// The podium's first appearance. The owner welcomed the dot there: it draws
		// attention to a new permanent button.
		const latest = latestRankingUpdate({ phase: 'main_event', current_row: 1 });
		expect(latest).toBe(0);
		expect(rankingsDot(latest, null)).toBe(true);
	});

	it("is dark for the Prologue's claims and round ends, though the podium is there: the first update is row 1's", () => {
		// The podium shows in the Prologue (podiumShown), but no rank update has landed: a claim or a
		// round's end changes the live board and never the dot (owner, 2026-12-11, "Prologue score updates").
		for (const row of [0, 1]) {
			const game = { phase: 'prologue' as const, current_row: row };
			expect(podiumShown(game)).toBe(true);
			expect(latestRankingUpdate(game)).toBeNull();
			expect(rankingsDot(latestRankingUpdate(game), null)).toBe(false);
		}
		// The Prologue's own update still lights it when the Main Event begins, as built.
		expect(rankingsDot(latestRankingUpdate({ phase: 'main_event', current_row: 1 }), null)).toBe(true);
	});

	it('is dark when no update has landed, whatever the marker', () => {
		expect(rankingsDot(null, null)).toBe(false);
		expect(rankingsDot(null, 4)).toBe(false);
	});

	it('is dark when the marker is unknown: a server that does not send it, or a table not loaded', () => {
		expect(rankingsDot(4, undefined)).toBe(false);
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

describe("the After board's words", () => {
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
		expect(rows.map((r) => r.id)).toEqual([-1, -2]);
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
		const apply = (b: ProjectedRankings | null) => {
			shown = b;
		};

		const resync = guard.next(); // GET /state goes out…
		const refetch = guard.next(); // …plan.prepared asks again…
		expect(adoptProjected(guard, refetch, board(8), apply)).toBe(true);
		expect(adoptProjected(guard, resync, board(4), apply), 'the older read lands late').toBe(false);
		expect(shown).toEqual(board(8));
	});

	it('null clears the board; undefined (a failed read, an older server) changes nothing', () => {
		const guard = createLatestWins();
		let shown: ProjectedRankings | null = board(4);
		const apply = (b: ProjectedRankings | null) => {
			shown = b;
		};
		expect(adoptProjected(guard, guard.next(), undefined, apply)).toBe(false);
		expect(shown).toEqual(board(4));
		expect(adoptProjected(guard, guard.next(), null, apply)).toBe(true);
		expect(shown).toBeNull();
	});
});
