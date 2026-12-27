import { expect, type Page } from '../fixtures';

/*
 * A headless browser has no push service and the e2e server may have no push keys, so both are
 * stood in: the browser holds a subscription kept across reloads (in sessionStorage, as a real one
 * outlives its page) and the account read is given a key. A device that starts on is saved on the
 * real server, so the server's list holds it: without that a page reads it as off.
 */

export type FakePush = {
	/** The account switched off before the switch went, which no route can set any more. */
	off?: boolean;
};

/** Saves a device for the signed-in account, as the POST a tap makes. */
export async function saveDevice(page: Page, endpoint: string) {
	const res = await page.context().request.post('/api/push-subscriptions', {
		data: { endpoint, keys: { p256dh: 'k', auth: 'a' } },
	});
	expect(res.ok(), 'saving a device failed').toBeTruthy();
}

export const fakeEndpoint = () => `https://push.example.test/${Math.random().toString(36).slice(2)}`;

/** Log in first: a device that starts on is saved for the account signed in. */
export async function fakePush(page: Page, device: 'on' | 'off', account: FakePush = {}): Promise<string> {
	const endpoint = fakeEndpoint();
	if (device === 'on') await saveDevice(page, endpoint);
	await page.addInitScript(
		({ start, endpoint }) => {
			const SUB = 'fake-push-subscription';
			const ALLOWED = 'fake-push-allowed';
			// Once: a later load finds the browser as the test left it.
			if (!sessionStorage.getItem('fake-push-started')) {
				sessionStorage.setItem('fake-push-started', '1');
				if (start === 'on') {
					sessionStorage.setItem(SUB, endpoint);
					sessionStorage.setItem(ALLOWED, '1');
				}
			}
			Object.defineProperty(Notification, 'permission', {
				configurable: true,
				get: () => (sessionStorage.getItem(ALLOWED) ? 'granted' : 'default'),
			});
			Notification.requestPermission = async () => {
				sessionStorage.setItem(ALLOWED, '1');
				return 'granted' as NotificationPermission;
			};
			const make = (at: string) =>
				({
					endpoint: at,
					toJSON: () => ({ endpoint: at, keys: { p256dh: 'k', auth: 'a' } }),
					unsubscribe: async () => {
						sessionStorage.removeItem(SUB);
						return true;
					},
				}) as unknown as PushSubscription;
			PushManager.prototype.getSubscription = async () => {
				const held = sessionStorage.getItem(SUB);
				return held ? make(held) : null;
			};
			PushManager.prototype.subscribe = async () => {
				const fresh = `https://push.example.test/${Math.random().toString(36).slice(2)}`;
				sessionStorage.setItem(SUB, fresh);
				return make(fresh);
			};
		},
		{ start: device, endpoint },
	);
	await page.route('**/api/accounts/me', async (route) => {
		if (route.request().method() !== 'GET') return route.fallback();
		const res = await route.fetch();
		const json = await res.json();
		json.vapid_public_key = 'BAAAAAAA';
		if (account.off) json.notifications_on = false;
		await route.fulfill({ response: res, json });
	});
	return endpoint;
}

/** The browser gives its subscription up without telling the server, as Android does when the
 *  installed app is first opened. */
export async function loseSubscription(page: Page) {
	await page.evaluate(() => sessionStorage.removeItem('fake-push-subscription'));
}

/** A server that cannot push, whatever the e2e server is set up with: no "Notifications are off"
 *  line, and the tables' bells as they are with no device asked about. */
export async function noPushKeys(page: Page) {
	await page.route('**/api/accounts/me', async (route) => {
		if (route.request().method() !== 'GET') return route.fallback();
		const res = await route.fetch();
		await route.fulfill({ response: res, json: { ...(await res.json()), vapid_public_key: '', push_devices: [] } });
	});
}
