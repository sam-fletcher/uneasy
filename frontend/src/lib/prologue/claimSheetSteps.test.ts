import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerCardRow, Player, PrologueSheet, PrologueSheetType } from '#lib/api/index.js';
import type { PrologueClaimOutcome } from './claimApply.js';
import { ClaimSheet, HAILING_FROM_OPENING, tileStepTitle, type ClaimBody } from './claimSheet.svelte';
import { LAW_WORDS, RUMOR_WORDS } from '#lib/record/lawsRumorsWords.js';

// What each claim sheet's steps are called, which comes first, which opens, and the sentence it opens
// with (DECISIONS, Screen anatomy, "Laws and rumors explained", 2026-12-15). The titles are drawn only
// from the sheet and the tile: what a claim sends, and what a draft saves, never held a step title.

type Choice = PrologueSheet['choices'][number];
const cards: Choice['cards'] = [
	{ suit: 'C', value: 'K' },
	{ suit: 'D', value: '7' },
];
const choice = (id: string, name: string, over: Partial<Choice> = {}): Choice => ({
	id,
	name,
	description: '',
	cards,
	...over,
});

function sheetOf(type: PrologueSheetType, assetType: string, choices: Choice[]): PrologueSheet {
	return { type, display_name: type, choice_asset_type: assetType, choices } as PrologueSheet;
}

const TITLES = sheetOf('titles', 'Artifact', [
	choice('monarch', 'The Monarch', { description: 'You hold the throne, or its keys.' }),
]);
const LAWS_RUMORS = sheetOf('laws_rumors', 'Resource', [
	choice('popular_law', 'Popular Law', { kind: 'law' }),
	choice('ancient_law', 'Ancient Law', { kind: 'law' }),
	choice('useless_law', 'Useless Law', { kind: 'law' }),
	choice('old_rumor', 'Old Rumor', { kind: 'rumor' }),
	choice('true_rumor', 'True Rumor', { kind: 'rumor' }),
	choice('false_rumor', 'False Rumor', { kind: 'rumor' }),
]);
const HAILING = sheetOf('hailing_from', 'Holding', [choice('capital', 'In the Capital')]);

function open(sheet: PrologueSheet, id: string, onChoose: (b: ClaimBody) => void = () => {}) {
	const c = sheet.choices.find((x) => x.id === id)!;
	const claim = new ClaimSheet(
		{
			gameID: '7',
			sheet,
			choice: c,
			cards: [] as PlayerCardRow[],
			assets: [],
			players: [{ id: 1, display_name: 'alice' } as Player],
			currentPlayerID: 1,
			round: 1,
			tileClaimedBy: null,
		},
		{
			suggestions: async () => ({ suggestions: [] }),
			choose: async (_g, body) => {
				onChoose(body);
				return { claim: { id: 1 } } as unknown as PrologueClaimOutcome;
			},
			refresh: async () => {},
			submitted: () => {},
		},
	);
	claim.seedFor(c.id);
	return claim;
}

describe('the step a law or rumor sheet leads with', () => {
	it('is named after its tile, with the article worked out from the name', () => {
		const title = (id: string) => open(LAWS_RUMORS, id).steps[0].title;
		expect(title('popular_law')).toBe('A popular law');
		expect(title('ancient_law')).toBe('An ancient law');
		expect(title('useless_law')).toBe('A useless law');
		expect(title('old_rumor')).toBe('An old rumor');
		expect(title('true_rumor')).toBe('A true rumor');
		expect(title('false_rumor')).toBe('A false rumor');
	});

	it('takes the article from the name alone, so a renamed tile reads right', () => {
		expect(tileStepTitle('Unwritten Law')).toBe('An unwritten law');
		expect(tileStepTitle('Hidden Rumor')).toBe('A hidden rumor');
		expect(tileStepTitle('  Odd Law ')).toBe('An odd law');
		// The article follows the sound, not the letter.
		expect(tileStepTitle('Useless Law')).toBe('A useless law');
		expect(tileStepTitle('Unique Rumor')).toBe('A unique rumor');
		expect(tileStepTitle('One-Sided Law')).toBe('A one-sided law');
		expect(tileStepTitle('Ugly Rumor')).toBe('An ugly rumor');
		expect(tileStepTitle('Unfair Law')).toBe('An unfair law');
		expect(tileStepTitle('Honest Rumor')).toBe('An honest rumor');
		// "un-" is a vowel sound; only the "uni-" words that sound like "you" take "a".
		expect(tileStepTitle('Unimportant Law')).toBe('An unimportant law');
		expect(tileStepTitle('Unyielding Law')).toBe('An unyielding law');
		expect(tileStepTitle('Unidentified Rumor')).toBe('An unidentified rumor');
		expect(tileStepTitle('Unintended Law')).toBe('An unintended law');
		expect(tileStepTitle('Utter Rumor')).toBe('An utter rumor');
		expect(tileStepTitle('Urban Rumor')).toBe('An urban rumor');
		expect(tileStepTitle('Utopian Law')).toBe('A utopian law');
		expect(tileStepTitle('Unity Law')).toBe('A unity law');
		expect(tileStepTitle('Universal Law')).toBe('A universal law');
	});
});

