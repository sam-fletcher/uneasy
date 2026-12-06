import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import type { Asset, Player } from '#lib/api/index.js';
import { demandBuffet, DEMANDER_SLOT, TARGET_SLOT } from '#lib/plans/buffets.js';
import { assetSlot, plainSlots, playerSlot, splitSlots } from '#lib/slotText.js';
import CardPicker from './CardPicker.svelte';
import DelayThresholdNote from './shared/DelayThresholdNote.svelte';
import EndsNote from './shared/EndsNote.svelte';
import Buffet from './shared/Buffet.svelte';
import OptionCard from '#lib/components/shared/OptionCard.svelte';
import SlotText from '#lib/components/shared/SlotText.svelte';
import RevealedFaces from './RevealedFaces.svelte';
import WarNameText from './war/WarNameText.svelte';
import FormField from './FormField.svelte';

// Names that used to be built into strings (a prop's `label`, an `emptyMessage`, a sentence
// assembled in a .ts file) can't hold a component, so each was reshaped: a snippet, a slot, or
// the ids passed down. This pins one representative of each reshape: the name comes out as
// <PlayerName> (a `.player-name` span in the player's colour) or <AssetName> (`.asset-name`),
// and the words around it are unchanged. Where a name stays plain on purpose (an aria-label), the
// last block says so. The look itself is pinned in shared/inlineText.test.ts.

const player = (id: number, name: string): Player =>
	({ id, display_name: name, token_color: null, seat_order: id }) as Player;
const players = [player(1, 'otto'), player(2, 'Wren'), player(3, 'Mira')];

const clean = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '');
/** The words with every tag gone, so "otto’s" reads as written. */
const words = (html: string) =>
	clean(html)
		.replace(/<[^>]+>/g, '')
		.replace(/\s+/g, ' ')
		.trim();
/** A name drawn by <PlayerName>: its own span, in the player's colour, with no shape. */
const nameSpan = (name: string) =>
	new RegExp(`<span class="player-name"[^>]*--player-name-color: #[0-9A-Fa-f]{6}[^>]*>${name}</span>`);
const snippet = (markup: string) => createRawSnippet(() => ({ render: () => `<span>${markup}</span>` }));

describe('slots: a sentence kept as a string, its players drawn by <PlayerName>', () => {
	it('cuts a text at its named slots and at {pN} player slots, and leaves any other brace alone', () => {
		expect(splitSlots('Take {a}’s {x} for {p3}.', { a: 1 })).toEqual([
			{ text: 'Take ' },
			{ playerID: 1 },
			{ text: '’s {x} for ' },
			{ playerID: 3 },
			{ text: '.' },
		]);
		expect(playerSlot(12)).toBe('{p12}');
	});

	it('draws each slot as a coloured name, whoever fills it', () => {
		const out = render(SlotText, {
			props: { text: 'Choose how many of {target}’s assets, {p3}.', players, ids: { target: 2 } },
		}).body;
		expect(clean(out)).toMatch(nameSpan('Wren'));
		expect(clean(out)).toMatch(nameSpan('Mira'));
		expect(words(out)).toBe('Choose how many of Wren’s assets, Mira.');
	});

	it('an asset slot is drawn italic, and plainSlots gives the same sentence as plain words', () => {
		expect(splitSlots(`Break ${assetSlot(7)} for ${playerSlot(2)}`)).toEqual([
			{ text: 'Break ' },
			{ assetID: 7 },
			{ text: ' for ' },
			{ playerID: 2 },
		]);
		const assets = [{ id: 7, name: 'Dame Orr' }];
		const text = `Break ${assetSlot(7)} for ${playerSlot(2)}`;
		const out = render(SlotText, { props: { text, players, assets } }).body;
		expect(clean(out)).toContain('<em class="asset-name">Dame Orr</em>');
		expect(clean(out)).toMatch(nameSpan('Wren'));
		expect(plainSlots(text, { players, assets })).toBe('Break Dame Orr for Wren');
	});

	it('draws a slot nobody fills as the unknown player, not a made-up name', () => {
		const out = render(SlotText, { props: { text: 'To {target}.', players, ids: { target: null } } }).body;
		expect(out).toContain('player-name unknown');
	});
});

