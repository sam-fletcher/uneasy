import { describe, it, expect } from 'vitest';
import { remindersEnded, tableBell } from './tableBell';
import { mutedTitle } from './muteWords';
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
		const bell = tableBell(table(), null, NOW);
		expect(bell).toMatchObject({ struck: false, word: 'Mute' });
		// Named by the table's title, never its join code: the row doesn't show a code.
		// The name starts with the word shown, so saying it finds the button.
		expect(bell?.label).toMatch(/^Mute reminders for .*Row 6/);
		expect(bell?.label).not.toContain('AMGVBY');
	});

	it('is struck and says "Muted" while a mute runs', () => {
		const bell = tableBell(table({ reminder_muted_until: RUNNING }), null, NOW);
		expect(bell).toMatchObject({ struck: true, word: 'Muted', title: 'Muted until Wed 29 Dec' });
		expect(bell?.label).toMatch(/^Muted/);
	});

	it('says "Mute" again once the mute has run out, or on a list from an older build', () => {
		expect(tableBell(table({ reminder_muted_until: '2027-12-22T09:59:00Z' }), null, NOW)?.word).toBe('Mute');
		const old = table();
		delete (old as Partial<MyTable>).reminder_muted_until;
		expect(tableBell(old, null, NOW)?.word).toBe('Mute');
	});

	it('renders nothing when the table is not waiting on you, muted or not', () => {
		expect(tableBell(table({ waiting_on_player_ids: [] }), null, NOW)).toBeNull();
		expect(tableBell(table({ waiting_on_player_ids: [99], reminder_muted_until: RUNNING }), null, NOW)).toBeNull();
	});

	it('renders nothing for an ended table, even mid-wait', () => {
		expect(tableBell(table({ phase: 'ended' }), null, NOW)).toBeNull();
	});

	it('renders nothing for an archived table, even mid-wait', () => {
		expect(tableBell(table({ archived: true }), null, NOW)).toBeNull();
	});

	it('gives way to the ended line once the last reminder has gone', () => {
		const ended = table({ reminder_exhausted: true });
		expect(tableBell(ended, null, NOW)).toBeNull();
		expect(remindersEnded(ended, null, NOW)).toBe(true);
		expect(remindersEnded(table(), null, NOW)).toBe(false);
	});

	it('lets a mute outrank the ended line, since those reminders start again', () => {
		const muted = table({ reminder_muted_until: RUNNING, reminder_exhausted: true });
		expect(tableBell(muted, null, NOW)?.word).toBe('Muted');
		expect(remindersEnded(muted, null, NOW)).toBe(false);
	});

	it('shows neither while no device of the account can be reached', () => {
		for (const t of [table(), table({ reminder_muted_until: RUNNING }), table({ reminder_exhausted: true })]) {
			expect(tableBell(t, null, NOW, true)).toBeNull();
			expect(remindersEnded(t, null, NOW, true)).toBe(false);
		}
	});

	it('offers no restart where no bell would be: not your move, ended or archived', () => {
		for (const over of [{ waiting_on_player_ids: [] }, { phase: 'ended' as const }, { archived: true }]) {
			expect(remindersEnded(table({ reminder_exhausted: true, ...over }), null, NOW)).toBe(false);
		}
	});
});

describe('while every table is muted', () => {
	const EVERY = '2028-01-03T10:00:00Z';
	const LATER = '2028-01-12T10:00:00Z';
	const OVER = '2027-12-22T09:59:00Z';

	it('says "Muted" on a waiting table with no mute of its own, and opens every table\'s sheet', () => {
		const bell = tableBell(table(), EVERY, NOW);
		expect(bell).toMatchObject({ struck: true, word: 'Muted', everyTable: true, title: mutedTitle(EVERY) });
	});

	it("opens every table's sheet even where the table's own mute ends later", () => {
		const bell = tableBell(table({ reminder_muted_until: LATER }), EVERY, NOW);
		expect(bell).toMatchObject({ everyTable: true, title: mutedTitle(EVERY) });
	});

	it("goes back to the table's own once that mute is over, or was never on", () => {
		for (const every of [OVER, null]) {
			const own = tableBell(table({ reminder_muted_until: LATER }), every, NOW);
			expect(own).toMatchObject({ word: 'Muted', everyTable: false, title: mutedTitle(LATER) });
			expect(tableBell(table(), every, NOW)).toMatchObject({ word: 'Mute', everyTable: false });
		}
	});

	it('takes the place of "Reminders have ended", until it is over', () => {
		const ended = table({ reminder_exhausted: true });
		expect(remindersEnded(ended, EVERY, NOW)).toBe(false);
		expect(tableBell(ended, EVERY, NOW)?.word).toBe('Muted');
		expect(remindersEnded(ended, OVER, NOW)).toBe(true);
	});

	it('draws no bell where it is not your move', () => {
		expect(tableBell(table({ waiting_on_player_ids: [] }), EVERY, NOW)).toBeNull();
	});
});
