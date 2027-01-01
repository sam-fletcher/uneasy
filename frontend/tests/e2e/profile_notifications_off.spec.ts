import { test, expect, expectFailedRequest, request as pwRequest, type APIRequestContext, type Page } from './fixtures';
import { deleteGame, tableDrawn } from './helpers';
import { E2E } from './baseUrl';
import { fakeEndpoint, fakePush, loseSubscription, saveDevice } from './helpers/push';

// "Notifications are off" above "Your tables", and a lost subscription reported (DECISIONS,
// "Notification help"), on the real server at the phone size.

test.use({ viewport: { width: 375, height: 812 } });

const created: number[] = [];
test.afterEach(async ({ request }) => {
	while (created.length) await deleteGame(request, created.pop()!);
});

const name = () => `no${Math.random().toString(36).slice(2, 6)}`;

async function devLogin(api: APIRequestContext, username: string) {
	const res = await api.post(`/api/dev/login?username=${encodeURIComponent(username)}`);
	expect(res.ok(), `dev-login for ${username} failed`).toBeTruthy();
}

/** A table waiting on the signed-in player, whose reminders have ended or not. */
async function seedMyMove(page: Page, me: string): Promise<number> {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const res = await fixture.post('/api/dev/seed', {
		data: {
			phase: 'main_event',
			players: [me, name()],
			current_row: 6,
			plans: [{ preparer_idx: 0, plan_type: 'seek_answers', category: 'knowledge', row: 6, row_order: 0 }],
		},
	});
	expect(res.ok(), 'seed call failed').toBeTruthy();
	const { game_id } = await res.json();
	await fixture.dispose();
	created.push(game_id);
	await devLogin(page.context().request, me);
	return game_id;
}

const section = (page: Page) => page.locator('section', { has: page.locator('#notifications') });
const offLine = (page: Page) => page.getByRole('button', { name: 'Notifications are off' });
const rowOf = (page: Page, id: number) => page.locator('li', { has: page.locator(`a[href="/table/${id}"]`) });
const muteLine = (page: Page) => page.getByText('Pings still reach you', { exact: true });
const turnOn = (page: Page) => section(page).getByRole('button', { name: 'Turn both on' });
const turnOff = (page: Page) => section(page).getByRole('button', { name: 'Turn off both on this device' });

/** The requests to the push routes, in order. */
function pushWrites(page: Page): string[] {
	const sent: string[] = [];
	page.on('request', (r) => {
		if (r.url().endsWith('/api/push-subscriptions')) sent.push(r.method());
	});
	return sent;
}

/** Coming back to the page reads the account and the tables again. Needs page.clock. */
async function comeBack(page: Page) {
	await page.clock.fastForward(11_000);
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
}

