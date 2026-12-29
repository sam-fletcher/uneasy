import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newestRead } from './newestRead';

const RETRY_MS = 3000;

/** A reader whose every ask waits to be answered by hand, and what it has put on screen. */
function reader() {
	const asks: { answer: (v: string) => void; refuse: () => void }[] = [];
	const screen: { value: string; error: string } = { value: '', error: '' };
	const read = newestRead<string>({
		ask: () =>
			new Promise((answer, reject) => {
				asks.push({ answer, refuse: () => reject(new Error('down')) });
			}),
		land: (value) => Object.assign(screen, { value, error: '' }),
		fail: () => (screen.error = 'down'),
		retryMs: RETRY_MS,
	});
	return { read, asks, screen };
}
const flush = () => vi.advanceTimersByTimeAsync(0);

describe('a panel’s own read', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('keeps the newest-sent answer, whichever lands last', async () => {
		const { read, asks, screen } = reader();
		void read.refresh();
		void read.refresh();
		asks[1].answer('new');
		asks[0].answer('old');
		await flush();
		expect(screen.value).toBe('new');
	});

	it('asks a failed read once more, and no more than once', async () => {
		const { read, asks, screen } = reader();
		void read.refresh();
		asks[0].refuse();
		await flush();
		expect(screen.error).toBe('down');

		await vi.advanceTimersByTimeAsync(RETRY_MS);
		expect(asks).toHaveLength(2);
		asks[1].refuse();
		await vi.advanceTimersByTimeAsync(RETRY_MS * 3);
		expect(asks).toHaveLength(2);
	});

	it('gives a failure after a new reason to read a retry of its own', async () => {
		const { read, asks } = reader();
		void read.refresh();
		asks[0].refuse();
		await vi.advanceTimersByTimeAsync(RETRY_MS);
		asks[1].refuse();
		await flush();

		void read.refresh();
		asks[2].refuse();
		await vi.advanceTimersByTimeAsync(RETRY_MS);
		expect(asks).toHaveLength(4);
	});

	it('takes an older answer after a newer read failed, and still asks again', async () => {
		const { read, asks, screen } = reader();
		void read.refresh();
		void read.refresh();
		asks[1].refuse();
		await flush();
		asks[0].answer('older');
		await flush();
		expect(screen).toEqual({ value: 'older', error: '' });

		// The failed ask was for something newer than what is on screen.
		await vi.advanceTimersByTimeAsync(RETRY_MS);
		expect(asks).toHaveLength(3);
	});

	it('says nothing of a read that failed behind a newer answer', async () => {
		const { read, asks, screen } = reader();
		void read.refresh();
		void read.refresh();
		asks[1].answer('new');
		await flush();
		asks[0].refuse();
		await vi.advanceTimersByTimeAsync(RETRY_MS);
		expect(screen).toEqual({ value: 'new', error: '' });
		expect(asks).toHaveLength(2);
	});

	it('takes an answer that came unasked over every read still out', async () => {
		const { read, asks, screen } = reader();
		void read.refresh();
		read.carried('carried');
		expect(screen.value).toBe('carried');
		asks[0].answer('old');
		await flush();
		expect(screen.value).toBe('carried');

		void read.refresh();
		asks[1].answer('new');
		await flush();
		expect(screen.value).toBe('new');
	});

	it('runs no retry once its owner is gone', async () => {
		const { read, asks } = reader();
		void read.refresh();
		asks[0].refuse();
		await flush();
		read.destroy();
		await vi.advanceTimersByTimeAsync(RETRY_MS);
		expect(asks).toHaveLength(1);
	});
});
