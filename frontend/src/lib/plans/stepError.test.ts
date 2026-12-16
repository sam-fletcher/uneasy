import { describe, expect, it } from 'vitest';
import { ApiError } from '#lib/api/index.js';
import { isRefusal, noError, shownError, writeError } from './stepError';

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

describe('isRefusal', () => {
	it('is a 4xx answer, not a server failure or a lost connection', () => {
		expect(isRefusal(new ApiError('already', 409))).toBe(true);
		expect(isRefusal(new ApiError('broke', 500))).toBe(false);
		expect(isRefusal(new TypeError('offline'))).toBe(false);
	});
});
