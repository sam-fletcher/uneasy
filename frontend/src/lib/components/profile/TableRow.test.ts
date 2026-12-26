import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import TableRow from './TableRow.svelte';
import { declarations, styleOf } from '../shared/cssTestKit';
import type { MyTable, MyTablePlayer } from '#lib/api/index.js';

/*
 * TableRow's contract is what a row SAYS: the table's title, who is there, who
 * the game is waiting on, and whether chat has gone unread. Pictures carry
 * most of it (a shape, a clock, a dot), so the words that stand in for them
 * are pinned here along with the things a row must NOT show. Rendered through
 * svelte/server like TableRoster.test.ts: no jsdom, so every assertion is
 * about emitted markup and the component's own stylesheet.
 */

function player(id: number, name: string, seat: number): MyTablePlayer {
	return { id, display_name: name, token_color: null, seat_order: seat, online: false };
}

const ash = player(10, 'ash', 1);
const wren = player(11, 'wren', 2);

function table(over: Partial<MyTable> = {}): MyTable {
	return {
		game_id: 7,
		join_code: 'K7QX2P',
		is_facilitator: false,
		joined_at: '2026-08-01T00:00:00Z',
		phase: 'main_event',
		current_row: 6,
		title_step: 'plan',
		plan_type: 'seek_answers',
		prologue_ranking_step: null,
		shake_up_category: null,
		player_id: ash.id,
		players: [ash, wren],
		waiting_on_player_ids: [],
		unread_count: 0,
		reminder_muted_until: null,
		reminder_exhausted: false,
		archived: false,
		...over,
	};
}

const html = (t: MyTable) => render(TableRow, { props: { table: t } }).body;

describe('TableRow: first line', () => {
	it("opens the table and says the table's own title", () => {
		const body = html(table());
		expect(body).toContain('href="/table/7"');
		expect(body).toContain('Row 6 · Seek Answers');
	});

	it('shows no join code anywhere, and no phase badge', () => {
		const body = html(table({ waiting_on_player_ids: [ash.id], unread_count: 3 }));
		expect(body).not.toContain('K7QX2P');
		expect(body).not.toContain('phase-badge');
	});

	it('shows the blue dot and "N unread" in plain words when chat is unread', () => {
		const body = html(table({ unread_count: 4 }));
		expect(body).toContain('new-dot');
		expect(body).toContain('4 unread');
	});

	it('shows nothing about chat when none is unread', () => {
		const body = html(table({ unread_count: 0 }));
		expect(body).not.toContain('new-dot');
		expect(body).not.toContain(' unread<');
	});

	it('caps a very long count', () => {
		expect(html(table({ unread_count: 250 }))).toContain('99+ unread');
	});

	// A finished table shows unread chat like any other (R19-40-A): the dot means
	// "new since you looked" wherever the row sits. It still reads "Game Over".
	it('shows the blue dot and "N unread" on a finished table, and still says Game Over', () => {
		const body = html(table({ phase: 'ended', unread_count: 5 }));
		expect(body).toContain('new-dot');
		expect(body).toContain('5 unread');
		expect(body).toContain('Game Over');
	});
});

describe('TableRow: an archived table', () => {
	const quiet = (over: Partial<MyTable> = {}) =>
		table({ archived: true, waiting_on_player_ids: [ash.id], unread_count: 2, ...over });

	it("keeps the table's own title", () => {
		expect(html(quiet())).toContain('Row 6 · Seek Answers');
	});

	it('shows no turn: no clock, no waiting words and no bell', () => {
		for (const over of [{}, { reminder_muted_until: '2099-01-01T00:00:00Z' }, { reminder_exhausted: true }]) {
			const body = html(quiet(over));
			expect(body).not.toContain('clock-mark');
			expect(body).not.toContain('waiting on');
			// The bell's class, not the word: a player's chip is "labelled".
			expect(body).not.toMatch(/class="bell[ "]/);
		}
	});

	it('still shows unread chat, and still opens the table', () => {
		const body = html(quiet());
		expect(body).toContain('2 unread');
		expect(body).toContain('href="/table/7"');
	});
});

describe('TableRow: second line', () => {
	it('names every player, with their own shape', () => {
		const body = html(table());
		expect(body).toContain('>ash<');
		expect(body).toContain('>wren<');
		expect(body).toContain('data-shape="diamond"');
		expect(body).toContain('data-shape="triangle"');
	});

	it('keeps your own name rather than "You", and says "(you)" to a screen reader', () => {
		const body = html(table());
		expect(body).not.toContain('>You<');
		expect(body).toContain('(you)');
	});

	it('puts a bright clock on you and a grey one on someone else, with words for each', () => {
		const mine = html(table({ waiting_on_player_ids: [ash.id] }));
		expect(mine).toContain('data-tone="you"');
		expect(mine).not.toContain('data-tone="other"');
		expect(mine).toContain('the game is waiting on you');

		const theirs = html(table({ waiting_on_player_ids: [wren.id] }));
		expect(theirs).toContain('data-tone="other"');
		expect(theirs).not.toContain('data-tone="you"');
		expect(theirs).toContain('the game is waiting on them');
	});

	it('draws no clock when the game waits on no one', () => {
		expect(html(table())).not.toContain('clock-mark');
	});

	it('draws no clock on a finished table', () => {
		const body = html(table({ phase: 'ended', waiting_on_player_ids: [ash.id] }));
		expect(body).not.toContain('clock-mark');
	});
});

