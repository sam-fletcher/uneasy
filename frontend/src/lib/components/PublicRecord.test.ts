import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import PublicRecord from './PublicRecord.svelte';
import type { Tapped } from '#lib/record/recordJump.svelte.js';
import { declarations, styleOf } from './shared/cssTestKit';
import type { GamePhase, Plan, Player, RecordRow, SceneEntry } from '#lib/api/index.js';

/*
 * The Public Record's Events list, rendered through svelte/server (no jsdom), so
 * every assertion is about the markup the list emits. What is pinned:
 *   - what is tappable (a plan or scene line, and nothing else);
 *   - the one status word on a plan line, and that a war or liaison never wears
 *     Make, whatever the server stored;
 *   - the current row's mark, the burst on the Shake-Up row, the Prologue's row above row 1 and
 *     the heading with its "?" (DECISIONS, Screen anatomy, "Laws and rumors explained").
 */

const SOURCE = readFileSync(join(__dirname, 'PublicRecord.svelte'), 'utf8');

function player(id: number, name: string, seat: number): Player {
	return {
		id,
		game_id: 1,
		account_id: id,
		display_name: name,
		joined_at: '2026-08-16T00:00:00Z',
		is_facilitator: false,
		token_color: null,
		seat_order: seat,
	};
}
const ash = player(1, 'Ash', 1);
const wren = player(2, 'Wren', 2);
const otto = player(3, 'otto', 3);
const players = [ash, wren, otto];
const playerNames = new Map(players.map((p) => [p.id, p.display_name]));

let nextID = 1;
function plan(over: Partial<Plan> & Pick<Plan, 'plan_type' | 'row_number'>): Plan {
	return {
		id: nextID++,
		game_id: 1,
		category: 'power',
		preparer_id: 1,
		target_player_id: null,
		target_asset_id: null,
		row_order: 0,
		prepared_at_row: 1,
		status: 'pending',
		result: null,
		resolved_at: null,
		preparation_notes: null,
		resolution_data: null,
		targeted_plan_id: null,
		is_finale_bonus: false,
		...over,
	};
}
function scene(row: number, author: number, body: string): SceneEntry {
	return { id: nextID++, game_id: 1, row_number: row, author_id: author, body, created_at: '' };
}
const row = (n: number, plans: Plan[] = [], entries: SceneEntry[] = []): RecordRow => ({
	row_number: n,
	plans,
	entries,
});

function draw(
	rows: RecordRow[],
	over: {
		currentRow?: number;
		phase?: GamePhase;
		shakeUpCategory?: string | null;
		prologueRound?: number | null;
		prologueClosing?: boolean;
		waiting?: Tapped;
	} = {},
) {
	const { body } = render(PublicRecord, {
		props: {
			rows,
			currentRow: over.currentRow ?? 6,
			phase: over.phase ?? 'main_event',
			shakeUpCategory: over.shakeUpCategory ?? null,
			prologueRound: over.prologueRound ?? null,
			prologueClosing: over.prologueClosing ?? false,
			playerNames,
			players,
			waiting: over.waiting ?? null,
		},
	});
	return body;
}

/** Matches `class="name …"`: Svelte appends a scoping hash to every class. */
const cls = (name: string) => new RegExp(`class="${name}(?: [^"]*)?"`, 'g');
/** How many elements carry the class. */
const count = (html: string, name: string) => html.match(cls(name))?.length ?? 0;

/** The `<button>` elements of the markup. */
const buttons = (html: string) => html.match(/<button[\s\S]*?<\/button>/g) ?? [];
/** The lines: the buttons that open Chat. The heading's "?" is a button too, and is not a line. */
const lineButtons = (html: string) => buttons(html).filter((b) => /class="tap-row/.test(b));
/** Every pip in the markup, in order: its name, and whether it can be pressed. */
const pips = (html: string) =>
	[
		...html.matchAll(
			/<(button|span)[^>]*?aria-label="((?:Round \d|Esteem|Knowledge|Power), (?:done|being played|not begun)[^"]*)"/g,
		),
	].map((m) => ({
		name: m[2],
		pressable: m[1] === 'button',
	}));
