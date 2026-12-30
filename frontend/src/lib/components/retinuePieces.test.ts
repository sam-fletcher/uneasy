import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import AssetCardSelectable from './AssetCardSelectable.svelte';
import RetinueView from './RetinueView.svelte';
import Notice from './shared/Notice.svelte';
import StarMark from './shared/StarMark.svelte';
import ToneMark from './shared/ToneMark.svelte';
import { seatForColor } from '#lib/players/playerColor.js';
import { declarations, stripComments, styleOf } from './shared/cssTestKit';
import type { Asset, Marginalium, Player, PlayerActivity, Ranking } from '#lib/api/index.js';
import { mainCharacterOffered, mcSwapStale } from '#lib/assets/mainCharacterSwap.js';
import { text } from '#lib/testing/html.js';

/*
 * The retinue and the game pieces: asset cards, marginalia tiles, the retinue
 * sheet. What a player sees is checked by what the components emit (rendered
 * through svelte/server, as the other component tests are; there is no DOM in
 * this suite). The rules that live only in a stylesheet are checked in the
 * stylesheet, read with comments stripped so prose that names a property can't
 * fail or hide anything.
 */

const read = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');
const html = (component: unknown, props: Record<string, unknown> = {}) =>
	render(component as never, { props } as never).body;
/** Rendered text, with Svelte's hydration comments and the whitespace folded away. */

// ── fixtures ────────────────────────────────────────────────────────────────

function asset(id: number, over: Partial<Asset> = {}, notes: string[] = ['a note'], tornAt: number[] = []): Asset {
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
		...over,
	};
}

const players = [
	{ id: 1, display_name: 'otto', seat_order: 1, token_color: null },
	{ id: 2, display_name: 'wren', seat_order: 2, token_color: null },
] as unknown as Player[];

function retinue(assets: Asset[], over: Record<string, unknown> = {}): string {
	return html(RetinueView, {
		playerId: 2,
		players,
		members: [],
		assets,
		viewerPlayerId: 1,
		...over,
	});
}

const PERIDOT = '#8AD00B'; // seat 2
const UNKNOWN_GREY = '#8a8a8a';

// ── seat from colour ────────────────────────────────────────────────────────

describe('seatForColor', () => {
	it('finds the seat a palette colour belongs to, whatever its case', () => {
		expect(seatForColor('#C5AEFE')).toBe(1);
		expect(seatForColor('#8ad00b')).toBe(2);
		expect(seatForColor('#06AEAB')).toBe(5);
	});

	it('knows nothing about a colour that is not a seat colour, so no shape is drawn for nobody', () => {
		expect(seatForColor(UNKNOWN_GREY)).toBeNull();
		expect(seatForColor('')).toBeNull();
		expect(seatForColor(null)).toBeNull();
	});
});

// ── the asset card ──────────────────────────────────────────────────────────

