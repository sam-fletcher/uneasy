import { describe, expect, it } from 'vitest';
import { mainCharacterSwapOpen } from './mainCharacterSwap';

describe('mainCharacterSwapOpen', () => {
	it('reads the server\'s answer', () => {
		expect(mainCharacterSwapOpen({ main_character_swap_open: true })).toBe(true);
		expect(mainCharacterSwapOpen({ main_character_swap_open: false })).toBe(false);
	});

	it('is shut when the answer is absent, or before the row state has loaded', () => {
		expect(mainCharacterSwapOpen({})).toBe(false);
		expect(mainCharacterSwapOpen(null)).toBe(false);
		expect(mainCharacterSwapOpen(undefined)).toBe(false);
	});
});
