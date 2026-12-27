import { test, expect, type APIRequestContext, type Page } from './fixtures';
import { fakeEndpoint, fakePush } from './helpers/push';

// "Not getting them?" on the Profile (DECISIONS "Notification help"), at the phone size. The test
// route is stood in for, and so is the service worker's message that a test has been shown: a
// headless browser has no push service to carry one.

test.use({ viewport: { width: 375, height: 812 } });

async function devLogin(api: APIRequestContext) {
	const res = await api.post(`/api/dev/login?username=pt${Math.random().toString(36).slice(2, 6)}`);
	expect(res.ok(), 'dev-login failed').toBeTruthy();
}

/** Stands in for the test route, and lists the ids the page sent it. */
async function fakeTestRoute(page: Page): Promise<string[]> {
	const sent: string[] = [];
	await page.route('**/api/push-subscriptions/test', async (route) => {
		sent.push(route.request().postDataJSON().test_id);
		await route.fulfill({ json: { result: 'sent' } });
	});
	return sent;
}

/** What the service worker tells open pages once it has shown a test. */
async function shown(page: Page, testID: string) {
	await page.evaluate((test_id) => {
		navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'push-test-shown', test_id } }));
	}, testID);
}

/** Waits for the page to have taken the test route's answer, which changes nothing on screen. A
 *  round trip of the page's own after it is what shows that: with a fake clock, moving time on
 *  before then would run out the 20 seconds the answer is given instead. */
async function answerTaken(page: Page, tapSend: () => Promise<void>) {
	const answered = page.waitForResponse('**/api/push-subscriptions/test');
	await tapSend();
	await (await answered).finished();
	await page.evaluate(() => fetch('/api/accounts/me').then((r) => r.json()));
}

const section = (page: Page) => page.locator('section', { has: page.locator('#notifications') });
const row = (page: Page) => section(page).locator('[data-push-test-row]');
const opener = (page: Page) => row(page).getByRole('button', { name: 'Not getting them?' });
const tap = (page: Page, name: string) => row(page).getByRole('button', { name, exact: true }).click();

test('a test that arrives: No lists what may hide it, Yes says the device works', async ({ page }) => {
	await devLogin(page.context().request);
	await fakePush(page, 'on');
	const sent = await fakeTestRoute(page);
	await page.goto('/profile');

	await opener(page).click();
	await expect(row(page)).toContainText('Send one to this device');
	await tap(page, 'Send a test');
	await expect(row(page).getByRole('button', { name: 'Sending' })).toHaveAttribute('aria-disabled', 'true');
	await expect.poll(() => sent.length).toBe(1);

	await shown(page, sent[0]);
	await expect(row(page)).toContainText('It got here. Did you see it?');
	// The button the player was on is gone: the first new one has the focus.
	await expect(row(page).getByRole('button', { name: 'No', exact: true })).toBeFocused();
	await tap(page, 'No');
	// The e2e browser says it is a desktop Chrome on whatever this machine is.
	await expect(row(page)).toContainText('Something on your computer may be hiding it.');

	await tap(page, 'Send another');
	await expect.poll(() => sent.length).toBe(2);
	// The first test again is old news: the row is waiting for the second.
	await shown(page, sent[0]);
	await expect(row(page).getByRole('button', { name: 'Sending' })).toBeVisible();
	// Its arrival, which nobody tapped for, must not pull "Turn off both" up under a finger.
	const turnOff = section(page).getByRole('button', { name: 'Turn off both on this device' });
	const before = (await turnOff.boundingBox())!.y;
	await shown(page, sent[1]);
	await expect(row(page)).toContainText('It got here. Did you see it?');
	expect((await turnOff.boundingBox())!.y).toBeGreaterThanOrEqual(before);
	await tap(page, 'Yes');
	await expect(row(page)).toContainText('This device works.');

	// Closed and opened again, it starts over.
	await opener(page).click();
	await opener(page).click();
	await expect(row(page)).toContainText('Send one to this device');
});

