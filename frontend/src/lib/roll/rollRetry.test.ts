import { describe, expect, it } from 'vitest';
import { RETRY_AFTER_MS, everyoneReady } from './rollRetry';
import type { DiceRoll, RollParticipant } from '#lib/api/index.js';

// "Try the roll again": the state it waits on (lib/roll/rollRetry.ts). The wait itself is the panel's timer,
// checked in the browser (roll_retry.spec.ts).

const roll = (over: Partial<DiceRoll> = {}) => ({ id: 9, stage: 'leverage', ...over }) as DiceRoll;
const part = (player_id: number, is_ready: boolean) => ({ roll_id: 9, player_id, is_ready }) as RollParticipant;

describe('everyoneReady: an open roll that waits on nobody', () => {
	it('is true when every participant is ready in the leverage stage', () => {
		expect(everyoneReady(roll(), [part(1, true), part(2, true)])).toBe(true);
	});
	it('is false while anyone is still to ready', () => {
		expect(everyoneReady(roll(), [part(1, true), part(2, false)])).toBe(false);
	});
	it('is false with no participants (nobody has committed to a roll with none)', () => {
		expect(everyoneReady(roll(), [])).toBe(false);
	});
	it('is false outside the leverage stage, and with no roll', () => {
		expect(everyoneReady(roll({ stage: 'voting' }), [part(1, true)])).toBe(false);
		expect(everyoneReady(roll({ stage: 'resolved' }), [part(1, true)])).toBe(false);
		expect(everyoneReady(null, [part(1, true)])).toBe(false);
	});
});

describe('RETRY_AFTER_MS', () => {
	it('waits three seconds, for every participant alike', () => {
		expect(RETRY_AFTER_MS).toBe(3000);
	});
});
