import { describe, expect, it } from 'vitest';
import { keyToPlace, keyToTakeBack, spendOrder, stepSpend } from './spendAny';

// hearts 5 and 3, a club (not an ANY), and no-asset ANY 9 and 2.
const cards = [
	{ id: 5, card_suit: 'H' as const },
	{ id: 6, card_suit: 'C' as const },
	{ id: 3, card_suit: 'H' as const },
];
const slots = [{ id: 9 }, { id: 2 }];

describe('which ANY a + or a − moves', () => {
	it('spends hearts by id, then no-asset ANY by id, and never a card of a track', () => {
		expect(spendOrder(cards, slots)).toEqual([3, 5, -2, -9]);
	});

	it('+ places the first ANY not yet placed or locked, skipping both', () => {
		const order = spendOrder(cards, slots);
		expect(keyToPlace(order, new Set(), new Set())).toBe(3);
		expect(keyToPlace(order, new Set([3]), new Set())).toBe(5);
		expect(keyToPlace(order, new Set([3]), new Set([5]))).toBe(-2);
		expect(keyToPlace(order, new Set([3, 5, -2, -9]), new Set())).toBeUndefined();
	});

	it('− takes back the last one placed, so the first stay', () => {
		const order = spendOrder(cards, slots);
		expect(keyToTakeBack(order, new Set([3, -2]))).toBe(-2);
		expect(keyToTakeBack(order, new Set([3]))).toBe(3);
		expect(keyToTakeBack(order, new Set())).toBeUndefined();
	});
});

describe("what the hand's + and − do (stepSpend)", () => {
	const own = (card_id: number, track: 'power' | 'knowledge', slot = false) => ({
		player_id: 1,
		track,
		card_id,
		slot,
	});
	const none = new Set<'power' | 'knowledge' | 'esteem'>();

	it('+ commits the first free ANY, − retracts the last one placed here', () => {
		expect(stepSpend(1, cards, slots, [], 'power', none)).toEqual({ kind: 'commit', key: 3 });
		expect(stepSpend(1, cards, slots, [own(3, 'power')], 'power', none)).toEqual({ kind: 'commit', key: 5 });
		expect(stepSpend(-1, cards, slots, [own(3, 'power'), own(5, 'power')], 'power', none)).toEqual({
			kind: 'retract',
			key: 5,
		});
		expect(stepSpend(-1, cards, slots, [], 'power', none)).toBeNull();
	});

	it('+ never picks an ANY locked into a resolved track, and − never takes one back', () => {
		// heart 3 is spent on Power, which has resolved; the live track is Knowledge.
		const resolved = new Set(['power'] as const);
		const committed = [own(3, 'power')];
		expect(stepSpend(1, cards, slots, committed, 'knowledge', resolved)).toEqual({ kind: 'commit', key: 5 });
		expect(stepSpend(-1, cards, slots, committed, 'knowledge', resolved)).toBeNull();
		// everything locked: nothing to place
		const all = [own(3, 'power'), own(5, 'power'), own(2, 'power', true), own(9, 'power', true)];
		expect(stepSpend(1, cards, slots, all, 'knowledge', resolved)).toBeNull();
	});
});
