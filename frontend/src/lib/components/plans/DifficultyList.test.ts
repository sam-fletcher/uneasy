import { describe, expect, it } from 'vitest';
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import DifficultyList from './DifficultyList.svelte';
import CourtiersForm from './courtiers/PrepForm.svelte';
import DuelPrepForm from './duel/PrepForm.svelte';
import IntroductionsPrepForm from './introductions/PrepForm.svelte';
import { piecesIn, listRowsIn } from './pieceTestKit';
import { rumorRank, targetPlayerRank, viewAtStop } from '#lib/plans/difficulty.js';
import type { PlanContext } from './types';
import { text } from '#lib/testing/html.js';

// The target pickers of Exchange Courtiers, Propose Duel and Spread Rumors (round 20, boards
// R20-72, R20-91, R20-100, R20-101): a vertical list, the whole row the button; the chosen row
// opens to the difficulty piece; the others are one line, the rank chip then "Diff." and the
// number. svelte/server runs no $effect, so a form's picked row is checked in the browser
// (frontend/tests/e2e); what is pinned here is the list's own states, and the rows each form
// builds from the rankings.

const players = [
	{ id: 1, display_name: 'alice', seat_order: 1, token_color: null },
	{ id: 2, display_name: 'bob', seat_order: 2, token_color: null },
	{ id: 3, display_name: 'carol', seat_order: 3, token_color: null },
] as never;
const ranks = [
	{ id: 1, game_id: 1, category: 'power', player_id: 2, rank: 2 },
	{ id: 2, game_id: 1, category: 'power', player_id: 3, rank: 4 },
	{ id: 3, game_id: 1, category: 'esteem', player_id: 1, rank: 3 },
	{ id: 4, game_id: 1, category: 'esteem', player_id: 2, rank: 2 },
] as never;

const title = createRawSnippet((id: () => number) => ({ render: () => `<span>row ${id()}</span>` }));
const items = [2, 3].map((id) => {
	const source = targetPlayerRank('exchange_courtiers', id, ranks);
	return { id, view: source && viewAtStop(source) };
});
const draw = (over: Record<string, unknown> = {}) =>
	render(DifficultyList, { props: { items, players, selected: null, onSelect: () => {}, title, ...over } as never })
		.body;

describe('DifficultyList', () => {
	it('draws a row’s second line shut or open, and its note only with the piece', () => {
		const withLines = items.map((i) => ({ ...i, subtitle: `Row ${i.id}`, note: `note ${i.id}` }));
		const html = draw({ items: withLines, selected: 2 });
		expect(text(html)).toContain('Row 2');
		expect(text(html)).toContain('Row 3');
		expect(text(html)).toContain('note 2');
		expect(text(html)).not.toContain('note 3');
	});

	it('says on a shut row what makes its number: the chip or the reason, then what the gap added', () => {
		const gap = { change: 2, cause: { kind: 'gap', outranker: 2, outranked: 1 } };
		const html = draw({
			items: [
				{ id: 2, view: { ...items[0].view, value: 6, pushes: [gap] } },
				{ id: 3, view: { value: 6, base: 4, rank: null, pushes: [gap] }, reason: '2 peers' },
			],
		});
		const rows = (html.match(/<button[\s\S]*?<\/button>/g) ?? []).map((r) => text(r).replace(/\s+/g, ' '));
		expect(rows[0]).toMatch(/POW 2 ?\+2 ?Diff\. 6/);
		expect(rows[1]).toMatch(/2 peers ?\+2 ?Diff\. 6/);
	});

	it('is one button per row, each closed to its chip and "Diff." and the number when nothing is chosen', () => {
		const html = draw();
		expect(listRowsIn(html)).toEqual([
			{ value: 4, open: false },
			{ value: 2, open: false },
		]);
		expect(piecesIn(html)).toEqual([]);
		expect(text(html)).toContain('POW 2');
		expect(text(html)).toContain('POW 4');
		expect(text(html)).toMatch(/Diff\. 4/);
	});

	it('opens the chosen row to the same piece the open step draws, and leaves the others one line', () => {
		const html = draw({ selected: 2 });
		expect(listRowsIn(html)).toEqual([
			{ value: 4, open: true },
			{ value: 2, open: false },
		]);
		// bob is power rank 2, from the hard end: the chip stops at 4.
		expect(piecesIn(html)).toEqual([
			expect.objectContaining({
				value: 4,
				base: 4,
				from: 'hard',
				stop: 4,
				track: 'power',
				rank: 2,
				rankPlayer: 2,
				pushes: [],
			}),
		]);
		expect(text(html)).toMatch(/Diff\. 2/);
		expect(text(html)).not.toMatch(/Diff\. 4/);
	});

	it("draws a watcher's copy the same, the chosen row grey (theirs) and every row inert", () => {
		const html = draw({ selected: 2, readOnly: true });
		expect(html).toMatch(/<button[^>]*class="[^"]*theirs[^"]*"/);
		expect(html).not.toMatch(/<button[^>]*class="[^"]*\bselected\b/);
		for (const b of html.match(/<button[^>]*>/g) ?? []) expect(b).toContain('disabled');
		expect(piecesIn(html)).toHaveLength(1);
	});

	it('is a row of its title alone when the rank is not on this client yet', () => {
		const html = draw({ items: [{ id: 2, view: null }] });
		expect(listRowsIn(html)).toEqual([{ value: null, open: false }]);
		expect(text(html)).not.toContain('Diff.');
	});

	it('writes no "status", no arithmetic and no "lower is better"', () => {
		const t = text(draw({ selected: 2 }));
		expect(t).not.toMatch(/status|minus|lower rank/i);
	});
});

