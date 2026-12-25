import { describe, it, expect } from 'vitest';
import { groupTables, isYourMove, yourMoveCount } from './tableGroups';
import type { MyTable } from '#lib/api/index.js';

function table(id: number, over: Partial<MyTable> = {}): MyTable {
	return {
		game_id: id,
		join_code: `CODE${id}`,
		is_facilitator: false,
		joined_at: '2026-08-01T00:00:00Z',
		phase: 'main_event',
		current_row: 6,
		plan_type: null,
		prologue_ranking_step: null,
		ending_vote_open: false,
		shake_up_category: null,
		player_id: 100 + id,
		players: [],
		waiting_on_player_ids: [],
		unread_count: 0,
		reminder_muted_until: null,
		reminder_exhausted: false,
		archived: false,
		...over,
	};
}

const yours = (id: number, over: Partial<MyTable> = {}) => table(id, { waiting_on_player_ids: [100 + id], ...over });
const theirs = (id: number, over: Partial<MyTable> = {}) => table(id, { waiting_on_player_ids: [999], ...over });
const finished = (id: number) => table(id, { phase: 'ended' });
const archived = (id: number) => yours(id, { archived: true });

describe('groupTables', () => {
	it('puts each table under the heading that answers "is it my move?"', () => {
		const groups = groupTables([archived(4), theirs(1), yours(2), finished(3)]);
		expect(groups.map((g) => [g.heading, g.tables.map((t) => t.game_id)])).toEqual([
			['Waiting on you', [2]],
			['Waiting on others', [1]],
			['Finished', [3]],
			['Archived', [4]],
		]);
	});

	it('leaves out a group with no tables, so no empty heading is drawn', () => {
		expect(groupTables([theirs(1)]).map((g) => g.key)).toEqual(['others']);
		expect(groupTables([yours(1), finished(2)]).map((g) => g.key)).toEqual(['you', 'finished']);
		expect(groupTables([])).toEqual([]);
	});

	it("keeps each group's tables in the order the server sent them", () => {
		const groups = groupTables([yours(5), theirs(4), yours(3), theirs(2), finished(7), finished(6)]);
		expect(groups.find((g) => g.key === 'you')?.tables.map((t) => t.game_id)).toEqual([5, 3]);
		expect(groups.find((g) => g.key === 'others')?.tables.map((t) => t.game_id)).toEqual([4, 2]);
		expect(groups.find((g) => g.key === 'finished')?.tables.map((t) => t.game_id)).toEqual([7, 6]);
	});

	it('puts a live table waiting on no one under "Waiting on others"', () => {
		const groups = groupTables([table(1)]);
		expect(groups).toHaveLength(1);
		expect(groups[0].key).toBe('others');
	});

	// A finished game's wait list is empty from the server, but the rule should
	// not depend on that: a stale response must not file a finished game under
	// "Waiting on you".
	it('files a finished table under "Finished" even if the wait list names you', () => {
		const stale = table(1, { phase: 'ended', waiting_on_player_ids: [101] });
		expect(isYourMove(stale)).toBe(false);
		expect(groupTables([stale]).map((g) => g.key)).toEqual(['finished']);
	});

	// The server still says who an archived table stopped on, as the table page
	// does; the profile is what stops calling it a turn.
	it('files an archived table in its own group, though its wait list names you', () => {
		expect(isYourMove(archived(1))).toBe(false);
		expect(groupTables([archived(1)]).map((g) => g.key)).toEqual(['archived']);
		expect(groupTables([theirs(1, { archived: true })]).map((g) => g.key)).toEqual(['archived']);
	});

	it('has no archived group when nothing is archived', () => {
		expect(groupTables([yours(1), theirs(2), finished(3)]).map((g) => g.key)).not.toContain('archived');
	});

	// The server never calls an ended game archived; the group must not list it twice if one arrives.
	it('lists an ended table once, under "Finished"', () => {
		const both = table(1, { phase: 'ended', archived: true });
		expect(groupTables([both]).map((g) => g.key)).toEqual(['finished']);
	});

	it('keeps the archived group in the order the server sent it', () => {
		const groups = groupTables([archived(3), finished(2), archived(1)]);
		expect(groups.find((g) => g.key === 'archived')?.tables.map((t) => t.game_id)).toEqual([3, 1]);
	});

	// A table list cached by an older build has no `archived` at all.
	it('treats a table with no archived field as live', () => {
		const old = yours(1);
		delete (old as Partial<MyTable>).archived;
		expect(isYourMove(old)).toBe(true);
	});

	it('counts a wait that includes you among others as your move', () => {
		expect(isYourMove(table(1, { waiting_on_player_ids: [999, 101] }))).toBe(true);
	});
});

describe('yourMoveCount', () => {
	it('counts the tables waiting on you, muted ones included, and no others', () => {
		const tables = [
			yours(1),
			yours(2, { reminder_muted_until: '2027-01-01T00:00:00Z' }),
			yours(3, { reminder_exhausted: true }),
			theirs(4),
			finished(5),
			yours(6, { phase: 'ended' }),
			archived(7),
		];
		expect(yourMoveCount(tables)).toBe(3);
		expect(yourMoveCount([theirs(1), archived(2)])).toBe(0);
	});
});