describe('AssetCardSelectable', () => {
	const card = (props: Record<string, unknown> = {}) =>
		html(AssetCardSelectable, { asset: asset(7), ownerColor: PERIDOT, ...props });

	it("marks whose it is with the owner's shape, not a coloured edge", () => {
		const body = card();
		expect(body).toContain('data-shape="triangle"');
		expect(body).toContain('fill="#8AD00B"');
	});

	it('draws no shape for an owner nobody can resolve (the grey fallback)', () => {
		expect(card({ ownerColor: UNKNOWN_GREY })).not.toContain('data-shape');
	});

	it('says "Leveraged" with the orange die alone, labelled for a screen reader, and only when it is', () => {
		// Round 17 (2026-12-01): the die replaces the word. It carries the label.
		const on = card({ asset: asset(7, { is_leveraged: true }) });
		expect(on).toMatch(/class="lev-die[^"]*"[^>]*role="img"[^>]*aria-label="Leveraged"/);
		expect(on).toMatch(/class="die-mark[ "]/);
		expect(text(on)).not.toContain('Leveraged');
		expect(card()).not.toContain('lev-die');
	});

	it('draws the type as a glyph before the name, and never as a word', () => {
		const body = card({ asset: asset(7, { asset_type: 'artifact', name: 'The Bleeding Crown' }) });
		expect(body.indexOf('class="type-icon ')).toBeGreaterThan(-1);
		expect(body.indexOf('class="type-icon ')).toBeLessThan(body.indexOf('The Bleeding Crown'));
		expect(text(body)).not.toMatch(/\b(Artifact|Peer|Holding|Resource)\b(?!.*Crown)/);
	});

	it('counts the intact notes beside the note mark, and shows the torn ones only in the open list', () => {
		const shut = card({ asset: asset(7, {}, ['a', 'b', 'c'], [2]) });
		expect(shut).toMatch(/class="note-mark[^"]*"/);
		expect(text(shut)).toMatch(/\b2\s*$/);
		expect(text(shut)).not.toContain('2 / 3');
	});

	it('says "Destroyed" as a word under the name: it has no mark', () => {
		const body = card({ asset: asset(7, { is_destroyed: true }, ['lost'], [1]) });
		expect(body).toMatch(/class="status-word danger"[^>]*>Destroyed</);
		expect(body).toMatch(/class="card[^"]*\bdestroyed\b/);
	});

	it('goes red for the owner only when one break could destroy it, and not at all when told not to', () => {
		const risky = asset(7, {}, ['one']);
		// The owner is player 2 (the fixture's default): red for the screen player who is 2.
		expect(card({ asset: risky, viewerID: 2 })).toMatch(/class="count[^"]*\bat-risk\b/);
		expect(card({ asset: risky, viewerID: 1 })).not.toMatch(/\bat-risk\b/);
		expect(card({ asset: risky })).not.toMatch(/\bat-risk\b/);
		expect(card({ asset: risky, viewerID: 2, atRiskMark: false })).not.toMatch(/\bat-risk\b/);
	});

	it('draws no die on a destroyed card: it is spent no more', () => {
		const dead = asset(7, { is_destroyed: true, is_leveraged: true }, ['lost'], [1]);
		expect(card({ asset: dead })).not.toContain('lev-die');
	});

	it('holds a card open while it has a live field, and not otherwise', () => {
		expect(card({ holdOpen: true })).toContain('aria-expanded="true"');
		expect(card()).toContain('aria-expanded="false"');
	});

	it('draws the edited note as its editor, in place of its line, and a torn one struck above the field', () => {
		const editor = createRawSnippet(() => ({ render: () => '<div class="the-editor">typed words</div>' }));
		const torn = asset(7, {}, ['kept', 'being edited'], [2]);
		const body = card({
			asset: torn,
			defaultExpanded: true,
			onEditNote: () => {},
			editingNoteID: torn.marginalia[1].id,
			noteEditor: editor,
		});
		expect(body).toContain('the-editor');
		expect(body).toMatch(/card-line torn[\s\S]*being edited[\s\S]*the-editor/);
		const live = asset(7, {}, ['kept', 'being edited']);
		const open = card({
			asset: live,
			defaultExpanded: true,
			onEditNote: () => {},
			editingNoteID: live.marginalia[1].id,
			noteEditor: editor,
		});
		expect(open).toContain('the-editor');
		expect(open).not.toContain('Edit marginalia 2');
		expect(open).toContain('Edit marginalia 1');
	});

	it('draws the owner shape only when asked: the retinue draws it once, by its title', () => {
		expect(card()).toContain('data-shape');
		expect(card({ showOwner: false })).not.toContain('data-shape');
	});

	it('draws a note you own as a line you tap to edit it, with no edit mark', () => {
		const body = card({
			asset: asset(7, {}, ['keeps the ledgers']),
			defaultExpanded: true,
			onEditNote: () => {},
		});
		expect(body).toMatch(/<button[^>]*class="card-line-btn[^"]*"[^>]*aria-label="Edit marginalia 1"/);
		expect(body).not.toContain('✎');
	});

	it('shows a tick, and the checkbox state, only when selected', () => {
		const on = card({ selectable: true, selected: true });
		expect(on).toContain('aria-checked="true"');
		expect(on).toMatch(/class="tone-mark[ "]/);
		expect(on).toMatch(/class="[^"]*\bselected\b/);
		const off = card({ selectable: true, selected: false });
		expect(off).toContain('aria-checked="false"');
		expect(off).not.toMatch(/class="tone-mark[ "]/);
		expect(off).not.toMatch(/class="card[^"]*\bselected\b/);
	});

	it('shows a torn note with the house tear mark and a label, not a typed cross', () => {
		const body = card({
			asset: asset(7, {}, ['kept', 'lost'], [2]),
			defaultExpanded: true,
		});
		expect(body).toContain('aria-label="torn"');
		expect(body).not.toContain('✗');
	});

	it('draws the leverage toggle as a chip with the house die, not the emoji', () => {
		const body = card({ leverageMode: true, leverageDrafted: true });
		expect(body).toMatch(/<button type="button" class="lev-tap chip[^"]*\bselected\b/);
		expect(body).toContain('aria-pressed="true"');
		expect(body).toMatch(/class="die-mark[ "]/);
		expect(body).not.toContain('🎲');
	});

	it('a drafted die is only a chip that is not selected until it is', () => {
		const body = card({ leverageMode: true });
		expect(body).toMatch(/<button type="button" class="lev-tap chip svelte-[\w-]+"/);
		expect(body).toContain('aria-pressed="false"');
	});

	it('carries no main-character star as a typed character', () => {
		const body = card({ asset: asset(7, { is_main_character: true, asset_type: 'peer' }) });
		expect(body).toContain('aria-label="Main character"');
		expect(body).not.toContain('★');
	});
});

