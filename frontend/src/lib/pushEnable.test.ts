import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * enablePush over a stand-in browser: what is left behind when the server does
 * not take the subscription. Both the Profile and the lobby turn a device on
 * through it.
 */

const api = vi.hoisted(() => ({
	createPushSubscription: vi.fn(),
	deletePushSubscription: vi.fn(),
	// A save that failed is followed by a read of the account.
	getMe: vi.fn(async () => null),
}));
vi.mock('./api', () => api);

/** A browser with permission granted, holding `held` as its subscription. `refuses` is how it says
 *  no to giving one up: it answers false, or it throws. */
function browser({ held = false, refuses }: { held?: boolean; refuses?: 'false' | 'throws' } = {}) {
	let sub: object | null = null;
	const make = () => ({
		endpoint: 'https://push.example.test/device',
		toJSON: () => ({}),
		unsubscribe: async () => {
			if (refuses === 'throws') throw new Error('push service unavailable');
			if (!refuses) sub = null;
			return !refuses;
		},
	});
	if (held) sub = make();
	const pushManager = {
		getSubscription: async () => sub,
		subscribe: async () => (sub = make()),
	};
	vi.stubGlobal('navigator', {
		userAgent: 'test',
		platform: 'test',
		serviceWorker: { ready: Promise.resolve({ pushManager }) },
	});
	vi.stubGlobal('window', { PushManager: {}, Notification: {} });
	vi.stubGlobal('Notification', { permission: 'granted', requestPermission: async () => 'granted' });
	return { subscribed: () => sub !== null };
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
afterEach(() => vi.unstubAllGlobals());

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

/** Signs account 7 in, with a place to remember endpoints. Returns what is stored there. */
function signedIn(push_devices: string[] | undefined) {
	const stored = new Map<string, string>();
	Object.assign(window, {
		localStorage: {
			getItem: (k: string) => stored.get(k) ?? null,
			setItem: (k: string, v: string) => void stored.set(k, v),
		},
	});
	devices.pushDevices.accountRead().answered({
		id: 7,
		username: 'alice',
		email: null,
		notifications_on: true,
		has_password: true,
		vapid_public_key: 'key',
		push_devices,
	});
	return () => stored.get(devices.ENDPOINTS_KEY) ?? '';
}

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