describe('Make Demands: option lines and the buffet name the target in colour', () => {
	it('the "What can happen" tab says what each option does to the target plan\'s preparer, by slot', () => {
		const tabs = demandBuffet('seek_answers', { demander: DEMANDER_SLOT, target: TARGET_SLOT });
		const out = render(Buffet, {
			props: { tabs, open: true, slots: { players, ids: { demander: 1, target: 2 } } },
		}).body;
		// The intro names both; the leverage line names the target.
		expect(clean(out)).toMatch(nameSpan('otto'));
		expect(clean(out)).toMatch(nameSpan('Wren'));
		expect(words(out)).toContain('otto and Wren take turns choosing one option at a time');
		expect(words(out)).toContain('Choose how many of Wren’s assets go onto their roll.');
		// The slot tokens never reach the screen.
		expect(out).not.toMatch(/\{(target|demander)\}/);
	});

	it('without slots the same buffet shows the text as written (callers that pass plain names)', () => {
		const tabs = demandBuffet('seek_answers', { demander: 'otto', target: 'Wren' });
		expect(words(render(Buffet, { props: { tabs, open: true } }).body)).toContain('Choose how many of Wren’s assets');
	});

	it('an option card takes a snippet for its title, description and reason', () => {
		const out = render(OptionCard, {
			props: {
				title: snippet('Defer to <b>X</b>'),
				description: snippet('— a line'),
				reason: snippet('why not'),
			},
		}).body;
		expect(clean(out)).toContain('option-title"><span>Defer to <b>X</b></span>');
		expect(out).toContain('— a line');
		expect(out).toContain('why not');
	});

	it('an option card still takes plain strings', () => {
		const out = render(OptionCard, { props: { title: 'Keep assets', description: 'Take them.' } }).body;
		expect(words(out)).toBe('Keep assets Take them.');
	});

	it("a name inside an option card takes the card's colour, by inheritance (inlineText.css)", () => {
		const css = readFileSync(join(__dirname, '..', 'shared', 'inlineText.css'), 'utf8');
		expect(css).toMatch(/\.option-card \.player-name[\s\S]*?\{\s*color:\s*inherit/);
		expect(css).toMatch(/\.war-band \.player-name[\s\S]*?\{\s*color:\s*inherit/);
	});
});

describe('EndsNote and DelayThresholdNote', () => {
	it('EndsNote still takes a plain string', () => {
		const out = render(EndsNote, { props: { text: 'This is the last step.' } }).body;
		expect(words(out)).toBe('This is the last step.');
		expect(out).toContain('role="note"');
	});

	it('EndsNote takes its words as markup when they name a player', () => {
		const out = render(EndsNote, { props: { children: snippet('<i>Wren</i> enacts the law next.') } }).body;
		expect(clean(out)).toMatch(
			/<p class="ends-note[^"]*" role="note"><span><i>Wren<\/i> enacts the law next\.<\/span><\/p>/,
		);
	});

	it('EndsNote draws no empty note when it has neither text nor children', () => {
		expect(clean(render(EndsNote, { props: {} }).body)).not.toContain('ends-note');
	});

	it('EndsNote shows nothing when `show` is false', () => {
		expect(clean(render(EndsNote, { props: { show: false, text: 'x' } }).body)).not.toContain('ends-note');
	});

	it('the delay threshold names the preparer in colour, in both finale cases', () => {
		const base = { currentRow: 10, slotSpent: false, players, preparerID: 2 };
		const unspent = render(DelayThresholdNote, { props: { ...base, endingMode: 'explosive_finale' } }).body;
		expect(clean(unspent)).toMatch(nameSpan('Wren'));
		expect(words(unspent)).toContain("spends Wren's one Explosive Finale plan.");
		const spent = render(DelayThresholdNote, {
			props: { ...base, endingMode: 'explosive_finale', slotSpent: true },
		}).body;
		expect(words(spent)).toContain("Wren's Explosive Finale plan is already spent");
		// Nothing to name when there is no finale: the note says it plainly.
		const smooth = render(DelayThresholdNote, { props: { ...base, endingMode: 'smooth_landing' } }).body;
		expect(clean(smooth)).not.toMatch(nameSpan('Wren'));
		expect(words(smooth)).toContain('nothing may be placed there');
	});
});

describe('a picker names whose card each one is', () => {
	const asset = (id: number, owner: number, name: string): Asset =>
		({
			id,
			game_id: 1,
			owner_id: owner,
			creator_id: owner,
			asset_type: 'peer',
			name,
			is_main_character: false,
			is_leveraged: false,
			is_destroyed: false,
			created_at: '',
			destroyed_at: null,
			linked_card_suit: null,
			linked_card_value: null,
			marginalia: [],
			secret_count: 0,
		}) as Asset;
	const items = [asset(10, 2, 'Dame Orr'), asset(11, 1, 'Sir Vale')];
	const draw = (props: Record<string, unknown>) =>
		render(CardPicker, { props: { label: 'Pick', items, players, selected: null, onSelect: () => {}, ...props } }).body;

	it('showOwner draws "Owned by <owner>" with the owner in their colour', () => {
		const out = draw({ showOwner: true });
		expect(words(out)).toContain('Owned by Wren');
		expect(words(out)).toContain('Owned by otto');
		expect(clean(out)).toMatch(/owner-label[^>]*>Owned by <span class="player-name"/);
	});

	it('ownerVerb swaps the words (Re-Aim says "held by")', () => {
		expect(words(draw({ showOwner: true, ownerVerb: 'held by' }))).toContain('held by Wren');
	});

	it('a card the label function has words for keeps them, and gets no owner line', () => {
		const out = draw({ showOwner: true, ownerLabel: (a: Asset) => (a.id === 10 ? 'Your own' : undefined) });
		expect(words(out)).toContain('Your own');
		expect(words(out)).not.toContain('Owned by Wren');
		expect(words(out)).toContain('Owned by otto');
	});

	it('without showOwner a card says nothing about its owner', () => {
		expect(words(draw({}))).not.toContain('Owned by');
	});

	it("an empty picker's message and its label take a snippet when they name someone", () => {
		const out = draw({
			items: [],
			emptyMessage: snippet('Wren has no peers.'),
			label: snippet('The peer Mira brings'),
		});
		expect(words(out)).toContain('Wren has no peers.');
		expect(words(out)).toContain('The peer Mira brings');
	});

	it('an empty picker still takes a plain message', () => {
		expect(words(draw({ items: [], emptyMessage: 'No peers in the center.' }))).toContain('No peers in the center.');
	});

	it('FormField takes a snippet label as well as a string', () => {
		const children = snippet('body');
		expect(words(render(FormField, { props: { label: 'Plain label', children } }).body)).toContain('Plain label');
		expect(words(render(FormField, { props: { label: snippet('Marked label'), children } }).body)).toContain(
			'Marked label',
		);
	});
});

describe("a finished reveal lists each seat's face under its holder's name", () => {
	it("draws the names in colour, and a stand-in's name on the preparer's seat", () => {
		// Seat 1 is the preparer's, filled by Mira (3): the participant's name_id is who is shown.
		const out = render(RevealedFaces, {
			props: {
				players,
				participants: [
					{ player_id: 1, name_id: 3 },
					{ player_id: 2, name_id: 2 },
				],
				entries: [
					{ player_id: 1, face: 4 },
					{ player_id: 2, face: 6 },
				],
			},
		}).body;
		expect(clean(out)).toMatch(nameSpan('Mira'));
		expect(clean(out)).toMatch(nameSpan('Wren'));
		expect(words(out)).toContain('Mira: 4');
		expect(words(out)).toContain('Wren: 6');
		expect(out).not.toContain('otto');
		// Each face is a die tile that says whose it is.
		expect(out).toContain('aria-label="Mira\'s die"');
		expect(out).toContain('aria-label="Wren\'s die"');
	});

	it('shows a 0 as the words "parted ways" and no tile', () => {
		const out = render(RevealedFaces, {
			props: {
				players,
				participants: [
					{ player_id: 1, name_id: 1 },
					{ player_id: 2, name_id: 2 },
				],
				entries: [
					{ player_id: 1, face: 0 },
					{ player_id: 2, face: 6 },
				],
			},
		}).body;
		expect(words(out)).toContain('parted ways');
		expect(words(out)).not.toMatch(/: 0\b/);
		expect((out.match(/class="die-tile/g) ?? []).length).toBe(1); // only the one who gave a die
	});
});

describe("a war's name", () => {
	const war = (enemies: number[]) =>
		({
			id: 9,
			plan_type: 'make_war',
			preparer_id: 1,
			status: 'resolved',
			row_number: 4,
			resolution_data: JSON.stringify({ make_war: { enemy_player_ids: enemies } }),
		}) as never;

	it('draws the declarer and the first enemy as names, with "and others" when there were more', () => {
		const one = render(WarNameText, { props: { plan: war([2]), players } }).body;
		expect(clean(one)).toMatch(nameSpan('otto'));
		expect(clean(one)).toMatch(nameSpan('Wren'));
		expect(words(one)).toBe('otto’s war on Wren');
		expect(words(render(WarNameText, { props: { plan: war([2, 3]), players } }).body)).toBe(
			'otto’s war on Wren and others',
		);
		expect(words(render(WarNameText, { props: { plan: war([]), players } }).body)).toBe('otto’s war');
	});
});
