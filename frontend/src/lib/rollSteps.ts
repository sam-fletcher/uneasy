// rollSteps.ts — the order and the timing of a roll's fall (DECISIONS "The roll's sheet", "How the
// dice fall"). Three parts: every die shows its number where it lies, a beat passes, then the dice are
// sorted. So the sorting is seen to follow from the numbers, and a player can count them first. The
// sheet only plays these steps; "Skip" jumps to the end of them. Pure, so every case is unit tested.
//
// All times are in milliseconds from the start (the tap, or the sheet opening), when every die begins
// to shake.

import type { DiceRollDie } from '#lib/api/index.js';
import { splitDice } from '#lib/rollDice.js';

/** The first die stops shaking and shows its number. */
export const FIRST_STOP_MS = 700;
/** Between numbers: this far apart, then sharing the span when there are many. */
export const REVEAL_GAP_MS = 380;
export const REVEAL_SPAN_MS = 2800;
/** Every number showing, nothing moving, before the sorting. */
export const BEAT_MS = 1200;
/** Between the dice that move in the sorting: this far apart, then sharing the span. */
export const SORT_GAP_MS = 460;
export const SORT_SPAN_MS = 3250;

/** How long a die takes to move: up to a space or a stack (fast, then settling), or down to the die
 *  that took it (gathering speed). */
export const UP_MS = 400;
export const DOWN_MS = 333;
/** A struck pair shrinking into one place. */
export const SHRINK_MS = 300;
/** The word comes this long after the last die has settled. */
export const WORD_AFTER_MS = 300;
/** The button comes this long after the word. */
export const BUTTON_AFTER_MS = 500;

/** Where a die ends up. */
export type Landing =
	/** A die against the roll stays where it is. */
	| { kind: 'against' }
	/** A new face goes up into the next space. `space` counts from 0, and may pass the difficulty. */
	| { kind: 'space'; space: number }
	/** A face already up goes up and stacks behind its twin. `depth` counts from 1. */
	| { kind: 'repeat'; space: number; depth: number }
	/** A die an opposing die matched goes down to it. `by` is null only if no die against can be
	 *  matched to it (a roll from before the server kept which die took which). */
	| { kind: 'struck'; by: number | null };

export interface Stop {
	die: DiceRollDie;
	/** When it stops shaking and shows its number. */
	at: number;
	/** When it moves in the sorting; Infinity for a die against, which stays. */
	moveAt: number;
	lands: Landing;
}

export interface RollFall {
	/** Every die, in the order they show their numbers, which is the order they are drawn in: those
	 *  for the roll, then those against. */
	stops: Stop[];
	/** The different faces that count, and whether the roll made: the server's answer. */
	faces: number;
	make: boolean;
	/** When the spaces take the answer's colour: a make's as the face that reaches the difficulty
	 *  lands, a mar's empty ones once every die has settled. */
	litAt: number;
	verdictAt: number;
	buttonAt: number;
}

/** Which die against took each cancelled die for the roll, by the cancelled die's id. */
function takers(forDice: DiceRollDie[], against: DiceRollDie[]): Map<number, number> {
	const taken = new Map<number, number>();
	const used = new Set(forDice.flatMap((d) => (d.cancelled_by_die_id == null ? [] : [d.cancelled_by_die_id])));
	for (const d of forDice) {
		if (!d.is_cancelled) continue;
		if (d.cancelled_by_die_id != null) {
			taken.set(d.id, d.cancelled_by_die_id);
			continue;
		}
		// Rolls cancelled before the server recorded the pair: the first free die of the same face.
		const by = against.find((a) => a.face === d.face && !used.has(a.id));
		if (by) {
			used.add(by.id);
			taken.set(d.id, by.id);
		}
	}
	return taken;
}

/** The gap between `n` things in turn: `gap`, or less so that they all fit in `span`. */
const spaced = (n: number, gap: number, span: number) => Math.min(gap, Math.floor(span / Math.max(1, n - 1)));

/**
 * The fall of `dice` against `difficulty`, ending at `answer`: the roll's own `result` and `outcome`.
 * The order is worked out here. The answer is the server's, and is counted from the dice only where
 * it gave none.
 *
 * The pace of the numbers is even whatever they show, since any change of it would give the answer
 * away. In the sorting the cancelled dice go down first, left to right, and then the rest go up.
 */
export function rollFall(
	dice: DiceRollDie[],
	difficulty: number,
	answer: { result?: number | null; outcome?: string | null } = {},
): RollFall {
	const { forDice, against } = splitDice(dice);
	const taken = takers(forDice, against);
	const faces: number[] = []; // the faces up, in the order of their spaces
	const repeats = new Map<number, number>(); // face → how many sit behind it

	const landing = (die: DiceRollDie): Landing => {
		if (die.is_cancelled) return { kind: 'struck', by: taken.get(die.id) ?? null };
		const space = die.face == null ? -1 : faces.indexOf(die.face);
		if (space >= 0 && die.face != null) {
			const depth = (repeats.get(die.face) ?? 0) + 1;
			repeats.set(die.face, depth);
			return { kind: 'repeat', space, depth };
		}
		faces.push(die.face ?? 0);
		return { kind: 'space', space: faces.length - 1 };
	};

	const gap = spaced(dice.length, REVEAL_GAP_MS, REVEAL_SPAN_MS);
	const stops: Stop[] = [...forDice, ...against].map((die, i) => ({
		die,
		at: FIRST_STOP_MS + i * gap,
		moveAt: Infinity,
		lands: die.is_interference ? { kind: 'against' } : landing(die),
	}));

	const sortAt = (stops.length ? stops[stops.length - 1].at : FIRST_STOP_MS) + BEAT_MS;
	const down = stops.filter((s) => s.lands.kind === 'struck');
	const up = stops.filter((s) => s.lands.kind === 'space' || s.lands.kind === 'repeat');
	const sortGap = spaced(down.length + up.length, SORT_GAP_MS, SORT_SPAN_MS);
	[...down, ...up].forEach((s, i) => (s.moveAt = sortAt + i * sortGap));

	const settledAt = Math.max(
		sortAt,
		...down.map((s) => s.moveAt + DOWN_MS + SHRINK_MS),
		...up.map((s) => s.moveAt + UP_MS),
	);
	const counted = faces.length >= difficulty;
	const make = answer.outcome == null ? counted : answer.outcome === 'make';
	const deciding = up.find((s) => s.lands.kind === 'space' && s.lands.space === difficulty - 1);
	const litAt = make && deciding ? deciding.moveAt + UP_MS : settledAt;
	const verdictAt = settledAt + WORD_AFTER_MS;

	const found = answer.result ?? faces.length;
	return { stops, faces: found, make, litAt, verdictAt, buttonAt: verdictAt + BUTTON_AFTER_MS };
}

/** How far each repeat sits out from the one in front of it, in px: 5, or less in a tall stack, since a
 *  stack has the 12px under the heading to share (board D8-01). */
export function repeatStepPx(deepest: number): number {
	return Math.min(5, Math.floor(12 / Math.max(1, deepest)));
}
