// rollDice.ts — what a roll's dice are, in words and in groups. Shared by the roll's step on Play
// (DiceRollPanel) and the roll's sheet (components/roll), so the two can't describe one die two ways.
// Pure, so every case is unit tested.

import type { Asset, DiceRoll, DiceRollDie, Player } from '#lib/api/index.js';
import { playerName } from '#lib/components/plans/shared.js';

/** The difficulty the dice are read against: the vote's, when it moved it. */
export function rollDifficulty(roll: DiceRoll): number {
	return roll.adjusted_difficulty ?? roll.difficulty;
}

/** The dice for the roll and against it, each in the order they were added. */
export function splitDice(dice: DiceRollDie[]): { forDice: DiceRollDie[]; against: DiceRollDie[] } {
	const ordered = [...dice].sort((a, b) => a.id - b.id);
	return {
		forDice: ordered.filter((d) => !d.is_interference),
		against: ordered.filter((d) => d.is_interference),
	};
}

/**
 * The dice that repeat a face already counted. The score counts DIFFERENT uncancelled faces among the
 * dice for the roll, so the first die to show a face is kept and a later match adds nothing. A
 * cancelled die is skipped: interference removed it, and it reserves no face.
 */
export function repeatDieIds(dice: DiceRollDie[]): Set<number> {
	const repeats = new Set<number>();
	const seen = new Set<number>();
	for (const d of splitDice(dice).forDice) {
		if (d.is_cancelled || d.face == null) continue;
		if (seen.has(d.face)) repeats.add(d.id);
		else seen.add(d.face);
	}
	return repeats;
}

/**
 * A die's accessible name and tooltip: whose it is and, once it has `settled`, why it doesn't count.
 * Before that it says nothing of what the dice did: the data is in the browser while they are still in
 * the air, and a screen reader must not hear the result before it is seen (DECISIONS "The roll's
 * sheet"). Plain text, since assistive tech reads words, not colour.
 */
export function dieLabel(
	d: DiceRollDie,
	{
		players,
		assets,
		repeats,
		settled,
	}: { players: Player[]; assets: Asset[]; repeats: ReadonlySet<number>; settled: boolean },
): string {
	const who = playerName(players, d.player_id);
	const cancelled = settled && d.is_cancelled;
	if (d.is_interference) return `${who}'s die, interfering${cancelled ? ', cancelled' : ''}`;
	const src = d.leveraged_asset_id
		? (assets.find((a) => a.id === d.leveraged_asset_id)?.name ?? 'asset')
		: 'base or banked die';
	if (cancelled) return `${who}'s die (${src}), cancelled by interference`;
	if (settled && repeats.has(d.id)) return `${who}'s die (${src}), repeats a face already counted`;
	return `${who}'s die (${src})`;
}

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

/** A count as a person would say it, up to `upTo`; digits past it. */
export function countWord(n: number, upTo = 10): string {
	return n <= upTo ? (NUMBER_WORDS[n] ?? String(n)) : String(n);
}

const capitalised = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The line under MAKE or MAR: "Four different faces", "Three different faces, one short" (board
 *  D7-02, D7-03). */
export function verdictWords(faces: number, difficulty: number, outcome: 'make' | 'mar'): string {
	const found = `${countWord(faces)} different face${faces === 1 ? '' : 's'}`;
	const short = difficulty - faces;
	if (outcome === 'make' || short <= 0) return capitalised(found);
	return capitalised(`${found}, ${countWord(short)} short`);
}

const FACE_PLURALS: Record<number, string> = { 1: 'ones', 2: 'twos', 3: 'threes', 4: 'fours', 5: 'fives', 6: 'sixes' };

/**
 * The first line of the card for dice that share one place (boards D8-11, D8-12): "Two sixes, both
 * cancelled" for a struck pair, "Four threes, counted once" for a die with repeats behind it. `count`
 * is every die in the place.
 */
export function sharedPlaceWords(face: number, count: number, kind: 'struck' | 'repeats'): string {
	const dice = capitalised(`${countWord(count)} ${FACE_PLURALS[face] ?? 'dice'}`);
	return kind === 'struck' ? `${dice}, both cancelled` : `${dice}, counted once`;
}