describe('ToneMark', () => {
	const PATHS = {
		warning: 'M12 3.5L21.5 20H2.5zM12 10v4.5M12 17.5v0.01',
		danger: 'M8.5 2.5h7L21.5 8.5v7l-6 6h-7l-6-6v-7zM12 7.5v5.5M12 16.5v0.01',
		success: 'M5 12.5l4.5 4.5L19 7.5',
		info: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 11v6M12 7.5v0.01',
	} as const;

	it('draws each tone once: a notice takes its default mark from here', () => {
		const text = createRawSnippet(() => ({ render: () => '<span>x</span>' }));
		for (const tone of ['warning', 'danger', 'success', 'info'] as const) {
			expect(html(ToneMark, { tone }), tone).toContain(PATHS[tone]);
			const notice = html(Notice, { tone, children: text });
			expect(notice, `notice ${tone}`).toContain(PATHS[tone]);
			expect(notice, `notice ${tone}`).toMatch(new RegExp(`class="tone-mark[ "][^>]*data-tone="${tone}"`));
		}
	});

	it('is the tick a selected card shows, the same drawing as a success notice', () => {
		const card = html(AssetCardSelectable, {
			asset: asset(7),
			ownerColor: PERIDOT,
			selectable: true,
			selected: true,
		});
		expect(card).toContain(PATHS.success);
		expect(card).toMatch(/class="tone-mark[ "][^>]*data-tone="success"/);
	});

	it('is decoration unless it is given a label, and takes its colour from the caller', () => {
		const body = html(ToneMark, { tone: 'success' });
		expect(body).toContain('aria-hidden="true"');
		expect(body).toContain('stroke="currentColor"');
		expect(html(ToneMark, { tone: 'success', label: 'picked' })).toContain('aria-label="picked"');
	});
});

describe('StarMark', () => {
	it('is solid for the main character and an outline for the control that makes one', () => {
		expect(html(StarMark)).toContain('fill="currentColor"');
		const outline = html(StarMark, { outline: true });
		expect(outline).toContain('fill="none"');
		expect(outline).toContain('stroke="currentColor"');
	});

	it('is decoration unless it is given a label', () => {
		expect(html(StarMark)).toContain('aria-hidden="true"');
		expect(html(StarMark, { label: 'Main character' })).toContain('aria-label="Main character"');
	});
});

// ── the retinue sheet ───────────────────────────────────────────────────────

describe('RetinueView: the at-risk count lives here', () => {
	const atRisk = (id: number) => asset(id, {}, ['one note']); // 1 intact, 3 free slots
	const safe = (id: number) => asset(id, {}, ['a', 'b', 'c', 'd']);

	it('says how many assets need marginalia, to their owner, in words', () => {
		// Fixture assets belong to player 2; make them player 1's and look as player 1.
		const mine = text(
			retinue(
				[atRisk(1), atRisk(2), safe(3)].map((a) => ({ ...a, owner_id: 1 })),
				{
					playerId: 1,
					viewerPlayerId: 1,
				},
			),
		);
		expect(mine).toContain('2 assets need marginalia');
		expect(mine).toContain('One break could destroy them');
		expect(mine).not.toContain('Fill an empty slot');
	});

	it('says nothing to another player: a warning appears only where they can act on it', () => {
		// wren (2) owns the at-risk asset; otto (1) is looking at it. otto can't fill
		// the slot, so no notice, no "shore it up", and no red "+" on the tile.
		const body = retinue([atRisk(1), safe(2)]);
		expect(text(body)).not.toContain('too few marginalia');
		expect(text(body)).not.toContain('can still shore');
		expect(body).not.toContain('data-tone="danger"');
		expect(body).not.toMatch(/class="[^"]*\bat-risk\b/);
		expect(body).not.toContain('Add a marginalia');
		// The facts stay on the cards: each is still drawn, with its count of notes.
		expect(text(body)).toContain('Asset 1');
	});

	it('says nothing to a spectator with no seat either', () => {
		const body = retinue([atRisk(1)], { viewerPlayerId: null });
		expect(text(body)).not.toContain('too few marginalia');
		expect(text(body)).not.toContain('need marginalia');
	});

	it('is a danger notice with the tear mark, so red is never alone', () => {
		// Looked at by its owner (otto owns it here), so the notice is shown.
		const body = retinue([{ ...atRisk(1), owner_id: 1 }], { playerId: 1, viewerPlayerId: 1 });
		expect(body).toContain('data-tone="danger"');
		expect(text(body)).toContain('1 asset needs marginalia');
	});

	it('is gone, with the red on the cards, once the game has ended', () => {
		const own = (phase: string) => retinue([atRisk(1)], { viewerPlayerId: 2, phase });
		for (const [phase, warns] of [
			['shake_up', true],
			['ended', false],
		] as const) {
			expect(text(own(phase)).includes('needs marginalia'), phase).toBe(warns);
			expect(/class="[^"]*\bat-risk\b/.test(own(phase)), phase).toBe(warns);
		}
	});

	it('is absent when nothing is at risk, and ignores destroyed assets', () => {
		expect(text(retinue([safe(1)]))).not.toContain('too few marginalia');
		const dead = asset(2, { is_destroyed: true }, ['lost'], [1]);
		expect(text(retinue([safe(1), dead]))).not.toContain('too few marginalia');
	});
});

