import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { retryOnce } from './retryOnce';

// A reader that fails every time it is asked, as the panel's read does: it reports the failure, and the
// retry's own failure reports too.
function failingReader() {
	let reads = 0;
	const retry = retryOnce(() => read(true), 3000);
	function read(isRetry = false) {
		if (!isRetry) retry.fresh();
		reads++;
		retry.failed();
	}
	return { retry, read, reads: () => reads };
}

describe('retryOnce', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('asks a read that keeps failing exactly twice, however long it waits', () => {
		const r = failingReader();
		r.read();
		expect(r.reads()).toBe(1);
		vi.advanceTimersByTime(3000);
		expect(r.reads()).toBe(2);
		vi.advanceTimersByTime(10 * 60_000);
		expect(r.reads()).toBe(2);
	});

	it('gives a new outside reason to read its own retry', () => {
		const r = failingReader();
		r.read();
		vi.advanceTimersByTime(3000);
		expect(r.reads()).toBe(2);
		r.read(); // a war event, a move of the copy, a resync
		vi.advanceTimersByTime(3000);
		expect(r.reads()).toBe(4);
		vi.advanceTimersByTime(60_000);
		expect(r.reads()).toBe(4);
	});

	it('drops a retry waiting when an outside read comes first', () => {
		const r = failingReader();
		r.read();
		r.read(); // before the 3 s are up
		expect(r.reads()).toBe(2);
		vi.advanceTimersByTime(3000);
		expect(r.reads()).toBe(3); // one retry, not one for each failure
	});

	it('asks again after a success, as the first failure after it', () => {
		const ask = vi.fn();
		const retry = retryOnce(ask, 3000);
		retry.failed();
		retry.succeeded();
		vi.advanceTimersByTime(3000);
		expect(ask).not.toHaveBeenCalled();
		retry.failed();
		vi.advanceTimersByTime(3000);
		expect(ask).toHaveBeenCalledTimes(1);
	});

	it('schedules nothing once its owner is gone, even for a read that answers late', () => {
		const ask = vi.fn();
		const retry = retryOnce(ask, 3000);
		retry.destroy(); // the panel goes while a read is in flight...
		retry.failed(); // ...and the read fails after
		vi.advanceTimersByTime(60_000);
		expect(ask).not.toHaveBeenCalled();
	});

	it('cancels a retry already waiting when its owner goes', () => {
		const ask = vi.fn();
		const retry = retryOnce(ask, 3000);
		retry.failed();
		retry.destroy();
		vi.advanceTimersByTime(60_000);
		expect(ask).not.toHaveBeenCalled();
	});
});