// The forms build their rows from the table's rankings: the difficulty each player would be.
function ctxFor(over: Partial<PlanContext> = {}): PlanContext {
	return {
		gameID: 1,
		currentRow: 5,
		endingMode: null,
		plans: [],
		assets: [],
		players,
		rankings: ranks,
		currentPlayerID: 1,
		focusPlayerID: 1,
		isFocusPlayer: true,
		rollActive: false,
		rollOutcome: null,
		activeRoll: null,
		onRollCreated: () => {},
		onPlansChanged: () => {},
		onPlanPrepared: () => {},
		readOnly: false,
		prepDraft: null,
		emitPrepDraft: () => {},
		...over,
	} as PlanContext;
}

describe("the target pickers' rows", () => {
	it("Exchange Courtiers: a row per other player, each the target's power from the hard end", () => {
		const html = render(CourtiersForm, { props: { ctx: ctxFor() } }).body;
		// bob is power 2 -> 4; carol power 4 -> 2.
		expect(listRowsIn(html)).toEqual([
			{ value: 4, open: false },
			{ value: 2, open: false },
		]);
	});

	it("Propose Duel: a row per other player, each the challenged player's esteem from the hard end", () => {
		const html = render(DuelPrepForm, { props: { ctx: ctxFor() } }).body;
		// bob is esteem 2 -> 4; carol has no esteem rank on this client, so her row is her name alone.
		expect(listRowsIn(html)).toEqual([
			{ value: 4, open: false },
			{ value: null, open: false },
		]);
	});
});

// A name alone on its line keeps its player's colour (owner, 2026-12-31): the stylesheet's half is
// pinned in inlineText.test.ts, and `fixed` on the name is the other half. Make Demands' rows are
// checked in prepDifficulty.test.ts.
describe('the player lists keep each name in its colour', () => {
	it.each([
		['Exchange Courtiers', CourtiersForm],
		['Propose Duel', DuelPrepForm],
	])('%s', (_, Form) => {
		const html = render(Form, { props: { ctx: ctxFor() } }).body;
		const rows = html.match(/<button[\s\S]*?<\/button>/g)!.filter((r) => r.includes('difficulty-row'));
		expect(rows).toHaveLength(2);
		for (const r of rows) expect(r).toMatch(/class="player-name[^"]*\bfixed\b/);
	});
});

describe("Spread Rumors' rows: the piece turns round between two of one owner's assets", () => {
	const mc = { is_main_character: true, owner_id: 2 };
	const other = { is_main_character: false, owner_id: 2 };

	it("a main character is its owner's esteem from the hard end; any other asset is the preparer's from the easy end", () => {
		expect(rumorRank(mc, 1, ranks)).toEqual({ playerID: 2, category: 'esteem', rank: 2, from: 'hard' });
		expect(rumorRank(other, 1, ranks)).toEqual({ playerID: 1, category: 'esteem', rank: 3, from: 'easy' });
	});

	it('so the two rows differ in direction, chip and number, though one player owns both', () => {
		const a = viewAtStop(rumorRank(mc, 1, ranks)!);
		const b = viewAtStop(rumorRank(other, 1, ranks)!);
		expect([a.value, b.value]).toEqual([4, 3]);
		expect([a.rank?.playerID, b.rank?.playerID]).toEqual([2, 1]);
	});

	it("reads the PREPARER's esteem for another asset: a watcher's mirror passes the focus player, not itself", () => {
		expect(rumorRank(other, 3, ranks)).toBeNull(); // carol has no esteem rank here, so nothing is claimed
	});

	it('is nothing until the rank is on this client', () => {
		expect(rumorRank(mc, 1, [])).toBeNull();
	});
});

describe('Make Introductions: the preparation form draws the difficulty of the number picked', () => {
	it('is the DIFFICULTY row alone, 2 ringed and 1 more for the one peer it starts at', () => {
		const ctx = { gameID: 1, players, currentPlayerID: 1, readOnly: false, rankings: ranks } as never as PlanContext;
		const html = render(IntroductionsPrepForm, { props: { ctx } }).body;
		expect(piecesIn(html)).toEqual([
			expect.objectContaining({ value: 3, base: 2, ring: 2, from: undefined, pushes: ['peers:1'] }),
		]);
	});
});
