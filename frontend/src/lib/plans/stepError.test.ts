import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '#lib/api/index.js';
import { TABLE_BEHIND_EVENT } from '#lib/api/tableBehind.js';
import { HAND_OFF_MAX_MS } from '#lib/sync/handOff.js';
import { TABLE_RESYNCED } from '#lib/sync/ws.js';
import { afterFailedMove, isRefusal, noError, shownError, spentError, waitAWhile, writeError } from './stepError';

// `d1` and `d2` are two newcomers' arrival forms; 'sent' is the line cleared as the move goes.
const sent = writeError(noError, '', 'd1');

describe("a step's error line", () => {
	it('stays while the step that was refused is still open', () => {
		const refused = writeError(sent, 'marginalia is required', 'd1');
		expect(shownError(refused, 'd1')).toBe('marginalia is required');
	});

	it('goes when the reread after the answer moves the page on', () => {
		const refused = writeError(sent, 'that peer has already arrived', 'd1');
		expect(shownError(refused, 'd2')).toBe('');
	});

	it('is never drawn over the next step when the page moved on before the answer', () => {
		const refused = writeError(sent, 'that peer has already arrived', 'd2');
		expect(shownError(refused, 'd2')).toBe('');
	});

	it('speaks of the new step after a move sent from it', () => {
		const first = writeError(sent, 'old', 'd1');
		const next = writeError(writeError(first, '', 'd2'), 'new', 'd2');
		expect(shownError(next, 'd2')).toBe('new');
	});
});

describe('a line whose step the page has left', () => {
	it('is kept while its step is in front', () => {
		const refused = writeError(sent, 'marginalia is required', 'd1');
		expect(spentError(refused, 'd1')).toBe(refused);
	});

	it("can't come back with the step, as after a consent asked and lapsed", () => {
		const left = spentError(writeError(sent, 'old', 'd1'), 'consent');
		expect(shownError(spentError(left, 'd1'), 'd1')).toBe('');
	});

	it('is never drawn when its answer arrives after the page left and came back', () => {
		const left = spentError(sent, 'consent');
		expect(shownError(writeError(left, 'late', 'd1'), 'd1')).toBe('');
	});
});

describe('waitAWhile', () => {
	afterEach(() => vi.useRealTimers());

	it('ends with the read, or with its failure', async () => {
		await expect(waitAWhile(Promise.resolve(1))).resolves.toBeUndefined();
		await expect(waitAWhile(Promise.reject(new Error('offline')))).resolves.toBeUndefined();
	});

	it('gives a read that never answers up after the longest wait', async () => {
		vi.useFakeTimers();
		let done = false;
		void waitAWhile(new Promise(() => {})).then(() => (done = true));
		await vi.advanceTimersByTimeAsync(HAND_OFF_MAX_MS - 1);
		expect(done).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		expect(done).toBe(true);
	});
});

describe('isRefusal', () => {
	it('is a 4xx answer, not a server failure or a lost connection', () => {
		expect(isRefusal(new ApiError('already', 409))).toBe(true);
		expect(isRefusal(new ApiError('broke', 500))).toBe(false);
		expect(isRefusal(new TypeError('offline'))).toBe(false);
	});
});

describe('afterFailedMove', () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	/** Sends a failed move to it, and reports what it did and whether it is done. */
	async function failed(err: unknown) {
		vi.useFakeTimers();
		const page = new EventTarget();
		vi.stubGlobal('window', page);
		const did = { asked: 0, lists: 0, done: false };
		page.addEventListener(TABLE_BEHIND_EVENT, () => did.asked++);
		void afterFailedMove(err, () => did.lists++).then(() => (did.done = true));
		await vi.advanceTimersByTimeAsync(0);
		return { did, page };
	}

	it('loads the table when the page may be behind, and is done only when it is on the page', async () => {
		for (const err of [new ApiError('already', 409), new ApiError('broke', 500), new TypeError('offline')]) {
			const { did, page } = await failed(err);
			expect(did).toEqual({ asked: 1, lists: 0, done: false });
			page.dispatchEvent(new Event(`uneasy:${TABLE_RESYNCED}`));
			await vi.advanceTimersByTimeAsync(0);
			expect(did.done).toBe(true);
		}
	});

	it('stops waiting for a load that never comes', async () => {
		const { did } = await failed(new ApiError('already', 409));
		await vi.advanceTimersByTimeAsync(HAND_OFF_MAX_MS - 1);
		expect(did.done).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		expect(did.done).toBe(true);
	});

	it('reads only the lists after a refusal of what was sent', async () => {
		const { did } = await failed(new ApiError('say something', 400));
		expect(did).toEqual({ asked: 0, lists: 1, done: true });
	});
});
