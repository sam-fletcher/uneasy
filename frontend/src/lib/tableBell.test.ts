import { describe, it, expect } from 'vitest';
import { remindersEnded, tableBell } from './tableBell';
import type { MyTable } from '#lib/api/index.js';

function table(over: Partial<MyTable> = {}): MyTable {
	return {
		game_id: 1,
		join_code: 'AMGVBY',
		is_facilitator: false,
		joined_at: '2026-08-01T00:00:00Z',
		phase: 'main_event',
		current_row: 6,
		plan_type: null,
		prologue_ranking_step: null,
		ending_vote_open: false,
		shake_up_category: null,
		player_id: 7,
		players: [],
		waiting_on_player_ids: [7],
		unread_count: 0,
		reminder_muted_until: null,
		reminder_exhausted: false,
		archived: false,
		...over,
	};
}

const NOW = Date.parse('2027-12-22T10:00:00Z');
const RUNNING = '2027-12-29T10:00:00Z';

describe('tableBell', () => {
	it('says "Mute" on a table that is waiting on you', () => {
		const bell = tableBell(table(), NOW);
		expect(bell).toMatchObject({ struck: false, word: 'Mute' });
		// Named by the table's title, never its join code: the row doesn't show a code.
		// The name starts with the word shown, so saying it finds the button.
		expect(bell?.label).toMatch(/^Mute reminders for .*Row 6/);
		expect(bell?.label).not.toContain('AMGVBY');
	});

	it('is struck and says "Muted" while a mute runs', () => {
		const bell = tableBell(table({ reminder_muted_until: RUNNING }), NOW);
		expect(bell).toMatchObject({ struck: true, word: 'Muted', title: 'Muted until Wed 29 Dec' });
		expect(bell?.label).toMatch(/^Muted/);
	});

	it('says "Mute" again once the mute has run out, or on a list from an older build', () => {
		expect(tableBell(table({ reminder_muted_until: '2027-12-22T09:59:00Z' }), NOW)?.word).toBe('Mute');
		const old = table();
		delete (old as Partial<MyTable>).reminder_muted_until;
		expect(tableBell(old, NOW)?.word).toBe('Mute');
	});

	it('renders nothing when the table is not waiting on you, muted or not', () => {
		expect(tableBell(table({ waiting_on_player_ids: [] }), NOW)).toBeNull();
		expect(tableBell(table({ waiting_on_player_ids: [99], reminder_muted_until: RUNNING }), NOW)).toBeNull();
	});

	it('renders nothing for an ended table, even mid-wait', () => {
		expect(tableBell(table({ phase: 'ended' }), NOW)).toBeNull();
	});

	it('renders nothing for an archived table, even mid-wait', () => {
		expect(tableBell(table({ archived: true }), NOW)).toBeNull();
	});

	it('gives way to the ended line once the last reminder has gone', () => {
		const ended = table({ reminder_exhausted: true });
		expect(tableBell(ended, NOW)).toBeNull();
		expect(remindersEnded(ended, NOW)).toBe(true);
		expect(remindersEnded(table(), NOW)).toBe(false);
	});

	it('lets a mute outrank the ended line, since those reminders start again', () => {
		const muted = table({ reminder_muted_until: RUNNING, reminder_exhausted: true });
		expect(tableBell(muted, NOW)?.word).toBe('Muted');
		expect(remindersEnded(muted, NOW)).toBe(false);
	});

	it('offers no restart where no bell would be: not your move, ended or archived', () => {
		for (const over of [{ waiting_on_player_ids: [] }, { phase: 'ended' as const }, { archived: true }]) {
			expect(remindersEnded(table({ reminder_exhausted: true, ...over }), NOW)).toBe(false);
		}
	});
});
