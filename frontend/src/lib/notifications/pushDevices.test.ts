/*
 * pushDevices over stand-ins: the account is read through the real getMe (so the sharing of a
 * request already out is the real one), and the test answers every request by hand, in the order it
 * chooses.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountChanged, forgetAccountRead, getMe, watchAccountReads } from '#lib/api/accounts.js';
import type { Account, DeviceAnswer } from '#lib/api/index.js';
import {
	browserState,
	createPushDevices,
	ENDPOINTS_KEY,
	reachable,
	READ_LIMIT_MS,
	SAVE_WAIT_MS,
	type BrowserLook,
	type PushReading,
} from './pushDevices';

interface Request<T> {
	answer: (value: T) => Promise<void>;
	fail: () => Promise<void>;
}
const settle = () => vi.advanceTimersByTimeAsync(0);

function request<T>(): Request<T> & { promise: Promise<T> } {
	let done!: (value: T) => void;
	let refuse!: (error: Error) => void;
	const promise = new Promise<T>((resolve, reject) => {
		done = resolve;
		refuse = reject;
	});
	return {
		promise,
		answer: async (value) => {
			done(value);
			await settle();
		},
		fail: async () => {
			refuse(new Error('lost'));
			await settle();
		},
	};
}

/** `hash` stands in for SHA-256, which the module only compares. */
const hash = (endpoint: string) => `h:${endpoint}`;
const hashes = (...endpoints: string[]) => endpoints.map(hash);

function account(over: Partial<Account> = {}): Account {
	return {
		id: 7,
		username: 'alice',
		email: null,
		notifications_on: true,
		has_password: true,
		vapid_public_key: 'key',
		push_devices: [],
		...over,
	};
}

function rig(remembered?: Record<string, string[]>) {
	const stored = new Map<string, string>();
	if (remembered) stored.set(ENDPOINTS_KEY, JSON.stringify(remembered));
	const gets: Request<Response>[] = [];
	vi.stubGlobal('fetch', () => {
		const get = request<Response>();
		gets.push(get);
		return get.promise;
	});
	const removes: (Request<DeviceAnswer | null> & { endpoint: string })[] = [];
	const devices = createPushDevices({
		ask: () => getMe(),
		forgetRead: forgetAccountRead,
		remove: (endpoint) => {
			const sent = request<DeviceAnswer | null>();
			removes.push({ endpoint, ...sent });
			return sent.promise;
		},
		storage: () => ({ getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => void stored.set(k, v) }),
		canHash: () => true,
	});
	watchAccountReads({ send: () => devices.accountRead(), signedInOrOut: () => devices.signedInOrOut() });
	/** Answers the latest read of the account. */
	const me = (over: Partial<Account> = {}) => gets.at(-1)!.answer(new Response(JSON.stringify(account(over))));
	return {
		devices,
		gets,
		removes,
		me,
		memo: (id = 7): string[] => JSON.parse(stored.get(ENDPOINTS_KEY) ?? '{}')[id] ?? [],
		stored,
		/** A first load: the page asks and is answered. */
		async load(over: Partial<Account> = {}) {
			void getMe();
			await me(over);
		},
		/** Reads the browser, holding `endpoint`. */
		async read(endpoint: string | null, permission: NotificationPermission = 'granted') {
			await devices.read(async () => ({ endpoint, hash: endpoint && hash(endpoint), permission }));
			await settle();
		},
		/** Sends a POST of `endpoint`, to be answered by hand. */
		save(endpoint: string) {
			const post = request<DeviceAnswer>();
			const send = vi.fn(() => post.promise);
			const done = devices.write('save', endpoint, send).catch(() => {});
			return { ...post, send, done };
		},
	};
}

