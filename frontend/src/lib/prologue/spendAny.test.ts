import { describe, expect, it } from 'vitest';
import { keyToPlace, keyToTakeBack, spendOrder } from './spendAny';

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
