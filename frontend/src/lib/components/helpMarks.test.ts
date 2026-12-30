import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import AssetCardSelectable from './AssetCardSelectable.svelte';
import AssetCreationForm from './AssetCreationForm.svelte';
import HelpContent from './HelpContent.svelte';
import HelpMark, { MARK_MIN_HEIGHT, MARK_MIN_WIDTH } from './HelpMark.svelte';
import RetinueSheet from './RetinueSheet.svelte';
import RetinueView from './RetinueView.svelte';
import ChoiceStatus from './phases/prologue/ChoiceStatus.svelte';
import RankingsSheet from './table/RankingsSheet.svelte';
import { answerHelpRing, HELP_TABS, helpPanel, openHelp } from '#lib/sheets/helpPanel.svelte.js';
import { declarations, styleOf } from './shared/cssTestKit';
import { text } from '#lib/testing/html.js';
import type { Asset, Marginalium, Player, ProjectedRankings, Ranking } from '#lib/api/index.js';

/*
 * The small "?" marks that open Help at the tab that explains the idea (the "Concepts where they're
 * met" board): where they are drawn, who sees them, and how a ring reaches the sheet. Drawn through
 * svelte/server (no DOM), as the other component tests are; the real geometry (the tap boxes, whether
 * one overlaps another control) is measured in tests/e2e/help_marks.spec.ts.
 */

const read = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');
const html = (component: unknown, props: Record<string, unknown> = {}) =>
	render(component as never, { props } as never).body;
/** How many marks a render holds, and the topics they name. */
const marks = (body: string) => [...body.matchAll(/aria-label="(Help: [^"]*)"/g)].map((m) => m[1]);

function asset(id: number, notes: string[], tornAt: number[] = []): Asset {
	const marginalia: Marginalium[] = notes.map((t, i) => ({
		id: id * 10 + i,
		asset_id: id,
		position: i + 1,
		text: t,
		is_torn: tornAt.includes(i + 1),
		torn_at: null,
		torn_by_id: null,
		title: null,
	}));
	return {
		id,
		game_id: 1,
		owner_id: 2,
		creator_id: 2,
		asset_type: 'holding',
		name: `Asset ${id}`,
		is_main_character: false,
		is_leveraged: false,
		is_destroyed: false,
		created_at: '',
		destroyed_at: null,
		linked_card_suit: null,
		linked_card_value: null,
		marginalia,
		secret_count: 0,
	};
}

const players = [
	{ id: 1, display_name: 'otto', seat_order: 1, token_color: null },
	{ id: 2, display_name: 'wren', seat_order: 2, token_color: null },
] as unknown as Player[];

describe('openHelp(tab)', () => {
	it('opens on Goal when no tab is named, as the title bar\'s "?" does', () => {
		openHelp();
		expect(helpPanel.request.tab).toBe('goal');
		expect(helpPanel.request.host).toBeUndefined();
	});

	it('is not fooled by a click event: a handler that is openHelp itself gets the event as its tab, and opens on Goal', () => {
		openHelp(new Event('click') as never, new Event('click') as never);
		expect(helpPanel.request).toEqual({ tab: 'goal', host: undefined });
		openHelp('no-such-tab' as never);
		expect(helpPanel.request.tab).toBe('goal');
		expect(HELP_TABS).toEqual(['goal', 'record', 'plans', 'rankings', 'dice', 'assets']);
	});

	it('is never passed bare as a handler: the lobby\'s "Skim the basic rules" row calls it with the click', () => {
		const walk = (dir: string): string[] =>
			readdirSync(join(__dirname, dir), { withFileTypes: true }).flatMap((d) =>
				d.isDirectory() ? walk(join(dir, d.name)) : d.name.endsWith('.svelte') ? [join(dir, d.name)] : [],
			);
		const bare = [...walk('..'), ...walk('../../routes')].filter((f) => /=\{openHelp\}/.test(read(f)));
		expect(bare).toEqual([]);
		expect(read('../../routes/table/[id]/+page.svelte')).toContain('onOpenHelp={() => openHelp()}');
	});

	it('carries the tab and the column the mark asked for, and counts every ring', () => {
		const before = helpPanel.requests;
		const host = () => null;
		openHelp('assets', host);
		expect(helpPanel.request).toEqual({ tab: 'assets', host });
		openHelp('rankings');
		expect(helpPanel.request).toEqual({ tab: 'rankings', host: undefined });
		expect(helpPanel.requests).toBe(before + 2);
	});

	it("reaches HelpContent: the sheet opens on the tab, and HelpButton hands the request's tab down", () => {
		// The tab prop is read once, when HelpContent mounts (it remounts with each open of the sheet).
		expect(text(html(HelpContent, { tab: 'assets', onFeedback: () => {} }))).toContain('Holding');
		expect(text(html(HelpContent, { tab: 'rankings', onFeedback: () => {} }))).toContain('ranked against each other');
		expect(read('HelpButton.svelte')).toMatch(/<HelpContent\s+\{tab\}/);
	});
});