test('no device on: the line, no bell on any row, and a tap goes to the section', async ({ page }) => {
	const me = name();
	const plain = await seedMyMove(page, me);
	const ended = await seedMyMove(page, me);
	expect(
		(await page.context().request.post('/api/accounts/me/reminder-mute', { data: { days: 7 } })).ok(),
	).toBeTruthy();
	await fakePush(page, 'off');
	await page.route('**/api/accounts/me/tables', async (route) => {
		const res = await route.fetch();
		const json = await res.json();
		for (const t of json.tables) t.reminder_exhausted = t.game_id === ended;
		await route.fulfill({ response: res, json });
	});
	await page.goto('/profile');

	await expect(offLine(page)).toBeVisible();
	expect((await offLine(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
	const tablesAt = (await page.getByRole('heading', { name: 'Your tables' }).boundingBox())!.y;
	expect((await offLine(page).boundingBox())!.y).toBeLessThan(tablesAt);
	// It takes the place of the mute's line, and no row has anything to mute or restart.
	await expect(muteLine(page)).toHaveCount(0);
	for (const id of [plain, ended]) {
		await expect(rowOf(page, id)).toBeVisible(); // a row that isn't there has no button either
		await expect(rowOf(page, id).getByRole('button')).toHaveCount(0);
	}
	await expect(page.getByText('Reminders have ended')).toHaveCount(0);
	await expect(section(page)).toContainText('Reminders: Off');

	await offLine(page).click();
	const heading = page.locator('#notifications');
	await expect(heading).toBeFocused();
	await expect(heading).toBeInViewport();

	await turnOn(page).click();
	await expect(offLine(page)).toHaveCount(0);
	await expect(muteLine(page)).toBeVisible();
	await expect(rowOf(page, plain).getByRole('button', { name: /^Muted/ })).toBeVisible();
});

test('one device of two turned off leaves no line, and the last one turned off brings it', async ({ page }) => {
	const me = name();
	const id = await seedMyMove(page, me);
	const laptop = fakeEndpoint();
	await saveDevice(page, laptop);
	await page.clock.install();
	await fakePush(page, 'on');
	await page.goto('/profile');
	await expect(section(page)).toContainText('Reminders: On');

	await turnOff(page).click();
	await expect(section(page)).toContainText('Off on this device');
	await expect(offLine(page)).toHaveCount(0);
	await expect(rowOf(page, id).getByRole('button', { name: /^Mute reminders/ })).toBeVisible();

	// The laptop is turned off elsewhere: the next return to the page says so.
	expect(
		(await page.context().request.delete('/api/push-subscriptions', { data: { endpoint: laptop } })).ok(),
	).toBeTruthy();
	await comeBack(page);
	await expect(offLine(page)).toBeVisible();
	await expect(rowOf(page, id).getByRole('button')).toHaveCount(0);
});

test('a browser another account has taken over reads Off, and saves nothing without a tap', async ({
	page,
	browser,
}) => {
	const me = name();
	await seedMyMove(page, me);
	const endpoint = await fakePush(page, 'on');
	const otherCtx = await browser.newContext({ baseURL: E2E });
	const other = await otherCtx.newPage();
	await devLogin(otherCtx.request, name());
	await saveDevice(other, endpoint);
	await otherCtx.close();
	const sent = pushWrites(page);
	await page.goto('/profile');

	await expect(offLine(page)).toBeVisible();
	await expect(section(page)).toContainText('Off on this device');
	await expect(turnOn(page)).toBeVisible();
	expect(sent).toEqual([]);
	await turnOn(page).click();
	await expect(section(page)).toContainText('Reminders: On');
	// A save sent without a tap, after the check above, would be here too.
	expect(sent).toEqual(['POST']);
	await expect(offLine(page)).toHaveCount(0);
});

test('a lost subscription is reported as the page opens, and the line comes', async ({ page }) => {
	const me = name();
	const id = await seedMyMove(page, me);
	await fakePush(page, 'on');
	const sent = pushWrites(page);
	await page.goto('/profile');
	await expect(section(page)).toContainText('Reminders: On');

	await loseSubscription(page);
	// eslint-disable-next-line no-restricted-syntax -- the profile page, not a table
	await page.reload();
	await expect(offLine(page)).toBeVisible();
	await expect(section(page)).toContainText('Off on this device');
	await expect(rowOf(page, id)).toBeVisible();
	await expect(rowOf(page, id).getByRole('button')).toHaveCount(0);
	expect(sent).toEqual(['DELETE']);
});

test('coming back keeps the line’s place while the account is read again', async ({ page }) => {
	const me = name();
	const id = await seedMyMove(page, me);
	await fakePush(page, 'off');
	await page.goto('/profile');
	await expect(offLine(page)).toBeVisible();
	const heading = page.getByRole('heading', { name: 'Your tables' });
	const at = (await heading.boundingBox())!.y;

	await rowOf(page, id).locator('a.table-link').click();
	await expect(page).toHaveURL(new RegExp(`/table/${id}$`));
	// The table reads the account too, and `getMe` (lib/api/accounts.ts) shares one unanswered read between
	// callers. Gone back while that read is out, the profile joins it and sends none for `hold` to catch,
	// which is how this test failed on a busy machine. The table stays on "Loading…" until it is answered.
	await tableDrawn(page);
	const held: import('@playwright/test').Route[] = [];
	const hold = (route: import('@playwright/test').Route) => void held.push(route);
	await page.route('**/api/accounts/me', hold);
	await page.goBack();
	// Painted from the stored page, before the account has answered.
	await expect(rowOf(page, id)).toBeVisible();
	await expect.poll(() => held.length).toBeGreaterThan(0);
	await expect(offLine(page)).toBeHidden();
	await expect(rowOf(page, id).getByRole('button')).toHaveCount(0);
	expect((await heading.boundingBox())!.y).toBe(at);

	// This handler alone: the fake's own, which gives the account its key, stays.
	await page.unroute('**/api/accounts/me', hold);
	for (const route of held.splice(0)) await route.fallback();
	await expect(offLine(page)).toBeVisible();
	expect((await heading.boundingBox())!.y).toBe(at);
});

// Another device is on, so turning this one off brings no line. The line that comes much later, from a
// change made elsewhere, is not the tap's: the page stays where the player has it.
test('a line that arrives after a return to the page does not scroll it', async ({ page }) => {
	const me = name();
	await seedMyMove(page, me);
	await fakePush(page, 'on');
	const elsewhere = fakeEndpoint();
	await saveDevice(page, elsewhere);
	await page.clock.install();
	await page.setViewportSize({ width: 375, height: 667 });
	await page.goto('/profile');
	await page.addStyleTag({ content: '* { overflow-anchor: none !important; }' });
	await expect(section(page)).toContainText('Reminders: On');
	const heading = page.locator('#notifications');
	await heading.evaluate((el) => el.scrollIntoView({ block: 'center' }));
	await turnOff(page).click();
	await expect(section(page)).toContainText('Reminders: Off');
	await expect(offLine(page)).toHaveCount(0);
	const scrolled = await page.evaluate(() => window.scrollY);

	const gone = await page.context().request.delete('/api/push-subscriptions', { data: { endpoint: elsewhere } });
	expect(gone.ok(), 'removing the other device failed').toBeTruthy();
	await comeBack(page);
	await expect(offLine(page)).toBeAttached();
	await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
	expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
});

// The line comes and goes above the section the button is in. Safari has no scroll anchoring to
// hold the page, so it is switched off here.
test('turning the only device off and on leaves the Notifications section where it was', async ({ page }) => {
	const me = name();
	await seedMyMove(page, me);
	await fakePush(page, 'on');
	await page.setViewportSize({ width: 375, height: 667 });
	await page.goto('/profile');
	await page.addStyleTag({ content: '* { overflow-anchor: none !important; }' });
	await expect(section(page)).toContainText('Reminders: On');
	const heading = page.locator('#notifications');
	const top = async () => (await heading.boundingBox())!.y;
	// High enough that the failed tap's line and button still fit below, so the page has no reason
	// to scroll to show them.
	await heading.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 220));
	const from = await top();

	// The first DELETE fails, so the line comes with a later answer than the tap's own.
	await page.route('**/api/push-subscriptions', (route) => route.fulfill({ status: 500, json: { error: 'no' } }), {
		times: 1,
	});
	expectFailedRequest({ status: 500, path: /\/api\/push-subscriptions$/ });
	await turnOff(page).click();
	await expect(offLine(page)).toBeVisible();
	await expect.poll(async () => Math.abs((await top()) - from)).toBeLessThanOrEqual(2);

	await turnOn(page).click();
	await expect(offLine(page)).toHaveCount(0);
	await expect.poll(async () => Math.abs((await top()) - from)).toBeLessThanOrEqual(2);
});

test('a device the server has dropped is turned on again with a new subscription', async ({ page }) => {
	await seedMyMove(page, name());
	const endpoint = await fakePush(page, 'on');
	await page.goto('/profile');
	await expect(section(page)).toContainText('Reminders: On');

	// As the server does when the push service says it no longer knows the device. The browser is
	// never told, and goes on holding the subscription.
	expect((await page.context().request.delete('/api/push-subscriptions', { data: { endpoint } })).ok()).toBeTruthy();
	// eslint-disable-next-line no-restricted-syntax -- the profile page, not a table
	await page.reload();
	await expect(section(page)).toContainText('Off on this device');

	const save = page.waitForRequest((r) => r.url().endsWith('/api/push-subscriptions') && r.method() === 'POST');
	await turnOn(page).click();
	expect((await save).postDataJSON().endpoint).not.toBe(endpoint);
	await expect(section(page)).toContainText('Reminders: On');
});
