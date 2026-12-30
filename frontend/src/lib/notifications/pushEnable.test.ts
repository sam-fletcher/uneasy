import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * enablePush and renewPush ("Try again") over a stand-in browser: which
 * subscription each saves, and what is left behind when the server does not take
 * it.
 */

const api = vi.hoisted(() => ({
	createPushSubscription: vi.fn(),
	deletePushSubscription: vi.fn(),
	// Read before a subscription is given up, and after a save that failed.
	getMe: vi.fn(async (): Promise<unknown> => null),
}));
vi.mock('#lib/api/index.js', () => api);

/** The endpoint of the first subscription the stand-in browser holds, and of the next. */
const FIRST = 'https://push.example.test/device';
const SECOND = 'https://push.example.test/device-2';

/** A browser with permission granted, holding `held` as its subscription. `refuses` is how it says
 *  no to giving one up: it answers false, or it throws. `noNew` fails every subscribe. */
function browser({
	held = false,
	refuses,
	noNew = false,
}: { held?: boolean; refuses?: 'false' | 'throws'; noNew?: boolean } = {}) {
	let sub: { endpoint: string } | null = null;
	let made = 0;
	const make = () => {
		const endpoint = made++ === 0 ? FIRST : `${FIRST}-${made}`;
		return {
			endpoint,
			toJSON: () => ({ endpoint }),
			unsubscribe: async () => {
				if (refuses === 'throws') throw new Error('push service unavailable');
				if (!refuses) sub = null;
				return !refuses;
			},
		};
	};
	if (held) sub = make();
	const pushManager = {
		getSubscription: async () => sub,
		subscribe: async () => {
			if (noNew) throw new Error('push service error');
			return (sub = make());
		},
	};
	vi.stubGlobal('navigator', {
		userAgent: 'test',
		platform: 'test',
		serviceWorker: { ready: Promise.resolve({ pushManager }) },
	});
	vi.stubGlobal('window', { PushManager: {}, Notification: {} });
	vi.stubGlobal('Notification', { permission: 'granted', requestPermission: async () => 'granted' });
	// Another tab replacing the subscription. As in Chromium, `unsubscribe` on an older object takes
	// whatever is held.
	const replace = () => void (sub = make());
	return { subscribed: () => sub !== null, endpoint: () => sub?.endpoint, replace, pushManager };
}

// push.ts remembers a subscription it could not undo, so each case loads its own.
let push: typeof import('./push');
let devices: typeof import('./pushDevices');
beforeEach(async () => {
	vi.resetModules();
	vi.resetAllMocks();
	api.getMe.mockResolvedValue(null);
	push = await import('./push');
	devices = await import('./pushDevices');
});

/** What this browser reads as while the server's list is unknown. */
const reads = async (reading?: Awaited<ReturnType<typeof push.readPush>>) =>
	devices.browserState(reading ?? (await push.readPush()), { pending: false, on: true, devices: null });
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('enablePush when saving the subscription fails', () => {
	it('undoes the subscription it made, so the device reads off, after a reload too', async () => {
		const device = browser();
		api.createPushSubscription.mockRejectedValue(new Error('no'));
		await expect(push.enablePush('AAAA')).rejects.toThrow('no');
		expect(device.subscribed()).toBe(false);
		expect(await reads()).toBe('off');
	});

	it.each(['false', 'throws'] as const)(
		'still reads off when the browser will not undo it (%s), and on once a retry is saved',
		async (refuses) => {
			const device = browser({ refuses });
			api.createPushSubscription.mockRejectedValueOnce(new Error('no'));
			// The save's own failure is what is reported, not the undo's.
			await expect(push.enablePush('AAAA')).rejects.toThrow('no');
			expect(device.subscribed()).toBe(true);
			expect(await reads()).toBe('off');
			api.createPushSubscription.mockResolvedValue({});
			expect(await reads(await push.enablePush('AAAA'))).toBe('on');
			expect(await reads()).toBe('on');
		},
	);

	it('keeps a subscription that was there before the tap', async () => {
		const device = browser({ held: true });
		api.createPushSubscription.mockRejectedValue(new Error('no'));
		await expect(push.enablePush('AAAA')).rejects.toThrow('no');
		expect(device.subscribed()).toBe(true);
	});
});