describe('answerHelpRing: two rings never make two Helps', () => {
	it('opens once for a new count, and not again for the same count', () => {
		const first = answerHelpRing({ open: false, seen: 0 }, 1);
		expect(first).toEqual({ seen: 1, opened: true });
		expect(answerHelpRing({ open: true, seen: first.seen }, 1).opened).toBe(false);
	});

	it('does not open again for a second ring while Help is up', () => {
		const second = answerHelpRing({ open: true, seen: 1 }, 2);
		expect(second).toEqual({ seen: 2, opened: false });
	});

	it('answers a ring made after Help was closed', () => {
		expect(answerHelpRing({ open: false, seen: 2 }, 3).opened).toBe(true);
	});
});

describe('HelpMark', () => {
	it('names its topic for screen readers and draws the 16px house glyph', () => {
		const body = html(HelpMark, { tab: 'assets', topic: 'assets' });
		expect(marks(body)).toEqual(['Help: assets']);
		expect(body).toContain('width="16"');
		expect(body).toContain('type="button"');
	});

	it('never has a tap box under 44 wide or 24 tall, however it is asked', () => {
		expect([MARK_MIN_WIDTH, MARK_MIN_HEIGHT]).toEqual([44, 24]);
		const small = html(HelpMark, { tab: 'assets', topic: 'assets', width: 10, height: 10 });
		expect(small).toContain('--mark-w: 44px');
		expect(small).toContain('--mark-h: 24px');
		const big = html(HelpMark, { tab: 'assets', topic: 'assets', width: 56, height: 30 });
		expect(big).toContain('--mark-w: 56px');
		expect(big).toContain('--mark-h: 30px');
	});

	it("hangs the box out of its row: the slot is the row's height and the button is centred on it", () => {
		const css = declarations(styleOf(read('HelpMark.svelte')));
		const at = (sel: string, prop: string) => css.find((d) => d.selector === sel && d.prop === prop)?.value;
		expect(at('.help-mark-slot', 'align-self')).toBe('stretch');
		expect(at('.help-mark', 'position')).toBe('absolute');
		expect(at('.help-mark', 'top')).toBe('50%');
		expect(at('.help-mark', 'width')).toBe('var(--mark-w)');
		expect(at('.help-mark', 'height')).toBe('var(--mark-h)');
		// Deep gold, the heading's gold: a colour through a token, never a literal.
		expect(at('.help-mark', 'color')).toBe('var(--color-text-gold)');
	});
});

describe('mark 1: the choosing screen', () => {
	it('is beside "Claim one tile from any category." on your move, and goes to Rankings', () => {
		const body = html(ChoiceStatus, { isMyTurn: true, unspent: 3 });
		expect(text(body)).toContain('Claim one tile from any category.');
		expect(marks(body)).toEqual(['Help: the tracks']);
	});

	it('is not drawn when the line is not (no one is owed, or no screen is drawn)', () => {
		expect(marks(html(ChoiceStatus, { isMyTurn: false, unspent: 3 }))).toEqual([]);
		expect(marks(html(ChoiceStatus, { isMyTurn: false, unspent: null }))).toEqual([]);
	});
});

