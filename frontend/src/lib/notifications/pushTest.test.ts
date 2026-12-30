/*
 * The "Not getting them?" row's states. The test answers every request by hand and says when the
 * service worker's message comes, so each order is played on its own.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '#lib/api/client.js';
import type { PushTestAnswer } from '#lib/api/index.js';
import {
	ANSWER_LIMIT_MS,
	ARRIVAL_LIMIT_MS,
	createPushTest,
	HELD_MESSAGE_MS,
	listenForTests,
	pushTestRowShows,
	type PushTestView,
	type Renewal,
} from './pushTest';

function request<T>() {
	let answer!: (value: T) => Promise<void>;
	let fail!: (error?: Error) => Promise<void>;
	const promise = new Promise<T>((resolve, reject) => {
		answer = async (value) => {
			resolve(value);
			await settle();
		};
		fail = async (error = new Error('lost')) => {
			reject(error);
			await settle();
		};
	});
	return { promise, answer, fail };
}
const settle = () => vi.advanceTimersByTimeAsync(0);
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

function rig() {
	const sends: (ReturnType<typeof request<PushTestAnswer>> & { id: string })[] = [];
	const renewals: (ReturnType<typeof request<Renewal>> & { id: string })[] = [];
	let shown: (id: string) => void = () => {};
	let ids = 0;
	const reread = vi.fn();
	const unlisten = vi.fn();
	const test = createPushTest({
		send: (id) => {
			const sent = request<PushTestAnswer>();
			sends.push({ ...sent, id });
			return sent.promise;
		},
		renew: (id) => {
			const sent = request<Renewal>();
			renewals.push({ ...sent, id });
			return sent.promise;
		},
		reread,
		listen: (hear) => {
			shown = hear;
			return unlisten;
		},
		newID: () => `t${++ids}`,
	});
	let view!: PushTestView;
	test.subscribe((next) => (view = next));
	const r = {
		test,
		sends,
		renewals,
		reread,
		unlisten,
		view: () => view,
		shows: () => view.shows,
		busy: () => view.busy,
		/** The worker's message, for the latest test unless another is named. */
		message: (id = `t${ids}`) => shown(id),
		tap: () => void test.send(),
		retry: () => void test.tryAgain(),
		/** A test sent and taken, which never arrives. */
		async lose() {
			r.tap();
			await sends.at(-1)!.answer('sent');
			await wait(ARRIVAL_LIMIT_MS + HELD_MESSAGE_MS);
		},
		async arrive() {
			r.tap();
			r.message();
		},
	};
	return r;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('a test', () => {
	it('keeps the row’s words while it is out, and takes no second tap', async () => {
		const r = rig();

		r.tap();
		r.tap();

		expect(r.sends.map((s) => s.id)).toEqual(['t1']);
		expect(r.view()).toMatchObject({ shows: 'ready', busy: true });
	});

	it('has arrived once the message comes, whether the answer is in or not', async () => {
		const r = rig();
		r.tap();

		r.message();
		expect(r.view()).toMatchObject({ shows: 'arrived', busy: false });

		await r.sends[0]!.answer('failed');
		expect(r.shows()).toBe('arrived');
	});

	it('is not arrived for the message of an older one', async () => {
		const r = rig();
		await r.lose();
		r.retry();

		r.message('t1');

		expect(r.view()).toMatchObject({ shows: 'lost', busy: true });
	});

	it('is lost a second after 20 seconds from the answer, not from the tap', async () => {
		const r = rig();
		r.tap();
		await wait(5000);
		await r.sends[0]!.answer('sent');

		await wait(ARRIVAL_LIMIT_MS);
		expect(r.view()).toMatchObject({ shows: 'ready', busy: true });
		await wait(HELD_MESSAGE_MS);
		expect(r.view()).toMatchObject({ shows: 'lost', busy: false });
	});

	it('hears a message held while the phone slept, ahead of calling it lost', async () => {
		const r = rig();
		r.tap();
		await r.sends[0]!.answer('sent');
		await wait(ARRIVAL_LIMIT_MS);

		r.message();
		await wait(HELD_MESSAGE_MS);

		expect(r.shows()).toBe('arrived');
	});

	it('stays arrived if the request then fails', async () => {
		const r = rig();
		r.tap();
		r.message();

		await r.sends[0]!.fail();

		expect(r.view()).toMatchObject({ shows: 'arrived', busy: false });
	});

	it('is not ended by an older request’s late answer', async () => {
		const r = rig();
		await r.arrive();
		r.test.saw(false);
		r.tap();

		await r.sends[0]!.answer('gone');

		expect(r.view()).toMatchObject({ shows: 'no', busy: true });
		expect(r.reread).not.toHaveBeenCalled();
	});

	it('that arrives after being lost moves on to asking', async () => {
		const r = rig();
		await r.lose();

		r.message();

		expect(r.shows()).toBe('arrived');
	});

	it.each([true, false])('is not asked about again once answered (%s)', async (yes) => {
		const r = rig();
		await r.arrive();
		r.test.saw(yes);

		r.message();

		expect(r.shows()).toBe(yes ? 'yes' : 'no');
	});

	it('couldn’t be sent if the request fails', async () => {
		const r = rig();
		r.tap();

		await r.sends[0]!.fail();

		expect(r.view()).toMatchObject({ shows: 'failed', busy: false, error: '' });
	});

	it('couldn’t be sent if nothing answers in 20 seconds, and a late answer changes nothing', async () => {
		const r = rig();
		r.tap();
		await wait(ANSWER_LIMIT_MS - 1);
		expect(r.busy()).toBe(true);
		await wait(1);
		expect(r.view()).toMatchObject({ shows: 'failed', busy: false });

		await r.sends[0]!.answer('gone');

		expect(r.shows()).toBe('failed');
		expect(r.reread).not.toHaveBeenCalled();
	});

	it('that nothing answered still arrives by its message', async () => {
		const r = rig();
		r.tap();
		await wait(ANSWER_LIMIT_MS);

		r.message();

		expect(r.shows()).toBe('arrived');
	});

	it.each([
		['gone', 'lost', 1],
		['unknown_device', 'lost', 1],
		['limited', 'limited', 0],
		['failed', 'failed', 0],
		['unavailable', 'failed', 0],
	] as const)('answered %s shows %s', async (answer, shows, rereads) => {
		const r = rig();
		r.tap();

		await r.sends[0]!.answer(answer);
		await wait(ARRIVAL_LIMIT_MS + HELD_MESSAGE_MS);

		expect(r.view()).toMatchObject({ shows, busy: false });
		expect(r.reread).toHaveBeenCalledTimes(rereads);
	});

	it('gone stays lost once the account reads this device as off', async () => {
		const r = rig();
		r.reread.mockImplementation(() => r.test.reads('off'));
		r.tap();

		await r.sends[0]!.answer('gone');

		expect(r.shows()).toBe('lost');
	});

	it('can be sent again after "No" and after one that couldn’t be sent', async () => {
		const r = rig();
		await r.arrive();
		r.test.saw(false);
		r.tap();
		expect(r.view()).toMatchObject({ shows: 'no', busy: true, attempt: 2 });
		await r.sends[1]!.answer('failed');
		r.tap();

		expect(r.sends.map((s) => s.id)).toEqual(['t1', 't2', 't3']);
		expect(r.view()).toMatchObject({ shows: 'failed', busy: true });
	});

	it('has no "Send" button to tap once lost, arrived, confirmed or limited', async () => {
		const r = rig();
		await r.lose();
		r.tap();
		r.message();
		r.tap();
		r.test.saw(true);
		r.tap();

		expect(r.sends).toHaveLength(1);
	});
});

