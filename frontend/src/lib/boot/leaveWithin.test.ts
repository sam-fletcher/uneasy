import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEAVE_MS, leaveWithin } from './leaveWithin.js';

describe('leaveWithin', () => {
	beforeEach(() => void vi.useFakeTimers());
	afterEach(() => void vi.useRealTimers());

	it('gives up on a redirect that hangs, and not before LEAVE_MS', async () => {
		let done = false;
		void leaveWithin(new Promise(() => {})).then(() => (done = true));
		await vi.advanceTimersByTimeAsync(LEAVE_MS - 1);
		expect(done).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		expect(done).toBe(true);
	});

	it('is over as soon as the page is left, with no timer behind it', async () => {
		await leaveWithin(Promise.resolve());
		expect(vi.getTimerCount()).toBe(0);
	});

	it('passes on a redirect that fails', async () => {
		await expect(leaveWithin(Promise.reject(new Error('no code')))).rejects.toThrow('no code');
	});
});
