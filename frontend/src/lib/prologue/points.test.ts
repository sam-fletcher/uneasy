import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { PlayerCardRow } from '#lib/api/index.js';
import { slotOutcome, type SheetTrackProfile, type SlotOutcome } from './choosing';
import {
	boardNumber,
	dummyRanksForCount,
	openRanksForCount,
	sealedPeers,
	sheetOwnSuit,
	ownAssetOf,
	ownAssetRow,
	slotPoints,
	slotTrackWord,
	tieGroups,
} from './points';
import { POINTS_VALUES, type PointsValues } from './pointsValues';

// The case table is shared with the server's copy of the points rule (a Go test reads the same
// file), so the client and the server cannot drift apart: change a case there and both suites see
// it. Each case gives the card, what the slot does, the card's row, the viewer, the round and the
// player count; a card with no holder_id is one nobody holds. A case names what it should score by
// its path in the values file ("cardFace.K", "noAssetSlot.held", "twoPlayerRound3Take"), so retuning
// the file never edits the table; the totals' cases are the server's alone (the client computes none).
const valueAt = (v: PointsValues, path: string): number => {
	const [table, key] = path.split('.');
	if (table === 'twoPlayerRound3Take') return v.twoPlayerRound3Take;
	const t: Record<string, number> | undefined = {
		cardFace: v.cardFace,
		peerFace: v.peerFace,
		noAssetSlot: v.noAssetSlot,
	}[table];
	if (!t || !(key in t)) throw new Error(`no value at ${path}`);
	return t[key];
};

describe('slotPoints (the case table shared with the server)', () => {
	const cases: {
		name: string;
		suit: PlayerCardRow['card_suit'];
		value: string;
		outcome: SlotOutcome;
		holder_id: number | null;
		moved_round: number | null;
		viewer_id: number | null;
		round: number;
		players: number;
		want: string;
	}[] = JSON.parse(
		readFileSync(new URL('../../../../game/testdata/prologue_slot_points_cases.json', import.meta.url), 'utf8'),
	);

	const held = (c: (typeof cases)[number]): PlayerCardRow | undefined =>
		c.holder_id == null
			? undefined
			: {
					id: 1,
					game_id: 1,
					player_id: c.holder_id,
					card_suit: c.suit,
					card_value: c.value,
					moved_round: c.moved_round,
				};

	// An empty table would pass every case below, so it fails here instead.
	it('has cases', () => expect(cases.length).toBeGreaterThan(0));
	// The Go mirror decodes the same file with DisallowUnknownFields, so a case with a key it
	// doesn't know must fail here too, rather than be read on one side only.
	const KEYS = [
		'holder_id',
		'moved_round',
		'name',
		'outcome',
		'players',
		'round',
		'suit',
		'value',
		'viewer_id',
		'want',
	];
	for (const c of cases) {
		it(`${c.name}: has exactly the keys the mirror reads`, () => expect(Object.keys(c).sort()).toEqual(KEYS));
	}

	// A case's outcome must be what the slot rule says for its inputs, so the table cannot carry a
	// state the picker would never show (choosing.ts, slotOutcome).
	for (const c of cases) {
		it(`${c.name}: the outcome is the slot rule's`, () =>
			expect(slotOutcome(held(c), c.viewer_id, c.round)).toBe(c.outcome));
	}

	for (const c of cases) {
		it(c.name, () =>
			expect(
				slotPoints({
					suit: c.suit,
					value: c.value,
					outcome: c.outcome,
					held: held(c),
					viewerID: c.viewer_id,
					round: c.round,
					players: c.players,
				}),
			).toBe(valueAt(POINTS_VALUES, c.want)),
		);
	}
});

describe('slotPoints on a face the deck does not have', () => {
	// It is called from a template, so a throw would blank the Prologue over one card.
	it('gives no number, rather than throwing', () => {
		const args = {
			suit: 'C',
			value: 'Z',
			outcome: 'make' as const,
			held: undefined,
			viewerID: 1,
			round: 1,
			players: 3,
		};
		expect(slotPoints(args)).toBeNull();
		expect(slotPoints({ ...args, suit: 'H' })).toBeNull();
	});
});

