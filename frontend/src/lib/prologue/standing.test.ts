import { describe, expect, it } from 'vitest';
import type { PrologueStanding } from '#lib/api/index.js';
import { emptyStanding, hasStanding, newerStanding, rankedTracks, totalsByPlayer } from './standing';

const standing = (claims_made: number, power = 0): PrologueStanding => ({
	claims_made,
	totals: [
		{ player_id: 1, power, knowledge: 0, esteem: 0 },
		{ player_id: 2, power: 0, knowledge: 3, esteem: -4 },
	],
	ranked: { power: [1, 2], knowledge: [2, 1], esteem: [1, 2] },
});

describe('hasStanding', () => {
	it('reads a standing, and nothing else', () => {
		expect(hasStanding(standing(1))).toBe(true);
		expect(hasStanding({ claims_made: 1 })).toBe(false);
		expect(hasStanding({ ...standing(1), ranked: null })).toBe(false);
		expect(hasStanding(null)).toBe(false);
		expect(hasStanding(undefined)).toBe(false);
	});
});

// Two claims' events can reach a client in either order, and a cards read can land after a newer claim
// event. Each order is pinned on its own: the invariant is that the newest standing is the one held.
describe('newerStanding', () => {
	it('takes the first standing it is given', () => {
		const s = standing(3);
		expect(newerStanding(null, s)).toBe(s);
	});

	it('takes a newer standing over an older one', () => {
		const older = standing(3);
		const newer = standing(4, 98);
		expect(newerStanding(older, newer)).toBe(newer);
	});

	it('ignores an older standing that arrives after a newer one', () => {
		const newer = standing(4, 98);
		expect(newerStanding(newer, standing(3))).toBe(newer);
	});

	it('takes an equal count: the same moment, read again', () => {
		const held = standing(4, 98);
		const again = standing(4, 98);
		expect(newerStanding(held, again)).toBe(again);
	});

	it('keeps what it holds when the payload carries no standing (a server that predates it)', () => {
		const held = standing(4);
		expect(newerStanding(held, undefined)).toBe(held);
		expect(newerStanding(held, { claims_made: 9 })).toBe(held);
		expect(newerStanding(null, undefined)).toBeNull();
	});
});

describe('what the board draws', () => {
	it('looks a player up by id, negatives included', () => {
		const totals = totalsByPlayer(standing(2, 98));
		expect(totals.get(1)).toEqual({ power: 98, knowledge: 0, esteem: 0 });
		expect(totals.get(2)).toEqual({ power: 0, knowledge: 3, esteem: -4 });
		expect(totals.get(3)).toBeUndefined();
	});

	it('draws each track in the order the server ranked it, and keeps no order of its own', () => {
		expect(rankedTracks(standing(2))).toEqual({ power: [1, 2], knowledge: [2, 1], esteem: [1, 2] });
	});

	it('before any standing has arrived, everyone is at nothing in id order', () => {
		const empty = emptyStanding([3, 1, 2]);
		expect(rankedTracks(empty).power).toEqual([1, 2, 3]);
		expect([...totalsByPlayer(empty).values()]).toEqual([
			{ power: 0, knowledge: 0, esteem: 0 },
			{ power: 0, knowledge: 0, esteem: 0 },
			{ power: 0, knowledge: 0, esteem: 0 },
		]);
		expect(empty.claims_made).toBe(0);
	});
});
