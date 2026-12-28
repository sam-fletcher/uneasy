// The Shake-Up roll's sheet's words (DECISIONS "The roll's sheet"), from the roller's seat and from
// another's. ash (1) rolled; bea (2) is at the table.

import { describe, expect, it } from 'vitest';
import type { DiceRoll } from '#lib/api/index.js';
import { BACK_TO_TABLE } from '#lib/rollNext.js';
import { plainSlots } from '#lib/slotText.js';
import { shakeUpButton, shakeUpNextSentence, shakeUpTitle, shakeUpVerdict } from './rollShakeUp.js';

const PLAYERS = [
	{ id: 1, display_name: 'ash' },
	{ id: 2, display_name: 'bea' },
] as { id: number; display_name: string }[];
const roll = { actor_id: 1, shake_up_category: 'esteem' } as DiceRoll;
const words = (text: string) => plainSlots(text, { players: PLAYERS });

describe('the title and the answer', () => {
	it('names the roller only to everyone else', () => {
		expect(words(shakeUpTitle(roll, 1))).toBe('The roll · Esteem');
		expect(words(shakeUpTitle(roll, 2))).toBe("ash's roll · Esteem");
	});

	it('counts one token in the singular', () => {
		expect(shakeUpVerdict(roll, 1)).toEqual({ tokens: '1 token', forAct: 'for Esteem' });
		expect(shakeUpVerdict(roll, 3).tokens).toBe('3 tokens');
	});
});

describe('what comes next', () => {
	const say = (player_id: number, spending: boolean, viewer: number) =>
		words(shakeUpNextSentence({ player_id, spending }, viewer));

	it('says who rolls, or with whom the spending starts, as “you” to that player', () => {
		expect(say(2, false, 1)).toBe('Next, bea rolls.');
		expect(say(2, false, 2)).toBe('Next, you roll.');
		expect(say(2, true, 1)).toBe('Next, the spending starts, with bea.');
		expect(say(1, true, 1)).toBe('Next, the spending starts, with you.');
	});
});

describe('the button', () => {
	const step = { label: 'Announce a spend', yours: true, planID: null, spendingIn: 'esteem' };
	const next = { player_id: 1, spending: true };
	const button = (over: Partial<Parameters<typeof shakeUpButton>[0]> = {}) =>
		shakeUpButton({ roll, next, viewerID: 1, step, ...over });

	it('is the spending step’s heading when the spending this roll led to is yours to start', () => {
		expect(button()).toEqual({ label: 'Announce a spend', toStep: true });
	});

	it('goes back to the table otherwise, and until the server has said', () => {
		const back = { label: BACK_TO_TABLE, toStep: false };
		expect(button({ next: null })).toEqual(back);
		expect(button({ next: { player_id: 1, spending: false } })).toEqual(back);
		expect(button({ viewerID: 2 })).toEqual(back);
		expect(button({ step: { ...step, yours: false } })).toEqual(back);
		expect(button({ step: { ...step, spendingIn: 'knowledge' } })).toEqual(back);
		expect(button({ step: null })).toEqual(back);
	});
});
