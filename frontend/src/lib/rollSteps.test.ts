import { describe, expect, it } from 'vitest';
import type { DiceRollDie } from '#lib/api/index.js';
import {
	BEAT_MS,
	BUTTON_AFTER_MS,
	DOWN_MS,
	FIRST_STOP_MS,
	REVEAL_GAP_MS,
	SHRINK_MS,
	SORT_GAP_MS,
	UP_MS,
	WORD_AFTER_MS,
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
const landings = (f: RollFall) => forStops(f).map((s) => s.lands);
const ids = (stops: RollFall['stops']) => stops.map((s) => s.die.id);
/** The dice that move, in the order they do. */
const moves = (f: RollFall) => f.stops.filter((s) => s.moveAt < Infinity).sort((a, b) => a.moveAt - b.moveAt);
const lastNumberAt = (f: RollFall) => Math.max(...f.stops.map((s) => s.at));
const settledAt = (f: RollFall) =>
	Math.max(...moves(f).map((s) => s.moveAt + (s.lands.kind === 'struck' ? DOWN_MS + SHRINK_MS : UP_MS)));

/** Makes and mars of every shape: each difficulty, few dice and many, none against to four. */
const MANY: [number[], number[], number][] = (() => {
	let seed = 7;
	const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
	const face = () => 1 + rnd(6);
	return Array.from({ length: 500 }, () => [
		Array.from({ length: 1 + rnd(10) }, face),
		Array.from({ length: rnd(5) }, face),
		1 + rnd(6),
	]);
})();

describe('the numbers', () => {
	it('show one at a time where the dice lie: those for the roll in the order added, then those against', () => {
		const f = rollFall(dice([3, 4, 6, 1, 6], [2, 6]), 4);
		expect(ids(f.stops)).toEqual([1, 2, 3, 4, 5, 6, 7]);
		expect(f.stops.map((s) => s.at)).toEqual(Array.from({ length: 7 }, (_, i) => FIRST_STOP_MS + i * REVEAL_GAP_MS));
	});

	it('come at an even pace whatever they show, make or mar', () => {
		for (const [forFaces, againstFaces, difficulty] of MANY) {
			const at = rollFall(dice(forFaces, againstFaces), difficulty).stops.map((s) => s.at);
			const gaps = new Set(at.slice(1).map((t, i) => t - at[i]));
			expect(gaps.size, `${forFaces} against ${againstFaces}`).toBeLessThanOrEqual(1);
		}
	});

	it('all show before any die moves, with a beat between', () => {
		for (const [forFaces, againstFaces, difficulty] of MANY) {
			const f = rollFall(dice(forFaces, againstFaces), difficulty);
			const first = moves(f)[0];
			expect(first.moveAt, `${forFaces} against ${againstFaces}`).toBe(lastNumberAt(f) + BEAT_MS);
		}
	});
});

describe('the sorting', () => {
	it('takes the cancelled dice down first, left to right, then the rest up, left to right', () => {
		const f = rollFall(dice([2, 3, 4, 6, 1], [6, 2]), 4);
		expect(ids(moves(f))).toEqual([1, 4, 2, 3, 5]);
		const at = moves(f).map((s) => s.moveAt);
		expect(at.slice(1).map((t, i) => t - at[i])).toEqual([SORT_GAP_MS, SORT_GAP_MS, SORT_GAP_MS, SORT_GAP_MS]);
	});

	it('never moves a die against', () => {
		for (const s of rollFall(dice([1, 2], [2, 5]), 2).stops.filter((s) => s.die.is_interference)) {
			expect(s.moveAt).toBe(Infinity);
		}
	});

	it('gives each new face the next space, and stacks repeats behind theirs', () => {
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
	});

	it('pairs a die cancelled before the server recorded which die took it with one of its face', () => {
		const rolled = dice([4, 4, 2], [4]).map((d) => ({ ...d, cancelled_by_die_id: null }));
		expect(landings(rollFall(rolled, 2))[0]).toEqual({ kind: 'struck', by: 4 });
	});
});

describe('the end', () => {
	it('a make: the spaces light as the face that reaches the difficulty lands', () => {
		const f = rollFall(dice([1, 2, 3, 4, 5]), 2);
		expect(f.litAt).toBe(moves(f)[1].moveAt + UP_MS);
		expect(f.litAt).toBeLessThan(f.verdictAt);
	});

	it('a mar: the empty spaces redden once every die has settled, and the word and button follow', () => {
		for (const f of [rollFall(dice([3, 4, 3]), 4), rollFall(dice([2, 6], [6]), 2)]) {
			expect(f.make).toBe(false);
			expect(f.litAt).toBe(settledAt(f));
			expect(f.verdictAt).toBe(f.litAt + WORD_AFTER_MS);
			expect(f.buttonAt).toBe(f.verdictAt + BUTTON_AFTER_MS);
		}
	});

	// The longest: every die for the roll moves in the sorting, and none is struck. Fewer that move end
	// sooner. Measured: 8.14 s for seven dice and 9.14 s for thirteen, so the limits are 8.2 s and 9.2 s.
	it('takes about eight seconds at most for seven dice, and about nine for thirteen', () => {
		for (const [n, against, most] of [
			[7, 0, 8200],
			[9, 4, 9200],
			[13, 0, 9200],
		] as const) {
			const f = rollFall(dice(new Array(n).fill(3), new Array(against).fill(5)), 6);
			expect(f.buttonAt).toBeLessThan(most);
		}
	});

	// The shortest: one die for the roll moves, the rest stay against. Measured: 5.38 s for seven dice
	// and 5.90 s for thirteen, so the limits are 5.0 s and 5.5 s.
	it('takes about five seconds at least for seven dice, and about five and a half for thirteen', () => {
		for (const [against, least] of [
			[6, 5000],
			[12, 5500],
		] as const) {
			const f = rollFall(dice([3], new Array(against).fill(5)), 1);
			expect(f.buttonAt).toBeGreaterThan(least);
		}
	});

	it('takes the changed difficulty it is given', () => {
		const rolled = dice([1, 2, 3, 4]);
		expect(rollFall(rolled, 4).make).toBe(true);
		expect(rollFall(rolled, 5).make).toBe(false);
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
		expect(f.litAt).toBeGreaterThanOrEqual(settledAt(f));
		expect(rollFall(dice([1, 1]), 2, { result: 2, outcome: 'make' })).toMatchObject({ make: true, faces: 2 });
	});
});