beforeEach(() => {
	vi.useFakeTimers();
	forgetAccountRead();
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const reading = (over: Partial<PushReading> = {}): PushReading => ({
	state: 'on',
	hash: hash('E'),
	unsaved: false,
	...over,
});

describe('the account read before a subscription is given up', () => {
	it('is a request of its own, not one that joins a read already out', async () => {
		const r = rig();
		await r.load();
		void getMe(); // out since before the tap

		const now = r.devices.readAccount();

		expect(r.gets).toHaveLength(3);
		await r.me({ push_devices: hashes('E') });
		expect((await now).push_devices).toEqual(hashes('E'));
	});

	it('drops the older read when it answers after this one', async () => {
		const r = rig();
		await r.load();
		void getMe();
		const now = r.devices.readAccount();
		await r.me({ push_devices: hashes('E') });
		await now;

		await r.gets[1]!.answer(new Response(JSON.stringify(account({ push_devices: [] }))));

		expect(r.devices.account.devices).toEqual(hashes('E'));
	});
});

describe('a save that replaces a device', () => {
	it.each([
		['once it is answered', true, ['new']],
		['not while its answer is lost', false, ['old', 'new']],
	])('forgets the old one %s', async (_, answered, kept) => {
		const r = rig({ 7: ['old'] });
		await r.load();
		const post = request<DeviceAnswer>();
		const done = r.devices.write('save', 'new', () => post.promise, 'old').catch(() => {});

		await (answered ? post.answer({ id: 7 }) : post.fail());
		await done;

		expect(r.memo()).toEqual(kept);
	});

	it('goes on remembering one saved over itself', async () => {
		const r = rig({ 7: ['old'] });
		await r.load();
		const post = request<DeviceAnswer>();
		const done = r.devices.write('save', 'old', () => post.promise, 'old');

		await post.answer({ id: 7 });
		await done;

		expect(r.memo()).toEqual(['old']);
	});
});

describe('the two facts', () => {
	const listed = { pending: false, on: true, devices: hashes('E') };

	it.each([
		['listed', reading(), listed, 'on'],
		['taken over by another account', reading(), { ...listed, devices: hashes('other') }, 'off'],
		['switched off', reading(), { ...listed, on: false }, 'off'],
		['blocked, whatever the list says', reading({ state: 'denied' }), listed, 'denied'],
		['the account not answered yet', reading(), { ...listed, pending: true }, null],
		['no subscription, without waiting', reading({ state: 'off' }), { ...listed, pending: true }, 'off'],
		['the list unknown', reading(), { ...listed, devices: null }, 'on'],
		['unknown, and never taken by the server', reading({ unsaved: true }), { ...listed, devices: null }, 'off'],
		['listed after all', reading({ unsaved: true }), listed, 'on'],
	])('this browser, %s', (_, seen, known, expected) => {
		expect(browserState(seen, known)).toBe(expected);
	});

	it('takes the switch the screen holds only while the list is unknown', () => {
		expect(browserState(reading(), { ...listed, devices: null }, false)).toBe('off');
		expect(browserState(reading(), listed, false)).toBe('on');
	});

	it('can be reached with the switch on and a device; unknown is neither', () => {
		expect(reachable(listed)).toBe(true);
		expect(reachable({ ...listed, devices: [] })).toBe(false);
		expect(reachable({ ...listed, on: false })).toBe(false);
		expect(reachable({ ...listed, devices: null })).toBeNull();
	});
});

describe('whether the "Notifications are off" line was drawn last', () => {
	it.each<[string, (r: ReturnType<typeof rig>) => Promise<unknown>]>([
		['another tab signs in as someone else', (r) => r.load({ id: 8 })],
		['this one signs in or out', async () => accountChanged()],
	])('is forgotten when %s', async (_, change) => {
		const r = rig();
		await r.load();
		r.devices.noteLine(true);
		await r.load(); // the same account keeps it
		expect(r.devices.lineShowedLast()).toBe(true);
		await change(r);
		expect(r.devices.lineShowedLast()).toBe(false);
	});
});

describe('the answer about the account', () => {
	it('is unknown after its limit, and takes a late answer', async () => {
		const { devices, me } = rig();
		void getMe();
		await vi.advanceTimersByTimeAsync(READ_LIMIT_MS - 1);
		expect(devices.account.pending).toBe(true);
		await vi.advanceTimersByTimeAsync(1);
		expect(devices.account).toMatchObject({ pending: false, devices: null });
		await me({ push_devices: hashes('E') });
		expect(devices.account.devices).toEqual(hashes('E'));
	});

	it.each([
		['an older server, without the list', { push_devices: undefined }],
		['a server that cannot push', { vapid_public_key: '' }],
	])('is unknown from %s, not empty', async (_, over) => {
		const { devices, load } = rig();
		await load(over);
		expect(devices.account).toMatchObject({ pending: false, devices: null });
	});

	it('says nothing of a signed-out visitor, and reports nothing', async () => {
		const { devices, removes, gets, read } = rig({ 7: ['E'] });
		void getMe();
		await gets[0].answer(new Response('{}', { status: 401 }));
		await read(null);
		expect(reachable(devices.account)).toBeNull();
		expect(removes).toEqual([]);
	});

	it('keeps a write’s answer over a read sent before the write was answered', async () => {
		const r = rig();
		await r.load();
		void getMe();
		const stale = r.gets.at(-1)!;
		const post = r.save('E');
		await post.answer({ id: 7, notifications_on: true, push_devices: hashes('E') });
		await stale.answer(new Response(JSON.stringify(account({ push_devices: [] }))));
		expect(r.devices.account.devices).toEqual(hashes('E'));
	});

	it('asks with a request of its own after a failed write, not one already out', async () => {
		const r = rig();
		void getMe(); // the page's own, still out
		const post = r.save('E');
		await post.fail();
		expect(r.gets).toHaveLength(2);
		await r.me({ push_devices: hashes('E') });
		expect(r.devices.account.devices).toEqual(hashes('E'));
	});

	it('trusts neither of two writes that overlapped, and reads once both are over', async () => {
		const r = rig({ 7: ['gone'] });
		await r.load({ push_devices: hashes('gone') });
		await r.read(null);
		const post = r.save('E');
		expect(post.send).toHaveBeenCalled(); // a different endpoint does not wait
		await post.answer({ id: 7, notifications_on: true, push_devices: hashes('gone', 'E') });
		expect(r.devices.account.devices).toEqual(hashes('gone'));
		await r.removes[0].answer({ id: 7, notifications_on: true, push_devices: [] });
		expect(r.devices.account.devices).toEqual(hashes('gone'));
		expect(r.gets).toHaveLength(3); // after the save, and after the DELETE
		await r.me({ push_devices: hashes('E') });
		expect(r.devices.account.devices).toEqual(hashes('E'));
	});

	it('does not wait on a DELETE that hangs to learn that a save worked', async () => {
		const r = rig({ 7: ['E1'] });
		await r.load({ push_devices: hashes('E1') });
		await r.read(null); // E1 is lost; its DELETE stays out
		await r.devices.change(() =>
			r.save('E2').answer({ id: 7, notifications_on: true, push_devices: hashes('E1', 'E2') }),
		);
		await r.me({ push_devices: hashes('E1', 'E2') });
		expect(browserState(reading({ hash: hash('E2') }), r.devices.account)).toBe('on');
		// And once more when the DELETE is over.
		await r.removes[0].answer({ id: 7, notifications_on: true, push_devices: hashes('E2') });
		expect(r.gets).toHaveLength(3);
	});

	it('takes a lone write’s answer again after two that overlapped', async () => {
		const r = rig();
		await r.load();
		const first = r.save('E');
		const second = r.save('F');
		await first.answer({ id: 7 });
		await second.answer({ id: 7 });
		await r.me({ push_devices: hashes('E', 'F') });
		await r.save('G').answer({ id: 7, notifications_on: true, push_devices: hashes('E', 'F', 'G') });
		expect(r.devices.account.devices).toEqual(hashes('E', 'F', 'G'));
	});

	it('keeps the later read when an earlier one lands after it', async () => {
		const r = rig();
		await r.load();
		void getMe();
		const earlier = r.gets.at(-1)!;
		await r.save('E').fail(); // asks again
		await r.me({ push_devices: hashes('E') });
		await earlier.answer(new Response(JSON.stringify(account({ push_devices: [] }))));
		expect(r.devices.account.devices).toEqual(hashes('E'));
	});

	it('drops a read sent before someone else signed in', async () => {
		const r = rig();
		void getMe();
		const theirs = r.gets[0];
		accountChanged();
		void getMe();
		await r.me({ id: 8, push_devices: hashes('F') });
		await theirs.answer(new Response(JSON.stringify(account({ push_devices: hashes('E') }))));
		expect(r.devices.account.devices).toEqual(hashes('F'));
	});

	it('asks again for the account signed in when an earlier one’s DELETE answers', async () => {
		const r = rig({ 7: ['E'] });
		await r.load({ push_devices: hashes('E') });
		await r.read(null);
		accountChanged();
		void getMe(); // the new account's own read
		const dropped = r.gets.at(-1)!;
		await r.removes[0].answer({ id: 7, notifications_on: true, push_devices: [] });
		await dropped.answer(new Response(JSON.stringify(account({ id: 8, push_devices: hashes('F') }))));
		expect(r.gets).toHaveLength(3);
		await r.me({ id: 8, push_devices: hashes('F') });
		expect(r.devices.account).toMatchObject({ pending: false, devices: hashes('F') });
	});

	it('asks who is signed in after an answer about another account', async () => {
		const r = rig({ 7: ['E'] });
		await r.load({ push_devices: hashes('E') });
		void getMe();
		const dropped = r.gets.at(-1)!;
		await r.read(null);
		await r.removes[0].answer({ id: 8, notifications_on: true, push_devices: [] });
		await dropped.answer(new Response(JSON.stringify(account({ id: 8 }))));
		await r.me({ id: 8, push_devices: hashes('F') });
		expect(r.devices.account.devices).toEqual(hashes('F'));
	});

	it('lets the last answer stand when a read after it fails', async () => {
		const r = rig();
		await r.load({ push_devices: hashes('E') });
		void getMe();
		await r.gets.at(-1)!.fail();
		await r.read(null);
		expect(r.devices.account.devices).toEqual(hashes('E'));
		expect(r.gets).toHaveLength(2);
	});

	it('asks again for an unlisted subscription whose ask failed', async () => {
		const r = rig();
		await r.load({ push_devices: hashes('other') });
		await r.read('E');
		await r.gets.at(-1)!.fail();
		await r.read('E');
		expect(r.gets).toHaveLength(3);
	});

	it('takes a save’s answer without a list as unknown, with the account on', async () => {
		const r = rig();
		await r.load({ notifications_on: false, push_devices: [] });
		await r.save('E').answer({ id: 7 });
		expect(r.devices.account).toMatchObject({ on: true, devices: null });
	});

	it('asks again for an unlisted subscription once per endpoint', async () => {
		const r = rig();
		await r.load({ push_devices: hashes('other') });
		await r.read('E');
		expect(r.gets).toHaveLength(2);
		await r.me({ push_devices: hashes('other') });
		await r.read('E');
		expect(r.gets).toHaveLength(2);
		await r.read('F');
		expect(r.gets).toHaveLength(3);
	});

	it('asks again at the next look while the list is unknown', async () => {
		const r = rig();
		void getMe();
		await r.gets[0].fail();
		await r.read(null);
		expect(r.gets).toHaveLength(2);
	});
});

describe('a lost subscription', () => {
	it.each<[string, string | null, NotificationPermission]>([
		['gone', null, 'granted'],
		['replaced', 'F', 'granted'],
		['no longer permitted', 'E', 'default'],
	])('is reported when it is %s, and forgotten once deleted', async (_, held, permission) => {
		const r = rig({ 7: ['E'] });
		await r.load({ push_devices: hashes('E') });
		await r.read(held, permission);
		expect(r.removes.map((x) => x.endpoint)).toEqual(['E']);
		await r.removes[0].answer({ id: 7, notifications_on: true, push_devices: [] });
		expect(r.memo()).not.toContain('E');
		expect(reachable(r.devices.account)).toBe(false);
	});

	it('is reported when the account answers after the browser was read', async () => {
		const r = rig({ 7: ['E'] });
		await r.read(null);
		expect(r.removes).toEqual([]);
		await r.load({ push_devices: hashes('E') });
		expect(r.removes.map((x) => x.endpoint)).toEqual(['E']);
	});

	it('sends one DELETE at a time, and a failed one only at the next look', async () => {
		const r = rig({ 7: ['E', 'F'] });
		await r.load({ push_devices: hashes('E', 'F') });
		await r.read(null);
		await r.read(null);
		expect(r.removes.map((x) => x.endpoint)).toEqual(['E']);
		await r.removes[0].fail();
		await r.removes[1].fail();
		await r.me({ push_devices: hashes('E', 'F') });
		expect(r.removes.map((x) => x.endpoint)).toEqual(['E', 'F']);
		await r.read(null);
		expect(r.removes).toHaveLength(3);
		expect(r.memo()).toEqual(['E', 'F']);
	});

	it('keeps what it remembers when the answer is another account’s', async () => {
		const r = rig({ 7: ['E'] });
		await r.load({ push_devices: hashes('E') });
		await r.read(null);
		await r.removes[0].answer({ id: 8, notifications_on: true, push_devices: [] });
		expect(r.memo()).toEqual(['E']);
		expect(r.devices.account.devices).toEqual(hashes('E'));
	});

	it('is left alone by another account, which keeps what is remembered', async () => {
		const r = rig({ 7: ['E'] });
		await r.load({ id: 8 });
		await r.read(null);
		expect(r.removes).toEqual([]);
		expect(r.memo()).toEqual(['E']);
	});

	it('still has the first endpoint after a save whose answer was lost and a second tap', async () => {
		const r = rig();
		await r.load();
		await r.save('E1').fail();
		await r.me({ push_devices: hashes('E1') });
		await r.save('E2').answer({ id: 7, notifications_on: true, push_devices: hashes('E1', 'E2') });
		await r.read('E2');
		expect(r.removes.map((x) => x.endpoint)).toEqual(['E1']);
	});

	it('is not reported when another tab saves it while this one is reading', async () => {
		const r = rig();
		await r.load({ push_devices: hashes('E') });
		await r.devices.read(async () => {
			// This read found no subscription; the other tab then subscribes and saves.
			r.stored.set(ENDPOINTS_KEY, JSON.stringify({ 7: ['E'] }));
			return { endpoint: null, hash: null, permission: 'granted' };
		});
		await settle();
		expect(r.removes).toEqual([]);
	});

	it('is not reported when the browser did not answer', async () => {
		const r = rig({ 7: ['E'] });
		await r.load({ push_devices: hashes('E') });
		await r.devices.read(async () => null);
		await settle();
		expect(r.removes).toEqual([]);
	});

	it('is not reported from a reading taken during a change, or before one', async () => {
		const r = rig({ 7: ['E'] });
		await r.load({ push_devices: hashes('E') });
		let done!: (look: BrowserLook) => void;
		const slow = r.devices.read(() => new Promise((resolve) => (done = resolve)));
		await r.devices.change(async () => {
			await r.read(null);
			// Subscribed, and the POST not yet out: nothing to ask the server about.
			await r.read('F');
		});
		done({ endpoint: null, hash: null, permission: 'granted' });
		await slow;
		await settle();
		expect(r.removes).toEqual([]);
		expect(r.gets).toHaveLength(1);
	});

	it('sends no further DELETE once a change to the device has started', async () => {
		const r = rig({ 7: ['E', 'F'] });
		await r.load({ push_devices: hashes('E', 'F') });
		await r.read(null);
		await r.devices.change(async () => {
			await r.removes[0].answer({ id: 7, notifications_on: true, push_devices: hashes('F') });
		});
		expect(r.removes).toHaveLength(1);
	});

	it('remembers an endpoint the list already holds', async () => {
		const r = rig();
		await r.load({ push_devices: hashes('E') });
		await r.read('E');
		expect(r.memo()).toEqual(['E']);
	});

	it('holds a save back for a DELETE of the same endpoint, but not for long', async () => {
		for (const hung of [false, true]) {
			forgetAccountRead();
			const r = rig({ 7: ['E'] });
			await r.load({ push_devices: hashes('E') });
			await r.read('E', 'default');
			const post = r.save('E');
			await settle();
			expect(post.send, 'while the DELETE is out').not.toHaveBeenCalled();
			if (hung) await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS);
			else await r.removes[0].answer({ id: 7, notifications_on: true, push_devices: [] });
			expect(post.send, hung ? 'after the limit' : 'once it has answered').toHaveBeenCalled();
			// Remembered again for this POST, though the DELETE had forgotten it.
			expect(r.memo()).toContain('E');
		}
	});
});
