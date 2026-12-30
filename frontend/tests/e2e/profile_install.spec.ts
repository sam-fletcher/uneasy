import { test, expect, type Browser, type Locator, type Page } from './fixtures';
import { deleteGame, visitTable } from './helpers';
import { fakePush } from './helpers/push';
import { E2E } from './baseUrl';
import { ANDROID_CHROME, MAC_CHROME } from '../../src/lib/notifications/userAgentFixture';
import type { Device } from '../../src/lib/notifications/push';

// "Play on the app" on the Profile and in the lobby's row (DECISIONS "Notification help"), at the
// phone size. No test browser offers installing or reports Android 13, so the offer, the user agent,
// `userAgentData` and `getInstalledRelatedApps` are faked: this cannot show what a real Chrome does.

const PHONE = { width: 375, height: 812 };

const created: number[] = [];
test.afterEach(async ({ request }) => {
	while (created.length) await deleteGame(request, created.pop()!);
});

type Setup = {
	push?: 'off' | 'on' | 'blocked';
	/** Android's version, as `userAgentData` gives it. */
	version?: string;
	/** `getInstalledRelatedApps` names the app. */
	installed?: boolean;
};

type Fakes = Window & {
	offerInstall: () => boolean;
	dismissInstall: () => void;
	prompts: number;
};

async function open(browser: Browser, device: Device, setup: Setup = {}): Promise<Page> {
	const { push = 'off', version = '13.0.0', installed = false } = setup;
	const ctx = await browser.newContext({
		baseURL: E2E,
		viewport: PHONE,
		userAgent: device.ua,
		hasTouch: device.touchPoints > 0,
	});
	const page = await ctx.newPage();
	const username = `in${Math.random().toString(36).slice(2, 6)}`;
	expect((await ctx.request.post(`/api/dev/login?username=${username}`)).ok(), 'dev-login failed').toBeTruthy();
	await fakePush(page, push === 'on' ? 'on' : 'off');
	await page.addInitScript(
		({ blocked, version, installed }) => {
			if (blocked) Object.defineProperty(Notification, 'permission', { get: () => 'denied' });
			Object.defineProperty(navigator, 'userAgentData', {
				get: () => ({ getHighEntropyValues: () => Promise.resolve({ platformVersion: version }) }),
			});
			Object.defineProperty(navigator, 'getInstalledRelatedApps', {
				value: () => Promise.resolve(installed ? [{ platform: 'webapp' }] : []),
			});
			const fakes = window as unknown as Fakes;
			fakes.prompts = 0;
			// Chrome's offer. True if the page held it back.
			fakes.offerInstall = () => {
				const offer = new Event('beforeinstallprompt', { cancelable: true });
				const choice = new Promise((resolve) => (fakes.dismissInstall = () => resolve({ outcome: 'dismissed' })));
				Object.assign(offer, {
					userChoice: choice,
					prompt: () => {
						fakes.prompts++;
						return Promise.resolve();
					},
				});
				window.dispatchEvent(offer);
				return offer.defaultPrevented;
			};
		},
		{ blocked: push === 'blocked', version, installed },
	);
	return page;
}

const section = (page: Page) => page.locator('section', { has: page.locator('#notifications') });
const lobbyRow = (page: Page) => page.locator('.checklist-row', { has: page.locator('#lobby-push-body') });
const rowHead = (page: Page) => page.getByRole('button', { name: /^Turn on notifications/ });
const installButton = (within: Locator) => within.getByRole('button', { name: 'Install' });

const offer = (page: Page) => page.evaluate(() => (window as unknown as Fakes).offerInstall());
const prompts = (page: Page) => page.evaluate(() => (window as unknown as Fakes).prompts);
const fire = (page: Page, event: 'appinstalled' | 'focus' | 'visibilitychange') =>
	page.evaluate((event) => {
		(event === 'visibilitychange' ? document : window).dispatchEvent(new Event(event));
	}, event);

/** A new table of this account's, in its lobby, with the notification row opened. */
async function openLobby(page: Page) {
	const { game } = await (await page.context().request.post('/api/tables')).json();
	created.push(game.id);
	await visitTable(page, game.id);
	await rowHead(page).click();
}

