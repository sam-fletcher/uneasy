import { describe, it, expect, vi } from 'vitest';
import { ApiError, OFFLINE_MESSAGE } from '#lib/api/client.js';
import { Attempt } from './attempt.svelte.js';

/** A request that stays out until the test answers it. */
function held() {
	const answers: { ok: () => void; fail: (e: unknown) => void }[] = [];
	const request = vi.fn(() => new Promise<void>((ok, fail) => answers.push({ ok, fail })));
	return { request, answers };
}

const offline = () => new ApiError(OFFLINE_MESSAGE, 0);

describe.each(['load', 'action'] as const)('an %s attempt', (kind) => {
	it('keeps the failure as words, and is free to be tried again', async () => {
		const attempt = new Attempt(() => Promise.reject(offline()), 'Could not do that.', kind);
		await attempt.run();
		expect(attempt.error).toBe(OFFLINE_MESSAGE);
		expect(attempt.busy).toBe(false);
	});

	// A bug's own TypeError is an Error too: its message is not for players.
	it.each([
		['a bug', new TypeError("Cannot read properties of null (reading 'posts')")],
		['not an Error at all', 'boom'],
	])('words a throw that is %s with its fallback', async (_, thrown) => {
		const attempt = new Attempt(() => Promise.reject(thrown), 'Could not do that.', kind);
		await attempt.run();
		expect(attempt.error).toBe('Could not do that.');
	});

	it('is one request for two taps', async () => {
		const { request, answers } = held();
		const attempt = new Attempt(request, 'Could not do that.', kind);
		const first = attempt.run();
		const second = attempt.run();
		expect(attempt.busy).toBe(true);
		// The second tap waits on the first's answer: what it asked for isn't done until then.
		let secondDone = false;
		void second.then(() => (secondDone = true));
		await new Promise((tick) => setTimeout(tick));
		expect(secondDone).toBe(false);
		answers[0].ok();
		await Promise.all([first, second]);
		expect(request).toHaveBeenCalledTimes(1);
		expect(attempt.busy).toBe(false);
	});

	it('says so again when the retry fails too, and clears once one gets through', async () => {
		const { request, answers } = held();
		const attempt = new Attempt(request, 'Could not do that.', kind);
		let run = attempt.run();
		answers[0].fail(offline());
		await run;

		run = attempt.run();
		answers[1].fail(offline());
		await run;
		expect(attempt.error).toBe(OFFLINE_MESSAGE);

		run = attempt.run();
		answers[2].ok();
		await run;
		expect(attempt.error).toBe('');
	});
});

// docs/style/errors.md rule 1.
describe('while a retry is out', () => {
	it.each([
		['load', OFFLINE_MESSAGE],
		['action', ''],
	] as const)('an %s error reads %j', async (kind, during) => {
		const { request, answers } = held();
		const attempt = new Attempt(request, 'Could not do that.', kind);
		const first = attempt.run();
		answers[0].fail(offline());
		await first;

		const retry = attempt.run();
		expect(attempt.error).toBe(during);
		answers[1].ok();
		await retry;
	});
});