describe("mark 2: the asset form's marginalia label", () => {
	const form = (props: Record<string, unknown> = {}) =>
		html(AssetCreationForm, { gameID: 1, assetType: 'peer', name: '', marginalia: '', ...props });

	it('is beside the marginalia label, once, and not beside the name', () => {
		const body = form();
		expect(marks(body)).toEqual(['Help: assets']);
		// Label and mark share one row; the name's label has none.
		expect(body).toMatch(
			/class="acf-label-row[^"]*"[^>]*><p class="acf-label[^"]*">First marginalia<\/p>[\s\S]*?Help: assets/,
		);
		const nameSection = body.match(/<p class="acf-label[^"]*">Name<\/p>[\s\S]*?<\/section>/)![0];
		expect(nameSection).not.toContain('Help:');
	});

	it('goes with the label whatever it says: the Closing\'s "The title, in your words"', () => {
		const body = form({ marginaliaLabel: 'The title, in your words', nameLabel: 'Name' });
		expect(text(body)).toContain('The title, in your words');
		expect(marks(body)).toEqual(['Help: assets']);
	});

	it('is still there when the name is already decided, and when the heading is dropped', () => {
		expect(marks(form({ fixedName: 'Lady Ashby' }))).toEqual(['Help: assets']);
		expect(marks(form({ heading: false }))).toEqual(['Help: assets']);
	});

	it('is 56×28: the label sits a few px above the field, and the box fills that gap and no more', () => {
		expect(form()).toContain('--mark-w: 56px');
		expect(form()).toContain('--mark-h: 28px');
	});

	it("is not on the claim step's own row, which is a button", () => {
		const modal = read('phases/ClaimChoiceModal.svelte');
		expect(modal).not.toContain('HelpMark');
		// The row the form lives in is drawn by the modal; a "?" inside a button would be a button in a button.
		expect(read('HelpMark.svelte')).toContain('type="button"');
	});

	it('asks for the whole screen when it is inside the claim sheet, which covers the whole screen', () => {
		expect(read('phases/ClaimChoiceModal.svelte')).toMatch(/provideSheetHost\(\(\) => null\)/);
	});
});

describe('mark 3 and the count: an open retinue card', () => {
	const card = (a: Asset, props: Record<string, unknown> = {}) =>
		html(AssetCardSelectable, { asset: a, marginaliaSelectable: true, sectioned: true, ...props });

	it('reads "MARGINALIA 1/4" for one note, with the count in its own span', () => {
		const body = card(asset(1, ['one']));
		expect(text(body)).toContain('Marginalia 1/4');
		expect(body).toMatch(/<span class="sub-count[^"]*">1\/4<\/span>/);
		expect(marks(body)).toEqual(['Help: assets']);
	});

	it('counts the notes the asset holds, torn ones too: a torn note still fills its slot', () => {
		expect(text(card(asset(1, ['a', 'b', 'c', 'd'])))).toContain('Marginalia 4/4');
		expect(text(card(asset(1, ['a', 'b'], [2])))).toContain('Marginalia 2/4');
	});

	it('is drawn only where the sub-headings are (the retinue), and the count with it', () => {
		const body = card(asset(1, ['one']), { sectioned: false });
		expect(marks(body)).toEqual([]);
		expect(text(body)).not.toContain('1/4');
	});

	it('draws the count in the secondary shade', () => {
		const css = declarations(styleOf(read('AssetCardSelectable.svelte')));
		expect(css.find((d) => d.selector === '.sub-count' && d.prop === 'color')?.value).toBe(
			'var(--color-text-secondary)',
		);
	});

	it("is 56×24: the heading sits in 25px between the card's header and its first note", () => {
		expect(card(asset(1, ['one']))).toContain('--mark-w: 56px');
		expect(card(asset(1, ['one']))).toContain('--mark-h: 24px');
	});
});