describe('the order and titles of each sheet', () => {
	it('a law: the law first, then the resource it gives', () => {
		const s = open(LAWS_RUMORS, 'popular_law').steps;
		expect(s.map((x) => x.key).slice(0, 2)).toEqual(['marginalia', 'asset']);
		expect(s.slice(0, 2).map((x) => x.title)).toEqual(['A popular law', 'The resource it gives you']);
	});

	it('a rumor: the rumor first, then the resource it gives', () => {
		const s = open(LAWS_RUMORS, 'old_rumor').steps;
		expect(s.slice(0, 2).map((x) => x.title)).toEqual(['An old rumor', 'The resource it gives you']);
	});

	it('a title: added to the main character first, then the artifact it gives', () => {
		const s = open(TITLES, 'monarch').steps;
		expect(s.slice(0, 2).map((x) => x.title)).toEqual(["Your main character's title", 'The artifact it gives you']);
	});

	it('Hailing From: the holding in your homeland is the first and only step before the cards', () => {
		const s = open(HAILING, 'capital').steps;
		expect(s[0]).toMatchObject({ key: 'asset', title: 'A holding in your homeland' });
		expect(s.map((x) => x.key)).toEqual(['asset', 'card:C::K', 'card:D::7']);
	});

	it('the card steps keep "Your new holding" and the like, after those', () => {
		const s = open(LAWS_RUMORS, 'popular_law').steps;
		expect(s.slice(2).map((x) => x.title)).toEqual(['Your new holding', 'Your new resource']);
	});
});

describe('the step the sheet opens on', () => {
	it('is the first: the law, the rumor or the title, and on Hailing From the holding', () => {
		expect(open(LAWS_RUMORS, 'popular_law').openStepKey).toBe('marginalia');
		expect(open(LAWS_RUMORS, 'old_rumor').openStepKey).toBe('marginalia');
		expect(open(TITLES, 'monarch').openStepKey).toBe('marginalia');
		expect(open(HAILING, 'capital').openStepKey).toBe('asset');
	});

	it('moves on to the next unfinished step in the steps’ own order, wrapping round', () => {
		const c = open(LAWS_RUMORS, 'popular_law');
		expect(c.nextIncompleteAfter('marginalia')?.key).toBe('asset');
		c.lawOrRumorText = 'No taxation without song.';
		c.assetText = 'The Song Tax';
		c.assetMarginalia = 'Paid in verse';
		expect(c.nextIncompleteAfter('marginalia')?.key).toBe('card:C::K');
		expect(c.nextIncompleteAfter('asset')?.key).toBe('card:C::K');
	});
});

describe('the sentence every sheet opens with', () => {
	it('is the book’s own words for a title, which it already showed', () => {
		expect(open(TITLES, 'monarch').opening).toBe('You hold the throne, or its keys.');
	});

	it('is the shorter laws or rumors words, by the tile, never the table', () => {
		for (const id of ['popular_law', 'ancient_law', 'useless_law']) {
			expect(open(LAWS_RUMORS, id).opening).toBe(LAW_WORDS);
		}
		// True Rumor and False Rumor get the same words as every other rumor.
		for (const id of ['old_rumor', 'true_rumor', 'false_rumor']) {
			expect(open(LAWS_RUMORS, id).opening).toBe(RUMOR_WORDS);
		}
	});

	it('is the homeland sentence on Hailing From', () => {
		expect(open(HAILING, 'capital').opening).toBe(HAILING_FROM_OPENING);
		expect(HAILING_FROM_OPENING).toBe(
			'Your character hails from here. Give them a holding that shows what the region is like.',
		);
	});

	it('is never filled in on the tile itself: a law, a rumor or a homeland has no description', () => {
		for (const c of [...LAWS_RUMORS.choices, ...HAILING.choices]) expect(c.description).toBe('');
	});
});

describe('the Claim button names the new steps', () => {
	it('says which are still needed, in the steps’ order', () => {
		const c = open(LAWS_RUMORS, 'popular_law');
		c.claim();
		expect(c.claimBlockedReason).toBe(
			'Still need: A popular law, The resource it gives you, Your new holding, Your new resource.',
		);
	});
});

