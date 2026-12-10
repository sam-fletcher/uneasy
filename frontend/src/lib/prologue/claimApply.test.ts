import { describe, it, expect } from 'vitest';
import {
	adoptRoundState,
	applyCards,
	applyClaim,
	applySlotAnys,
	hasRoundState,
	isApplicableClaim,
	newerRoundState,
} from './claimApply';
import type { PlayerCardRow, PrologueClaim, PrologueSlotAnyRow } from '#lib/api/index.js';

const card = (id: number, player_id: number, suit: PlayerCardRow['card_suit'], value: string): PlayerCardRow => ({
	id,
	game_id: 1,
	player_id,
	card_suit: suit,
	card_value: value,
});
const claim = (tile_id: string, player_id = 1, turn_number = 1): PrologueClaim => ({
	id: 1,
	sheet_type: 'titles',
	tile_id: tile_id.toLowerCase(),
	player_id,
	turn_number,
});

describe('applyClaim', () => {
	it('appends a new claim', () => {
		expect(applyClaim([claim('Lady')], claim('Lord', 2))).toEqual([claim('Lady'), claim('Lord', 2)]);
	});
	it('is idempotent for the same tile — WS echo and HTTP reply both carry it', () => {
		const once = applyClaim([], claim('Lady'));
		expect(applyClaim(once, claim('Lady'))).toEqual(once);
	});
	it('does not mutate its input', () => {
		const before = [claim('Lady')];
		applyClaim(before, claim('Lord'));
		expect(before).toHaveLength(1);
	});
});

describe('applyCards', () => {
	it('adds made cards and moves taken ones by suit+value', () => {
		const hand = [card(10, 1, 'C', 'K'), card(11, 2, 'D', 'Q')];
		// Player 3 makes S|A and takes D|Q from player 2.
		const next = applyCards(hand, [card(12, 3, 'S', 'A'), card(11, 3, 'D', 'Q')]);
		expect(next).toEqual([card(10, 1, 'C', 'K'), card(11, 3, 'D', 'Q'), card(12, 3, 'S', 'A')]);
	});
	it('re-applying the same rows changes nothing', () => {
		const once = applyCards([], [card(12, 3, 'S', 'A')]);
		expect(applyCards(once, [card(12, 3, 'S', 'A')])).toEqual(once);
	});
	it('returns the same array for an empty delta', () => {
		const hand = [card(10, 1, 'C', 'K')];
		expect(applyCards(hand, [])).toBe(hand);
	});
});

describe('isApplicableClaim', () => {
	it('accepts the new payload shape', () => {
		expect(
			isApplicableClaim({
				player_id: 1,
				sheet_type: 'titles',
				tile_id: 'lady',
				turn_number: 1,
				cards: [],
				claim_id: 9,
				slot_anys: [],
			}),
		).toBe(true);
	});
	it('rejects a payload without the claim id or the no-asset ranks: the ladder needs both', () => {
		const base = { player_id: 1, sheet_type: 'titles', tile_id: 'lady', turn_number: 1, cards: [] };
		expect(isApplicableClaim({ ...base, slot_anys: [] })).toBe(false);
		expect(isApplicableClaim({ ...base, claim_id: 9 })).toBe(false);
	});
	it('rejects a payload from a server that predates cards, so the caller reloads', () => {
		expect(isApplicableClaim({ player_id: 1, sheet_type: 'titles', tile_id: 'lady', turn_number: 1 })).toBe(false);
		expect(isApplicableClaim(undefined)).toBe(false);
		expect(isApplicableClaim(null)).toBe(false);
	});
});

describe('applySlotAnys', () => {
	const slot = (id: number): PrologueSlotAnyRow => ({
		id,
		game_id: 1,
		player_id: 1,
		round: 1,
		sheet_type: 'titles',
		tile_id: 'lady',
		card_suit: 'C',
		card_value: '2',
		committed_track: null,
	});
	it('adds a rank not yet held, and seeing it twice is a no-op', () => {
		const once = applySlotAnys([], [slot(4)]);
		expect(once).toEqual([slot(4)]);
		expect(applySlotAnys(once, [slot(4)])).toBe(once);
	});
});

describe('the round state', () => {
	const at = (claims_made: number, claimant_ids: number[], round = 1) => ({ round, claimant_ids, claims_made });

	it('is read off a payload that carries all three fields, and only then', () => {
		expect(hasRoundState(at(2, [3]))).toBe(true);
		expect(hasRoundState({ round: 1, claimant_ids: [3] })).toBe(false);
		expect(hasRoundState({ current_player_id: 3, turn_number: 4 })).toBe(false);
		expect(hasRoundState(null)).toBe(false);
	});

	it('keeps the newer of two snapshots, whichever arrives last', () => {
		// Two claims' events can arrive in either order: the later claim's snapshot (more claims made)
		// must not be rolled back by the earlier one's.
		const afterBoth = at(2, [3]);
		const afterOne = at(1, [2, 3]);
		expect(newerRoundState(afterBoth, afterOne)).toBe(afterBoth);
		expect(newerRoundState(afterOne, afterBoth)).toBe(afterBoth);
	});

	it('takes an equal snapshot (a refetch of the same moment)', () => {
		const held = at(2, [3]);
		const same = at(2, [3]);
		expect(newerRoundState(held, same)).toBe(same);
	});

	// The table page holds the round for the title bar: nothing at first, then the newer of the
	// table's state and each turn event.
	it('adopts the first one it hears, then only a newer one', () => {
		const state = at(3, [1, 2, 3], 2);
		const late = at(2, [3], 1);
		expect(adoptRoundState(null, state)).toBe(state);
		expect(adoptRoundState(state, late)).toBe(state);
		expect(adoptRoundState(late, state)).toBe(state);
	});

	// The last claim sends round 0 before the ranking step changes: the title keeps the last round.
	it('keeps the round it holds when a newer snapshot says no round is open', () => {
		const held = at(8, [3], 3);
		const done = at(9, [], 0);
		expect(adoptRoundState(held, done)).toEqual({ round: 3, claimant_ids: [], claims_made: 9 });
		// ... and still tells an older event apart afterwards.
		expect(adoptRoundState(adoptRoundState(held, done), at(8, [3], 3)).claims_made).toBe(9);
		// With nothing held there is nothing to keep.
		expect(adoptRoundState(null, done)).toBe(done);
	});
});
