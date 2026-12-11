import { describe, it, expect } from 'vitest';
import { applyCards, applyClaim, applySlotAnys, applyTakes, hasRoundState, isApplicableClaim } from './claimApply';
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
				takes: [],
			}),
		).toBe(true);
	});
	it('rejects a payload without the claim id, the no-asset slots or the takes: the board needs all three', () => {
		const base = { player_id: 1, sheet_type: 'titles', tile_id: 'lady', turn_number: 1, cards: [] };
		expect(isApplicableClaim({ ...base, slot_anys: [], takes: [] })).toBe(false);
		expect(isApplicableClaim({ ...base, claim_id: 9, takes: [] })).toBe(false);
		// A server that predates the takes sends none: the caller reloads, which reads them.
		expect(isApplicableClaim({ ...base, claim_id: 9, slot_anys: [] })).toBe(false);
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
	});
	it('adds a rank not yet held, and seeing it twice is a no-op', () => {
		const once = applySlotAnys([], [slot(4)]);
		expect(once).toEqual([slot(4)]);
		expect(applySlotAnys(once, [slot(4)])).toBe(once);
	});
});

describe('applyTakes', () => {
	const take = (id: number) => ({ id, game_id: 1, from_player_id: 2, taker_id: 1 });
	it('adds a take not yet held, and seeing it twice is a no-op', () => {
		const once = applyTakes([], [take(4)]);
		expect(once).toEqual([take(4)]);
		expect(applyTakes(once, [take(4)])).toBe(once);
	});
	it('keeps every take of a chain: two takes from one player are two rows', () => {
		expect(applyTakes([take(4)], [take(5)])).toEqual([take(4), take(5)]);
	});
});

// The merge rules (newest wins, a round 0 keeps the title's round) live in the round store: roundStore.test.ts.
describe('the round state', () => {
	const at = (claims_made: number, claimant_ids: number[], round = 1) => ({ round, claimant_ids, claims_made });

	it('is read off a payload that carries all three fields, and only then', () => {
		expect(hasRoundState(at(2, [3]))).toBe(true);
		expect(hasRoundState({ round: 1, claimant_ids: [3] })).toBe(false);
		expect(hasRoundState({ current_player_id: 3, turn_number: 4 })).toBe(false);
		expect(hasRoundState(null)).toBe(false);
	});
});

// A peer's track is sealed until its round ends, so the claim's broadcast carries none, and the
// claimer receives their own broadcast as well as the reply that has their pick. The pick must
// survive whichever lands second.
describe('applyCards keeps the claimer’s own sealed track', () => {
	const peer = (over: Partial<PlayerCardRow> = {}): PlayerCardRow => ({
		...card(20, 1, 'H', 'K'),
		moved_round: 1,
		moved_choice_id: 5,
		...over,
	});

	it('an echo with no track does not wipe the pick the reply already set', () => {
		const afterReply = applyCards([], [peer({ peer_track: 'esteem' })]);
		const afterEcho = applyCards(afterReply, [peer({ peer_track: null })]);
		expect(afterEcho[0].peer_track).toBe('esteem');
		// An echo that omits the field entirely, as a server that predates it would.
		expect(applyCards(afterReply, [peer()])[0].peer_track).toBe('esteem');
	});

	it('the other order works too: the echo first, then the reply with the pick', () => {
		const afterEcho = applyCards([], [peer({ peer_track: null })]);
		const afterReply = applyCards(afterEcho, [peer({ peer_track: 'esteem' })]);
		expect(afterReply[0].peer_track).toBe('esteem');
	});

	it('a take by someone else is another claim: the old holder’s track does not carry over', () => {
		const mine = applyCards([], [peer({ peer_track: 'esteem' })]);
		const taken = applyCards(mine, [peer({ player_id: 2, moved_choice_id: 9, moved_round: 2, peer_track: null })]);
		expect(taken[0].player_id).toBe(2);
		expect(taken[0].peer_track ?? null).toBeNull();
	});

	it('a take by the same holder in a later claim does not keep the earlier pick either', () => {
		const first = applyCards([], [peer({ peer_track: 'esteem' })]);
		const again = applyCards(first, [peer({ moved_choice_id: 9, moved_round: 2, peer_track: null })]);
		expect(again[0].peer_track ?? null).toBeNull();
	});

	it('a track that arrives replaces one held (a take overwrites, a reveal fills in)', () => {
		const held = applyCards([], [peer({ peer_track: 'power' })]);
		expect(applyCards(held, [peer({ peer_track: 'knowledge' })])[0].peer_track).toBe('knowledge');
	});
});
