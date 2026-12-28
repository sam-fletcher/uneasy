import { describe, expect, it } from 'vitest';
import type { DiceRollDie } from '#lib/api/index.js';
import {
	BUTTON_AFTER_MS,
	CERTAIN_BEAT_MS,
	DECIDING_WAIT_MS,
	LIGHT_AFTER_MS,
	QUICK_GAP_MS,
	WORD_AFTER_STRUCK_MS,
	WORD_AFTER_UP_MS,
	repeatStepPx,
	rollFall,
	type RollFall,
} from './rollSteps.js';

/** Dice for the roll show `forFaces` and those against show `againstFaces`, added in that order. A
 *  die against takes the first matching die for, as the server pairs them. */
function dice(forFaces: number[], againstFaces: number[] = []): DiceRollDie[] {
	const die = (id: number, face: number, is_interference: boolean): DiceRollDie => ({
		id,
		roll_id: 1,
		player_id: is_interference ? 2 : 1,
		is_interference,
		leveraged_asset_id: null,
		face,
		is_cancelled: false,
		cancelled_by_die_id: null,
	});
	const out = forFaces.map((f, i) => die(i + 1, f, false));
	const against = againstFaces.map((f, i) => die(forFaces.length + i + 1, f, true));
	for (const a of against) {
		const taken = out.find((d) => d.face === a.face && !d.is_cancelled);
		if (taken) Object.assign(taken, { is_cancelled: true, cancelled_by_die_id: a.id });
	}
	return [...out, ...against];
}

const forStops = (f: RollFall) => f.stops.filter((s) => !s.die.is_interference);
const times = (f: RollFall) => forStops(f).map((s) => s.at);
const gaps = (f: RollFall) =>
	times(f)
		.slice(1)
		.map((t, i) => t - times(f)[i]);
const landings = (f: RollFall) => forStops(f).map((s) => s.lands);