describe('the claim is the same as before', () => {
	it('sends the same fields for a law, whatever the steps are called', async () => {
		let sent: ClaimBody | null = null;
		const c = open(LAWS_RUMORS, 'popular_law', (b) => (sent = b));
		c.lawOrRumorText = ' No taxation without song. ';
		c.assetText = 'The Song Tax';
		c.assetMarginalia = 'Paid in verse';
		for (const slot of c.cardSlots) slot.text = `name for ${slot.suit}`;
		c.claim();
		await new Promise((r) => setTimeout(r, 0));
		expect(sent).not.toBeNull();
		const body = sent as unknown as ClaimBody;
		// A tab left open on the old code sends and gets exactly these: nothing was added or renamed.
		expect(Object.keys(JSON.parse(JSON.stringify(body))).sort()).toEqual(
			[
				'asset_marginalia',
				'asset_text',
				'card_assets',
				'expected_outcomes',
				'law_or_rumor_text',
				'peer_notes',
				'peer_tracks',
				'sheet_type',
				'take_notes',
				'tile_id',
			].sort(),
		);
		expect(body).toMatchObject({
			sheet_type: 'laws_rumors',
			tile_id: 'popular_law',
			asset_text: 'The Song Tax',
			asset_marginalia: ['Paid in verse'],
			law_or_rumor_text: 'No taxation without song.',
		});
	});

	it('a title sends marginalia_text and no law text; Hailing From sends neither', async () => {
		const bodies: ClaimBody[] = [];
		const t = open(TITLES, 'monarch', (b) => bodies.push(b));
		t.marginaliaText = 'Keeper of the Keys';
		t.assetText = 'The Iron Crown';
		t.assetMarginalia = 'Heavy';
		for (const slot of t.cardSlots) slot.text = 'x';
		t.claim();
		const h = open(HAILING, 'capital', (b) => bodies.push(b));
		h.assetText = 'The Harbor';
		h.assetMarginalia = 'Salt-eaten';
		for (const slot of h.cardSlots) slot.text = 'x';
		h.claim();
		await new Promise((r) => setTimeout(r, 0));
		expect(bodies[0].marginalia_text).toBe('Keeper of the Keys');
		expect(bodies[0].law_or_rumor_text).toBeUndefined();
		expect(bodies[1].marginalia_text).toBeUndefined();
		expect(bodies[1].law_or_rumor_text).toBeUndefined();
	});
});

describe('a draft saved before the steps were reordered', () => {
	let storage: Storage;
	beforeEach(() => {
		const saved = new Map<string, string>();
		storage = {
			get length() {
				return saved.size;
			},
			key: (i: number) => [...saved.keys()][i] ?? null,
			getItem: (k: string) => saved.get(k) ?? null,
			setItem: (k: string, v: string) => saved.set(k, v),
			removeItem: (k: string) => saved.delete(k),
		} as unknown as Storage;
		vi.stubGlobal('window', { localStorage: storage });
	});
	afterEach(() => vi.unstubAllGlobals());

	// A draft holds the typed words by field (asset, marginalia, law text, each card), never a step's
	// place or title, so the new order loads it as it loads any. The saved shape below is written by
	// hand, as the code before this change wrote it.
	it('loads with its text in the right steps', () => {
		const first = open(LAWS_RUMORS, 'popular_law');
		first.lawOrRumorText = 'x';
		first.save();
		const key = storage.key(0)!;
		const old = {
			assetText: 'The Song Tax',
			assetMarginalia: 'Paid in verse',
			marginaliaText: '',
			lawOrRumorText: 'No taxation without song.',
			cards: {
				'C::K': { text: 'The Old Wall', note: '', noteAssetID: null, peerNote: '' },
				'D::7': { text: 'The Quill', note: '', noteAssetID: null, peerNote: '' },
			},
		};
		storage.setItem(key, JSON.stringify({ v: JSON.stringify(old), t: Date.now() }));

		const again = open(LAWS_RUMORS, 'popular_law');
		expect(again.lawOrRumorText).toBe('No taxation without song.');
		expect(again.assetText).toBe('The Song Tax');
		expect(again.assetMarginalia).toBe('Paid in verse');
		const byKey = Object.fromEntries(again.steps.map((s) => [s.key, s]));
		expect(byKey['marginalia']).toMatchObject({ title: 'A popular law', complete: true, summary: old.lawOrRumorText });
		expect(byKey['asset']).toMatchObject({ title: 'The resource it gives you', complete: true });
		expect(byKey['card:C::K']).toMatchObject({ complete: true, summary: 'The Old Wall' });
		expect(byKey['card:D::7']).toMatchObject({ complete: true, summary: 'The Quill' });
		expect(again.ready).toBe(true);
	});

	it('does not hold a Hailing From draft back either', () => {
		const first = open(HAILING, 'capital');
		first.assetText = 'x';
		first.save();
		const old = {
			assetText: 'The Harbor',
			assetMarginalia: 'Salt-eaten',
			marginaliaText: '',
			lawOrRumorText: '',
			cards: {},
		};
		storage.setItem(storage.key(0)!, JSON.stringify({ v: JSON.stringify(old), t: Date.now() }));
		const again = open(HAILING, 'capital');
		expect(again.steps[0]).toMatchObject({ title: 'A holding in your homeland', summary: 'The Harbor' });
	});
});