describe('RetinueView: the cards and the status line', () => {
	it('draws each asset as the one card: shut, its type a glyph, never a word', () => {
		const body = retinue([asset(1, { asset_type: 'artifact' })]);
		expect(body).toMatch(/class="card[ "]/);
		expect(body).toMatch(/class="type-icon /);
		expect(text(body)).not.toContain('Artifact');
		expect(body).not.toContain('asset-tile');
		expect(body).toContain('aria-expanded="false"');
	});

	it('shows the leveraged count as X/Y, always, and a die on each leveraged card', () => {
		const body = retinue([asset(1, { is_leveraged: true }), asset(2, { is_leveraged: true }), asset(3)]);
		expect(text(body)).toContain('2/3 leveraged assets');
		expect(body.match(/aria-label="Leveraged"/g)).toHaveLength(2);
		// Grey at 0: the count stays, in plain text with no orange.
		const zero = retinue([asset(1), asset(2)]);
		expect(text(zero)).toContain('0/2 leveraged assets');
		expect(zero).not.toMatch(/class="status-word[^"]*\blev-word\b/);
		expect(body).toMatch(/class="status-word[^"]*\blev-word\b/);
	});

	it('counts only live assets in Y, so Y - X is the free dice', () => {
		const dead = asset(3, { is_destroyed: true, destroyed_at: '2026-11-01' }, ['lost'], [1]);
		expect(text(retinue([asset(1, { is_leveraged: true }), asset(2), dead]))).toContain('1/2 leveraged assets');
	});

	it('says "Destroyed" in red on a tombstone, and draws no cross over it', () => {
		const body = retinue([asset(1, { is_destroyed: true, destroyed_at: '2026-11-01' }, ['lost'], [1])]);
		expect(body).toMatch(/class="status-word danger"[^>]*>Destroyed</);
		expect(body).toMatch(/class="card[^"]*\bdestroyed\b/);
		expect(body).not.toContain('tombstone-x');
	});

	it('says "Sets next scene" for the focus player, as a word, on the same line as the count', () => {
		expect(text(retinue([asset(1)], { focusPlayerId: 2 }))).toContain('Sets next scene');
		expect(text(retinue([asset(1)], { focusPlayerId: 1 }))).not.toContain('Sets next scene');
		const line = retinue([asset(1)], { focusPlayerId: 2 }).match(/<p class="header-status[\s\S]*?<\/p>/)![0];
		expect(text(line)).toMatch(/leveraged assets.*Sets next scene/);
	});

	it("wears the owner's shape beside the title, once, and the cards wear none", () => {
		const body = retinue([asset(1), asset(2)]);
		expect(body).toContain('data-shape="triangle"');
		expect(body.match(/data-shape=/g)).toHaveLength(1);
		// The owner's name is its own coloured element and the 's follows it.
		expect(text(body).replace(/ '/g, "'")).toContain("wren's Retinue");
		expect(body).toMatch(/class="player-name"[^>]*--player-name-color/);
	});

	it("shows presence beside someone else's title, and none on your own sheet", () => {
		expect(retinue([asset(1)])).toContain('class="presence');
		const mine = retinue([asset(1)], { playerId: 1, viewerPlayerId: 1 });
		expect(mine).not.toContain('class="presence');
		expect(text(mine)).not.toContain('here now');
	});

	it("offers nothing to edit on someone else's cards", () => {
		const body = retinue([asset(1)]);
		for (const word of ['Rename', 'Make main character', 'Write a secret', 'Add a marginalia']) {
			expect(text(body), word).not.toContain(word);
		}
		expect(body).not.toContain('card-line-btn');
	});
});

describe('mcSwapStale', () => {
	const live = (mc: number | null, others: number[]) => [
		...(mc == null ? [] : [{ id: mc, is_main_character: true }]),
		...others.map((id) => ({ id, is_main_character: false })),
	];

	it('is never stale when no swap is under way', () => {
		expect(mcSwapStale({ to: null, from: null }, live(1, []))).toBe(false);
	});

	it('is fine while the main character it began from is still the main character', () => {
		expect(mcSwapStale({ to: 2, from: 1 }, live(1, [2]))).toBe(false);
	});

	it('is stale once the main character is gone (destroyed or taken), changed, or the target is gone', () => {
		expect(mcSwapStale({ to: 2, from: 1 }, live(null, [2]))).toBe(true);
		expect(mcSwapStale({ to: 2, from: 1 }, live(3, [2]))).toBe(true);
		expect(mcSwapStale({ to: 2, from: 1 }, live(1, []))).toBe(true);
	});
});

// ── the stylesheets ─────────────────────────────────────────────────────────

describe('the pieces are drawn from the piece tokens', () => {
	const tile = declarations(read('shared/marginaliaTile.css'));
	const card = declarations(styleOf(read('AssetCardSelectable.svelte')));
	const retinueCss = declarations(styleOf(read('RetinueView.svelte')));
	const value = (decls: ReturnType<typeof declarations>, selector: string, prop: string) =>
		decls.find((d) => d.selector === selector && d.prop === prop)?.value;

	it('a marginalia tile is a piece: warm border, piece corner, raised surface', () => {
		expect(value(tile, '.m-tile', 'border')).toBe('1px solid var(--color-border-piece)');
		expect(value(tile, '.m-tile', 'border-radius')).toBe('var(--radius-piece)');
		expect(value(tile, '.m-tile', 'background')).toBe('var(--color-surface)');
	});

	it('an asset card is a piece too', () => {
		expect(value(card, '.card', 'border')).toBe('1px solid var(--color-border-piece)');
		expect(value(card, '.card', 'border-radius')).toBe('var(--radius-piece)');
		expect(value(card, '.card', 'background')).toBe('var(--color-surface)');
	});

	it('selected is the bright gold border and nothing is filled', () => {
		const selectors = card.filter((d) => d.selector.includes('.selected')).map((d) => d.selector);
		expect(selectors.length).toBeGreaterThan(0);
		for (const sel of new Set(selectors)) {
			expect(value(card, sel, 'border-color'), sel).toBe('var(--color-you)');
			expect(value(card, sel, 'background'), `${sel} must not fill`).toBeUndefined();
		}
		// The picked marginalia line in pick mode has its own selected rule: the
		// card holding it takes the same border.
		expect(card.some((d) => d.selector.includes(':has(.marginalia li.picked)') && d.prop === 'border-color')).toBe(
			true,
		);
	});

	it("the owner's colour never reaches a card's border or its selected state", () => {
		const source = stripComments(read('AssetCardSelectable.svelte'));
		expect(source).not.toContain('--owner-color');
	});

	it('nothing is faded with opacity or desaturated: that takes text under the contrast floor', () => {
		for (const [name, decls] of [
			['marginaliaTile.css', tile],
			['AssetCardSelectable', card],
			['RetinueView', retinueCss],
		] as const) {
			expect(
				decls.filter((d) => d.prop === 'opacity' || (d.prop === 'filter' && /grayscale/.test(d.value))),
				name,
			).toEqual([]);
		}
	});

	it('a torn tile is struck through in faint words, with the line in red', () => {
		expect(value(tile, '.m-tile.torn', 'text-decoration')).toBe('line-through');
		expect(value(tile, '.m-tile.torn', 'color')).toBe('var(--color-text-faint)');
		expect(value(tile, '.m-tile.torn', 'text-decoration-color')).toBe('var(--color-danger-muted)');
	});

	it('none of these files reaches for a retiring token', () => {
		const retiring = [
			'--color-surface-sunken',
			'--color-surface-active',
			'--color-border-warm',
			'--color-border-strong',
			'--color-border-warm-hover',
			'--color-border-warm-strong',
			'--color-text-muted',
			'--color-text-tertiary-warm',
			'--color-text-faint-warm',
			'--color-accent-bright',
			'--radius-sm',
			'--radius-md',
			'--radius-lg',
		];
		const files = [
			'shared/marginaliaTile.css',
			'shared/cardLines.css',
			'shared/rankStrip.css',
			'AssetCardSelectable.svelte',
			'RetinueView.svelte',
			'AssetCreationForm.svelte',
			'MainCharacterChoicePanel.svelte',
			'SuggestionPicker.svelte',
		];
		for (const f of files) {
			const source = stripComments(read(f));
			for (const token of retiring) {
				expect(source.includes(`${token})`) || source.includes(`${token},`), `${f} uses ${token}`).toBe(false);
			}
		}
	});

	it('marks are drawn from paths: no typed star, caret or die in these files', () => {
		for (const f of ['AssetCardSelectable.svelte', 'RetinueView.svelte']) {
			// Markup and styles only: a `//` comment in a script may name a glyph.
			const source = stripComments(read(f)).replace(/<script[\s\S]*?<\/script>/g, '');
			for (const glyph of ['★', '☆', '▾', '▸', '🎲', '✗']) {
				expect(source.includes(glyph), `${f} contains ${glyph}`).toBe(false);
			}
		}
	});

	it('the checkbox is a control, so it takes the control corner; the card itself keeps the piece corner', () => {
		// The card's box wears the shared recipe (checkbox.css), which has the corner.
		expect(value(declarations(read('shared/checkbox.css')), '.check-box', 'border-radius')).toBe(
			'var(--radius-control)',
		);
		expect(html(AssetCardSelectable, { asset: asset(7, {}, []), ownerColor: PERIDOT, selectable: true })).toMatch(
			/class="select-tap check-box[ "]/,
		);
		expect(value(card, '.card', 'border-radius')).toBe('var(--radius-piece)');
	});

	it("names each pick box by its card (and line), and the header's box stands outside the header button", () => {
		const card = (notes: string[], over: Record<string, unknown>) =>
			html(AssetCardSelectable, { asset: asset(7, {}, notes), ownerColor: PERIDOT, ...over });
		const names = (out: string) =>
			[...out.matchAll(/<span[^>]*role="checkbox"[^>]*>/g)].map((m) => m[0].match(/aria-label="([^"]*)"/)?.[1]);
		const picked = card(['one'], { selectable: true });
		expect(names(picked)).toEqual(['Asset 7']);
		expect(picked.match(/<button[^>]*class="header[\s\S]*?<\/button>/)![0]).not.toContain('role="checkbox"');
		expect(names(card(['one', 'two'], { marginaliaSelectable: true }))).toEqual(['Asset 7: one', 'Asset 7: two']);
		expect(names(card([], { marginaliaSelectable: true }))).toEqual(['Asset 7']);
	});

	it('names each die toggle by its asset, and the toggle is a button beside the header, not inside it', () => {
		const toggleName = (out: string) => out.match(/<button[^>]*class="lev-tap[^>]*aria-label="([^"]*)"/)?.[1];
		const seven = html(AssetCardSelectable, { asset: asset(7, {}, []), ownerColor: PERIDOT, leverageMode: true });
		const eight = html(AssetCardSelectable, { asset: asset(8, {}, []), ownerColor: PERIDOT, leverageMode: true });
		expect(toggleName(seven)).toBe('Leverage Asset 7 for +1 die');
		expect(toggleName(eight)).toBe('Leverage Asset 8 for +1 die');
		const header = seven.match(/<button[^>]*class="header[\s\S]*?<\/button>/)![0];
		expect(header).not.toContain('class="lev-tap ');
		// The toggle's column stays in the header, as a hidden copy of the chip, so the name lines up.
		expect(header).toContain('lev-tap-placeholder');
	});

	it('the placeholder prose class is .empty-note, never a bare .empty that collides with the tile slot', () => {
		expect(card.filter((d) => /(^|[\s.])\.empty(\s|\{|$)/.test(d.selector))).toEqual([]);
		expect(html(AssetCardSelectable, { asset: asset(7, {}, []), ownerColor: PERIDOT, defaultExpanded: true })).toMatch(
			/class="empty-note[ "]/,
		);
	});

	it('the retinue counts at-risk assets with the helper the player row uses, so they cannot disagree', () => {
		const source = stripComments(read('RetinueView.svelte'));
		expect(source).toContain("from '#lib/table/tableHeader.js'");
		expect(source).toContain('atRiskCountByPlayer(');
		expect(source).not.toMatch(/filter\([^)]*isNeedlesslyAtRisk[^)]*\)\.length/);
	});

	it('the eyes are secondary, the hidden-secrets line faint, and the foot star deep gold (the boards)', () => {
		expect(value(card, '.sec-badge.known', 'color')).toBe('var(--color-text-secondary)');
		expect(value(card, '.sec-badge.hidden', 'color')).toBe('var(--color-text-secondary)');
		expect(retinueCss.find((d) => d.selector.includes('.card-line.hidden-secrets') && d.prop === 'color')?.value).toBe(
			'var(--color-text-faint)',
		);
		expect(value(declarations(read('shared/cardLines.css')), '.card-line-glyph.accent', 'color')).toBe(
			'var(--color-accent)',
		);
		expect(stripComments(read('RetinueView.svelte'))).toMatch(/card-line-glyph accent[^>]*><StarMark/);
	});

	it('every line you press in an open card is at the touch minimum', () => {
		const lines = declarations(read('shared/cardLines.css'));
		expect(value(lines, '.card-line-btn', 'min-height')).toBe('var(--size-tap)');
	});

	it('the rank strip is a line above and below, not a box, in the one shared rule', () => {
		const strip = declarations(read('shared/rankStrip.css'));
		expect(value(strip, '.rank-strip', 'border-top')).toBe('1px solid var(--color-border)');
		expect(value(strip, '.rank-strip', 'border-bottom')).toBe('1px solid var(--color-border)');
		expect(value(strip, '.rank-strip', 'border')).toBeUndefined();
		expect(value(strip, '.rank-strip', 'border-radius')).toBeUndefined();
		expect(value(strip, '.rank-strip', 'background')).toBeUndefined();
	});
});

describe("RetinueView: the rank strip is the rank chip, in the sheet's player's colour", () => {
	const ranks = [
		{ id: 1, game_id: 1, category: 'power', player_id: 2, rank: 3 },
		{ id: 2, game_id: 1, category: 'knowledge', player_id: 2, rank: 2 },
		{ id: 3, game_id: 1, category: 'esteem', player_id: 2, rank: 3 },
	] as Ranking[];
	const strip = (body: string) => body.match(/<section class="rank-strip[^"]*"[\s\S]*?<\/section>/)?.[0] ?? '';

	it('draws the podium and RANK, then three chips with the track code and the rank, and no Status', () => {
		const s = strip(retinue([asset(1)], { rankings: ranks }));
		expect(s.match(/class="rank-chip[ "]/g)).toHaveLength(3);
		// The podium and the one RANK label come first, on the same line; then the chips.
		expect(text(s)).toBe('Rank POW 3 KNO 2 EST 3');
		expect(s.match(/class="rank-label"/g)).toHaveLength(1);
		expect(s).not.toContain('Status');
	});

	it("is the sheet's player's colour on every sheet, so another player's sheet reads as theirs", () => {
		// wren (seat 2, peridot) is the sheet; otto (seat 1, lavender) is the viewer.
		const ownedByViewer = strip(retinue([asset(1)], { rankings: ranks, viewerPlayerId: 2 }));
		const otherSheet = strip(retinue([asset(1)], { rankings: ranks, viewerPlayerId: 1 }));
		for (const s of [ownedByViewer, otherSheet]) {
			expect(s.match(new RegExp(`--rank-chip-color: ${PERIDOT}`, 'gi'))).toHaveLength(3);
		}
	});

	it('is absent when the player has no ranks yet', () => {
		expect(retinue([asset(1)], { rankings: [] })).not.toContain('class="rank-strip"');
	});
});

describe('RetinueView: your own reminders, when they cannot reach you, are a row that opens Profile', () => {
	// Viewer 2 is the sheet's owner on these; viewer 1 is someone else looking.
	const activity = (reminder: PlayerActivity['reminder'], player_id = 2) =>
		[
			{ player_id, last_active_at: null, reminder, reminder_muted: false, reminder_due_at: null, last_sent_at: null },
		] as PlayerActivity[];
	const own = (reminder: PlayerActivity['reminder'], over: Record<string, unknown> = {}) =>
		retinue([asset(1)], { viewerPlayerId: 2, playerActivity: activity(reminder), ...over });
	const warningRow = (body: string) => body.match(/<a class="tap-row reminder-row[^"]*"[\s\S]*?<\/a>/)?.[0] ?? '';
	const WORDS = 'Reminders are off. Enable in your Profile';

	it('shows a tappable row to Profile at Notifications when your reminders are off', () => {
		const body = own('off');
		expect(warningRow(body)).not.toBe('');
		expect(warningRow(body)).toContain('href="/profile#notifications"');
		expect(text(warningRow(body))).toBe(WORDS);
	});

	it('shows the same row when you have no device set up for reminders', () => {
		const row = warningRow(own('no_device'));
		expect(text(row)).toBe(WORDS);
		expect(row).toContain('href="/profile#notifications"');
	});

	it('shows it whether or not the game is waiting on you', () => {
		expect(warningRow(own('off', { isWaitedOn: false }))).not.toBe('');
		expect(warningRow(own('off', { isWaitedOn: true }))).not.toBe('');
	});

	it('the row is drawn with the warning mark first, the words in the warning token, and the arrow at the end', () => {
		const row = warningRow(own('off'));
		// The mark comes before the words, and the arrow after them.
		expect(row.indexOf('<svg')).toBeLessThan(row.indexOf('Reminders are off'));
		expect(row.indexOf('data-kind="arrow"')).toBeGreaterThan(row.indexOf('Enable in your Profile'));
		const css = declarations(styleOf(read('RetinueView.svelte')));
		expect(css.find((d) => d.selector === '.reminder-words' && d.prop === 'color')?.value).toBe('var(--color-warning)');
	});

	// Profile can restart an exhausted wait, but on your own sheet you are already at the table.
	it('is absent for exhausted, ready, scheduled and reminded: only off and no device warn you here', () => {
		for (const reminder of ['exhausted', 'ready', 'scheduled', 'reminded'] as const) {
			const body = own(reminder);
			expect(body, reminder).not.toContain('reminder-row');
			expect(body, reminder).not.toContain(WORDS);
		}
	});

	it("another player's retinue keeps the old rule: the line shows only while the table waits on them, and no row", () => {
		const waited = retinue([asset(1)], { viewerPlayerId: 1, playerActivity: activity('off'), isWaitedOn: true });
		expect(waited).not.toContain('reminder-row');
		expect(waited).not.toContain('href="/profile');
		expect(text(waited)).toContain('Reminders off — reach them another way');

		const notWaited = retinue([asset(1)], { viewerPlayerId: 1, playerActivity: activity('off'), isWaitedOn: false });
		expect(notWaited).not.toContain('Reminders off');
		expect(notWaited).not.toContain('reminder-row');
	});

	it('says "Notified …" with the bell glyph first, for a table waiting on someone else', () => {
		const sentAt = new Date(Date.now() - 8 * 3600_000).toISOString();
		const reminded = [
			{
				player_id: 2,
				last_active_at: null,
				reminder: 'reminded',
				reminder_muted: false,
				reminder_due_at: null,
				last_sent_at: sentAt,
			},
		] as PlayerActivity[];
		const body = retinue([asset(1)], { viewerPlayerId: 1, playerActivity: reminded, isWaitedOn: true });
		const line = body.match(/<p class="reminder-line[^"]*"[\s\S]*?<\/p>/)?.[0] ?? '';
		expect(text(line)).toBe('Notified 8h ago');
		expect(line.indexOf('<svg')).toBeGreaterThan(-1);
		expect(line.indexOf('<svg')).toBeLessThan(line.indexOf('Notified'));
		expect(line).not.toContain('strike-under');
	});

	it('leads a muted wait with the struck bell and says when the next reminder goes', () => {
		const sentAt = new Date(Date.now() - 8 * 3600_000).toISOString();
		const dueAt = new Date(Date.now() + 3 * 86_400_000).toISOString();
		const muted = [
			{
				player_id: 2,
				last_active_at: null,
				reminder: 'reminded',
				reminder_muted: true,
				reminder_due_at: dueAt,
				last_sent_at: sentAt,
			},
		] as PlayerActivity[];
		const body = retinue([asset(1)], { viewerPlayerId: 1, playerActivity: muted, isWaitedOn: true });
		const line = body.match(/<p class="reminder-line[^"]*"[\s\S]*?<\/p>/)?.[0] ?? '';
		expect(text(line)).toBe('Notified 8h ago · muted, next reminder in ~3d');
		expect(line).toContain('strike-under');
	});
});

describe('"Make main character" is offered only while the game is being played', () => {
	// A shut card draws no foot under svelte/server (there is no DOM to open it), so the
	// phase decision is tested as the function the button's {#if} asks, and the wiring of
	// that {#if} and of the page's prop is pinned in source below. The browser run
	// (retinue_pieces.spec.ts) is what sees the button itself.
	it('is not offered in the lobby, the Prologue, a finished game, or before the phase is known', () => {
		for (const phase of ['lobby', 'prologue', 'ended', null, undefined] as const) {
			expect(mainCharacterOffered(phase), String(phase)).toBe(false);
		}
	});

	it('is offered in the Main Event and the Shake-Up (the closed-window line explains a refusal)', () => {
		for (const phase of ['main_event', 'shake_up'] as const) {
			expect(mainCharacterOffered(phase), phase).toBe(true);
		}
	});

	it("is the retinue button's only gate on the phase, fed by the page from the game it already holds", () => {
		const retinueSrc = stripComments(read('RetinueView.svelte'));
		expect(retinueSrc).toMatch(
			/\{#if asset\.asset_type === 'peer' && !asset\.is_main_character && mainCharacterOffered\(phase\)\}\s*<button[^>]*\s[^>]*onclick=\{\(\) => startMcSwap\(asset\)\}/,
		);
		// Not prologueRound: that is null at the Prologue's closing step too.
		expect(retinueSrc).not.toMatch(/mainCharacterOffered\(prologueRound/);
		const page = readFileSync(join(__dirname, '../../routes/table/[id]/+page.svelte'), 'utf8');
		expect(page).toMatch(/<RetinueView[\s\S]*?\sphase=\{table\.game\?\.phase \?\? null\}/);
	});
});