describe("mark 4: the retinue's title", () => {
	const retinue = (props: Record<string, unknown>) =>
		html(RetinueView, { players, members: [], assets: [asset(1, ['a'])], ...props });

	it('is beside "Your Retinue"', () => {
		const body = retinue({ playerId: 2, viewerPlayerId: 2 });
		expect(text(body)).toContain('Your Retinue');
		expect(marks(body)).toContain('Help: assets');
	});

	it("is not on another player's retinue (owner, 2026-12-11): the presence stays on the title's line", () => {
		const body = retinue({ playerId: 2, viewerPlayerId: 1 });
		expect(text(body)).toMatch(/wren\s*'s Retinue/);
		expect(marks(body)).toEqual([]);
		// The presence is still drawn, in the title row.
		expect(body).toContain('class="presence');
	});

	it("sits beside the heading, not in it, so the heading stays the title's words", () => {
		const body = retinue({ playerId: 2, viewerPlayerId: 2 });
		const h2 = body.match(/<h2 class="sheet-title[\s\S]*?<\/h2>/)![0];
		expect(h2).not.toContain('Help:');
	});

	it("draws one mark for your own title and one for each open card's heading, none for the closed ones", () => {
		// Cards are shut until opened: the render holds the title's mark alone.
		expect(marks(retinue({ playerId: 2, viewerPlayerId: 2 }))).toEqual(['Help: assets']);
	});
});

// The owner's, 2026-12-13 (DECISIONS, "Concepts where they're met"): the sheet the podium opens.
describe("mark 5: the Rankings sheet's title", () => {
	const ranking = (id: number, category: Ranking['category'], rank: number, player_id: number | null): Ranking => ({
		id,
		game_id: 1,
		player_id,
		category,
		rank,
	});
	const now: Ranking[] = (['power', 'knowledge', 'esteem'] as const).flatMap((c, i) => [
		ranking(i * 10 + 1, c, 1, null),
		ranking(i * 10 + 2, c, 2, 1),
		ranking(i * 10 + 3, c, 3, 2),
		ranking(i * 10 + 4, c, 4, null),
	]);
	const projected: ProjectedRankings = { after_row: 4, rankings: now, moves: [] };
	const prologue = {
		live: {
			ranked: { power: [1, 2], knowledge: [2, 1], esteem: [1, 2] },
			points: new Map([1, 2].map((id) => [id, { power: 0, knowledge: 0, esteem: 0 }])),
			sealed: [],
		},
		scores: null,
	};
	const sheet = (props: Record<string, unknown>) =>
		html(RankingsSheet, { players, rankings: now, projected: null, currentPlayerID: 1, open: true, ...props });

	it('is beside "Rankings" in every phase, and goes to Rankings: the Prologue, a row with an update ahead, and after', () => {
		for (const body of [sheet({ rankings: [], prologue }), sheet({ projected }), sheet({})]) {
			expect(marks(body)).toEqual(['Help: the rankings']);
			expect(body).toMatch(
				/class="title-line[^"]*"[^>]*><h3 class="sheet-title[^"]*">Rankings<\/h3>[\s\S]*?Help: the rankings/,
			);
		}
		expect(read('table/RankingsSheet.svelte')).toMatch(/<HelpMark tab="rankings"/);
	});

	it("is the same for every seat, a spectator's too: the sheet takes no viewer to decide it", () => {
		expect(marks(sheet({ currentPlayerID: 2 }))).toEqual(['Help: the rankings']);
		expect(marks(sheet({ currentPlayerID: null }))).toEqual(['Help: the rankings']);
	});

	it("sits beside the heading, not in it, so the heading stays the title's words", () => {
		const h3 = sheet({}).match(/<h3 class="sheet-title[\s\S]*?<\/h3>/)![0];
		expect(h3).not.toContain('Help:');
	});

	it('is 44×44: the title is alone on its line', () => {
		expect(sheet({})).toContain('--mark-w: 44px');
		expect(sheet({})).toContain('--mark-h: 44px');
	});
});

describe('Help over another sheet: the layer', () => {
	it('Help and its feedback sheet both ask for the top layer, which is above the claim sheet', () => {
		const button = read('HelpButton.svelte');
		expect(button.match(/<RetinueSheet\s+(?:open=\{[^}]*\}|\{open\})\s+above\b/g)).toHaveLength(2);
		const layer = (file: string, selector: string) =>
			Number(declarations(styleOf(read(file))).find((d) => d.selector === selector && d.prop === 'z-index')?.value);
		const above = layer('RetinueSheet.svelte', '.scope.above');
		expect(above).toBeGreaterThan(layer('RetinueSheet.svelte', '.scope'));
		expect(above).toBeGreaterThan(layer('phases/ClaimChoiceModal.svelte', '.backdrop'));
		const shell = declarations(readFileSync(join(__dirname, 'shared/modalShell.css'), 'utf8'));
		expect(above).toBeGreaterThan(
			Number(shell.find((d) => d.selector === '.modal-sheet' && d.prop === 'z-index')?.value),
		);
	});

	it('a sheet drawn with `above` carries the class that raises it, and one without does not', () => {
		const body = (above: boolean) =>
			html(RetinueSheet, {
				open: true,
				onClose: () => {},
				above,
				children: createRawSnippet(() => ({ render: () => '<p>x</p>' })),
			});
		expect(body(true)).toMatch(/class="scope[^"]*\babove\b/);
		expect(body(false)).not.toMatch(/class="scope[^"]*\babove\b/);
	});

	it("Escape in RetinueSheet goes through the stack's single decision", () => {
		expect(read('RetinueSheet.svelte')).toMatch(/sheetAnswersEscape\(openSheets, id, e\)/);
	});
});