/** The server's answer to a read of account `id`, holding `push_devices`. */
const accountWith = (push_devices: string[] | undefined, { id = 7, on = true } = {}) => ({
	id,
	username: 'alice',
	email: null,
	notifications_on: on,
	has_password: true,
	vapid_public_key: 'key',
	push_devices,
});

/** Signs account 7 in, with a place to remember endpoints: `remembered` is what it starts with.
 *  Every later read answers the same, until a test says otherwise. Returns what is stored there.
 *  `answer` reads the account again. */
function signedIn(
	push_devices: string[] | undefined,
	{ remembered, on = true }: { remembered?: Record<string, string[]>; on?: boolean } = {},
) {
	const stored = new Map<string, string>();
	if (remembered) stored.set(devices.ENDPOINTS_KEY, JSON.stringify(remembered));
	Object.assign(window, {
		localStorage: {
			getItem: (k: string) => stored.get(k) ?? null,
			setItem: (k: string, v: string) => void stored.set(k, v),
		},
	});
	const answer = (list: string[] | undefined) => {
		const account = accountWith(list, { on });
		devices.pushDevices.accountRead().answered(account);
		api.getMe.mockResolvedValue(account);
	};
	answer(push_devices);
	return Object.assign(() => stored.get(devices.ENDPOINTS_KEY) ?? '', { answer });
}

/** The endpoints saved, in order. */
const saved = () => api.createPushSubscription.mock.calls.map(([sub]) => sub.endpoint);

