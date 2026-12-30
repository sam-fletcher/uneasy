import { describe, expect, it } from 'vitest';
import type { Asset, DiceRoll, DiceRollDie, Player } from '#lib/api/index.js';
import {
	countWord,
	dieLabel,
	repeatDieIds,
	rollDifficulty,
	sharedPlaceWords,
	splitDice,
	verdictWords,
} from './rollDice.js';

const die = (id: number, face: number, over: Partial<DiceRollDie> = {}): DiceRollDie => ({
	id,
	roll_id: 1,
	player_id: 1,
	is_interference: false,
	leveraged_asset_id: null,
	face,
	is_cancelled: false,
	cancelled_by_die_id: null,
	...over,
});

const players = [{ id: 1, display_name: 'alice' }] as Player[];
const assets = [{ id: 7, name: 'The Salt Tower' }] as Asset[];

describe('rolls’ dice', () => {
	it('reads against the vote’s difficulty when it moved', () => {
		expect(rollDifficulty({ difficulty: 3, adjusted_difficulty: null } as DiceRoll)).toBe(3);
		expect(rollDifficulty({ difficulty: 3, adjusted_difficulty: 5 } as DiceRoll)).toBe(5);
	});

	it('splits the sides, each in the order the dice were added', () => {
		const { forDice, against } = splitDice([die(3, 1), die(2, 2, { is_interference: true }), die(1, 3)]);
		expect(forDice.map((d) => d.id)).toEqual([1, 3]);
		expect(against.map((d) => d.id)).toEqual([2]);
	});

	it('marks a later match of a face that counts, skipping cancelled and opposing dice', () => {
		const dice = [
			die(1, 6, { is_cancelled: true, cancelled_by_die_id: 5 }),
			die(2, 6),
			die(3, 6),
			die(4, 2),
			die(5, 6, { is_interference: true }),
			die(6, 2, { is_interference: true }),
		];
		expect([...repeatDieIds(dice)]).toEqual([3]);
	});

	it('names a die by its owner and source, and says why it does not count only once it has settled', () => {
		const cancelled = die(1, 6, { is_cancelled: true, leveraged_asset_id: 7 });
		const repeat = die(2, 4);
		const against = die(3, 6, { is_interference: true, is_cancelled: true });
		const ctx = { players, assets, repeats: new Set([2]) };

		expect([cancelled, repeat, against].map((d) => dieLabel(d, { ...ctx, settled: false }))).toEqual([
			"alice's die (The Salt Tower)",
			"alice's die (base or banked die)",
			"alice's die, interfering",
		]);
		expect([cancelled, repeat, against].map((d) => dieLabel(d, { ...ctx, settled: true }))).toEqual([
			"alice's die (The Salt Tower), cancelled by interference",
			"alice's die (base or banked die), repeats a face already counted",
			"alice's die, interfering, cancelled",
		]);
	});

	it('says counts in words up to a limit, and in digits past it', () => {
		expect([0, 1, 6, 10, 11].map((n) => countWord(n))).toEqual(['no', 'one', 'six', 'ten', '11']);
		expect(countWord(7, 6)).toBe('7');
	});

	it('words the line under MAKE and MAR', () => {
		expect(verdictWords(4, 4, 'make')).toBe('Four different faces');
		expect(verdictWords(3, 4, 'mar')).toBe('Three different faces, one short');
		expect(verdictWords(1, 4, 'mar')).toBe('One different face, three short');
		expect(verdictWords(0, 4, 'mar')).toBe('No different faces, four short');
	});

	it('words the card for a struck pair and for a stack', () => {
		expect(sharedPlaceWords(6, 2, 'struck')).toBe('Two sixes, both cancelled');
		expect(sharedPlaceWords(3, 4, 'repeats')).toBe('Four threes, counted once');
	});
});