describe('"Try again"', () => {
	it('is offered only for a lost test', async () => {
		const r = rig();
		r.retry();
		await r.arrive();
		r.retry();

		expect(r.renewals).toHaveLength(0);
	});

	it('keeps the lost words while it is out, takes no second tap, and runs no clock of its own', async () => {
		const r = rig();
		await r.lose();
		r.retry();
		r.retry();

		await wait(ARRIVAL_LIMIT_MS * 3);

		expect(r.renewals.map((s) => s.id)).toEqual(['t2']);
		expect(r.view()).toMatchObject({ shows: 'lost', busy: true });
	});

	it('gives the test 20 seconds from the save’s answer', async () => {
		const r = rig();
		await r.lose();
		r.retry();
		await wait(9000);
		await r.renewals[0]!.answer('sending');

		await wait(ARRIVAL_LIMIT_MS);
		expect(r.busy()).toBe(true);
		await wait(HELD_MESSAGE_MS);
		expect(r.view()).toMatchObject({ shows: 'lost', busy: false });
	});

	it.each([
		['limited', 'limited'],
		['unavailable', 'failed'],
		['replaced', 'ready'],
		['blocked', 'ready'],
	] as const)('that ends %s shows %s', async (renewal, shows) => {
		const r = rig();
		await r.lose();
		r.retry();

		await r.renewals[0]!.answer(renewal);

		expect(r.view()).toMatchObject({ shows, busy: false, error: '' });
	});

	it.each([
		['the server’s', new ApiError('Could not reach the server.', 0), 'Could not reach the server.'],
		['the row’s own', new Error('AbortError'), "Couldn't set it up. Try again in a moment."],
	])('that fails says so under the lost words, in %s case', async (_, error, words) => {
		const r = rig();
		await r.lose();
		r.retry();

		await r.renewals[0]!.fail(error);

		expect(r.view()).toMatchObject({ shows: 'lost', busy: false, error: words });
		// Kept while the next try is out: taking it away would move the button that was tapped.
		r.retry();
		expect(r.view()).toMatchObject({ busy: true, error: words });
	});

	it.each(['sending', 'failure'] as const)(
		'that arrives before the save is answered stays arrived through its %s',
		async (answer) => {
			const r = rig();
			await r.lose();
			r.retry();

			r.message();
			await (answer === 'failure' ? r.renewals[0]!.fail() : r.renewals[0]!.answer('sending'));
			await wait(ARRIVAL_LIMIT_MS + HELD_MESSAGE_MS);

			expect(r.view()).toMatchObject({ shows: 'arrived', error: '' });
		},
	);
});

