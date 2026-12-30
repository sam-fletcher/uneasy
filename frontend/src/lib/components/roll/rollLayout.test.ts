import { describe, expect, it } from 'vitest';
import type { DiceRollDie } from '#lib/api/index.js';
import { rollFall } from '#lib/roll/rollSteps.js';
import { STAGE_PX, centred, fitX, dieSpots, fallTimes, sharedPlaces, spaceSpots } from './rollLayout.js';

let nextID = 0;
function die(face: number, over: Partial<DiceRollDie> = {}): DiceRollDie {
	return {
		id: ++nextID,
		face,
		is_interference: false,
		is_cancelled: false,
		cancelled_by_die_id: null,
		leveraged_asset_id: null,
		...over,
	} as DiceRollDie;
}
const forDie = (face: number, over: Partial<DiceRollDie> = {}) => die(face, over);
const against = (face: number) => die(face, { is_interference: true });

const spot = (spots: ReturnType<typeof dieSpots>, d: DiceRollDie) => spots.find((s) => s.die.id === d.id)!;

describe('a stage narrower than it is drawn', () => {
	const six = Array.from({ length: 6 }, (_, i) => centred(6, i).x);

	it('moves nothing at the width it is drawn for, or wider', () => {
		expect(six.map((x) => fitX(x, STAGE_PX))).toEqual(six);
		expect(six.map((x) => fitX(x, 400))).toEqual(six);
	});

	it('at 320px’s 288, closes up the gaps: six tiles fill it, none over another', () => {
		expect(six.map((x) => fitX(x, 288))).toEqual([0, 48, 96, 144, 192, 240]);
	});
});

describe('the rows', () => {
	it('centres each row of up to six', () => {
		expect(centred(1, 0)).toEqual({ x: (STAGE_PX - 48) / 2, row: 0 });
		expect(centred(6, 0).x).toBe(0);
		expect(centred(7, 6)).toEqual({ x: (STAGE_PX - 48) / 2, row: 1 });
	});
});

describe('a Shake-Up roll, which asks for no number of faces', () => {
	const dice = [forDie(3), forDie(4), forDie(3)];
	const fall = rollFall(dice, 0, { result: 2 });

	it('has no spaces, and centres the faces that go up once they are there', () => {
		expect(spaceSpots(fall, 0, Infinity)).toEqual([]);
		const up = dieSpots(fall, 0, Infinity).filter((s) => s.look === 'face');
		expect(up.map((s) => s.zone)).toEqual(['spaces', 'spaces']);
		expect(up[0].x + up[1].x + 48).toBe(STAGE_PX);
	});
});

describe('the spaces', () => {
	const dice = [forDie(3), forDie(4), forDie(6), forDie(1)];

	it('are centred for the difficulty alone, however many dice there are', () => {
		const few = spaceSpots(rollFall(dice.slice(0, 1), 2), 2, 0).map((s) => s.x);
		const many = spaceSpots(rollFall(dice, 2), 2, 0).map((s) => s.x);
		expect(many).toEqual(few);
		expect(many[0] + many[1] + 48).toBe(STAGE_PX);
	});

	it('slide only as each face past the difficulty moves up', () => {
		const fall = rollFall(dice, 2);
		const at = (t: number) => spaceSpots(fall, 2, t)[0].x;
		const times = fallTimes(fall);
		const start = at(0);
		// The second face fills the last space: nothing has moved along yet.
		expect(at(fall.stops[1].moveAt)).toBe(start);
		expect(at(fall.stops[2].moveAt - 1)).toBe(start);
		expect(at(fall.stops[2].moveAt)).toBe(start - 28);
		expect(at(Infinity)).toBe(start - 56);
		expect(times).toEqual([...times].sort((a, b) => a - b));
		expect(times.at(-1)).toBe(fall.buttonAt);
	});

	it('light for a make, and turn only the empty ones for a mar, never early', () => {
		const make = rollFall(dice, 2);
		expect(spaceSpots(make, 2, make.litAt - 1).map((s) => s.look)).toEqual(['open', 'open']);
		expect(spaceSpots(make, 2, make.litAt).map((s) => s.look)).toEqual(['lit', 'lit']);
		const mar = rollFall([forDie(5), forDie(5)], 2);
		expect(spaceSpots(mar, 2, mar.litAt - 1).map((s) => s.look)).toEqual(['open', 'open']);
		expect(spaceSpots(mar, 2, Infinity).map((s) => s.look)).toEqual(['open', 'short']);
	});
});

