import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * enablePush over a stand-in browser: what is left behind when the server does
 * not take the subscription. Both the Profile and the lobby turn a device on
 * through it.
 */

const api = vi.hoisted(() => ({ createPushSubscription: vi.fn(), deletePushSubscription: vi.fn() }));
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
beforeEach(async () => {
	vi.resetModules();
	vi.resetAllMocks();
	push = await import('./push');
});
afterEach(() => vi.unstubAllGlobals());

describe('enablePush when saving the subscription fails', () => {
	it('undoes the subscription it made, so the device reads off, after a reload too', async () => {
		const device = browser();
		api.createPushSubscription.mockRejectedValue(new Error('no'));
		await expect(push.enablePush('AAAA')).rejects.toThrow('no');
		expect(device.subscribed()).toBe(false);
		expect(await push.getPushState()).toBe('off');
	});

	it.each(['false', 'throws'] as const)(
		'still reads off when the browser will not undo it (%s), and on once a retry is saved',
		async (refuses) => {
			const device = browser({ refuses });
			api.createPushSubscription.mockRejectedValueOnce(new Error('no'));
			// The save's own failure is what is reported, not the undo's.
			await expect(push.enablePush('AAAA')).rejects.toThrow('no');
			expect(device.subscribed()).toBe(true);
			expect(await push.getPushState()).toBe('off');
			api.createPushSubscription.mockResolvedValue({});
			expect(await push.enablePush('AAAA')).toBe('on');
			expect(await push.getPushState()).toBe('on');
		},
	);

	it('keeps a subscription that was there before the tap', async () => {
		const device = browser({ held: true });
		api.createPushSubscription.mockRejectedValue(new Error('no'));
		await expect(push.enablePush('AAAA')).rejects.toThrow('no');
		expect(device.subscribed()).toBe(true);
	});
});