describe('rollFall', () => {
	it('stops the dice against first, then those for in the order they were added', () => {
		const f = rollFall(dice([3, 4, 6, 1, 6], [2, 6]), 4);
		expect(f.stops.map((s) => s.die.id)).toEqual([6, 7, 1, 2, 3, 4, 5]);
		expect(f.stops.slice(0, 3).map((s) => s.at)).toEqual([700, 950, 1550]);
	});

	it('a make: each new face takes the next space, and the last die waits longer because it decides', () => {
		const f = rollFall(dice([3, 4, 6, 1, 6], [2, 6]), 4);
		expect(landings(f)).toEqual([
			{ kind: 'space', space: 0 },
			{ kind: 'space', space: 1 },
			{ kind: 'struck', by: 7 },
			{ kind: 'space', space: 2 },
			{ kind: 'space', space: 3 },
		]);
		// 620 apart, 140 more after the struck one, and 500 more before the deciding last die.
		expect(gaps(f)).toEqual([620, 620, 760, 620 + DECIDING_WAIT_MS]);
		expect(f).toMatchObject({ make: true, faces: 4, certainAt: 6 });
		expect(f.litAt).toBe(times(f)[4] + LIGHT_AFTER_MS);
		expect(f.verdictAt).toBe(times(f)[4] + WORD_AFTER_UP_MS);
		expect(f.buttonAt).toBe(f.verdictAt + BUTTON_AFTER_MS);
		// Seven dice take about five seconds.
		expect(f.buttonAt).toBeGreaterThan(4500);
		expect(f.buttonAt).toBeLessThan(5700);
	});

	it('a mar one short: the last die repeats a face, and the empty space reddens only at the end', () => {
		const f = rollFall(dice([3, 4, 6, 1, 3], [2, 6]), 4);
		expect(f).toMatchObject({ make: false, faces: 3, certainAt: 6 });
		expect(landings(f)[4]).toEqual({ kind: 'repeat', space: 0, depth: 1 });
		expect(f.litAt).toBe(times(f)[4] + WORD_AFTER_UP_MS);
		expect(f.verdictAt).toBe(f.litAt);
	});

	it('an early make: the spaces light at once, a beat passes and the rest land quickly', () => {
		const f = rollFall(dice([1, 2, 3, 4, 5]), 2);
		expect(f.certainAt).toBe(1);
		expect(f.litAt).toBe(times(f)[1] + LIGHT_AFTER_MS);
		expect(gaps(f)).toEqual([620, CERTAIN_BEAT_MS, QUICK_GAP_MS, QUICK_GAP_MS]);
		expect(f.verdictAt).toBe(times(f)[4] + WORD_AFTER_UP_MS);
	});

	it('an early mar: once the dice left cannot reach the difficulty, they land quickly', () => {
		// After the second die repeats the first, three more can add only three faces: 4, of the 5 asked.
		const f = rollFall(dice([1, 1, 2, 3, 4]), 5);
		expect(f.certainAt).toBe(1);
		expect(gaps(f)).toEqual([620, QUICK_GAP_MS, QUICK_GAP_MS, QUICK_GAP_MS]);
		expect(f.litAt).toBe(times(f)[4] + WORD_AFTER_UP_MS);
		// No longer wait for the last die: it decides nothing.
		expect(gaps(f)[3]).toBe(QUICK_GAP_MS);
	});

	it('a difficulty the dice cannot reach is a mar from the first die', () => {
		for (const [faces, difficulty] of [
			[[1, 2], 3],
			[[1, 2, 3, 4, 5, 6, 1, 2], 7],
		] as const) {
			const f = rollFall(dice([...faces]), difficulty);
			expect(f.certainAt).toBe(0);
			expect(f.make).toBe(false);
			expect(gaps(f).every((g) => g === QUICK_GAP_MS)).toBe(true);
		}
	});

	it('several repeats stack behind their face, each one deeper', () => {
		const f = rollFall(dice([3, 5, 3, 3, 3]), 3);
		expect(landings(f)).toEqual([
			{ kind: 'space', space: 0 },
			{ kind: 'space', space: 1 },
			{ kind: 'repeat', space: 0, depth: 1 },
			{ kind: 'repeat', space: 0, depth: 2 },
			{ kind: 'repeat', space: 0, depth: 3 },
		]);
		expect(f).toMatchObject({ faces: 2, make: false });
	});

	it('one die against takes one match: a second die with that face counts', () => {
		const f = rollFall(dice([6, 6], [6]), 1);
		expect(landings(f)).toEqual([
			{ kind: 'struck', by: 3 },
			{ kind: 'space', space: 0 },
		]);
		expect(f.make).toBe(true);
		expect(f.verdictAt).toBe(times(f)[1] + WORD_AFTER_UP_MS);
	});

	it('waits for a struck last die to shrink before the word', () => {
		const f = rollFall(dice([2, 6], [6]), 2);
		expect(landings(f)[1]).toEqual({ kind: 'struck', by: 3 });
		expect(f.verdictAt).toBe(times(f)[1] + WORD_AFTER_STRUCK_MS);
	});

	it('takes the changed difficulty it is given', () => {
		const rolled = dice([1, 2, 3, 4]);
		expect(rollFall(rolled, 4).make).toBe(true);
		expect(rollFall(rolled, 5).make).toBe(false);
	});

	it('with nothing against, the first die for is the first to stop', () => {
		const f = rollFall(dice([1, 2]), 2);
		expect(f.stops[0].at).toBe(700);
	});

	it('pairs a die cancelled before the server recorded which die took it with one of its face', () => {
		const rolled = dice([4, 4, 2], [4]).map((d) => ({ ...d, cancelled_by_die_id: null }));
		expect(landings(rollFall(rolled, 2))[0]).toEqual({ kind: 'struck', by: 4 });
	});

	it('closes the dice up when there are many, so thirteen take about six seconds', () => {
		const f = rollFall(dice([2, 5, 2, 4, 6, 2, 1, 4, 3], [5, 1, 6, 6]), 6);
		const againstAt = f.stops.slice(0, 4).map((s) => s.at);
		expect(againstAt).toEqual([700, 887, 1074, 1261]);
		expect(Math.min(...gaps(f))).toBeGreaterThanOrEqual(QUICK_GAP_MS);
		expect(gaps(rollFall(dice([1, 1, 1, 1, 1, 1, 1, 1, 1]), 2))[0]).toBe(366);
		expect(gaps(rollFall(dice(new Array(12).fill(1)), 2))[0]).toBe(330);
		expect(f.buttonAt).toBeLessThan(7000);
	});
});

describe('repeatStepPx', () => {
	it('is 5px up to two repeats, then shares the 12px under the heading', () => {
		expect([0, 1, 2, 3, 4, 6].map(repeatStepPx)).toEqual([5, 5, 5, 4, 3, 2]);
	});
});

describe('the answer', () => {
	it('is the server’s, whatever the dice would count to here', () => {
		const rolled = dice([1, 2, 3]);
		const f = rollFall(rolled, 3, { result: 2, outcome: 'mar' });
		expect(f).toMatchObject({ make: false, faces: 2 });
		// Nothing lights early for an answer that isn't a make.
		expect(f.litAt).toBe(f.verdictAt);
		expect(rollFall(dice([1, 1]), 2, { result: 2, outcome: 'make' })).toMatchObject({ make: true, faces: 2 });
	});
});
