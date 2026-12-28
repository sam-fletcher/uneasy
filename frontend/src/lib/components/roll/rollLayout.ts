// rollLayout.ts — where every die, glyph and space of the roll's sheet is at a moment of the fall
// (DECISIONS "The roll's sheet", "How the dice fall"). The times are rollSteps'; this says what each
// one looks like. Pure: `t` is milliseconds since the dice began to shake, Infinity once they are down.
//
// Nothing here is placed from the result before the result shows: the spaces are centred for the
// difficulty alone, and dice keep the order they were added in.

import type { DiceRollDie } from '#lib/api/index.js';
import { DOWN_DELAY_MS, DOWN_MS, UP_DELAY_MS, UP_MS, repeatStepPx, type RollFall, type Stop } from '#lib/rollSteps.js';

/** A die, the gap beside it, and a row of dice with its glyphs. */
export const TILE_PX = 48;
export const STEP_PX = 56;
export const ROW_PX = 68;
export const PER_ROW = 6;
/** Six dice and the gaps between them. */
export const STAGE_PX = PER_ROW * STEP_PX - (STEP_PX - TILE_PX);
/** How far apart glyphs that share a place sit. */
const GLYPH_STEP_PX = 18;
/** How far each die of a struck pair sits from the place's centre. */
const PAIR_OFFSET_PX = 10;

/**
 * Where a tile the layout puts at `x` goes on a stage `width` px wide. The layout is drawn STAGE_PX
 * wide; a narrower stage (a 320px screen) closes up the gaps and leaves the tiles their size.
 */
export function fitX(x: number, width: number): number {
	const step = Math.min(STEP_PX, (width - TILE_PX) / (PER_ROW - 1));
	const fromMiddle = x + TILE_PX / 2 - STAGE_PX / 2;
	return (Math.min(width, STAGE_PX) - TILE_PX) / 2 + (fromMiddle * step) / STEP_PX;
}

export type Zone = 'spaces' | 'for' | 'against';

export interface DieSpot {
	die: DiceRollDie;
	zone: Zone;
	x: number;
	/** Within the zone. */
	y: number;
	z: number;
	/** 'blank' while it shakes; 'face' once it shows; 'struck' cancelled; 'repeat' counted already. */
	look: 'blank' | 'face' | 'struck' | 'repeat';
	/** Of a struck pair sharing a place: -1 the die for the roll, up and left; 1 the one against. */
	paired: -1 | 0 | 1;
	/** Where its asset's glyph sits, from the middle of the tile. */
	glyphX: number;
	glyphY: number;
}

/** Tile `i` of `n`, in rows of up to six, each row centred. */
export function centred(n: number, i: number): { x: number; row: number } {
	const row = Math.floor(i / PER_ROW);
	const inRow = Math.min(PER_ROW, n - row * PER_ROW);
	return { x: (STAGE_PX - (inRow * STEP_PX - (STEP_PX - TILE_PX))) / 2 + (i % PER_ROW) * STEP_PX, row };
}

export const rowsOf = (n: number): number => Math.max(1, Math.ceil(n / PER_ROW));

const movedAt = (s: Stop) => s.at + UP_DELAY_MS;
/** When a die and the one that took it are both struck, in one place. */
const struckAt = (s: Stop) => s.at + DOWN_DELAY_MS + DOWN_MS;

/** The stops that end in space `space`: the face that counts, then its repeats in order. */
function stack(fall: RollFall, space: number): Stop[] {
	return fall.stops.filter((s) => (s.lands.kind === 'space' || s.lands.kind === 'repeat') && s.lands.space === space);
}

/** Where the `k`th die of a stack puts its glyph: those that have one, side by side. */
function glyphSpread(dies: Stop[], k: number): number {
	const with_ = dies.flatMap((s, i) => (s.die.leveraged_asset_id == null ? [] : [i]));
	const at = with_.indexOf(k);
	return at < 0 ? 0 : (at - (with_.length - 1) / 2) * GLYPH_STEP_PX;
}

/** How many spaces past the difficulty have a face moving into them by `t`: each slides the row half a
 *  step left, so it stays centred. Only once the spaces are full, so the make is certain. */
export function slide(fall: RollFall, difficulty: number, t: number): number {
	const past = fall.stops.filter((s) => s.lands.kind === 'space' && s.lands.space >= difficulty && t >= movedAt(s));
	return (past.length * STEP_PX) / 2;
}

/** The left edge of space `i`, which may be past the difficulty, `slid` px along. */
export function spaceX(difficulty: number, i: number, slid: number): number {
	return centred(difficulty, 0).x + i * STEP_PX - slid;
}

