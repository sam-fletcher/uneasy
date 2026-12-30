import { test, expect, type Browser, type Page } from './fixtures';
import { deleteGame, visitTable } from './helpers';
import { E2E } from './baseUrl';
import {
	ANDROID_CHROME,
	IPHONE_FIREFOX,
	IPHONE_SAFARI_26,
	MAC_CHROME,
} from '../../src/lib/notifications/userAgentFixture';
import type { Device } from '../../src/lib/notifications/push';

// What the Profile's Notifications section and the lobby's row say about this device (DECISIONS,
// "Notification help"), at the phone size. A browser is faked by its user agent and by the things
// lib/notifications/push.ts reads: no test browser is a Safari, so this cannot show what a real one does.

const PHONE = { width: 375, height: 812 };
// Where the top of Safari's share sheet comes on a 375×812 iPhone, in CSS px (read off a screenshot
// of the iOS 27.2 simulator).
const SAFARI_SHEET_TOP = 437;

const created: number[] = [];
test.afterEach(async ({ request }) => {
	while (created.length) await deleteGame(request, created.pop()!);
});

const name = () => `ps${Math.random().toString(36).slice(2, 6)}`;

type Push = {
	/** 'default' has not been asked. */
	permission?: NotificationPermission;
	/** What the browser's prompt is answered with; 'default' is closed without an answer. */
	answer?: NotificationPermission;
	/** The browser has no push at all. */
	none?: boolean;
	/** Subscribing fails as Brave does with its Google push setting off. */
	fails?: boolean;
	/** The server has no push keys. */
	noKeys?: boolean;
};

/** A phone-sized page of a browser that says it is `device`, logged in as a new account. */
async function open(browser: Browser, device: Device, push: Push = {}): Promise<Page> {
	const ctx = await browser.newContext({
		baseURL: E2E,
		viewport: PHONE,
		userAgent: device.ua,
		hasTouch: device.touchPoints > 0,
	});
	await ctx.addInitScript(
		({ device, push }) => {
			Object.defineProperty(navigator, 'maxTouchPoints', { get: () => device.touchPoints });
			if (device.standalone) Object.defineProperty(navigator, 'standalone', { get: () => true });
			if (push.none) {
				delete (window as unknown as { PushManager?: unknown }).PushManager;
				return;
			}
			let permission = push.permission ?? 'default';
			Object.defineProperty(Notification, 'permission', { configurable: true, get: () => permission });
			Notification.requestPermission = () => Promise.resolve((permission = push.answer ?? 'default'));
			PushManager.prototype.getSubscription = () => Promise.resolve(null);
			PushManager.prototype.subscribe = () =>
				Promise.reject(new DOMException('Registration failed - push service error', 'AbortError'));
		},
		{ device, push },
	);
	const page = await ctx.newPage();
	// A headless server may have no push key, or one of its own.
	await page.route('**/api/accounts/me', async (route) => {
		const res = await route.fetch();
		await route.fulfill({
			response: res,
			json: { ...(await res.json()), vapid_public_key: push.noKeys ? '' : 'BAAAAAAA' },
		});
	});
	expect((await ctx.request.post(`/api/dev/login?username=${name()}`)).ok(), 'dev-login failed').toBeTruthy();
	return page;
}

const section = (page: Page) => page.locator('section', { has: page.locator('#notifications') });
const lobbyRow = (page: Page) => page.locator('.checklist-row', { has: page.locator('#lobby-push-body') });
const rowHead = (page: Page) => page.getByRole('button', { name: /^(Turn on notifications|Add to your Home Screen)/ });
const word = (page: Page) => rowHead(page).locator('.status-word');

/** A new table of this account's, in its lobby, with the notification row opened. */
async function openLobby(page: Page) {
	const { game } = await (await page.context().request.post('/api/tables')).json();
	created.push(game.id);
	await visitTable(page, game.id);
	await rowHead(page).click();
}

test('a failed push-state read does not escape the profile load', async ({ page }) => {
	await page.addInitScript(() => {
		const w = window as unknown as { __pushReads: number };
		w.__pushReads = 0;
		PushManager.prototype.getSubscription = () => {
			w.__pushReads++;
			return Promise.reject(new Error('push service unavailable'));
		};
	});

	const username = name();
	const login = await page.context().request.post(`/api/dev/login?username=${username}`);
	expect(login.ok(), 'dev-login failed').toBeTruthy();

	await page.goto('/profile');
	await expect(page.getByText(username).first()).toBeVisible();

	// The stub ran, so the rejecting read was really on the page's path.
	await expect
		.poll(() => page.evaluate(() => (window as unknown as { __pushReads: number }).__pushReads))
		.toBeGreaterThan(0);
	// Nothing was ever read, so the section offers to turn the device on rather than stay blank.
	await expect(page.getByText('Reminders: Off')).toBeVisible();
});

