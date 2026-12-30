import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { render } from 'svelte/server';
import AssetCardSelectable from './AssetCardSelectable.svelte';
import RetinueView from './RetinueView.svelte';
import PlayerRow from './table/PlayerRow.svelte';
import type { Asset, Marginalium, Player } from '#lib/api/index.js';
import type { AssetNewsItem } from '#lib/assets/assetNews.js';

/*
 * The blue "new" dot on changed assets (owner, 2026-12-05; #lib/assets/assetNews has
 * the rules). What a player sees is checked by what the components emit. The
 * opening that lights a card's lines runs in an effect, which a server render
 * doesn't run, so the lines are checked on the card itself, given the ids.
 */

const html = (component: unknown, props: Record<string, unknown> = {}) =>
	render(component as never, { props } as never).body;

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
	{ id: 1, display_name: 'alice', seat_order: 1, token_color: null },
	{ id: 2, display_name: 'bob', seat_order: 2, token_color: null },
] as unknown as Player[];

const news = (id: number, asset_id: number, kind: AssetNewsItem['kind'], ref: number | null = null): AssetNewsItem => ({
	id,
	asset_id,
	kind,
	marginalia_id: kind === 'note_added' || kind === 'note_torn' ? ref : null,
	secret_id: kind === 'secret_learned' ? ref : null,
});

/** The chunk of markup from the element with `cls` to the end of the next span
 *  close after it: enough to see what a mark holds. */
function markChunk(body: string, cls: string): string {
	const i = body.indexOf(cls);
	expect(i).toBeGreaterThan(-1);
	return body.slice(i, i + 900);
}

describe('the shut card: the dot on the mark that changed (SX4-00)', () => {
	const holding = asset(7, { secret_count: 1 }, ['older', 'newer'], [1]);
	const secrets = [{ id: 9, asset_id: 7, author_id: 2, text: 'the letters', is_revealed: false, created_at: '' }];

	function retinue(items: AssetNewsItem[]) {
		return html(RetinueView, {
			playerId: 2,
			players,
			members: [],
			assets: [holding],
			secrets,
			viewerPlayerId: 1,
			assetNews: items,
		});
	}

	it('draws none on a card with nothing new', () => {
		expect(retinue([])).not.toContain('data-tone="new"');
	});

	it('puts a tear on the note count and a learned secret on the open eye', () => {
		const body = retinue([news(1, 7, 'note_torn', 70), news(2, 7, 'secret_learned', 9)]);
		expect(body.match(/data-tone="new"/g)?.length).toBe(2);
		expect(markChunk(body, 'sec-badge known')).toContain('aria-label="a secret newly yours to read"');
		expect(markChunk(body, 'class="count')).toContain('aria-label="a note added or torn"');
		expect(markChunk(body, 'lead-mark type-glyph').split('</span>')[0]).not.toContain('data-tone');
	});

	it('puts an asset new to the retinue on its type glyph, and its notes carry none', () => {
		const body = retinue([news(1, 7, 'arrived'), news(2, 7, 'note_added', 71)]);
		expect(body.match(/data-tone="new"/g)?.length).toBe(1);
		expect(body).toContain('aria-label="new to this retinue"');
	});

	it('is the small corner dot, ringed in the card surface', () => {
		const body = retinue([news(1, 7, 'note_added', 71)]);
		expect(body).toMatch(/class="corner-mark[^"]*small/);
	});
});

describe('the open card: a new line wears the dot at its end (SX4-01)', () => {
	const holding = asset(7, {}, ['Older than it looks.', 'The cellars flood each spring.'], [1]);

	it('puts the dot after the words, on the torn note and the added one only', () => {
		const body = html(AssetCardSelectable, {
			asset: holding,
			ownerColor: '#8AD00B',
			defaultExpanded: true,
			newNoteIDs: new Set([70, 71]),
		});
		for (const words of ['Older than it looks.', 'The cellars flood each spring.']) {
			const t = body.indexOf(words);
			const d = body.indexOf('line-new', t);
			expect(d).toBeGreaterThan(t);
		}
		expect(body).toContain('aria-label="newly torn"');
		expect(body).toContain('aria-label="new note"');
		const none = html(AssetCardSelectable, {
			asset: holding,
			ownerColor: '#8AD00B',
			defaultExpanded: true,
			newNoteIDs: new Set([71]),
		});
		expect(none.match(/class="line-new/g)?.length).toBe(1);
	});
});

describe('retinues only', () => {
	it('draws no dot on a card that is not handed the marks (every picker)', () => {
		const body = html(AssetCardSelectable, {
			asset: asset(7, { secret_count: 1 }),
			ownerColor: '#8AD00B',
			knownSecretCount: 1,
			selectable: true,
			defaultExpanded: true,
		});
		expect(body).not.toContain('data-tone="new"');
		expect(body).not.toContain('new-dot');
	});

	// A source guard: the marks are opt-in, and only the retinue opts in. Pickers
	// (scene setup, dice rolls, plan picks, scene details) are for choosing, and
	// dots there would light Play up constantly (the ruling).
	it('is opted into by RetinueView alone', () => {
		const root = join(__dirname, '..', '..');
		const offenders: string[] = [];
		const walk = (dir: string) => {
			for (const name of readdirSync(dir)) {
				const p = join(dir, name);
				if (statSync(p).isDirectory()) {
					walk(p);
					continue;
				}
				if (!name.endsWith('.svelte')) continue;
				const src = readFileSync(p, 'utf8');
				if (/\bnew(Marks|NoteIDs)=/.test(src) && !p.endsWith('RetinueView.svelte')) offenders.push(relative(root, p));
			}
		};
		walk(root);
		expect(offenders).toEqual([]);
	});
});

describe('the chip (SX2-10)', () => {
	const row = (over: Record<string, unknown>) =>
		html(PlayerRow, {
			players,
			currentPlayerID: 1,
			waitingPlayerIDs: new Set(),
			atRiskByPlayer: new Map(),
			onSelect: () => {},
			...over,
		});
	const chip = (body: string, id: number) => {
		const m = body.match(new RegExp(`<button[^>]*data-player-id="${id}"[\\s\\S]*?</button>`));
		expect(m).not.toBeNull();
		return m![0];
	};

	it('wears the blue corner dot on the retinue that changed, and says so in words', () => {
		const body = row({ newByPlayer: new Set([2]) });
		expect(chip(body, 2)).toContain('data-tone="new"');
		expect(chip(body, 2)).toContain('something new');
		expect(chip(body, 1)).not.toContain('data-tone="new"');
	});

	it('lets the red badge win on your own chip: the two never sit on one door', () => {
		const body = row({ newByPlayer: new Set([1]), atRiskByPlayer: new Map([[1, 1]]) });
		expect(chip(body, 1)).toContain('data-tone="act"');
		expect(chip(body, 1)).not.toContain('data-tone="new"');
		expect(chip(row({ newByPlayer: new Set([1]) }), 1)).toContain('data-tone="new"');
	});
});
