import { test, expect, type APIRequestContext, type Locator, type Page } from './fixtures';
import { fakeEndpoint, fakePush, saveDevice } from './helpers/push';
import { setTextSize } from './helpers/textSize';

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
const SENDING = 'Sending. This can take a little while.';
/** The sentence beside the button, not the copy a screen reader is told. */
const sending = (page: Page) => row(page).locator('.ask').getByText(SENDING);
const turnOff = (page: Page) => section(page).getByRole('button', { name: 'Turn off both on this device' });
/** How far down the page, so that Playwright scrolling to a button before a tap changes nothing. */
const top = (target: Locator) => target.evaluate((n) => n.getBoundingClientRect().top + scrollY);

test('a test that arrives: No lists what may hide it, Yes says the device works', async ({ page }) => {
	await devLogin(page.context().request);
	await fakePush(page, 'on');
	const sent = await fakeTestRoute(page);
	await page.goto('/profile');

	await opener(page).click();
	await expect(row(page)).toContainText('Send one to this device');
	await tap(page, 'Send a test');
	await expect(row(page).getByRole('button', { name: 'Sending' })).toHaveAttribute('aria-disabled', 'true');
	await expect(sending(page)).toBeVisible();
	// Said once: one live line carries it.
	await expect(page.locator('[role="status"], [role="alert"], [aria-live]').filter({ hasText: SENDING })).toHaveCount(
		1,
	);
	await expect.poll(() => sent.length).toBe(1);

	const waiting = await top(turnOff(page));
	await shown(page, sent[0]);
	await expect(row(page)).toContainText('It got here. Did you see it?');
	await expect(row(page)).not.toContainText(SENDING);
	expect(Math.abs((await top(turnOff(page))) - waiting)).toBeLessThan(1);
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
	const before = await top(turnOff(page));
	await shown(page, sent[1]);
	await expect(row(page)).toContainText('It got here. Did you see it?');
	expect(await top(turnOff(page))).toBeGreaterThanOrEqual(before);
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
	const button = row(page).getByRole('button', { name: /^(Try again|Sending)$/ });
	const tapped = await top(button);
	await tap(page, 'Try again');
	await expect(sending(page)).toBeVisible();
	// The old warning is not left beside it, and the button stays under the finger.
	await expect(row(page).getByText("It hasn't got here.")).toBeHidden();
	expect(Math.abs((await top(button)) - tapped)).toBeLessThan(2);
	await expect.poll(() => saves.length).toBe(1);
	expect(saves[0].old_endpoint).toBe(endpoint);
	expect(saves[0].endpoint).not.toBe(endpoint);
	await expect(turnOff(page)).toBeEnabled();
	const waiting = await top(turnOff(page));
	await shown(page, saves[0].test_id!);
	await expect(row(page)).toContainText('It got here. Did you see it?');
	await expect(row(page)).not.toContainText(SENDING);
	expect(Math.abs((await top(turnOff(page))) - waiting)).toBeLessThan(1);
	await expect(section(page)).not.toHaveAttribute('data-flashed');
});

// Here the sentence wraps to several lines, so the body is taller while the test is out than any
// words it ends on.
test('at twice the text size, neither the tap nor the answer pulls "Turn off both" up', async ({ page }) => {
	await devLogin(page.context().request);
	await fakePush(page, 'on');
	let answer: ((result: string) => Promise<void>) | undefined;
	await page.route('**/api/push-subscriptions/test', (route) => {
		answer = (result) => route.fulfill({ json: { result } });
	});
	await setTextSize(page, 32);
	await page.goto('/profile');
	await opener(page).click();

	// The second failure leaves the same words up as the first.
	for (const name of ['Send a test', 'Send another']) {
		answer = undefined;
		const atTap = await top(turnOff(page));
		await tap(page, name);
		await expect(sending(page)).toBeVisible();
		expect(await top(turnOff(page))).toBeGreaterThan(atTap - 1);
		await expect.poll(() => !!answer).toBe(true);
		const waiting = await top(turnOff(page));
		await answer!('failed');
		await expect(row(page).getByRole('alert')).toBeVisible();
		await expect(row(page)).not.toContainText(SENDING);
		expect(await top(turnOff(page))).toBeGreaterThan(waiting - 1);
	}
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
	await expect(turnOff(page)).toBeDisabled();
	await page.clock.fastForward(4_000);

	await expect(turnOff(page)).toBeEnabled();
	await expect(row(page)).toContainText("Couldn't set it up. Try again in a moment.");

	// Tapped again, those words are hidden where they are, so the button doesn't jump up.
	const button = row(page).getByRole('button', { name: /^(Try again|Sending)$/ });
	const tapped = await top(button);
	await tap(page, 'Try again');
	await expect(sending(page)).toBeVisible();
	await expect(row(page).getByText("Couldn't set it up.")).toBeHidden();
	expect(Math.abs((await top(button)) - tapped)).toBeLessThan(2);
});

test('"Try again" finding the device set up in another tab: the row starts over without pulling "Turn off both" up', async ({
	page,
}) => {
	await devLogin(page.context().request);
	await fakePush(page, 'on');
	await page.route('**/api/push-subscriptions/test', (route) => route.fulfill({ json: { result: 'unknown_device' } }));
	await page.goto('/profile');
	await opener(page).click();
	await answerTaken(page, () => tap(page, 'Send a test'));
	await expect(row(page)).toContainText("It hasn't got here.");

	// A first try that fails, so that there is a line of words to lose.
	await page.evaluate(() => {
		const get = PushManager.prototype.getSubscription;
		PushManager.prototype.getSubscription = async () => {
			PushManager.prototype.getSubscription = get;
			throw new Error('No answer.');
		};
	});
	await tap(page, 'Try again');
	await expect(row(page)).toContainText("Couldn't set it up.");
	await expect(turnOff(page)).toBeEnabled();

	// Another tab sets the device up while the second try reads the account.
	const theirs = fakeEndpoint();
	await saveDevice(page, theirs);
	await page.route('**/api/accounts/me', async (route) => {
		await page.evaluate((endpoint) => sessionStorage.setItem('fake-push-subscription', endpoint), theirs);
		await route.fallback();
	});
	const before = await top(turnOff(page));
	await tap(page, 'Try again');
	await expect(row(page)).toContainText('Send one to this device');
	await expect(turnOff(page)).toBeEnabled();
	expect(await top(turnOff(page))).toBeGreaterThan(before - 1);
});