describe('the dice', () => {
	it('shake where they were added, and go up or down only when they stop', () => {
		const taker = against(6);
		const [a, b] = [forDie(3), forDie(6, { is_cancelled: true, cancelled_by_die_id: taker.id })];
		const fall = rollFall([taker, a, b], 4);
		const before = dieSpots(fall, 4, 0);
		expect(before.map((s) => s.look)).toEqual(['blank', 'blank', 'blank']);
		expect([spot(before, a).zone, spot(before, b).zone]).toEqual(['for', 'for']);

		const end = dieSpots(fall, 4, Infinity);
		expect(spot(end, a)).toMatchObject({ zone: 'spaces', look: 'face' });
		expect(spot(end, b)).toMatchObject({ zone: 'against', look: 'struck', paired: -1 });
		expect(spot(end, taker)).toMatchObject({ zone: 'against', look: 'struck', paired: 1 });
		expect(spot(end, b).x).toBe(spot(end, taker).x);
	});

	it('keep to their rows until every number shows, and keep their places in them', () => {
		const taker = against(6);
		const rolled = [forDie(3), forDie(6, { is_cancelled: true, cancelled_by_die_id: taker.id }), forDie(3), taker];
		const fall = rollFall(rolled, 2);
		const places = (t: number) => dieSpots(fall, 2, t).map((s) => [s.die.id, s.zone, s.x, s.y]);
		const sortsAt = Math.min(...fall.stops.map((s) => s.moveAt));
		expect(sortsAt).toBeGreaterThan(Math.max(...fall.stops.map((s) => s.at)));
		for (const t of fallTimes(fall).filter((t) => t < sortsAt)) expect(places(t)).toEqual(places(0));
		expect(places(Infinity)).not.toEqual(places(0));
	});

	it('stacks repeats behind their face, each a little further out, glyphs side by side', () => {
		const dice = [
			forDie(3, { leveraged_asset_id: 1 }),
			forDie(3, { leveraged_asset_id: 2 }),
			forDie(3),
			forDie(3, { leveraged_asset_id: 3 }),
		];
		const fall = rollFall(dice, 3);
		const end = dieSpots(fall, 3, Infinity);
		const [front, second, third, fourth] = dice.map((d) => spot(end, d));
		expect([second.look, third.look, fourth.look]).toEqual(['repeat', 'repeat', 'repeat']);
		expect([second.x - front.x, third.x - front.x, fourth.x - front.x]).toEqual([4, 8, 12]);
		expect([second.y, third.y, fourth.y]).toEqual([-4, -8, -12]);
		expect([front.z, second.z, third.z]).toEqual([3, 2, 1]);
		// Three of the four have a glyph; measured from the front die's place.
		expect([front.glyphX, second.glyphX + 4, fourth.glyphX + 12]).toEqual([-18, 0, 18]);
	});

	it('makes one place of each struck pair and each stack', () => {
		const taker = against(6);
		const dice = [
			taker,
			forDie(6, { is_cancelled: true, cancelled_by_die_id: taker.id }),
			forDie(2),
			forDie(2),
			forDie(5),
		];
		const places = sharedPlaces(rollFall(dice, 4), 4);
		expect(places.map((p) => [p.kind, p.face, p.dice.map((d) => d.id)])).toEqual([
			['struck', 6, [taker.id, dice[1].id]],
			['repeats', 2, [dice[2].id, dice[3].id]],
		]);
	});
});
