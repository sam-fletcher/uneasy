import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { backoffRetry } from './backoffRetry';

beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
});

describe('backoffRetry', () => {
	it('asks again more slowly each time, up to the cap, and starts over after one lands', () => {
		const ask = vi.fn();
		const retry = backoffRetry(ask, 1000, 4000);
		for (const wait of [1000, 2000, 4000, 4000]) {
			const asked = ask.mock.calls.length;
			retry.failed();
			vi.advanceTimersByTime(wait - 1);
			expect(ask).toHaveBeenCalledTimes(asked);
			vi.advanceTimersByTime(1);
			expect(ask).toHaveBeenCalledTimes(asked + 1);
		}
		retry.succeeded();
		retry.failed();
		vi.advanceTimersByTime(1000);
		expect(ask).toHaveBeenCalledTimes(5);
	});

	it('keeps one retry waiting however many reads fail, and none once one lands', () => {
		const ask = vi.fn();
		const retry = backoffRetry(ask, 1000);
		retry.failed();
		retry.failed();
		retry.failed();
		vi.advanceTimersByTime(60_000);
		expect(ask).toHaveBeenCalledTimes(1);
		retry.failed();
		retry.succeeded();
		vi.advanceTimersByTime(60_000);
		expect(ask).toHaveBeenCalledTimes(1);
	});

	it('asks nothing once its owner is gone, however late the failure', () => {
		const ask = vi.fn();
		const retry = backoffRetry(ask);
		retry.failed();
		retry.destroy();
		retry.failed();
		vi.advanceTimersByTime(60_000);
		expect(ask).not.toHaveBeenCalled();
	});
});