describe('enablePush over a subscription already held', () => {
	it('gives up one the server does not hold, and saves a new one', async () => {
		const device = browser({ held: true });
		signedIn([]);
		api.createPushSubscription.mockResolvedValue({});

		await push.enablePush('AAAA');

		expect(saved()).toEqual([SECOND]);
		expect(device.endpoint()).toBe(SECOND);
	});

	it('saves it as it is when the account, read again, turns out to hold it', async () => {
		const device = browser({ held: true });
		signedIn([]);
		api.getMe.mockResolvedValue(accountWith([(await push.hashEndpoint(FIRST))!]));
		api.createPushSubscription.mockResolvedValue({});

		await push.enablePush('AAAA');

		expect(saved()).toEqual([FIRST]);
		expect(device.endpoint()).toBe(FIRST);
	});

	it('saves it as it is when the account, read again, could not list the devices', async () => {
		const device = browser({ held: true });
		signedIn([]);
		api.getMe.mockResolvedValue(accountWith(undefined));
		api.createPushSubscription.mockResolvedValue({});

		await push.enablePush('AAAA');

		expect(saved()).toEqual([FIRST]);
		expect(device.endpoint()).toBe(FIRST);
	});

	it('saves the one another tab put in its place while the account was read, giving nothing up', async () => {
		const device = browser({ held: true });
		signedIn([]);
		api.getMe.mockImplementation(async () => (device.replace(), accountWith([])));
		api.createPushSubscription.mockResolvedValue({});

		await push.enablePush('AAAA');

		expect(saved()).toEqual([SECOND]);
		expect(device.endpoint()).toBe(SECOND);
	});

	it("keeps another tab's subscription when saving it fails", async () => {
		const device = browser({ held: true });
		signedIn([]);
		api.getMe.mockImplementationOnce(async () => (device.replace(), accountWith([])));
		api.createPushSubscription.mockRejectedValue(new Error('no'));

		await expect(push.enablePush('AAAA')).rejects.toThrow('no');

		expect(device.endpoint()).toBe(SECOND);
	});

	it.each([
		['fails', () => api.getMe.mockRejectedValue(new Error('offline'))],
		['says signed out', () => api.getMe.mockResolvedValue(null)],
		["is another account's", () => api.getMe.mockResolvedValue(accountWith([], { id: 8 }))],
	])('leaves the device alone when reading the account again %s', async (_, readGoes) => {
		const device = browser({ held: true });
		signedIn([]);
		readGoes();

		await expect(push.enablePush('AAAA')).rejects.toThrow();

		expect(device.endpoint()).toBe(FIRST);
		expect(saved()).toEqual([]);
	});

	/** A tap whose read of the account is left for the test to answer. */
	async function tapAwaitingTheRead() {
		vi.useFakeTimers();
		const device = browser({ held: true });
		signedIn([]);
		let answer!: (account: unknown) => void;
		// Not "once", and waited for on this module's own method: an earlier case's last read of the
		// browser can still call getMe.
		api.getMe.mockReturnValue(new Promise((resolve) => (answer = resolve)));
		const read = vi.spyOn(devices.pushDevices, 'readAccount');
		const failed = expect(push.enablePush('AAAA')).rejects.toThrow('too slow');
		await vi.waitFor(() => expect(read).toHaveBeenCalled());
		return { device, failed, answer: () => answer(accountWith([])) };
	}

	it('leaves the device alone when the account does not answer in time, and after it does', async () => {
		const { device, failed, answer } = await tapAwaitingTheRead();

		await vi.advanceTimersByTimeAsync(devices.READ_LIMIT_MS);
		await failed;
		answer();
		await vi.advanceTimersByTimeAsync(0);

		expect(device.endpoint()).toBe(FIRST);
		expect(saved()).toEqual([]);
	});

	it('leaves the device alone when a late answer arrives ahead of the timer, as after sleep', async () => {
		const { device, failed, answer } = await tapAwaitingTheRead();

		vi.setSystemTime(Date.now() + devices.READ_LIMIT_MS);
		answer();
		await failed;

		expect(device.endpoint()).toBe(FIRST);
		expect(saved()).toEqual([]);
	});

	it.each([
		['the list is unknown', async () => signedIn(undefined)],
		[
			'the server holds it, the account switched off',
			async () => signedIn([(await push.hashEndpoint(FIRST))!], { on: false }),
		],
		['another account of this browser saved it', async () => signedIn([], { remembered: { 9: [FIRST] } })],
	])('saves it as it is when %s', async (_, account) => {
		const device = browser({ held: true });
		await account();
		api.createPushSubscription.mockResolvedValue({});

		await push.enablePush('AAAA');

		expect(saved()).toEqual([FIRST]);
		expect(device.endpoint()).toBe(FIRST);
	});

	it.each(['false', 'throws'] as const)('saves it when the browser will not give it up (%s)', async (refuses) => {
		browser({ held: true, refuses });
		signedIn([]);
		api.createPushSubscription.mockResolvedValue({});

		await push.enablePush('AAAA');

		expect(saved()).toEqual([FIRST]);
	});

	it('reads off, and has the old one deleted, when no new one can be made', async () => {
		browser({ held: true, noNew: true });
		signedIn([]);
		api.deletePushSubscription.mockResolvedValue({});

		await expect(push.enablePush('AAAA')).rejects.toThrow('push service error');

		expect(await reads()).toBe('off');
		await vi.waitFor(() => expect(api.deletePushSubscription).toHaveBeenCalledWith(FIRST));
	});

	it('undoes the new one when it cannot be saved', async () => {
		const device = browser({ held: true });
		signedIn([]);
		api.createPushSubscription.mockRejectedValue(new Error('no'));

		await expect(push.enablePush('AAAA')).rejects.toThrow('no');

		expect(device.subscribed()).toBe(false);
	});

	it("no longer counts it as another account's once this one has saved it", async () => {
		browser({ held: true });
		const account = signedIn([], { remembered: { 9: [FIRST] } });
		api.createPushSubscription.mockResolvedValue({});
		await push.enablePush('AAAA');

		// The server has since dropped it.
		account.answer([]);
		await push.enablePush('AAAA');

		expect(saved()).toEqual([FIRST, SECOND]);
	});

	it.each([
		['the save fails', () => api.createPushSubscription.mockRejectedValue(new Error('no'))],
		["the answer is another account's", () => api.createPushSubscription.mockResolvedValue({ id: 9 })],
	])("goes on counting it as another account's when %s", async (_, saveGoes) => {
		browser({ held: true });
		const memo = signedIn([], { remembered: { 9: [FIRST] } });
		saveGoes();

		await push.enablePush('AAAA').catch(() => {});

		expect(JSON.parse(memo())[9]).toEqual([FIRST]);
	});

	it('goes on remembering it for the account that saved it', async () => {
		browser();
		const memo = signedIn([]);
		api.createPushSubscription.mockResolvedValue({});

		await push.enablePush('AAAA');

		expect(JSON.parse(memo())[7]).toEqual([FIRST]);
	});

	it('is not judged spent where its endpoint could not be hashed', () => {
		browser({ held: true });
		signedIn([]);

		expect(devices.pushDevices.spent(FIRST, null)).toBe(false);
	});
});