test("off: both screens offer the button, and say when the browser's prompt is closed", async ({ browser }) => {
	const page = await open(browser, ANDROID_CHROME);
	await page.goto('/profile');
	await expect(section(page)).toContainText('Off on this device');
	const nothing = 'Nothing changed. You can try again.';
	const both = section(page).getByRole('button', { name: 'Turn both on' });
	await expect(section(page)).not.toContainText(nothing);
	await both.click();
	await expect(section(page).getByRole('status')).toHaveText(nothing);
	await expect(both).toBeEnabled();

	await openLobby(page);
	await expect(word(page)).toHaveText('off');
	await expect(lobbyRow(page)).toContainText("Notifications We'll tell you when it's your move.");
	await expect(lobbyRow(page)).not.toContainText(nothing);
	const on = page.getByRole('button', { name: 'Turn on', exact: true });
	expect(Math.round((await on.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
	await on.click();
	await expect(lobbyRow(page).getByRole('status')).toHaveText(nothing);
});

test('blocked: both screens show the steps for this browser', async ({ browser }) => {
	const page = await open(browser, ANDROID_CHROME, { permission: 'denied' });
	const steps = async (within: ReturnType<typeof section>) => {
		await expect(within).toContainText('Notifications are blocked. To allow them:');
		await expect(within.locator('ol li')).toHaveText([
			/Site\s+information,\s+left\s+of\s+the\s+web\s+address/,
			/Permissions/,
			/Notifications\s+on/,
		]);
		await expect(within.getByRole('button', { name: /^Turn (both )?on$/ })).toHaveCount(0);
	};
	await page.goto('/profile');
	await steps(section(page));
	await openLobby(page);
	await expect(word(page)).toHaveText('blocked');
	await steps(lobbyRow(page));
});

test("an iPhone in Safari: the list stands above Safari's sheet, and the lobby says to add the app", async ({
	browser,
}) => {
	const page = await open(browser, IPHONE_SAFARI_26);
	await page.goto('/profile#notifications');
	const list = section(page).locator('ol');
	await expect(section(page)).toContainText('Add to your Home Screen to get notifications:');
	await expect(list.locator('li')).toHaveCount(6);
	await expect(section(page).getByRole('button')).toHaveCount(0);
	const box = (await list.boundingBox())!;
	expect(box.y, 'scrolled to the section').toBeGreaterThanOrEqual(0);
	expect(box.y + box.height).toBeLessThan(SAFARI_SHEET_TOP);

	await openLobby(page);
	await expect(rowHead(page)).toContainText("Add to your Home Screen To hear when it's your move.");
	await expect(word(page)).toHaveCount(0);
	await expect(lobbyRow(page).locator('ol li')).toHaveCount(6);
	await expect(lobbyRow(page)).not.toContainText('to get notifications');
});

test('another browser on an iPhone is sent to Safari, with the address to copy', async ({ browser }) => {
	const page = await open(browser, IPHONE_FIREFOX);
	await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
	await openLobby(page);
	await expect(lobbyRow(page).locator('ol li').first()).toHaveText(
		'Open this page in Safari. No need to log in there.',
	);
	await lobbyRow(page).getByRole('button', { name: 'Copy link' }).click();
	await expect(lobbyRow(page)).toContainText('Link copied.');
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
});

test("a browser that can't: both screens say so, and show the address where the clipboard refuses", async ({
	browser,
}) => {
	const page = await open(browser, MAC_CHROME, { none: true });
	await page.addInitScript(() => {
		navigator.clipboard.writeText = () => Promise.reject(new DOMException('no', 'NotAllowedError'));
	});
	const cannot = async (within: ReturnType<typeof section>) => {
		await expect(within).toContainText("This browser can't show notifications.");
		await expect(within).toContainText('Open this page in Chrome, Edge, Firefox or Safari');
		await within.getByRole('button', { name: 'Copy link' }).click();
		await expect(within.locator('.copy-note')).toHaveText(page.url());
	};
	await page.goto('/profile');
	await cannot(section(page));
	await openLobby(page);
	await expect(word(page)).toHaveCount(0);
	await cannot(lobbyRow(page));
});

test("the browser's own failure to subscribe is said in our words, on both screens", async ({ browser }) => {
	const page = await open(browser, MAC_CHROME, { answer: 'granted', fails: true });
	const failed = "Couldn't turn notifications on. Try again, or use another browser.";
	await page.goto('/profile');
	await section(page).getByRole('button', { name: 'Turn both on' }).click();
	await expect(section(page).getByRole('alert')).toHaveText(failed);
	await openLobby(page);
	await page.getByRole('button', { name: 'Turn on', exact: true }).click();
	await expect(lobbyRow(page).getByRole('alert')).toHaveText(failed);
});

test('a server without push keys: the lobby draws the row as for off, and a tap says so', async ({ browser }) => {
	const page = await open(browser, ANDROID_CHROME, { permission: 'denied', noKeys: true });
	await openLobby(page);
	await expect(word(page)).toHaveText('off');
	await page.getByRole('button', { name: 'Turn on', exact: true }).click();
	await expect(lobbyRow(page).getByRole('alert')).toHaveText("Push isn't configured on this server yet.");
});

test('the lobby claims nothing until the browser answers, and offers the button if it never does', async ({
	browser,
}) => {
	const page = await open(browser, ANDROID_CHROME);
	await page.addInitScript(() => {
		PushManager.prototype.getSubscription = () => new Promise(() => {});
	});
	await page.clock.install();
	const { game } = await (await page.context().request.post('/api/tables')).json();
	created.push(game.id);
	await visitTable(page, game.id);
	await rowHead(page).click();
	await expect(rowHead(page)).toContainText('Turn on notifications');
	await expect(word(page)).toHaveCount(0);
	await expect(lobbyRow(page).locator('#lobby-push-body')).toHaveText('');
	await page.clock.fastForward(5_000);
	await expect(word(page)).toHaveText('off');
	await expect(page.getByRole('button', { name: 'Turn on', exact: true })).toBeVisible();
});