/** Where everything in `within` is drawn, and how far the page is scrolled. */
const layout = (page: Page, within: Locator) =>
	within.evaluate((root) =>
		JSON.stringify([
			window.scrollY,
			...Array.from(root.querySelectorAll('*'), (el) => {
				const box = el.getBoundingClientRect();
				return [box.x, box.y, box.width, box.height];
			}),
		]),
	);

/** The Install row's words and button, and the menu's steps opening and shutting under it. */
async function menuSteps(page: Page, within: Locator) {
	const button = installButton(within);
	await expect(within).toContainText('Play on the app Better notification controls');
	expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	await button.click();
	await expect(within).toContainText("In Chrome's menu:");
	await expect(within.locator('.install ol li')).toHaveText([
		/Menu,\s+by\s+the\s+web\s+address/,
		/Install\s+and\s+create\s+shortcut/,
		/Install/,
	]);
}

test('Android Chrome, off: the row under Turn on, the menu’s steps, then the prompt', async ({ browser }) => {
	const page = await open(browser, ANDROID_CHROME);
	await page.goto('/profile');
	const profile = section(page);
	await expect(profile).toContainText('Off on this device');
	const turnOn = (await profile.getByRole('button', { name: 'Turn both on' }).boundingBox())!;
	expect((await installButton(profile).boundingBox())!.y).toBeGreaterThan(turnOn.y + turnOn.height - 1);
	await menuSteps(page, profile);

	// A late offer moves nothing, and leaves the steps open.
	const before = await layout(page, profile);
	expect(await offer(page), 'the offer is held back from Chrome’s own banner').toBe(true);
	await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
	expect(await layout(page, profile)).toBe(before);
	await installButton(profile).click();
	await expect(profile).not.toContainText("In Chrome's menu:");
	expect(await prompts(page)).toBe(0);

	// Now the offer is in hand: one prompt, however often it is tapped.
	await installButton(profile).click();
	await expect(installButton(profile)).toHaveAttribute('aria-disabled', 'true');
	await installButton(profile).click({ force: true });
	expect(await prompts(page)).toBe(1);
	await page.evaluate(() => (window as unknown as Fakes).dismissInstall());
	await expect(installButton(profile)).toHaveAttribute('aria-disabled', 'false');
	await installButton(profile).click();
	await expect(profile).toContainText("In Chrome's menu:");

	await openLobby(page);
	await expect(lobbyRow(page).getByRole('button', { name: 'Turn on', exact: true })).toBeVisible();
	await menuSteps(page, lobbyRow(page));
});

test('turning notifications on leaves the row in place, and installing takes it away', async ({ browser }) => {
	const page = await open(browser, ANDROID_CHROME);
	await page.goto('/profile');
	const profile = section(page);
	await installButton(profile).click();
	await profile.getByRole('button', { name: 'Turn both on' }).click();
	await expect(profile).toContainText('Reminders: On');
	await expect(installButton(profile)).toBeVisible();
	await expect(profile, 'the steps stay open').toContainText("In Chrome's menu:");

	await openLobby(page);
	await expect(lobbyRow(page)).toContainText("We'll tell you when it's your move.");
	await expect(installButton(lobbyRow(page))).toBeVisible();
	await fire(page, 'appinstalled');
	await expect(installButton(lobbyRow(page))).toHaveCount(0);
});

test('an app already installed offers no Install', async ({ browser }) => {
	const page = await open(browser, ANDROID_CHROME, { push: 'on', installed: true });
	await page.goto('/profile');
	await expect(section(page)).toContainText('Reminders: On');
	await expect(section(page)).not.toContainText('Play on the app');
});

test('blocked on Android 13: Install first, and once installed the line in its place', async ({ browser }) => {
	const page = await open(browser, ANDROID_CHROME, { push: 'blocked' });
	const blocked = async (within: Locator) => {
		await expect(within).toContainText(
			/Notifications\s+are\s+blocked\.\s+Play\s+on\s+the\s+app\s+Turn\s+on\s+notifications\s+there\s+instead\.\s+Install\s+Or\s+allow\s+them\s+in\s+this\s+browser:/,
		);
		await expect(installButton(within)).toHaveClass(/\bprimary\b/);
		await expect(within.locator('ol li')).toHaveText([/Site\s+information/, /Permissions/, /Notifications\s+on/]);
	};
	const installedLine = "Once it's installed, open the app and turn on notifications there.";
	await page.goto('/profile');
	await blocked(section(page));
	await openLobby(page);
	await blocked(lobbyRow(page));
	// What a screen reader is told is the notice, not the button and steps under it.
	await expect(lobbyRow(page).getByRole('status')).toHaveText('Notifications are blocked.');
	await fire(page, 'appinstalled');
	await expect(lobbyRow(page)).toContainText(installedLine);
	await expect(installButton(lobbyRow(page))).toHaveCount(0);
});