describe('the rest of the row', () => {
	it('takes "Yes" or "No" only when it has asked', () => {
		const r = rig();

		r.test.saw(true);

		expect(r.shows()).toBe('ready');
	});

	it.each([
		['yes', 'ready'],
		['no', 'no'],
	] as const)('opened again after %s shows %s', async (answered, shows) => {
		const r = rig();
		await r.arrive();
		r.test.saw(answered === 'yes');

		r.test.opened();

		expect(r.shows()).toBe(shows);
	});

	it('opened again after the limit starts over, and after a lost test does not', async () => {
		const r = rig();
		await r.lose();
		r.test.opened();
		expect(r.shows()).toBe('lost');
		r.retry();
		await r.renewals[0]!.answer('limited');

		r.test.opened();

		expect(r.shows()).toBe('ready');
	});

	it('is reset by turning the device on or off: the test out is forgotten', async () => {
		const r = rig();
		r.tap();

		r.test.reset();
		r.message('t1');
		await r.sends[0]!.answer('sent');
		await wait(ARRIVAL_LIMIT_MS + HELD_MESSAGE_MS);

		expect(r.view()).toMatchObject({ shows: 'ready', busy: false });
	});

	it('keeps a test that is out, or lost, on a device that only reads off', async () => {
		const r = rig();
		r.tap();
		r.test.reads('off');
		expect(r.busy()).toBe(true);
		await r.sends[0]!.answer('sent');
		await wait(ARRIVAL_LIMIT_MS + HELD_MESSAGE_MS);

		r.test.reads('off');

		expect(r.shows()).toBe('lost');
	});

	it.each(['arrived', 'yes', 'no', 'failed'] as const)('keeps %s on a device that reads off', async (shows) => {
		const r = rig();
		if (shows === 'failed') {
			r.tap();
			await r.sends[0]!.fail();
		} else {
			await r.arrive();
			if (shows !== 'arrived') r.test.saw(shows === 'yes');
		}

		r.test.reads('off');

		expect(r.shows()).toBe(shows);
	});

	it('is not started over by opening it on a device that reads off, which would take the row away', async () => {
		const r = rig();
		await r.arrive();
		r.test.saw(true);
		r.test.reads('off');

		r.test.opened();

		expect(r.shows()).toBe('yes');
		r.test.reads('on');
		r.test.opened();
		expect(r.shows()).toBe('ready');
	});

	it('drops even a lost test once notifications are no longer allowed', async () => {
		const r = rig();
		await r.lose();

		r.test.reads('denied');

		expect(r.shows()).toBe('ready');
	});

	it('changes nothing while the device is on or not yet read', async () => {
		const r = rig();
		await r.arrive();

		r.test.reads(null);
		r.test.reads('on');

		expect(r.shows()).toBe('arrived');
	});

	it('left behind stops its clock and stops listening', async () => {
		const r = rig();
		r.tap();
		await r.sends[0]!.answer('sent');

		r.test.destroy();
		r.message();
		await wait(ARRIVAL_LIMIT_MS + HELD_MESSAGE_MS);

		expect(r.unlisten).toHaveBeenCalled();
		expect(r.view()).toMatchObject({ shows: 'ready', busy: true });
	});

	const view = (over: Partial<PushTestView>): PushTestView => ({
		shows: 'ready',
		busy: false,
		error: '',
		attempt: 0,
		...over,
	});
	it.each([
		['on', 'on', true, view({}), true],
		['off', 'off', true, view({}), false],
		['off with a test out', 'off', true, view({ busy: true }), true],
		['off with a lost test', 'off', true, view({ shows: 'lost' }), true],
		['off with a test that arrived', 'off', true, view({ shows: 'arrived' }), true],
		['off after "Yes"', 'off', true, view({ shows: 'yes' }), true],
		['off after a send that failed', 'off', true, view({ shows: 'failed' }), true],
		['blocked with a lost test', 'denied', true, view({ shows: 'lost' }), false],
		['not read yet', null, true, view({}), false],
		['on, with no push on the server', 'on', false, view({}), false],
	] as const)('is drawn or not: %s', (_, state, serverCanPush, at, shows) => {
		expect(pushTestRowShows(state, serverCanPush, at)).toBe(shows);
	});
});

describe('listening for the worker', () => {
	it('passes on a test’s id and nothing else, until it is told to stop', () => {
		const worker = Object.assign(new EventTarget(), { startMessages: vi.fn() });
		vi.stubGlobal('navigator', { serviceWorker: worker });
		const shown = vi.fn();
		const post = (data: unknown) => worker.dispatchEvent(new MessageEvent('message', { data }));

		const stop = listenForTests(shown);
		post({ type: 'push-test-shown', test_id: 'abc' });
		post({ type: 'push-test-shown' });
		post({ type: 'other', test_id: 'def' });
		post(null);
		stop();
		post({ type: 'push-test-shown', test_id: 'ghi' });

		expect(shown.mock.calls).toEqual([['abc']]);
		expect(worker.startMessages).toHaveBeenCalled();
	});
});
