// rollSteps.ts — the order and the timing of a roll's fall (DECISIONS "The roll's sheet", "How the
// dice fall"): which die stops when, where it lands, when the outcome is certain, and when the word
// and the button come. The sheet only plays these steps; a tap jumps to the end of them. Pure, so
// every case is unit tested.
//
// The timings are the ones the owner watched on the Dice board ("Timings as drawn").
//
// All times are in milliseconds from the tap (or from the sheet opening), when every die starts to
// shake.

import type { DiceRollDie } from '#lib/api/index.js';
import { splitDice } from '#lib/rollDice.js';

/** The faces on a die, as the server rolls them (`diceSides`, handler/rolls_dice.go). */
export const DIE_SIDES = 6;

/** The first die against the roll stops. With none against, the first die for it. */
export const FIRST_STOP_MS = 700;
/** Between dice against the roll, and the span they share when there are more than three. */
export const AGAINST_GAP_MS = 250;
export const AGAINST_SPAN_MS = 750;
/** The pause between the last die against and the first die for. */
export const PAUSE_MS = 350;
/** Between dice for the roll: this far apart up to five, then sharing the span, never under the floor. */
export const FOR_GAP_MS = 620;
export const FOR_SPAN_MS = 3300;
export const FOR_GAP_MIN_MS = 330;
/** Added after a die that was struck, so the strike is seen before the next stops. */
export const STRUCK_EXTRA_MS = 140;
/** The last die shakes alone this much longer when it decides the roll. */
export const DECIDING_WAIT_MS = 500;
/** After the die that makes a make certain: the beat in which its spaces light. */
export const CERTAIN_BEAT_MS = 620;
/** Between the dice that stop once the outcome is certain. */
export const QUICK_GAP_MS = 150;

/** How long after a die stops it starts to move, and how long it takes: up to a space or a stack
 *  (fast, then settling), or down to the die that took it (gathering speed). */
export const UP_DELAY_MS = 170;
export const UP_MS = 240;
export const DOWN_DELAY_MS = 130;
export const DOWN_MS = 200;
/** A struck pair shrinking into one place. */
export const SHRINK_MS = 180;
/** A make's spaces light this long after the die that made it certain stops. */
export const LIGHT_AFTER_MS = 420;
/** The word comes this long after the last die for the roll stops: once it has landed. */
export const WORD_AFTER_UP_MS = 430;
export const WORD_AFTER_STRUCK_MS = DOWN_DELAY_MS + DOWN_MS + SHRINK_MS;
/** The button comes this long after the word. */
export const BUTTON_AFTER_MS = 500;

/** Where a die ends up. */
export type Landing =
	/** A die against the roll stops where it is. */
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
	/** When it stops shaking and shows its face. */
	at: number;
	lands: Landing;
}

export interface RollFall {
	/** Every die, in the order they stop: those against the roll, then those for it. */
	stops: Stop[];
	/** The different faces that count, and whether the roll made: the server's answer. */
	faces: number;
	make: boolean;
	/** The index in `stops` of the die that makes the outcome certain. */
	certainAt: number;
	/** When the spaces take the answer's colour: a make's as soon as it is certain, a mar's empty
	 *  ones once every die has landed (which spaces stay empty isn't known before). */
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

/**
 * The fall of `dice` against `difficulty`, ending at `answer`: the roll's own `result` and `outcome`.
 * The order and the moment of certainty are worked out here. The answer is the server's, and is
 * counted from the dice only where it gave none.
 *
 * The outcome is certain once the faces up reach the difficulty, or once even a new face from every
 * die still to stop couldn't reach it (a die has only six). From then on nothing is in doubt, so the
 * rest land quickly; they still count, since the result sets how many options a player gets.
 */
export function rollFall(
	dice: DiceRollDie[],
	difficulty: number,
	answer: { result?: number | null; outcome?: string | null } = {},
): RollFall {
	const { forDice, against } = splitDice(dice);
	const stops: Stop[] = [];
	let t = FIRST_STOP_MS;

	const againstGap = against.length ? Math.min(AGAINST_GAP_MS, Math.floor(AGAINST_SPAN_MS / against.length)) : 0;
	for (const die of against) {
		stops.push({ die, at: t, lands: { kind: 'against' } });
		t += againstGap;
	}
	if (against.length) t += PAUSE_MS;

	const gap = Math.max(FOR_GAP_MIN_MS, Math.min(FOR_GAP_MS, Math.floor(FOR_SPAN_MS / Math.max(1, forDice.length))));
	const taken = takers(forDice, against);
	const faces: number[] = []; // the faces up, in the order of their spaces
	const repeats = new Map<number, number>(); // face → how many sit behind it
	let certainAt = -1;
	let litWhenCertain = 0;

	forDice.forEach((die, i) => {
		let lands: Landing;
		const space = die.face == null ? -1 : faces.indexOf(die.face);
		if (die.is_cancelled) {
			lands = { kind: 'struck', by: taken.get(die.id) ?? null };
		} else if (space >= 0 && die.face != null) {
			const depth = (repeats.get(die.face) ?? 0) + 1;
			repeats.set(die.face, depth);
			lands = { kind: 'repeat', space, depth };
		} else {
			lands = { kind: 'space', space: faces.length };
			faces.push(die.face ?? 0);
		}

		const wasCertain = certainAt >= 0;
		const remaining = forDice.length - i - 1;
		const certainNow =
			!wasCertain && (faces.length >= difficulty || Math.min(DIE_SIDES, faces.length + remaining) < difficulty);
		if (certainNow) {
			certainAt = stops.length;
			if (remaining === 0) t += DECIDING_WAIT_MS;
			litWhenCertain = t + LIGHT_AFTER_MS;
		}
		stops.push({ die, at: t, lands });
		// The beat is for a make's spaces to light; a mar has nothing to show until its dice are all down.
		if (certainNow) t += faces.length >= difficulty ? CERTAIN_BEAT_MS : QUICK_GAP_MS;
		else if (wasCertain) t += QUICK_GAP_MS;
		else t += gap + (lands.kind === 'struck' ? STRUCK_EXTRA_MS : 0);
	});

	const counted = faces.length >= difficulty;
	const make = answer.outcome == null ? counted : answer.outcome === 'make';
	const last = stops[stops.length - 1];
	const landed = last ? last.at + (last.lands.kind === 'struck' ? WORD_AFTER_STRUCK_MS : WORD_AFTER_UP_MS) : 0;
	const litAt = make && counted ? litWhenCertain : landed;
	const verdictAt = Math.max(landed, litAt);

	const found = answer.result ?? faces.length;
	return { stops, faces: found, make, certainAt, litAt, verdictAt, buttonAt: verdictAt + BUTTON_AFTER_MS };
}

/** How far each repeat sits out from the one in front of it, in px: 5, or less in a tall stack, since a
 *  stack has the 12px under the heading to share (board D8-01). */
export function repeatStepPx(deepest: number): number {
	return Math.min(5, Math.floor(12 / Math.max(1, deepest)));
}