describe('renewPush, "Try again"', () => {
	/** As account 7, for the test "t". */
	const renew = ({ account = 7, late = () => {} } = {}) => push.renewPush('AAAA', account, 't', late);
	const listed = async (...endpoints: string[]) =>
		Promise.all(endpoints.map(async (e) => (await push.hashEndpoint(e))!));

	/** Holds `method` back until `release` is called. */
	function hold(device: ReturnType<typeof browser>, method: 'getSubscription' | 'subscribe') {
		let release!: () => void;
		const gate = new Promise<void>((resolve) => (release = resolve));
		// Either method, so the pair is typed loosely.
		const manager = device.pushManager as Record<typeof method, () => Promise<unknown>>;
		const run = manager[method];
		const called = vi.fn();
		manager[method] = async () => {
			called();
			await gate;
			return run();
		};
		return { called, release };
	}

	it('saves a new subscription in place of the old, asking for the test, and forgets the old', async () => {
		const device = browser({ held: true });
		const memo = signedIn(await listed(FIRST), { remembered: { 7: [FIRST] } });
		api.createPushSubscription.mockResolvedValue({ id: 7, test: 'sending', push_devices: await listed(SECOND) });

		const { renewal, reading } = await renew();

		expect(renewal).toBe('sending');
		expect(api.createPushSubscription.mock.calls).toEqual([[expect.anything(), { old_endpoint: FIRST, test_id: 't' }]]);
		expect(saved()).toEqual([SECOND]);
		expect(device.endpoint()).toBe(SECOND);
		expect(await reads(reading!)).toBe('on');
		expect(JSON.parse(memo())[7]).toEqual([SECOND]);
		await push.readPush();
		expect(api.deletePushSubscription).not.toHaveBeenCalled();
	});

	it.each(['limited', 'unavailable'] as const)('passes on that the test is %s', async (test) => {
		browser({ held: true });
		signedIn(await listed(FIRST));
		api.createPushSubscription.mockResolvedValue({ test });

		expect((await renew()).renewal).toBe(test);
	});

	it('subscribes and saves where the browser holds none', async () => {
		browser();
		signedIn([]);
		api.createPushSubscription.mockResolvedValue({});

		await renew();

		expect(api.createPushSubscription.mock.calls).toEqual([[expect.anything(), { test_id: 't' }]]);
		expect(saved()).toEqual([FIRST]);
	});

	it.each(['default', 'denied'])('touches nothing where permission is %s', async (permission) => {
		const device = browser({ held: true });
		signedIn([]);
		vi.stubGlobal('Notification', { permission });

		expect((await renew()).renewal).toBe('blocked');

		expect(device.endpoint()).toBe(FIRST);
		expect(api.getMe).not.toHaveBeenCalled();
	});

	it.each([
		['the account read fails', () => api.getMe.mockRejectedValue(new Error('offline')), 7],
		['the page is signed out', () => api.getMe.mockResolvedValue(null), 7],
		['another account has signed in', () => api.getMe.mockResolvedValue(accountWith([], { id: 8 })), 7],
		['the screen is another account’s', () => {}, 8],
	])('gives nothing up when %s', async (_, readGoes, account) => {
		const device = browser({ held: true });
		signedIn([]);
		readGoes();

		await expect(renew({ account })).rejects.toThrow();

		expect(device.endpoint()).toBe(FIRST);
		expect(saved()).toEqual([]);
	});

	it('gives nothing up, and says so, when another tab replaced it during the read', async () => {
		const device = browser({ held: true });
		signedIn([]);
		// On this module's own method: an earlier case's last read of the browser can still call getMe.
		const read = devices.pushDevices.readAccount;
		vi.spyOn(devices.pushDevices, 'readAccount').mockImplementation(() => (device.replace(), read()));

		expect((await renew()).renewal).toBe('replaced');

		expect(device.endpoint()).toBe(SECOND);
		expect(saved()).toEqual([]);
	});

	it.each(['false', 'throws'] as const)('stops where the browser keeps the old one (%s)', async (refuses) => {
		const device = browser({ held: true, refuses });
		signedIn(await listed(FIRST));

		await expect(renew()).rejects.toThrow();

		expect(device.endpoint()).toBe(FIRST);
		expect(saved()).toEqual([]);
	});

	it('has the old one deleted when no new one can be made', async () => {
		browser({ held: true, noNew: true });
		signedIn(await listed(FIRST));
		api.deletePushSubscription.mockResolvedValue({});

		await expect(renew()).rejects.toThrow('push service error');

		await vi.waitFor(() => expect(api.deletePushSubscription).toHaveBeenCalledWith(FIRST));
	});

	it('keeps the new one when it cannot be saved, reading off, for "Turn both on" to save', async () => {
		const device = browser({ held: true });
		signedIn(await listed(FIRST));
		api.createPushSubscription.mockRejectedValueOnce(new Error('no'));
		// The list comes back with the DELETE of the old one, and lists neither.
		api.deletePushSubscription.mockResolvedValue({ id: 7, notifications_on: true, push_devices: [] });

		await expect(renew()).rejects.toThrow('no');

		expect(device.endpoint()).toBe(SECOND);
		expect(await reads()).toBe('off');
		// The server still has the old row, as far as the page knows.
		await vi.waitFor(() => expect(api.deletePushSubscription).toHaveBeenCalledWith(FIRST));
		api.createPushSubscription.mockResolvedValue({});
		expect(await reads(await push.enablePush('AAAA'))).toBe('on');
		expect(saved()).toEqual([SECOND, SECOND]);
	});

	it('gives up one whose save landed, only its answer lost, once the push service has dropped it', async () => {
		const device = browser({ held: true });
		const account = signedIn(await listed(FIRST));
		api.createPushSubscription.mockRejectedValueOnce(new Error('lost'));
		// The server did save it, and deleted the old one.
		api.deletePushSubscription.mockResolvedValue({ id: 7, notifications_on: true, push_devices: await listed(SECOND) });
		await expect(renew()).rejects.toThrow('lost');
		await vi.waitFor(() => expect(api.deletePushSubscription).toHaveBeenCalled());
		account.answer(await listed(SECOND));
		await vi.waitFor(async () => expect(await reads()).toBe('on'));

		// Later the server drops it.
		account.answer([]);
		api.createPushSubscription.mockResolvedValue({});
		await push.enablePush('AAAA');

		expect(device.endpoint()).not.toBe(SECOND);
		expect(saved().at(-1)).toBe(device.endpoint());
	});

	it('stops waiting for the browser after the save, and says when it answers', async () => {
		vi.useFakeTimers();
		const device = browser({ held: true });
		signedIn(await listed(FIRST));
		let release!: () => void;
		const gate = new Promise<void>((resolve) => (release = resolve));
		api.createPushSubscription.mockImplementation(async () => {
			// The browser stops answering from here.
			const run = device.pushManager.getSubscription;
			device.pushManager.getSubscription = async () => {
				await gate;
				return run();
			};
			return {};
		});
		const late = vi.fn();
		const done = renew({ late });
		await vi.waitFor(() => expect(api.createPushSubscription).toHaveBeenCalled());

		await vi.advanceTimersByTimeAsync(devices.READ_LIMIT_MS);

		expect(await done).toEqual({ renewal: 'sending', reading: null });
		expect(late).not.toHaveBeenCalled();
		release();
		await vi.waitFor(() => expect(late).toHaveBeenCalled());
	});

	/** A renewal held at `method`, on fake timers. */
	async function heldAt(method: 'getSubscription' | 'subscribe') {
		vi.useFakeTimers();
		const device = browser({ held: true });
		signedIn(await listed(FIRST));
		const gate = hold(device, method);
		const late = vi.fn();
		const failed = expect(renew({ late })).rejects.toThrow('too long');
		await vi.waitFor(() => expect(gate.called).toHaveBeenCalled());
		return { device, late, failed, release: gate.release };
	}

	it('gives nothing up once it has been given up on', async () => {
		const { device, late, failed, release } = await heldAt('getSubscription');

		await vi.advanceTimersByTimeAsync(push.SWAP_LIMIT_MS);
		await failed;
		release();

		await vi.waitFor(() => expect(late).toHaveBeenCalled());
		expect(device.endpoint()).toBe(FIRST);
		expect(saved()).toEqual([]);
	});

	it('gives nothing up after a sleep past the limit, ahead of the timer', async () => {
		const { device, release } = await (async () => {
			vi.useFakeTimers();
			const device = browser({ held: true });
			signedIn(await listed(FIRST));
			return { device, ...hold(device, 'getSubscription') };
		})();
		const failed = expect(renew()).rejects.toThrow('Too late');
		await vi.advanceTimersByTimeAsync(0);

		vi.setSystemTime(Date.now() + push.SWAP_LIMIT_MS);
		release();

		await failed;
		expect(device.endpoint()).toBe(FIRST);
		expect(saved()).toEqual([]);
	});

	it('goes on to the save once the old one is given up, and says when it has', async () => {
		const { device, late, failed, release } = await heldAt('subscribe');
		api.createPushSubscription.mockResolvedValue({});

		await vi.advanceTimersByTimeAsync(push.SWAP_LIMIT_MS);
		await failed;
		expect(late).not.toHaveBeenCalled();
		release();

		await vi.waitFor(() => expect(late).toHaveBeenCalled());
		expect(saved()).toEqual([SECOND]);
		expect(device.endpoint()).toBe(SECOND);
	});

	it('reads the new one off while its save is out, though the list is unknown', async () => {
		vi.useFakeTimers();
		browser({ held: true });
		signedIn(await listed(FIRST));
		api.createPushSubscription.mockReturnValue(new Promise(() => {}));
		const failed = expect(renew()).rejects.toThrow('too long');
		await vi.waitFor(() => expect(api.createPushSubscription).toHaveBeenCalled());

		await vi.advanceTimersByTimeAsync(push.SWAP_LIMIT_MS);
		await failed;

		expect(await reads()).toBe('off');
	});
});

describe('a DELETE that failed', () => {
	it('is sent again later though the list was unknown: the endpoint was remembered first', async () => {
		browser({ held: true });
		const memo = signedIn(undefined);
		api.deletePushSubscription.mockRejectedValue(new Error('lost'));

		await expect(push.disablePush()).rejects.toThrow('lost');

		expect(memo()).toContain('https://push.example.test/device');
	});
});

describe('a save that failed', () => {
	it('is followed at once by a DELETE, for the subscription it made and undid', async () => {
		browser();
		signedIn([]);
		api.createPushSubscription.mockRejectedValue(new Error('lost'));
		api.deletePushSubscription.mockResolvedValue({ id: 7, notifications_on: true, push_devices: [] });

		await expect(push.enablePush('AAAA')).rejects.toThrow('lost');

		await vi.waitFor(() => expect(api.deletePushSubscription).toHaveBeenCalledWith('https://push.example.test/device'));
	});
});