describe('slotTrackWord', () => {
	it("names the card asset's own track in capitals", () => {
		expect(slotTrackWord('C', 'make')).toBe('POWER');
		expect(slotTrackWord('D', 'take')).toBe('KNOWLEDGE');
		expect(slotTrackWord('S', 'take')).toBe('ESTEEM');
	});

	it('says ANY TRACK for a peer, the track its holder will pick', () => {
		expect(slotTrackWord('H', 'make')).toBe('ANY TRACK');
		expect(slotTrackWord('H', 'take')).toBe('ANY TRACK');
	});

	it('says ALL TRACKS for a slot with no asset, whatever the suit', () => {
		expect(slotTrackWord('C', 'any')).toBe('ALL TRACKS');
		expect(slotTrackWord('H', 'any')).toBe('ALL TRACKS');
	});
});

describe("a category's own asset (the row in an opened tile)", () => {
	const profile = (missing: SheetTrackProfile['missing']): SheetTrackProfile => ({
		tracks: (['C', 'D', 'S'] as const).filter((s) => !missing.includes(s)),
		missing,
		wild: true,
	});

	it('feeds the one track the category leaves out', () => {
		expect(sheetOwnSuit(profile(['S']))).toBe('S');
		expect(sheetOwnSuit(profile(['C']))).toBe('C');
		expect(sheetOwnSuit(profile(['D']))).toBe('D');
	});

	it('is none when the profile does not leave exactly one track out', () => {
		expect(sheetOwnSuit(profile([]))).toBeNull();
		expect(sheetOwnSuit(profile(['C', 'D']))).toBeNull();
	});
});

describe("the row an opened tile draws for its category's own asset", () => {
	const profile = (missing: SheetTrackProfile['missing']): SheetTrackProfile => ({
		tracks: (['C', 'D', 'S'] as const).filter((s) => !missing.includes(s)),
		missing,
		wild: true,
	});

	it('is the type the category makes, on the track its codes leave out, with the values file’s number', () => {
		expect(ownAssetRow(profile(['S']), false)).toEqual({
			suit: 'S',
			assetType: 'artifact',
			unclaimedText: 'An artifact no claim can take',
			fallbackName: 'An artifact',
			trackWord: 'ESTEEM',
			points: POINTS_VALUES.ownAsset,
		});
		expect(ownAssetRow(profile(['C']), false)).toMatchObject({ assetType: 'holding', trackWord: 'POWER' });
		expect(ownAssetRow(profile(['D']), false)).toMatchObject({ assetType: 'resource', trackWord: 'KNOWLEDGE' });
	});

	it('says an unclaimed tile’s asset is one no claim can take, by its type (owner, 2026-12-11)', () => {
		expect(ownAssetRow(profile(['S']), false)?.unclaimedText).toBe('An artifact no claim can take');
		expect(ownAssetRow(profile(['C']), false)?.unclaimedText).toBe('A holding no claim can take');
		expect(ownAssetRow(profile(['D']), false)?.unclaimedText).toBe('A resource no claim can take');
		// "no claim", not "untakeable" (a Main Event plan can take it), and never "you": the same in every seat.
		for (const m of [['S'], ['C'], ['D']] as const) {
			expect(ownAssetRow(profile([...m]), false)?.unclaimedText).not.toMatch(/\b(you|your|yours|untakeable)\b/i);
		}
	});

	it('follows a value changed in the file, with no other edit', () => {
		const tweaked: PointsValues = { ...POINTS_VALUES, ownAsset: POINTS_VALUES.ownAsset + 3 };
		expect(ownAssetRow(profile(['S']), false, tweaked)?.points).toBe(POINTS_VALUES.ownAsset + 3);
	});

	it('keeps its track word and no number on a claimed tile, as its card rows do', () => {
		expect(ownAssetRow(profile(['S']), true)).toMatchObject({ trackWord: 'ESTEEM', points: null });
	});

	it('is none for a category without exactly one track left out', () => {
		expect(ownAssetRow(profile([]), false)).toBeNull();
	});
});