describe('TableRow: the bell', () => {
	it('is a button beside the link, only while the table waits on you', () => {
		const waiting = html(table({ waiting_on_player_ids: [ash.id] }));
		expect(waiting).toContain('<button');
		expect(waiting).toContain('Mute reminders for Row 6 · Seek Answers');
		expect(waiting).toContain('>Mute</span>');
		expect(waiting).toContain('aria-haspopup="dialog"');
		expect(html(table({ waiting_on_player_ids: [wren.id] }))).not.toContain('<button');
	});

	it('says "Muted" under the struck bell while a mute runs', () => {
		const body = html(table({ waiting_on_player_ids: [ash.id], reminder_muted_until: '2099-01-01T00:00:00Z' }));
		expect(body).toContain('>Muted</span>');
		expect(body).toContain('strike-under');
		expect(body).toMatch(/class="bell[^"]*muted/);
	});

	it('is never nested inside the link, which cannot hold a button', () => {
		const body = html(table({ waiting_on_player_ids: [ash.id] }));
		const link = body.slice(body.indexOf('<a '), body.indexOf('</a>'));
		expect(link).not.toContain('<button');
	});
});

describe('TableRow: reminders that have ended', () => {
	const ended = (over: Partial<MyTable> = {}) =>
		table({ waiting_on_player_ids: [ash.id], reminder_exhausted: true, ...over });

	it('says so under the players and offers to restart them, with no bell beside the arrow', () => {
		const body = html(ended());
		expect(body).toContain('Reminders have ended');
		expect(body).toContain('Restart reminders');
		// Named by the table, starting with the words on the button.
		expect(body).toContain('aria-label="Restart reminders for Row 6 · Seek Answers"');
		expect(body).not.toMatch(/class="bell[ "]/);
		expect(body).not.toContain('aria-haspopup');
		// After the arrow, which stays on the first line with the title and names.
		expect(body.indexOf('row-mark')).toBeLessThan(body.indexOf('Reminders have ended'));
		const link = body.slice(body.indexOf('<a '), body.indexOf('</a>'));
		expect(link).not.toContain('<button');
	});

	it('is the muted bell instead while a mute runs', () => {
		const body = html(ended({ reminder_muted_until: '2099-01-01T00:00:00Z' }));
		expect(body).toContain('>Muted</span>');
		expect(body).not.toContain('Reminders have ended');
	});

	it('has its button off while a write for the table is out', () => {
		const button = (pending: boolean) =>
			render(TableRow, { props: { table: ended(), pending } }).body.match(/<button[^>]*>/)![0];
		expect(button(false)).not.toContain('disabled');
		expect(button(true)).toContain('disabled');
	});

	it("draws its own failed tap, and not a failed mute's", () => {
		const body = render(TableRow, {
			props: { table: ended(), restartError: 'Could not restart.', muteError: 'Could not mute.' },
		}).body;
		expect(body).toContain('Could not restart.');
		expect(body).not.toContain('Could not mute.');
	});
});

// The row is drawn from lines and type, never a box: a box marks something you
// can press; the row is pressed as a whole, and its arrow is the sign.
describe('TableRow: style', () => {
	const css = styleOf(readFileSync(join(__dirname, 'TableRow.svelte'), 'utf8'));
	const decls = declarations(css);
	const on = (selector: string, prop: string) =>
		decls.filter((d) => d.selector === selector && d.prop === prop).map((d) => d.value);

	// The hairline, the 44px minimum and the lack of any box come from the shared
	// .tap-row recipe; this row must use that recipe and add no box of its own.
	it('is the shared tappable-row recipe, with no box added on top', () => {
		expect(readFileSync(join(__dirname, 'TableRow.svelte'), 'utf8')).toMatch(
			/import '#lib\/components\/shared\/tapRow\.css';/,
		);
		expect(html(table())).toContain('class="table-row tap-row');
		for (const prop of ['border', 'border-bottom', 'border-radius', 'background']) {
			expect(on('.table-row', prop)).toEqual([]);
		}
	});

	it('is never faded (a finished table is not dimmed)', () => {
		expect(decls.filter((d) => d.prop === 'opacity')).toEqual([]);
	});

	it('keeps the bell at the 44px touch minimum', () => {
		expect(on('.bell', 'min-width')).toEqual(['var(--size-tap)']);
		expect(on('.bell', 'min-height')).toEqual(['var(--size-tap)']);
	});
});

// A failed bell's message belongs to the wait it was about (profile page, muteError).
describe('TableRow: a failed bell', () => {
	const failed = (t: MyTable) => render(TableRow, { props: { table: t, muteError: 'Could not change it.' } }).body;

	it('says so while the bell is there, and not once it has gone', () => {
		expect(failed(table({ waiting_on_player_ids: [ash.id] }))).toContain('Could not change it.');
		expect(failed(table({ waiting_on_player_ids: [wren.id] }))).not.toContain('Could not change it.');
	});
});

// While every table is muted the row's bell is that mute's, and nothing says the
// reminders have ended: they start again when it does.
describe('TableRow: while every table is muted', () => {
	const EVERY = '2099-01-01T00:00:00Z';
	const waiting = table({ waiting_on_player_ids: [ash.id], reminder_exhausted: true });
	const row = (everyMutedUntil: string | null) => render(TableRow, { props: { table: waiting, everyMutedUntil } }).body;

	it('draws a "Muted" bell in place of the ended line', () => {
		expect(row(EVERY)).toContain('Muted: reminders for Row 6 · Seek Answers');
		expect(row(EVERY)).not.toContain('Reminders have ended');
		expect(row(null)).toContain('Reminders have ended');
	});
});
