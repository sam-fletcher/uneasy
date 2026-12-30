import { describe, expect, it } from 'vitest';
import { onStep, stepKey, type OfStep, type StepState } from './shakeUpStep';

const turn: StepState = { act: 'esteem', spendID: null, actorID: 1, actorTokens: 3 };

describe('stepKey', () => {
	it('is the same for a refresh that changed nothing about the turn', () => {
		expect(stepKey({ ...turn })).toBe(stepKey(turn));
	});

	it.each([
		['the act moved on', { act: 'knowledge' }],
		['a spend opened, from this device or another', { spendID: 7 }],
		['the turn passed', { actorID: 2 }],
		['the same player’s turn came round again', { actorTokens: 2 }],
	])('changes when %s', (_, change) => {
		expect(stepKey({ ...turn, ...change })).not.toBe(stepKey(turn));
	});

	it('is the spend’s own while one is open, whatever its tokens and turn read', () => {
		const spending = { ...turn, spendID: 7 };
		expect(stepKey({ ...spending, actorID: null, actorTokens: 0 })).toBe(stepKey(spending));
		expect(stepKey({ ...spending, spendID: 8 })).not.toBe(stepKey(spending));
	});
});

describe('onStep', () => {
	const payScreen = stepKey({ ...turn, spendID: 7 });
	const nextSpend = stepKey({ ...turn, spendID: 8 });
	/** What a move's answer files, under the step it was sent from. */
	const answered: OfStep<string> = { step: payScreen, value: 'sent' };

	it('holds while the screen still draws the step it was filed under (the answer beat the refetch)', () => {
		expect(onStep(answered, payScreen)).toBe('sent');
	});

	it('does not reach the next step (the refetch beat the answer, or came after it)', () => {
		expect(onStep(answered, nextSpend)).toBeNull();
		expect(onStep(answered, stepKey(turn))).toBeNull();
	});

	it('is null when nothing was filed, as after a refusal', () => {
		expect(onStep(null, payScreen)).toBeNull();
	});
});