describe('the asset a claim made, for its tile’s own row', () => {
	const claim = (id: number, sheet_type: 'titles' | 'hailing_from', player_id: number) => ({
		id,
		sheet_type,
		player_id,
	});
	const asset = (
		id: number,
		creator_id: number,
		asset_type: 'artifact' | 'holding' | 'peer',
		name: string,
		linked: string | null = null,
	) => ({
		id,
		creator_id,
		owner_id: creator_id,
		asset_type,
		name,
		linked_card_suit: linked,
	});

	it('is the claimant’s unlinked asset of the sheet’s type, matched in order when they claim twice on a sheet', () => {
		const claims = [claim(10, 'titles', 1), claim(11, 'hailing_from', 2), claim(12, 'titles', 1)];
		const assets = [
			asset(30, 1, 'artifact', 'The Crown of Salt'),
			asset(31, 1, 'artifact', 'Card a.1', 'S'), // a card's asset is linked to its card: not the own asset, though the same type
			asset(32, 2, 'holding', 'The Harbour'),
			asset(33, 1, 'artifact', 'The Signet'),
		];
		expect(ownAssetOf(claims[0], claims, assets, 'artifact')).toMatchObject({ name: 'The Crown of Salt', ownerID: 1 });
		expect(ownAssetOf(claims[2], claims, assets, 'artifact')).toMatchObject({ name: 'The Signet', ownerID: 1 });
		expect(ownAssetOf(claims[1], claims, assets, 'holding')).toMatchObject({ name: 'The Harbour', ownerID: 2 });
	});

	it('is null when the asset has not reached the client, so the row falls back to the type alone', () => {
		const claims = [claim(10, 'titles', 1)];
		expect(ownAssetOf(claims[0], claims, [], 'artifact')).toBeNull();
		expect(ownAssetOf(claim(99, 'titles', 1), claims, [asset(1, 1, 'artifact', 'X')], 'artifact')).toBeNull();
	});
});

describe('sealedPeers', () => {
	const heart = (over: Partial<PlayerCardRow>): PlayerCardRow => ({
		id: 1,
		game_id: 1,
		player_id: 1,
		card_suit: 'H',
		card_value: 'K',
		moved_round: 2,
		...over,
	});

	it('lists only the hearts gained in the open round, with the face they will score', () => {
		const got = sealedPeers(
			[
				heart({ id: 1 }),
				heart({ id: 2, moved_round: 1 }),
				heart({ id: 3, card_suit: 'C' }),
				heart({ id: 4, card_value: 'J' }),
			],
			2,
			3,
		);
		expect(got.map((p) => [p.card_id, p.points])).toEqual([
			[1, POINTS_VALUES.peerFace.K],
			[4, POINTS_VALUES.peerFace.J],
		]);
	});

	it("keeps another player's track unknown, and a held one", () => {
		const got = sealedPeers([heart({ id: 1, peer_track: 'power' }), heart({ id: 2, player_id: 2 })], 2, 3);
		expect(got.map((p) => p.track)).toEqual(['power', null]);
	});

	it('a round-3 take at two players will score the file’s special value, and at three still its face', () => {
		const take = heart({ moved_round: 3, moved_by_take: true });
		expect(sealedPeers([take], 3, 2)[0].points).toBe(POINTS_VALUES.twoPlayerRound3Take);
		expect(sealedPeers([take], 3, 3)[0].points).toBe(POINTS_VALUES.peerFace.K);
	});

	it('has nothing to seal once the choosing is over', () => {
		expect(sealedPeers([heart({ moved_round: 3 })], 0, 3)).toEqual([]);
	});
});

describe('tieGroups and the board number', () => {
	const pts: Record<string, number> = { '1:power': 76, '2:power': 76, '3:power': 0 };
	const pointsOf = (id: number, t: string) => pts[`${id}:${t}`] ?? 0;

	it('groups neighbours with the same points, in the order they rank', () => {
		const groups = tieGroups({ power: [1, 2, 3], knowledge: [], esteem: [] }, pointsOf);
		expect(groups).toEqual([{ track: 'power', players: [1, 2], points: 76 }]);
	});

	it('finds no group when nobody is level', () => {
		expect(tieGroups({ power: [1, 3], knowledge: [], esteem: [] }, pointsOf)).toEqual([]);
	});

	it('draws the board number on the values file’s display base', () => {
		expect(boardNumber(-8)).toBe(POINTS_VALUES.boardBase - 8);
		expect(boardNumber(76)).toBe(POINTS_VALUES.boardBase + 76);
	});
});

