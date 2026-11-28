import { describe, expect, it } from 'vitest';
import { orderingKey, reseedOrdering } from './ordering';

describe('the ordering draft', () => {
	it('is seeded in the default order', () => {
		expect(reseedOrdering(null, 'power', [2, 3]).order).toEqual([2, 3]);
	});

	it('survives a resync that reassigns the same players', () => {
		const first = reseedOrdering(null, 'power', [2, 3]);
		const moved = { ...first, order: [3, 2] }; // the top player moved carol up
		// players and rankings are reassigned (same ids, new arrays): the draft stays.
		expect(reseedOrdering(moved, 'power', [2, 3])).toBe(moved);
		expect(reseedOrdering(moved, 'power', [3, 2]).order).toEqual([3, 2]);
	});

	it('starts again when the players being ordered change', () => {
		const moved = { key: orderingKey('power', [2, 3]), order: [3, 2] };
		expect(reseedOrdering(moved, 'power', [2, 3, 4]).order).toEqual([2, 3, 4]);
	});

	it('starts again on the next track, even for the same two players', () => {
		const moved = { key: orderingKey('power', [2, 3]), order: [3, 2] };
		expect(reseedOrdering(moved, 'esteem', [2, 3]).order).toEqual([2, 3]);
	});
});