export function dieSpots(fall: RollFall, difficulty: number, t: number): DieSpot[] {
	const forStops = fall.stops.filter((s) => s.lands.kind !== 'against');
	const againstStops = fall.stops.filter((s) => s.lands.kind === 'against');
	const origin = (stops: Stop[], s: Stop) => {
		const { x, row } = centred(stops.length, stops.indexOf(s));
		return { x, y: row * ROW_PX };
	};
	const takerOf = (id: number) => forStops.find((s) => s.lands.kind === 'struck' && s.lands.by === id);
	const deepest = Math.max(1, ...fall.stops.map((s) => (s.lands.kind === 'repeat' ? s.lands.depth : 0)));
	const offset = repeatStepPx(deepest);
	const slid = slide(fall, difficulty, t);

	return fall.stops.map((s): DieSpot => {
		const shown = t >= s.at;
		const spot: DieSpot = {
			die: s.die,
			zone: s.lands.kind === 'against' ? 'against' : 'for',
			...origin(s.lands.kind === 'against' ? againstStops : forStops, s),
			z: s.lands.kind === 'against' ? 4 : 3,
			look: shown ? 'face' : 'blank',
			paired: 0,
			glyphX: 0,
			glyphY: 0,
		};
		if (s.lands.kind === 'against') {
			const took = takerOf(s.die.id);
			if (took && t >= struckAt(took)) {
				spot.look = 'struck';
				spot.paired = 1;
				spot.glyphX = PAIR_OFFSET_PX;
			}
		} else if (s.lands.kind === 'struck') {
			const by = s.lands.by;
			const taker = againstStops.find((a) => a.die.id === by);
			if (taker && t >= s.at + DOWN_DELAY_MS) Object.assign(spot, origin(againstStops, taker), { zone: 'against' });
			if (t >= struckAt(s)) {
				spot.look = 'struck';
				if (taker) {
					spot.paired = -1;
					spot.glyphX = -PAIR_OFFSET_PX;
				}
			}
		} else {
			const dies = stack(fall, s.lands.space);
			const depth = s.lands.kind === 'repeat' ? s.lands.depth : 0;
			// Once a repeat has arrived behind it, the face in front moves its glyph over too.
			const shared = dies.length > 1 && t >= movedAt(dies[1]) + UP_MS;
			if (t >= movedAt(s)) {
				spot.zone = 'spaces';
				spot.x = spaceX(difficulty, s.lands.space, slid) + offset * depth;
				spot.y = -offset * depth;
			}
			if (depth > 0) {
				spot.z = Math.max(0, 3 - depth);
				if (t >= movedAt(s) + UP_MS) {
					spot.look = 'repeat';
					spot.glyphX = glyphSpread(dies, depth) - offset * depth;
					spot.glyphY = offset * depth;
				}
			} else if (shared) {
				spot.glyphX = glyphSpread(dies, 0);
			}
		}
		return spot;
	});
}

export interface SpaceSpot {
	x: number;
	/** 'open' until the answer; a make's turn 'lit', a mar's empty ones 'short'. */
	look: 'open' | 'lit' | 'short';
}

/** The difficulty's spaces, one for each face the roll needs. */
export function spaceSpots(fall: RollFall, difficulty: number, t: number): SpaceSpot[] {
	const slid = slide(fall, difficulty, t);
	return Array.from({ length: difficulty }, (_, i) => ({
		x: spaceX(difficulty, i, slid),
		look: t < fall.litAt ? 'open' : fall.make ? 'lit' : i >= fall.faces ? 'short' : 'open',
	}));
}

/** A place that holds more than one die: one tap target, and a card of names. */
export interface SharedPlace {
	kind: 'struck' | 'repeats';
	face: number;
	zone: Zone;
	x: number;
	y: number;
	dice: DiceRollDie[];
}

/** The shared places once the dice are down. */
export function sharedPlaces(fall: RollFall, difficulty: number): SharedPlace[] {
	const spots = dieSpots(fall, difficulty, Infinity);
	const spotOf = (die: DiceRollDie) => spots.find((s) => s.die.id === die.id)!;
	const pairs = fall.stops.flatMap((s): SharedPlace[] => {
		if (s.lands.kind !== 'struck' || s.lands.by == null) return [];
		const by = s.lands.by;
		const taker = fall.stops.find((a) => a.die.id === by);
		if (!taker) return [];
		const { zone, x, y } = spotOf(taker.die);
		return [{ kind: 'struck', face: s.die.face ?? 0, zone, x, y, dice: [taker.die, s.die] }];
	});
	const stacks = fall.stops.flatMap((s): SharedPlace[] => {
		if (s.lands.kind !== 'space') return [];
		const dies = stack(fall, s.lands.space);
		if (dies.length < 2) return [];
		const { zone, x, y } = spotOf(s.die);
		return [{ kind: 'repeats', face: s.die.face ?? 0, zone, x, y, dice: dies.map((d) => d.die) }];
	});
	return [...pairs, ...stacks];
}

/** Every moment something on the stage changes, in order, the last being when the button shows. */
export function fallTimes(fall: RollFall): number[] {
	const times = [fall.litAt, fall.verdictAt, fall.buttonAt];
	for (const s of fall.stops) {
		times.push(s.at);
		if (s.lands.kind === 'struck') times.push(s.at + DOWN_DELAY_MS, struckAt(s));
		else if (s.lands.kind !== 'against') times.push(movedAt(s), movedAt(s) + UP_MS);
	}
	return [...new Set(times)].sort((a, b) => a - b);
}