test('a test that never arrives: "Try again" swaps the subscription and the new test gets there', async ({ page }) => {
	await devLogin(page.context().request);
	const endpoint = await fakePush(page, 'on');
	const sent = await fakeTestRoute(page);
	const saves: { endpoint: string; old_endpoint?: string; test_id?: string }[] = [];
	await page.route('**/api/push-subscriptions', async (route) => {
		if (route.request().method() !== 'POST') return route.fallback();
		saves.push(route.request().postDataJSON());
		const res = await route.fetch();
		await route.fulfill({ response: res, json: { ...(await res.json()), test: 'sending' } });
	});
	await page.clock.install();
	await page.goto('/profile');

	await opener(page).click();
	await answerTaken(page, () => tap(page, 'Send a test'));
	expect(sent).toHaveLength(1);
	// 20 seconds for it to arrive, and one more for a message held while a phone slept.
	await page.clock.fastForward(20_000);
	await page.clock.fastForward(1_000);
	await expect(row(page)).toContainText("It hasn't got here.");

	// From here on the section goes on saying "On": the browser holds no subscription for a moment,
	// and the old one's place on the account's list is taken before the page has read the new one.
	await section(page).evaluate((node) => {
		new MutationObserver(() => {
			if (!node.textContent!.includes('Turn off both on this device')) node.setAttribute('data-flashed', '');
		}).observe(node, { childList: true, characterData: true, subtree: true });
	});
	await tap(page, 'Try again');
	await expect.poll(() => saves.length).toBe(1);
	expect(saves[0].old_endpoint).toBe(endpoint);
	expect(saves[0].endpoint).not.toBe(endpoint);
	await expect(section(page).getByRole('button', { name: 'Turn off both on this device' })).toBeEnabled();
	await shown(page, saves[0].test_id!);
	await expect(row(page)).toContainText('It got here. Did you see it?');
	await expect(section(page)).not.toHaveAttribute('data-flashed');
});

test('the server does not hold the device: lost, and the row stays where it was', async ({ page }) => {
	await devLogin(page.context().request);
	await fakePush(page, 'on');
	let dropped = false;
	let testID = '';
	await page.route('**/api/push-subscriptions/test', async (route) => {
		dropped = true;
		testID = route.request().postDataJSON().test_id;
		await route.fulfill({ json: { result: 'unknown_device' } });
	});
	// The next read of the account no longer lists it. Registered after fakePush's, so it runs first.
	await page.route('**/api/accounts/me', async (route) => {
		if (route.request().method() !== 'GET' || !dropped) return route.fallback();
		const res = await route.fetch();
		await route.fulfill({
			response: res,
			json: { ...(await res.json()), vapid_public_key: 'BAAAAAAA', push_devices: [fakeEndpoint()] },
		});
	});
	await page.goto('/profile');

	await opener(page).click();
	await opener(page).scrollIntoViewIfNeeded();
	const before = (await opener(page).boundingBox())!.y;
	await tap(page, 'Send a test');
	await expect(section(page).getByRole('button', { name: 'Turn both on' })).toBeVisible();
	await expect(row(page)).toContainText("It hasn't got here.");
	await expect.poll(async () => Math.abs((await opener(page).boundingBox())!.y - before)).toBeLessThan(2);

	// Should it turn up after all, the section still reads off: the row stays, and through the answer.
	await shown(page, testID);
	await tap(page, 'Yes');
	await expect(row(page)).toContainText('This device works.');
	await expect(section(page).getByRole('button', { name: 'Turn both on' })).toBeVisible();
});

test('"Try again" on a browser that stops answering: the buttons come back', async ({ page }) => {
	await devLogin(page.context().request);
	await fakePush(page, 'on');
	await page.route('**/api/push-subscriptions/test', (route) => route.fulfill({ json: { result: 'unknown_device' } }));
	await page.clock.install();
	await page.goto('/profile');
	await opener(page).click();
	await tap(page, 'Send a test');
	await expect(row(page)).toContainText("It hasn't got here.");

	await page.evaluate(() => {
		const silent = () => {
			document.body.dataset.asked = '';
			return new Promise<never>(() => {});
		};
		PushManager.prototype.getSubscription = silent;
		PushManager.prototype.subscribe = silent;
	});
	await tap(page, 'Try again');
	await expect(page.locator('body')).toHaveAttribute('data-asked');
	// 20 seconds, and "Try again" gives up. Then the section is read again, which is silent too.
	await page.clock.fastForward(20_000);
	const turnOff = section(page).getByRole('button', { name: 'Turn off both on this device' });
	await expect(turnOff).toBeDisabled();
	await page.clock.fastForward(4_000);

	await expect(turnOff).toBeEnabled();
	await expect(row(page)).toContainText("Couldn't set it up. Try again in a moment.");
});
