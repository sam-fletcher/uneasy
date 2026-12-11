import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { PlayerCardRow } from '#lib/api/index.js';
import { slotOutcome, type SheetTrackProfile, type SlotOutcome } from './choosing';
import { OWN_ASSET_POINTS, sheetOwnCode, sheetOwnSuit, slotPoints, slotTrackWord } from './points';

// The case table is shared with the server's copy of the points rule (a Go test reads the same
// file), so the client and the server cannot drift apart: change a case there and both suites see
// it. Each case gives the card, what the slot does, the card's row, the viewer, the round and the
// player count; a card with no holder_id is one nobody holds.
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
		want: number;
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
			).toBe(c.want),
		);
	}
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

describe("a category's own asset (the +7 in its header)", () => {
	const profile = (missing: SheetTrackProfile['missing']): SheetTrackProfile => ({
		tracks: (['C', 'D', 'S'] as const).filter((s) => !missing.includes(s)),
		missing,
		wild: true,
	});

	it('is 7', () => expect(OWN_ASSET_POINTS).toBe(7));

	it('feeds the one track the category leaves out', () => {
		expect(sheetOwnSuit(profile(['S']))).toBe('S');
		expect(sheetOwnCode(profile(['S']))).toBe('EST');
		expect(sheetOwnCode(profile(['C']))).toBe('POW');
		expect(sheetOwnCode(profile(['D']))).toBe('KNO');
	});

	it('is none when the profile does not leave exactly one track out', () => {
		expect(sheetOwnSuit(profile([]))).toBeNull();
		expect(sheetOwnSuit(profile(['C', 'D']))).toBeNull();
		expect(sheetOwnCode(profile([]))).toBe('');
	});
});