test('blocked on Android 12: only the steps', async ({ browser }) => {
	const page = await open(browser, ANDROID_CHROME, { push: 'blocked', version: '12.0.0' });
	await page.goto('/profile');
	await expect(section(page)).toContainText('Notifications are blocked. To allow them:');
	await expect(section(page)).not.toContainText('Play on the app');
});

test('a keyboard player on Install keeps a place when the row goes', async ({ browser }) => {
	const page = await open(browser, ANDROID_CHROME);
	await page.goto('/profile');
	await installButton(section(page)).focus();
	await page.keyboard.press('Enter');
	await expect(section(page)).toContainText("In Chrome's menu:");
	await fire(page, 'appinstalled');
	await expect(page.getByRole('heading', { name: 'Notifications', exact: true })).toBeFocused();
});

test('a keyboard player in the lobby keeps a place when the row goes', async ({ browser }) => {
	const page = await open(browser, ANDROID_CHROME);
	await openLobby(page);
	await installButton(lobbyRow(page)).focus();
	await fire(page, 'appinstalled');
	await expect(rowHead(page)).toBeFocused();
});

test('on a computer the row waits for the next drawing, and a focus is not one', async ({ browser }) => {
	const page = await open(browser, MAC_CHROME, { push: 'on' });
	await page.goto('/profile');
	const profile = section(page);
	await expect(profile).toContainText('Reminders: On');
	await expect(profile).not.toContainText('Play on the app');

	const before = await layout(page, profile);
	await offer(page);
	await fire(page, 'focus');
	await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
	expect(await layout(page, profile)).toBe(before);

	await fire(page, 'visibilitychange');
	await expect(profile).toContainText('Play on the app Better notification controls');
	await installButton(profile).click();
	await page.evaluate(() => (window as unknown as Fakes).dismissInstall());
	await expect(installButton(profile)).toHaveAttribute('aria-disabled', 'true');
	await fire(page, 'visibilitychange');
	await expect(profile).not.toContainText('Play on the app');
});

test('a prompt that never answers is given up on when the page is shown again', async ({ browser }) => {
	const page = await open(browser, ANDROID_CHROME);
	await page.goto('/profile');
	await expect(installButton(section(page))).toBeVisible();
	await offer(page);
	await installButton(section(page)).click();
	await expect(installButton(section(page))).toHaveAttribute('aria-disabled', 'true');
	await fire(page, 'visibilitychange');
	await expect(installButton(section(page))).toHaveAttribute('aria-disabled', 'false');
});

test('the lobby draws an offer when its row is opened', async ({ browser }) => {
	const page = await open(browser, MAC_CHROME);
	await openLobby(page);
	await expect(lobbyRow(page).getByRole('button', { name: 'Turn on', exact: true })).toBeVisible();
	await offer(page);
	await expect(lobbyRow(page)).not.toContainText('Play on the app');
	await rowHead(page).click();
	await rowHead(page).click();
	await expect(installButton(lobbyRow(page))).toBeVisible();
});

test('an offer made before the app has started is kept', async ({ browser }) => {
	const page = await open(browser, MAC_CHROME);
	await page.route('**/profile', async (route) => {
		const res = await route.fetch();
		const html = await res.text();
		// The last thing in <head>: after app.html's own listener, before the app's scripts run.
		await route.fulfill({
			response: res,
			body: html.replace('</head>', '<script>window.held = offerInstall();</script></head>'),
		});
	});
	await page.goto('/profile');
	expect(await page.evaluate(() => (window as unknown as { held: boolean }).held)).toBe(true);
	await installButton(section(page)).click();
	expect(await prompts(page)).toBe(1);
});
