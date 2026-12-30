import { describe, expect, it } from 'vitest';
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import RecordCard from './RecordCard.svelte';
import AssetName from '#lib/components/shared/AssetName.svelte';
import RecordField from '#lib/components/shared/RecordField.svelte';
import RecordLink from '#lib/components/shared/RecordLink.svelte';
import { PEEK_DATA_KEY, PEEK_LAYER_KEY } from '#lib/peek/assetPeek.svelte.js';
import { text } from '#lib/testing/html.js';
import type { Asset, Law, Player, Rumor, ToneTopic, ToneTopicStatus, Treaty, Truth } from '#lib/api/index.js';

/*
 * The "Laws, rumors and tones" link and the card it opens (DECISIONS "Screen anatomy" > "Laws,
 * rumors and tones while writing", owner, 2026-12-12): what the card shows, in what order, and
 * what it must never show. Rendered through svelte/server (no DOM): opening, closing, the tap
 * box and the keyboard are e2e (asset_peek.spec.ts).
 */

const otto = { id: 7, display_name: 'otto', seat_order: 2, token_color: null } as Player;
const holding = { id: 1, name: 'Harrow Keep', owner_id: 7 } as Asset;
const law = (id: number, words: string, addendum: string | null = null) =>
	({ id, text: words, addendum, signatory_id: 7 }) as Law;
const treaty = (id: number, terms: string) => ({ id, terms, agreed_by: [7] }) as unknown as Treaty;
const rumor = (id: number, words: string, over: Partial<Rumor> = {}) =>
	({ id, text: words, target_asset_id: null, source_player_id: null, ...over }) as Rumor;
const truth = (id: number, words: string, question: string | null = null) => ({ id, text: words, question }) as Truth;
const tone = (id: number, topic: string, status: ToneTopicStatus, mine: ToneTopicStatus = 'default') =>
	({ id, game_id: 1, topic, status, my_status: mine }) as ToneTopic;

const full = {
	laws: [law(1, 'No private armies.'), law(2, 'Send one child to court', 'but not the heir')],
	treaties: [treaty(3, 'The ford belongs to neither side.')],
	rumors: [
		rumor(1, 'Was won at cards.', { target_asset_id: 1, source_player_id: 7 }),
		rumor(2, 'Two columns for every tax.'),
	],
	truths: [truth(1, 'The hold is empty.'), truth(2, 'Nobody.', 'Who paid?')],
	toneTopics: [
		tone(1, 'Duels', 'include', 'never'),
		tone(2, 'Betrayal', 'include'),
		tone(3, 'Plague', 'avoid_detail', 'include'),
		// The tile is the strictest setting at the table, whatever the viewer's own is.
		tone(4, 'Harm to children', 'never', 'include'),
		tone(5, 'Magic', 'default', 'never'),
	],
	tonesLocked: true,
	assets: [holding],
	players: [otto],
};

// A table page's context, where a name given its asset's id does press.
const table = new Map<symbol, unknown>([
	[PEEK_DATA_KEY, { assets: () => [holding] }],
	[PEEK_LAYER_KEY, Symbol('layer')],
]);

const card = (over: Partial<typeof full> = {}) =>
	render(RecordCard, { props: { ...full, ...over }, context: table }).body;

describe('the card', () => {
	it('lists Laws, Rumors and Tones in that order, the treaties numbered on after the laws', () => {
		expect(text(card())).toBe(
			'Laws 1 No private armies. 2 Send one child to court …but not the heir ' +
				'3 Treaty The ford belongs to neither side. ' +
				'Rumors 1 About Harrow Keep : Was won at cards. 2 Two columns for every tax. ' +
				'3 Truth The hold is empty. 4 Truth Who paid? — Nobody. ' +
				'Tones Include Duels · Betrayal Never Harm to children',
		);
	});

	it('draws the owner’s shape before the name a rumor is about, and the name does not press', () => {
		// The same name, given its id, presses in this context: the card must give none.
		const pressing = render(AssetName, { props: { name: holding.name, id: holding.id }, context: table }).body;
		expect(pressing).toContain('data-asset-peek');
		const out = card();
		expect(out).toContain('aria-label="otto’s"');
		expect(out).toMatch(/<em class="asset-name[^"]*">Harrow Keep<\/em>/);
		expect(out).not.toContain('data-asset-peek');
	});

	// Ruled: no bylines, and no source on a rumor, not even "Unknown".
	it('says who wrote, signed or spread nothing', () => {
		const words = text(card());
		expect(words).not.toMatch(/Unknown|Spread by|Proposed by|Signed by|Agreed by|otto/);
	});

	it('lists only Include and Never, by the tile and never the viewer’s own setting', () => {
		const words = text(card());
		expect(words).not.toMatch(/Avoid detail|Plague|Magic|no opinion/i);
		expect(words).toContain('Include Duels');
		expect(words).toContain('Never Harm to children');
	});

	it('says the tones are not locked yet only before the Main Event', () => {
		expect(text(card())).not.toContain('not locked yet');
		expect(text(card({ tonesLocked: false }))).toContain('Tones · not locked yet');
	});

	it('says so for each empty section', () => {
		const words = text(
			card({ laws: [], treaties: [], rumors: [], truths: [], toneTopics: [tone(3, 'Plague', 'avoid_detail')] }),
		);
		expect(words).toBe('Laws No laws yet. Rumors No rumors yet. Tones No tones set yet.');
	});

	it('lists a truth where there are no rumors, without saying there are none', () => {
		const words = text(card({ rumors: [] }));
		expect(words).toContain('Rumors 1 Truth The hold is empty.');
		expect(words).not.toContain('No rumors yet.');
	});
});

describe('the link', () => {
	it('is a role="button" span that says whether its card is open, which keeps it live in a watcher’s copy', () => {
		const out = render(RecordLink, { context: table }).body;
		expect(out).toMatch(/<span[^>]*role="button"[^>]*>/);
		expect(out).toContain('aria-expanded="false"');
		expect(out).toContain('tabindex="0"');
		expect(text(out)).toBe('Laws, rumors and tones');
	});

	it('is not drawn off a table, where there is nothing to open', () => {
		expect(text(render(RecordLink, {}).body)).toBe('');
	});
});

describe('the link’s line under a field', () => {
	const snippet = (words: string) => createRawSnippet(() => ({ render: () => `<span>${words}</span>` }));
	const line = (left: boolean) =>
		text(
			render(RecordField, {
				props: { left, children: snippet('Field.'), hint: snippet('Hint.') },
				context: table,
			}).body,
		);

	it('puts the link at the right of the hint, or at its left where asked', () => {
		expect(line(false)).toBe('Field. Hint. Laws, rumors and tones');
		expect(line(true)).toBe('Field. Laws, rumors and tones Hint.');
	});
});
