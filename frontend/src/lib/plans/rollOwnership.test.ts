import { describe, expect, it } from 'vitest';
import type { DiceRoll, Plan } from '#lib/api/index.js';
import { rollDrawnOn, rollOwnedBy } from './rollOwnership';

const plan = (id: number, plan_type: string, data: object = {}) =>
	({ id, plan_type, status: 'resolving', resolution_data: JSON.stringify(data) }) as unknown as Plan;
const roll = (plan_id: number | null, outcome: 'make' | 'mar' | null = 'mar') =>
	({ id: 50, plan_id, outcome, stage: outcome ? 'resolved' : 'leverage' }) as unknown as DiceRoll;

const FESTIVITY = plan(1, 'host_festivity', { festivity: { pending_duel_plan_id: 2 } });
const DUEL = plan(2, 'propose_duel');

describe('rollOwnedBy', () => {
	it('hands a plan its own roll', () => {
		const r = roll(2);
		expect(rollOwnedBy(r, DUEL)).toBe(r);
	});

	it('does not hand a duel the festivity guest’s resolved roll on the same row', () => {
		expect(rollOwnedBy(roll(1, 'mar'), DUEL)).toBeNull();
	});

	it('does not hand the festivity the duel’s roll once the duel is done', () => {
		expect(rollOwnedBy(roll(2, 'make'), FESTIVITY)).toBeNull();
	});

	it('does not hand a plan a scene’s roll, which belongs to no plan', () => {
		expect(rollOwnedBy(roll(null), DUEL)).toBeNull();
	});

	it('is null with no roll or no plan', () => {
		expect(rollOwnedBy(null, DUEL)).toBeNull();
		expect(rollOwnedBy(roll(2), null)).toBeNull();
	});
});

describe('rollDrawnOn', () => {
	const parent = plan(10, 'spread_propaganda');
	const counter = plan(11, 'spread_propaganda', { spread_propaganda: { original_plan_id: 10 } });
	const other = plan(12, 'spread_propaganda', { spread_propaganda: { original_plan_id: 99 } });

	it('draws a plan’s own roll', () => {
		expect(rollDrawnOn(roll(2), DUEL, [FESTIVITY, DUEL])).toBe(true);
	});

	it('does not draw another plan’s roll on the duel', () => {
		expect(rollDrawnOn(roll(1), DUEL, [FESTIVITY, DUEL])).toBe(false);
	});

	it('draws a counter-propaganda’s roll in the plan it answers, but not in an unrelated plan', () => {
		for (const outcome of ['mar', null] as const) {
			expect(rollDrawnOn(roll(11, outcome), parent, [parent, counter])).toBe(true);
		}
		// (resolved rolls here: an open roll is drawn wherever it is, see below)
		expect(rollDrawnOn(roll(12, 'mar'), parent, [parent, other])).toBe(false);
		expect(rollDrawnOn(roll(11, 'mar'), DUEL, [DUEL, parent, counter])).toBe(false);
	});

	it('draws no resolved scene roll on a plan', () => {
		expect(rollDrawnOn(roll(null), DUEL, [DUEL])).toBe(false);
	});

	// The card claims the roll step on mount, so the page draws nothing below it: an open
	// roll the card refused would be drawn nowhere, and no one could ready or leverage it.
	it('always draws an open roll, whoever it belongs to, so it can never be left undrawn', () => {
		expect(rollDrawnOn(roll(1, null), DUEL, [FESTIVITY, DUEL])).toBe(true);
		expect(rollDrawnOn(roll(null, null), DUEL, [DUEL])).toBe(true);
		expect(rollDrawnOn(roll(77, null), DUEL, [DUEL])).toBe(true);
	});

	it('draws an open roll that is another plan\u2019s, yet the plan still reads no outcome from it', () => {
		expect(rollDrawnOn(roll(1, null), DUEL, [FESTIVITY, DUEL])).toBe(true);
		expect(rollOwnedBy(roll(1, null), DUEL)).toBeNull();
	});
});