describe('the table page refetches the revealed tracks when a round ends', () => {
	// A component test can only render, so the wiring is pinned in the source: the cards read is the
	// only place another player's revealed track arrives, and the server broadcasts nothing for it.
	const SRC = readFileSync(new URL('../components/phases/PrologueView.svelte', import.meta.url), 'utf8');
	it('has an effect that reloads when roundState.round changes', () => {
		expect(SRC).toMatch(/\$effect\(\(\) => \{[^}]*roundState\.round[\s\S]{0,400}reload\(\)/);
	});
});

describe('dummyRanksForCount and openRanksForCount (the table shared with the server)', () => {
	const cases: { players: number; dummies: number[]; open: number[] }[] = JSON.parse(
		readFileSync(new URL('../../../../game/testdata/prologue_dummy_ranks_cases.json', import.meta.url), 'utf8'),
	);
	it('has cases', () => expect(cases.length).toBeGreaterThan(0));
	for (const c of cases) {
		it(`${c.players} players`, () => {
			expect(Object.keys(c).sort()).toEqual(['dummies', 'open', 'players']);
			expect(dummyRanksForCount(c.players)).toEqual(c.dummies);
			expect(openRanksForCount(c.players)).toEqual(c.open);
		});
	}
});

describe('a card the deck lacks', () => {
	// A sealed peer is drawn inside the view, so one odd row must not throw and take the screen down.
	it('is left out of the sealed peers', () => {
		const odd = { id: 1, game_id: 1, player_id: 1, card_suit: 'H', card_value: '7', moved_round: 2 } as PlayerCardRow;
		expect(sealedPeers([odd], 2, 3)).toEqual([]);
	});
});

describe('two ties on one track', () => {
	it('gives one group each, in the order they rank', () => {
		const pts: Record<number, number> = { 1: 16, 2: 16, 3: 8, 4: 8 };
		const groups = tieGroups({ power: [1, 2, 3, 4], knowledge: [], esteem: [] }, (id) => pts[id]);
		expect(groups).toEqual([
			{ track: 'power', players: [1, 2], points: 16 },
			{ track: 'power', players: [3, 4], points: 8 },
		]);
	});
});

describe('the board draws what points.ts decides', () => {
	const read = (...p: string[]) => readFileSync(new URL(`../components/${p.join('/')}`, import.meta.url), 'utf8');
	it('merges a rejected read’s revealed tracks into the held cards', () => {
		expect(read('phases', 'PrologueView.svelte')).toMatch(
			/\} else \{[^}]*cards = mergeRevealedTracks\(cards, c\.cards\)/,
		);
	});
});

// A value change is one edit of game/prologue_points_values.json (then `make points-values`): the client
// reads the same numbers as the server, and a slot's preview follows the file.
describe('the values file is the one source of the numbers', () => {
	const file: PointsValues = JSON.parse(
		readFileSync(new URL('../../../../game/prologue_points_values.json', import.meta.url), 'utf8'),
	);

	it("the client's copy is the file, as the generator wrote it", () => {
		expect(POINTS_VALUES).toEqual(file);
	});

	it('every slot preview follows a value changed in the file, with no other edit', () => {
		const tweaked: PointsValues = {
			...file,
			cardFace: { ...file.cardFace, K: file.cardFace.K + 1 },
			peerFace: { ...file.peerFace, A: file.peerFace.A + 1 },
			noAssetSlot: { moved: file.noAssetSlot.moved + 3, held: file.noAssetSlot.held - 2 },
			twoPlayerRound3Take: file.twoPlayerRound3Take + 4,
		};
		const args = { held: undefined, viewerID: 1, round: 1, players: 3 };
		expect(slotPoints({ ...args, suit: 'C', value: 'K', outcome: 'make' }, tweaked)).toBe(file.cardFace.K + 1);
		expect(slotPoints({ ...args, suit: 'H', value: 'A', outcome: 'make' }, tweaked)).toBe(file.peerFace.A + 1);
		expect(slotPoints({ ...args, suit: 'C', value: 'K', outcome: 'any' }, tweaked)).toBe(file.noAssetSlot.moved + 3);
		const holding = { id: 1, game_id: 1, player_id: 1, card_suit: 'C', card_value: 'K' } as PlayerCardRow;
		expect(slotPoints({ ...args, suit: 'C', value: 'K', outcome: 'any', held: holding }, tweaked)).toBe(
			file.noAssetSlot.held - 2,
		);
		expect(slotPoints({ ...args, suit: 'C', value: 'K', outcome: 'take', round: 3, players: 2 }, tweaked)).toBe(
			file.twoPlayerRound3Take + 4,
		);
	});
});