const textOf = (html: string) =>
	html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]*>/g, '')
		.replace(/\s+/g, ' ')
		.trim();
/** A line's status word: the text of its `.status-word`, and the class it wears. */
function statusWords(html: string): { text: string; cls: string }[] {
	return [...html.matchAll(/<span class="status-word([^"]*)">([^<]*)<\/span>/g)].map((m) => ({
		text: m[2],
		// What is left once the scoping hash is dropped: 'success', 'danger' or ''.
		cls: m[1].replace(/\bsvelte-\w+/, '').trim(),
	}));
}

describe('what can be tapped', () => {
	const rows = [
		row(1, [plan({ plan_type: 'make_introductions', row_number: 1 })]),
		row(2, [], [scene(2, 3, 'Scene: A quiet word in the stables')]),
		row(3),
	];

	it('is a plan line, a scene line or a pip: one button each, and the heading\'s "?", and nothing else', () => {
		const html = draw(rows, { phase: 'lobby' });
		expect(lineButtons(html)).toHaveLength(2);
		const others = buttons(html).filter((b) => !/class="tap-row/.test(b));
		expect(others).toHaveLength(1);
		expect(others[0]).toContain('aria-label="Help: the Public Record"');
	});

	it('leaves a row number and an empty row inert', () => {
		const html = draw(rows);
		// Every number is plain text beside the lines, never inside a button.
		for (const b of buttons(html)) expect(b).not.toMatch(/class="row-num/);
		// Nor is the Prologue's row itself, which is no line: only its pips are buttons.
		const prologue = html.match(/<li class="prologue-row[\s\S]*?<\/li>/)?.[0] ?? '';
		for (const b of buttons(prologue)) expect(b).toContain('class="pip-slot');
		expect(html).not.toMatch(/aria-label="Jump to row/);
		// Row 3 is empty: its number, and no line at all.
		const blocks = html.match(/<li class="record-row[\s\S]*?<\/li>/g) ?? [];
		const empty = blocks.find((b) => />3<\/span>/.test(b)) ?? '';
		expect(empty).toContain('record-row');
		expect(empty).not.toContain('<button');
		expect(empty).not.toContain('class="lines');
	});

	it('draws a line as a tapRow ending in the arrow, since it opens Chat', () => {
		const html = draw(rows);
		for (const b of lineButtons(html)) {
			expect(b).toMatch(/class="tap-row line/);
			expect(b).toContain('data-kind="arrow"');
			// The caret means "expands in place": a line opens somewhere else.
			expect(b).not.toContain('data-kind="caret"');
		}
	});

	it('names a line for a screen reader with the plan, its preparer and where it goes', () => {
		const html = draw(rows);
		expect(html).toContain('aria-label="Make Introductions by Ash. Open in Chat"');
		expect(html).toContain('aria-label="Scene by otto: A quiet word in the stables. Open in Chat"');
	});

	it("draws the preparer's shape on a plan line and the author's on a scene line", () => {
		const html = draw(rows);
		const [planLine, sceneLine] = lineButtons(html);
		expect(planLine).toContain('data-shape="diamond"'); // Ash, seat 1
		expect(sceneLine).toContain('data-shape="square"'); // otto, seat 3
	});

	it('draws a scene with the house scene mark and drops the "Scene:" word', () => {
		const html = draw(rows);
		const sceneLine = lineButtons(html)[1];
		expect(sceneLine).toContain('scene-mark');
		expect(sceneLine).toContain('A quiet word in the stables');
		expect(sceneLine).not.toMatch(/>\s*Scene:/);
	});
});

describe('the status word on a plan line', () => {
	it('says Resolving on the plan being played, in plain text', () => {
		const html = draw([row(6, [plan({ plan_type: 'seek_answers', row_number: 6, status: 'resolving' })])]);
		expect(statusWords(html)).toEqual([{ text: 'Resolving', cls: '' }]);
	});

	it('says Make in green and Mar in red on resolved plans', () => {
		const html = draw([
			row(1, [plan({ plan_type: 'propose_decree', row_number: 1, status: 'resolved', result: 'make' })]),
			row(2, [plan({ plan_type: 'make_introductions', row_number: 2, status: 'resolved', result: 'mar' })]),
		]);
		expect(statusWords(html)).toEqual([
			{ text: 'Make', cls: 'success' },
			{ text: 'Mar', cls: 'danger' },
		]);
	});

	it('says "No effect", with no colour, on a plan closed without a roll', () => {
		const html = draw([
			row(3, [plan({ plan_type: 'spread_propaganda', row_number: 3, status: 'resolved', result: null })]),
		]);
		expect(statusWords(html)).toEqual([{ text: 'No effect', cls: '' }]);
	});

	it('says nothing on a future plan', () => {
		const html = draw([row(9, [plan({ plan_type: 'exchange_courtiers', row_number: 9 })])]);
		expect(statusWords(html)).toEqual([]);
	});

	// The server stores "make" when a war or a liaison ends. The record must not
	// show it: the book gives neither a Make or a Mar.
	it('never shows Make on a Make War line, though the server stored "make"', () => {
		const html = draw([row(4, [plan({ plan_type: 'make_war', row_number: 4, status: 'resolved', result: 'make' })])]);
		expect(html).toContain('Make War');
		expect(statusWords(html)).toEqual([]);
		expect(html).not.toMatch(/status-word[^>]*>\s*Make\b/);
	});

	it('never shows Make on a Clandestinely Liaise line, though the server stored "make"', () => {
		const html = draw([
			row(5, [plan({ plan_type: 'clandestinely_liaise', row_number: 5, status: 'resolved', result: 'make' })]),
		]);
		expect(html).toContain('Clandestinely Liaise');
		expect(statusWords(html)).toEqual([]);
	});

	it('gives each line one word at most, and a war or liaison beside a plan adds none', () => {
		const html = draw([
			row(5, [
				plan({ plan_type: 'propose_decree', row_number: 5, status: 'resolved', result: 'make' }),
				plan({ plan_type: 'clandestinely_liaise', row_number: 5, status: 'resolved', result: 'make', row_order: 1 }),
			]),
		]);
		expect(statusWords(html)).toEqual([{ text: 'Make', cls: 'success' }]);
	});
});

describe('the current row', () => {
	const rows = Array.from({ length: 13 }, (_, i) => row(i + 1));

	it('is marked on exactly one row', () => {
		const html = draw(rows, { currentRow: 6 });
		expect(html.match(/data-state="current"/g)).toHaveLength(1);
		// The Prologue's row, then rows 1 to 5.
		expect(html.match(/data-state="past"/g)).toHaveLength(6);
		// 7 to 13, and the Shake-Up row after them.
		expect(html.match(/data-state="future"/g)).toHaveLength(8);
	});

	// The current row is marked by a bar and a number colour and nothing behind
	// it, and the rules below are what say so.
	describe('is a deep gold number and a 2px bar down the left edge, with no fill', () => {
		const css = styleOf(SOURCE);
		const decls = declarations(css);
		const of = (selector: string, prop: string) =>
			decls.filter((d) => d.selector === selector && d.prop === prop).map((d) => d.value);

		it('draws the bar as an inset deep gold shadow', () => {
			const bars = decls.filter(
				(d) => d.prop === 'box-shadow' && d.selector.includes(".record-row[data-state='current']"),
			);
			expect(bars.map((d) => d.value)).toEqual(['inset 2px 0 0 var(--color-accent)']);
		});

		it('paints the number deep gold, and every other number faint', () => {
			expect(of(".record-row[data-state='current'] .row-num", 'color')).toEqual(['var(--color-accent)']);
			expect(of('.row-num', 'color')).toEqual(['var(--color-text-faint)']);
		});

		it('gives no row a background', () => {
			const fills = decls.filter(
				(d) => /^background(-color)?$/.test(d.prop) && /record-row|row-num|lines/.test(d.selector),
			);
			expect(fills).toEqual([]);
		});
	});
});

describe('the Shake-Up row', () => {
	it('draws the house burst, not the typed star', () => {
		const html = draw([]);
		expect(html).toContain('The Shake-Up');
		expect(count(html, 'burst')).toBe(1);
		// The burst's three strokes (LogMark's shake_up family).
		expect(html).toContain('M12 3v18');
		expect(html).not.toContain('✶');
		expect(html).not.toContain('★');
	});

	it('follows the game: future, then current, then past', () => {
		const state = (phase: GamePhase) =>
			draw([], { phase, currentRow: 13 }).match(/class="shakeup-row[^"]*" data-state="(\w+)"/)?.[1];
		expect(state('main_event')).toBe('future');
		expect(state('shake_up')).toBe('current');
		expect(state('ended')).toBe('past');
	});

	it('shows its three pips only once the Shake-Up is under way', () => {
		const shakeUp = (html: string) => html.match(/<li class="shakeup-row[\s\S]*?<\/li>/)?.[0] ?? '';
		expect(count(shakeUp(draw([], { phase: 'main_event' })), 'pip')).toBe(0);
		expect(count(shakeUp(draw([], { phase: 'shake_up', shakeUpCategory: 'knowledge' })), 'pip')).toBe(3);
	});

	it('makes a button of each act that has begun, named for where it goes', () => {
		expect(pips(draw([], { phase: 'shake_up', shakeUpCategory: 'knowledge' })).slice(3)).toEqual([
			{ name: 'Esteem, done. Open in Chat', pressable: true },
			{ name: 'Knowledge, being played. Open in Chat', pressable: true },
			{ name: 'Power, not begun', pressable: false },
		]);
		expect(
			pips(draw([], { phase: 'ended' }))
				.slice(3)
				.map((p) => p.pressable),
		).toEqual([true, true, true]);
	});

	it('draws a pip as a small piece, never a circle: a filled circle is a status dot', () => {
		const pip = declarations(styleOf(SOURCE)).filter((d) => d.selector === '.pip');
		const prop = (name: string) => pip.find((d) => d.prop === name)?.value;
		expect(prop('border-radius')).toBe('var(--radius-piece)');
		// The same size as before: the corner is the change.
		expect(prop('width')).toBe('20px');
		expect(prop('height')).toBe('20px');
		expect(SOURCE).not.toMatch(/\.pip[^{]*\{[^}]*radius-dot/);
	});
});

describe('the Prologue row', () => {
	const prologueRow = (html: string) =>
		html.match(/<li class="prologue-row[^"]*" data-state="\w+">[\s\S]*?<\/li>/)?.[0] ?? '';

	it('stands above row 1, with the sunrise mark and the words "The Prologue"', () => {
		const html = draw([]);
		const at = html.indexOf('class="prologue-row');
		expect(at).toBeGreaterThan(-1);
		expect(at).toBeLessThan(html.indexOf('class="record-row'));
		expect(prologueRow(html)).toContain('The Prologue');
		// LogMark's prologue family: the horizon and the sun's rays.
		expect(prologueRow(html)).toContain('M2.5 19.5h19');
		expect(prologueRow(html)).toContain('M6 19.5a6 6 0 0 1 12 0');
	});

	it('follows the game: faint in the lobby, current while it is played, past after', () => {
		const state = (phase: GamePhase) =>
			draw([], { phase, currentRow: 0 }).match(/class="prologue-row[^"]*" data-state="(\w+)"/)?.[1];
		expect(state('lobby')).toBe('future');
		expect(state('prologue')).toBe('current');
		for (const phase of ['main_event', 'shake_up', 'ended'] as const) expect(state(phase)).toBe('past');
	});

	// The scroll-into-view effect looks for the current row, so in the Prologue it lands here, and
	// before it nothing is current.
	it('is the only current row in the Prologue, and none is current in the lobby', () => {
		expect(draw([], { phase: 'prologue', currentRow: 0 }).match(/data-state="current"/g)).toHaveLength(1);
		expect(draw([], { phase: 'lobby', currentRow: 0 })).not.toContain('data-state="current"');
	});

	it('replaces the line that said when play starts, in every phase', () => {
		for (const phase of ['lobby', 'prologue', 'main_event', 'shake_up', 'ended'] as const) {
			const html = draw([], { phase });
			expect(html).not.toContain('Play starts');
			expect(count(html, 'record-row')).toBe(13);
		}
	});

	it('has no line to tap on a blank list, and no pip in the lobby', () => {
		for (const phase of ['lobby', 'prologue'] as const) {
			expect(lineButtons(draw([], { phase, currentRow: 0 }))).toHaveLength(0);
		}
		expect(pips(draw([], { phase: 'lobby', currentRow: 0 }))).toEqual([]);
	});

	// Done, being played and not begun, by where the Prologue is (owner, 2026-12-27).
	it.each([
		['before round 1 opens', { phase: 'prologue' as const }, ['pending', 'pending', 'pending']],
		['in round 1', { phase: 'prologue' as const, prologueRound: 1 }, ['current', 'pending', 'pending']],
		['in round 3', { phase: 'prologue' as const, prologueRound: 3 }, ['done', 'done', 'current']],
		['in the closing', { phase: 'prologue' as const, prologueClosing: true }, ['done', 'done', 'done']],
		['once play has started', { phase: 'main_event' as const }, ['done', 'done', 'done']],
		['in the Shake-Up', { phase: 'shake_up' as const }, ['done', 'done', 'done']],
		['at the end', { phase: 'ended' as const }, ['done', 'done', 'done']],
	])('draws its three round pips %s', (_, over, states) => {
		const html = draw([], { currentRow: 0, ...over });
		const words = { done: 'done. Open in Chat', current: 'being played. Open in Chat', pending: 'not begun' };
		expect(pips(html).slice(0, 3)).toEqual(
			states.map((st, i) => ({
				name: `Round ${i + 1}, ${words[st as keyof typeof words]}`,
				pressable: st !== 'pending',
			})),
		);
		expect([...prologueRow(html).matchAll(/class="pip [^"]*" data-state="(\w+)"/g)].map((m) => m[1])).toEqual(states);
	});
});

describe('the two edge rows share their mark', () => {
	// The Prologue's sunrise and the Shake-Up's burst are painted by one rule, in the row's own colour, so
	// each turns gold with its label while its row is current. `.row-num` paints faint, which neither may
	// inherit (a mark that stayed faint beside a gold label was the fault).
	it('draws both marks in a .edge-mark, which takes the row colour', () => {
		const html = draw([]);
		const marks = html.match(/class="row-num edge-mark/g) ?? [];
		expect(marks).toHaveLength(2);
		const css = declarations(styleOf(SOURCE));
		const color = css.find((d) => d.selector === '.edge-mark' && d.prop === 'color')?.value;
		expect(color).toBe('inherit');
		// ...and the row colour is gold while current, for both rows.
		const gold = css.find(
			(d) => d.prop === 'color' && d.value === 'var(--color-accent)' && d.selector.includes('.prologue-row'),
		);
		expect(gold?.selector).toMatch(
			/\.prologue-row\[data-state='current'\][\s\S]*\.shakeup-row\[data-state='current'\]/,
		);
		// The two old names for one thing are gone.
		expect(SOURCE).not.toContain('prologue-mark');
		expect(SOURCE).not.toContain('shakeup-mark');
	});
});

describe('the heading', () => {
	it('is "Events", with the "?" that opens Help at its Public Record tab, above the Prologue row', () => {
		const html = draw([]);
		expect(html.match(/<h3[^>]*>([^<]*)</)?.[1]).toBe('Events');
		expect(html).toContain('aria-label="Help: the Public Record"');
		expect(html.indexOf('Events')).toBeLessThan(html.indexOf('class="prologue-row'));
	});
});

describe('the list around the lines', () => {
	it('puts the ranking mark between rows 4|5, 8|9 and 12|13', () => {
		const html = draw(Array.from({ length: 13 }, (_, i) => row(i + 1)));
		expect(count(html, 'engrailed')).toBe(3);
		// The podium (LogMark's ranking family), once per divider.
		expect(html.match(/M9 20\.5V6h6v14\.5/g)).toHaveLength(3);
		// Each divider is announced, since its picture carries the meaning.
		expect(html.match(/Ranking update/g)).toHaveLength(3);
	});

	it('lists a delayed newcomer before the row’s plans, by name, with the plan words nowhere', () => {
		const line = (asset_id: number | null) => {
			const arrival = { id: 1, origin_plan_id: 4, player_id: 2, row_number: 7, name: 'Sister Ilse', asset_id };
			const html = draw([{ ...row(7, [plan({ plan_type: 'seek_answers', row_number: 7 })]), arrivals: [arrival] }]);
			expect(lineButtons(html)).toHaveLength(2);
			return textOf(lineButtons(html)[0]!);
		};
		expect(line(null)).toBe('Sister Ilse arrives');
		expect(line(9)).toBe('Sister Ilse arrived');
	});

	it('never cuts a delayed newcomer’s line, whose last word says whether they have arrived', () => {
		expect(styleOf(SOURCE)).toMatch(/\.line-text\.arrival-line \{[^}]*white-space: normal/);
		const arrival = { id: 1, origin_plan_id: 4, player_id: 2, row_number: 7, name: 'Sister Ilse', asset_id: null };
		expect(lineButtons(draw([{ ...row(7), arrivals: [arrival] }]))[0]).toMatch(/line-text[^"]*arrival-line/);
	});

	it('marks a delayed newcomer with the peer icon, and a plan with none', () => {
		const arrival = { id: 1, origin_plan_id: 4, player_id: 2, row_number: 7, name: 'Sister Ilse', asset_id: null };
		const html = draw([{ ...row(7, [plan({ plan_type: 'seek_answers', row_number: 7 })]), arrivals: [arrival] }]);
		expect(lineButtons(html).map((l) => l.includes('type-icon'))).toEqual([true, false]);
	});

	it('draws a row that holds only a delayed newcomer', () => {
		const arrival = { id: 1, origin_plan_id: 4, player_id: 2, row_number: 7, name: 'Sister Ilse', asset_id: null };
		expect(lineButtons(draw([{ ...row(7), arrivals: [arrival] }]))).toHaveLength(1);
	});
});

// While a jump waits on the server, what was tapped says "…" (owner, 2026-12-27, DECISIONS "The
// Prologue's chat"), and nothing else does.
describe('the thing that is waiting', () => {
	const busy = (html: string) => buttons(html).filter((b) => b.includes('aria-busy="true"'));

	it('is a pip saying "…" for its number, keeping its look and its name', () => {
		const html = draw([], { phase: 'prologue', currentRow: 0, prologueRound: 3, waiting: 'round:2' });
		expect(busy(html)).toHaveLength(1);
		expect(busy(html)[0]).toContain('aria-label="Round 2, done. Open in Chat"');
		expect(busy(html)[0]).toContain('data-state="done"');
		expect(textOf(busy(html)[0]!)).toBe('…');
		// The other two keep their numbers.
		expect(textOf(html)).toContain('1');
		expect(textOf(html)).toContain('3');
	});

	it('is an act pip the same way, in its current look', () => {
		const html = draw([], { phase: 'shake_up', shakeUpCategory: 'knowledge', waiting: 'act:knowledge' });
		expect(busy(html)).toHaveLength(1);
		expect(busy(html)[0]).toContain('data-state="current"');
		expect(textOf(busy(html)[0]!)).toBe('…');
	});

	it('is the one line tapped, with "…" for its arrow, of two scene lines that go to one post', () => {
		const first = scene(2, 3, 'Scene: A quiet word');
		const second = scene(2, 1, 'Scene: A loud one');
		const html = draw([row(2, [], [first, second])], { waiting: `entry:${second.id}` });
		expect(busy(html)).toHaveLength(1);
		expect(busy(html)[0]).toContain('A loud one');
		expect(busy(html)[0]).toMatch(/data-kind="arrow"[^>]*>[\s\S]*…/);
		expect(busy(html)[0]).not.toContain('<path d="M9 5.5');
		expect(lineButtons(html)[0]).not.toContain('…');
	});

	// A plan's line and its delayed newcomer's share a plan id, so the two are told apart.
	it.each([['plan' as const], ['arrival' as const]])('is the %s line alone, not the other', (kind) => {
		const introductions = plan({ plan_type: 'make_introductions', row_number: 7 });
		const arrival = {
			id: introductions.id,
			origin_plan_id: introductions.id,
			player_id: 2,
			row_number: 7,
			name: 'Ilse',
			asset_id: null,
		};
		const html = draw([{ ...row(7, [introductions]), arrivals: [arrival] }], {
			waiting: `${kind}:${introductions.id}`,
		});
		expect(busy(html)).toHaveLength(1);
		expect(busy(html)[0]!.includes('Ilse')).toBe(kind === 'arrival');
	});

	it('is nothing at rest', () => {
		const html = draw([row(1, [plan({ plan_type: 'make_war', row_number: 1 })])], { phase: 'ended' });
		expect(html).not.toContain('aria-busy');
		expect(html).not.toContain('…');
	});
});

describe('the stylesheet', () => {
	const css = styleOf(SOURCE);
	const decls = declarations(css);

	it('keeps every line and the first-line number at the touch floor, by token', () => {
		const heights = decls.filter((d) => /^(min-)?height$/.test(d.prop) && d.value === 'var(--size-tap)');
		const selectors = heights.map((d) => d.selector);
		expect(selectors).toContain('.row-num.with-lines');
		// Both edge rows (the Prologue's and the Shake-Up's) share one rule.
		expect(selectors.join(' ')).toMatch(/\.prologue-row[\s\S]*\.shakeup-row/);
		// A line is a tapRow, whose own recipe holds the 44px (tapRow.css); this
		// file only strips its padding and rule, and must not shrink it.
		const shrunk = decls.filter((d) => d.selector === '.line' && /^(min-)?height$/.test(d.prop));
		expect(shrunk).toEqual([]);
	});

	it("narrows the row number's column to 28px, and cuts a scene line after two lines, not one", () => {
		expect(decls.find((d) => d.selector === '.row-num' && d.prop === 'width')?.value).toBe('28px');
		const line = (prop: string) => decls.find((d) => d.selector === '.line-text.scene-line' && d.prop === prop)?.value;
		expect(line('-webkit-line-clamp')).toBe('2');
		expect(line('white-space')).toBe('normal');
		// Padding on a clamped box lets the third line show through it.
		expect(decls.filter((d) => d.selector === '.line-text.scene-line' && /^padding/.test(d.prop))).toEqual([]);
		// A plan's name stays on one line.
		expect(decls.find((d) => d.selector === '.line-text' && d.prop === 'white-space')?.value).toBe('nowrap');
	});

	it('writes no colour literal and no typed star', () => {
		expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
		expect(css).not.toMatch(/\brgba?\(/);
	});
});
