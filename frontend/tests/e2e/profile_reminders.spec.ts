import {
	test,
	expect,
	expectFailedRequest,
	request as pwRequest,
	type APIRequestContext,
	type Locator,
	type Page,
} from './fixtures';
import { deleteGame, visitTable } from './helpers';
import { E2E } from './baseUrl';

// The Profile's Notifications section and the mute on every table (DECISIONS,
// "Quieter reminders"), on the real server at the phone size.

test.use({ viewport: { width: 375, height: 812 } });

const created: number[] = [];
test.afterEach(async ({ request }) => {
	while (created.length) await deleteGame(request, created.pop()!);
});

const names = () => {
	const tag = Math.random().toString(36).slice(2, 6);
	return { me: `rm${tag}`, other: `ro${tag}` };
};

async function devLogin(api: APIRequestContext, username: string) {
	const res = await api.post(`/api/dev/login?username=${encodeURIComponent(username)}`);
	expect(res.ok(), `dev-login for ${username} failed`).toBeTruthy();
}

/** A Main Event table at row 6, so the game waits on whoever sits first. */
async function seedRow6(players: string[]): Promise<number> {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const res = await fixture.post('/api/dev/seed', {
		data: {
			phase: 'main_event',
			players,
			current_row: 6,
			plans: [{ preparer_idx: 0, plan_type: 'seek_answers', category: 'knowledge', row: 6, row_order: 0 }],
		},
	});
	expect(res.ok(), 'seed call failed').toBeTruthy();
	const body = await res.json();
	await fixture.dispose();
	created.push(body.game_id);
	return body.game_id;
}

/**
 * Makes this browser look able to take pushes: a headless one has no push
 * service. The subscription is a stand-in that the real server stores, and the
 * account read is given a key, whether or not this server has push set up.
 * `accountOff` draws an account that switched notifications off before the
 * switch went, which no route can set any more.
 */
async function fakePush(page: Page, device: 'on' | 'off', account: { off: boolean } = { off: false }) {
	await page.addInitScript((start) => {
		let permission = start === 'on' ? 'granted' : 'default';
		Object.defineProperty(Notification, 'permission', { configurable: true, get: () => permission });
		Notification.requestPermission = async () => (permission = 'granted') as NotificationPermission;
		const make = () => {
			const endpoint = `https://push.example.test/${Math.random().toString(36).slice(2)}`;
			return {
				endpoint,
				toJSON: () => ({ endpoint, keys: { p256dh: 'k', auth: 'a' } }),
				unsubscribe: async () => {
					sub = null;
					return true;
				},
			} as unknown as PushSubscription;
		};
		let sub: PushSubscription | null = start === 'on' ? make() : null;
		PushManager.prototype.getSubscription = async () => sub;
		PushManager.prototype.subscribe = async () => (sub = make());
	}, device);
	await page.route('**/api/accounts/me', async (route) => {
		if (route.request().method() !== 'GET') return route.fallback();
		const res = await route.fetch();
		const json = await res.json();
		json.vapid_public_key = 'BAAAAAAA';
		if (account.off) json.notifications_on = false;
		await route.fulfill({ response: res, json });
	});
}

const section = (page: Page) => page.locator('section', { has: page.locator('#notifications') });
const sheetOf = (page: Page) => page.getByRole('dialog');
const rowOf = (page: Page, id: number) => page.locator('li', { has: page.locator(`a[href="/table/${id}"]`) });
const lineWords = (page: Page) => page.getByText(/^Reminders\s+muted\s+until\s+\d{1,2}\s+[A-Z][a-z]{2}$/);
const muteAll = (page: Page) => section(page).getByRole('button', { name: 'Mute reminders at every table' });
const changeAll = (page: Page) => section(page).getByRole('button', { name: 'Change the mute on every table' });

/** Coming back to the page reads the tables again, once ten seconds have passed. Needs page.clock. */
async function comeBack(page: Page) {
	await page.clock.fastForward(11_000);
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
}

test('muting every table shows on the line, the section and every bell, and Unmute leaves each table its own', async ({
	page,
}) => {
	const { me, other } = names();
	const own = await seedRow6([me, other]);
	const plain = await seedRow6([me, other]);
	await devLogin(page.context().request, me);
	// One table's own mute outlasts the mute on every table.
	const muted = await page.context().request.post(`/api/tables/${own}/reminder-mute`, { data: { days: 21 } });
	expect(muted.ok()).toBeTruthy();
	await fakePush(page, 'on');
	await page.goto('/profile');

	await expect(section(page)).toContainText('Reminders: On');
	await expect(lineWords(page)).toHaveCount(0);
	await muteAll(page).click();
	const sheet = sheetOf(page);
	await expect(sheet.getByRole('heading', { name: 'Mute reminders' })).toBeVisible();
	await expect(sheet).toContainText('At every table. It stays your move where it is, and pings still reach you.');
	await expect(sheet).toContainText('Making a move at any table ends it early.');
	await expect(sheet).toContainText('A table with no moves or chat for 30 days is archived.');
	await sheet.getByRole('button', { name: /^3 days/ }).click();
	await expect(sheet).toHaveCount(0);

	// The line sits above "Your tables".
	await expect(lineWords(page)).toBeVisible();
	const tablesAt = (await page.getByRole('heading', { name: 'Your tables' }).boundingBox())!.y;
	expect((await page.getByText('Pings still reach you', { exact: true }).boundingBox())!.y).toBeLessThan(tablesAt);
	await expect(section(page)).toContainText(/Reminders:\s+Muted\s+until\s+\d{1,2}\s+[A-Z][a-z]{2}/);
	await expect(changeAll(page)).toHaveText('Change');
	for (const button of [page.getByRole('button', { name: 'Unmute' }), changeAll(page)]) {
		expect(Math.round((await button.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
	}

	// Every bell is that mute's, the one whose table's own ends later included.
	await expect(page.getByRole('button', { name: /^Muted: reminders for Row 6/ })).toHaveCount(2);
	for (const id of [own, plain]) {
		await rowOf(page, id)
			.getByRole('button', { name: /^Muted/ })
			.click();
		await expect(sheet).toContainText('At every table.');
		await expect(sheet.getByRole('button', { name: 'Unmute' })).toBeVisible();
		await sheet.getByRole('button', { name: 'Close' }).click();
	}

	await changeAll(page).click();
	await expect(sheet.getByRole('heading', { name: /^Muted until / })).toBeVisible();
	await expect(sheet.getByRole('button', { name: 'Unmute' })).toHaveClass(/primary/);
	await expect(sheet).toContainText('Or mute from now for:');
	await sheet.getByRole('button', { name: 'Close' }).click();

	// Back from a table, the page is painted from its stored copy before the list
	// answers, and the copy has the mute.
	await rowOf(page, plain).locator('a').click();
	await expect(page).toHaveURL(new RegExp(`/table/${plain}$`));
	const held: (() => void)[] = [];
	await page.route('**/api/accounts/me/tables', async (route) => {
		await new Promise<void>((answer) => held.push(answer));
		await route.fallback();
	});
	await page.goBack();
	await expect(lineWords(page)).toBeVisible();
	await expect.poll(() => held.length).toBeGreaterThan(0);
	await page.unroute('**/api/accounts/me/tables');
	held.splice(0).forEach((answer) => answer());

	await page.getByRole('button', { name: 'Unmute' }).click();
	await expect(lineWords(page)).toHaveCount(0);
	await expect(section(page)).toContainText('Reminders: On');
	await expect(rowOf(page, plain).getByRole('button', { name: /^Mute reminders/ })).toBeVisible();
	await rowOf(page, own)
		.getByRole('button', { name: /^Muted/ })
		.click();
	await expect(sheet).toContainText('Row 6 · Seek Answers. It stays your move, and pings still reach you.');
});

// No dev route ages a wait, so the list is rewritten to say the reminders have ended.
test('muting every table takes "Reminders have ended" with it, and Unmute does not bring it back', async ({ page }) => {
	const { me, other } = names();
	await seedRow6([me, other]);
	await devLogin(page.context().request, me);
	await fakePush(page, 'on');
	await page.route('**/api/accounts/me/tables', async (route) => {
		const res = await route.fetch();
		const json = await res.json();
		for (const t of json.tables) t.reminder_exhausted = true;
		await route.fulfill({ response: res, json });
	});
	await page.goto('/profile');
	const ended = page.getByText('Reminders have ended');
	await expect(ended).toBeVisible();

	await muteAll(page).click();
	await sheetOf(page)
		.getByRole('button', { name: /^3 days/ })
		.click();
	await expect(lineWords(page)).toBeVisible();
	await expect(ended).toHaveCount(0);
	// The mute has started every wait's reminders over, so nothing has ended.
	await page.getByRole('button', { name: 'Unmute' }).click();
	await expect(lineWords(page)).toHaveCount(0);
	await expect(page.getByRole('button', { name: /^Mute reminders for Row 6/ })).toBeVisible();
	await expect(ended).toHaveCount(0);
});

test('the line shows with no tables, on a device that is off, which offers no Mute', async ({ page }) => {
	const { me } = names();
	await devLogin(page.context().request, me);
	const muted = await page.context().request.post('/api/accounts/me/reminder-mute', { data: { days: 7 } });
	expect(muted.ok()).toBeTruthy();
	await fakePush(page, 'off');
	await page.goto('/profile');

	await expect(lineWords(page)).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Your tables' })).toHaveCount(0);
	await expect(section(page)).toContainText('Reminders: Off');
	await expect(section(page).getByRole('button')).toHaveText(['Turn both on']);
	await page.getByRole('button', { name: 'Unmute' }).click();
	await expect(lineWords(page)).toHaveCount(0);
});

test('a mute set on one device is ended from another', async ({ page, browser }) => {
	const { me, other } = names();
	await seedRow6([me, other]);
	const otherCtx = await browser.newContext({ baseURL: E2E, viewport: { width: 375, height: 812 } });
	const second = await otherCtx.newPage();
	for (const device of [page, second]) {
		await device.clock.install();
		await devLogin(device.context().request, me);
		await fakePush(device, 'on');
		await device.goto('/profile');
		await expect(section(device)).toContainText('Reminders: On');
	}

	await muteAll(page).click();
	await sheetOf(page)
		.getByRole('button', { name: /^1 week/ })
		.click();
	await expect(lineWords(page)).toBeVisible();

	await comeBack(second);
	await expect(lineWords(second)).toBeVisible();
	await second.getByRole('button', { name: 'Unmute' }).click();
	await expect(lineWords(second)).toHaveCount(0);

	await comeBack(page);
	await expect(lineWords(page)).toHaveCount(0);
	await expect(section(page)).toContainText('Reminders: On');

	// A table's own sheet left open while the other device mutes every table: the
	// bell that opened it now opens the other sheet, so it shuts.
	await page.getByRole('button', { name: /^Mute reminders for Row 6/ }).click();
	await expect(sheetOf(page)).toBeVisible();
	await muteAll(second).click();
	await sheetOf(second)
		.getByRole('button', { name: /^1 week/ })
		.click();
	await expect(lineWords(second)).toBeVisible();
	await comeBack(page);
	await expect(lineWords(page)).toBeVisible();
	await expect(sheetOf(page)).toHaveCount(0);
	await otherCtx.close();
});

test('while a reminder write is out its buttons are off, and a failure shows by the control that asked', async ({
	page,
}) => {
	const { me, other } = names();
	await seedRow6([me, other]);
	await devLogin(page.context().request, me);
	await fakePush(page, 'on');
	// Each mute is held until the test answers it.
	const held: ((fail: boolean) => void)[] = [];
	await page.route('**/api/accounts/me/reminder-mute', async (route) => {
		const fail = await new Promise<boolean>((answer) => held.push(answer));
		if (fail) return route.fulfill({ status: 500, json: { error: 'Reminders could not be changed.' } });
		await route.fallback();
	});
	await page.goto('/profile');
	const answer = async (fail: boolean) => {
		await expect.poll(() => held.length).toBe(1);
		if (fail) expectFailedRequest({ status: 500, path: /\/api\/accounts\/me\/reminder-mute$/ });
		held.pop()!(fail);
	};

	const sheet = sheetOf(page);
	const length = sheet.getByRole('button', { name: /^3 days/ });
	const inSection = section(page).getByRole('alert');
	await muteAll(page).click();
	await length.click();
	await expect(length).toBeDisabled();
	// A second tap on a button that is off sends nothing.
	await length.click({ force: true });
	await answer(true);
	await expect(sheet.getByRole('alert')).toHaveText('Reminders could not be changed.');
	await expect(inSection).toHaveCount(0);
	await expect(length).toBeEnabled();
	await sheet.getByRole('button', { name: 'Close' }).click();
	await expect(inSection).toHaveCount(0);

	// Shut before the answer comes: the section says so, above its Mute.
	await muteAll(page).click();
	await length.click();
	await sheet.getByRole('button', { name: 'Close' }).click();
	await answer(true);
	await expect(inSection).toHaveText('Reminders could not be changed.');

	// A mute that works clears it. Then an Unmute from the line fails, at the line.
	await muteAll(page).click();
	await length.click();
	await answer(false);
	await expect(lineWords(page)).toBeVisible();
	await expect(inSection).toHaveCount(0);
	const unmute = page.getByRole('button', { name: 'Unmute' });
	await unmute.click();
	await expect(unmute).toBeDisabled();
	await answer(true);
	await expect(page.getByRole('alert')).toHaveText('Reminders could not be changed.');
	await expect(inSection).toHaveCount(0);
	await expect(lineWords(page)).toBeVisible();

	// The same sheet opened from a row's bell, shut before the answer: that row says so.
	await page.getByRole('button', { name: /^Muted: reminders for Row 6/ }).click();
	await length.click();
	await sheet.getByRole('button', { name: 'Close' }).click();
	await answer(true);
	await expect(page.locator('li').getByRole('alert')).toHaveText('Reminders could not be changed.');
	await expect(inSection).toHaveCount(0);
});

test('one button turns this device off and on, and turns a switched-off account on', async ({ page }) => {
	const { me } = names();
	await devLogin(page.context().request, me);
	const account = { off: false };
	await fakePush(page, 'on', account);
	const sent: string[] = [];
	page.on('request', (r) => {
		if (r.url().endsWith('/api/push-subscriptions')) sent.push(r.method());
	});
	await page.goto('/profile');

	const off = section(page).getByRole('button', { name: 'Turn off both on this device' });
	const on = section(page).getByRole('button', { name: 'Turn both on' });
	await expect(off).toBeVisible();
	expect(Math.round((await off.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
	await off.click();
	await expect(section(page)).toContainText('Reminders: Off');
	await expect(section(page)).toContainText('Pings: Off');
	await on.click();
	await expect(section(page)).toContainText('Reminders: On');
	await expect(section(page)).toContainText('Pings: On');
	expect(sent).toEqual(['DELETE', 'POST']);

	// Subscribed, but the account is switched off: the section reads Off, and the
	// button saves the device again rather than unsubscribing it.
	account.off = true;
	// eslint-disable-next-line no-restricted-syntax -- the profile page, not a table
	await page.reload();
	await expect(section(page)).toContainText('Reminders: Off');
	sent.length = 0;
	await on.click();
	await expect(section(page)).toContainText('Reminders: On');
	expect(sent).toEqual(['POST']);
});

// The lobby's row turns a device on the same way, for the player the switch left behind.
test('the lobby reads "on" only when the account is on too, and its button switches it on', async ({ page }) => {
	const { me } = names();
	await devLogin(page.context().request, me);
	const { game } = await (await page.context().request.post('/api/tables')).json();
	created.push(game.id);
	await fakePush(page, 'on', { off: true });
	const sent: string[] = [];
	page.on('request', (r) => {
		if (r.url().endsWith('/api/push-subscriptions')) sent.push(r.method());
	});
	await visitTable(page, game.id);

	const row = page.getByRole('button', { name: /^Turn on notifications/ });
	await expect(row.locator('.status-word')).toHaveText('off');
	await row.click();
	await page.getByRole('button', { name: 'Turn on', exact: true }).click();
	await expect(row.locator('.status-word')).toHaveText('on');
	expect(sent).toEqual(['POST']);
});

// A stored lobby is drawn at once; the account it needs comes from a read of its own.
test('a lobby drawn from before still reads "on" while the account has not answered', async ({ page }) => {
	const { me } = names();
	await devLogin(page.context().request, me);
	const { game } = await (await page.context().request.post('/api/tables')).json();
	created.push(game.id);
	await fakePush(page, 'on');
	let held = false;
	await page.route('**/api/accounts/me', (route) => (held ? undefined : route.fallback()));
	await page.goto('/profile');
	const table = page.locator(`a.table-link[href="/table/${game.id}"]`);
	const state = page.getByRole('button', { name: /^Turn on notifications/ }).locator('.status-word');

	// Tapping through, not goto: a full load would drop the stored page.
	await table.click();
	await expect(state).toHaveText('on');
	await page.locator('a.home').click();
	await expect(table).toBeVisible();
	held = true;
	await table.click();
	await expect(state).toHaveText('on');
	await page.unrouteAll({ behavior: 'ignoreErrors' });
});

// With no account there is no push key, so a tap could only fail.
test('a lobby drawn from before holds its button off until the account has answered', async ({ page }) => {
	const { me } = names();
	await devLogin(page.context().request, me);
	const { game } = await (await page.context().request.post('/api/tables')).json();
	created.push(game.id);
	await fakePush(page, 'off');
	let holding = false;
	const held: import('@playwright/test').Route[] = [];
	await page.route('**/api/accounts/me', (route) => (holding ? void held.push(route) : route.fallback()));
	await page.goto('/profile');
	const table = page.locator(`a.table-link[href="/table/${game.id}"]`);
	const row = page.getByRole('button', { name: /^Turn on notifications/ });
	const enable = page.getByRole('button', { name: 'Turn on', exact: true });

	await table.click();
	await expect(row.locator('.status-word')).toHaveText('off');
	await page.locator('a.home').click();
	await expect(table).toBeVisible();
	holding = true;
	await table.click();
	await row.click();
	await expect(enable).toBeDisabled();

	holding = false;
	for (const route of held.splice(0)) await route.fallback();
	await enable.click();
	await expect(row.locator('.status-word')).toHaveText('on');
});

test('the section claims nothing until the browser answers, offers the button if it never does, and takes a late answer', async ({
	page,
}) => {
	const { me } = names();
	await devLogin(page.context().request, me);
	await page.clock.install();
	await fakePush(page, 'on');
	await page.addInitScript(() => {
		const read = PushManager.prototype.getSubscription;
		const held: (() => void)[] = [];
		(window as unknown as { answer: () => void }).answer = () => held.forEach((release) => release());
		PushManager.prototype.getSubscription = function () {
			return new Promise((resolve) => held.push(() => resolve(read.call(this))));
		};
	});
	await page.goto('/profile');

	await expect(section(page)).toContainText('When someone @mentions you in chat.');
	await expect(section(page)).not.toContainText(/Reminders:|Pings:/);
	await expect(section(page).getByRole('button')).toHaveCount(0);
	// Stands for a service worker that never becomes ready: either way the read never answers.
	await page.clock.fastForward(5_000);
	await expect(section(page)).toContainText('Reminders: Off');
	await expect(section(page).getByRole('button', { name: 'Turn both on' })).toBeVisible();
	await page.evaluate(() => (window as unknown as { answer: () => void }).answer());
	await expect(section(page)).toContainText('Reminders: On');
});

test('a read of this device sent before a tap does not undo it', async ({ page }) => {
	const { me } = names();
	await devLogin(page.context().request, me);
	await fakePush(page, 'on');
	// The second read (the load's own, after the one at mount) is answered late, with what it saw.
	await page.addInitScript(() => {
		const read = PushManager.prototype.getSubscription;
		let reads = 0;
		PushManager.prototype.getSubscription = async function () {
			const seen = await read.call(this);
			if (++reads !== 2) return seen;
			return new Promise((resolve) => {
				(window as unknown as { answer: () => void }).answer = () => resolve(seen);
			});
		};
	});
	await page.goto('/profile');
	await page.waitForFunction(() => 'answer' in window);

	await section(page).getByRole('button', { name: 'Turn off both on this device' }).click();
	await expect(section(page)).toContainText('Reminders: Off');
	await page.evaluate(async () => {
		(window as unknown as { answer: () => void }).answer();
		await new Promise((r) => setTimeout(r, 100));
	});
	await expect(section(page)).toContainText('Reminders: Off');
});

test('in the lobby too, a read of this device sent before a tap does not undo it', async ({ page }) => {
	const { me } = names();
	await devLogin(page.context().request, me);
	const { game } = await (await page.context().request.post('/api/tables')).json();
	created.push(game.id);
	await fakePush(page, 'off');
	// While `holding`, a read is answered late, with what it saw: no subscription.
	await page.addInitScript(() => {
		const read = PushManager.prototype.getSubscription;
		const w = window as unknown as { holding: boolean; held: (() => void)[] };
		w.holding = false;
		w.held = [];
		PushManager.prototype.getSubscription = async function () {
			const seen = await read.call(this);
			if (!w.holding) return seen;
			return new Promise((resolve) => w.held.push(() => resolve(seen)));
		};
	});
	await visitTable(page, game.id);
	const row = page.getByRole('button', { name: /^Turn on notifications/ });
	await expect(row.locator('.status-word')).toHaveText('off');
	await row.click();

	// Coming back to the page reads the device twice: for the table's "Ping me" row, and for this
	// one. Both are held, since which of them asks first is not this test's business.
	await page.evaluate(() => {
		(window as unknown as { holding: boolean }).holding = true;
		window.dispatchEvent(new Event('focus'));
	});
	await page.waitForFunction(() => (window as unknown as { held: unknown[] }).held.length >= 2);
	await page.evaluate(() => ((window as unknown as { holding: boolean }).holding = false));
	await page.getByRole('button', { name: 'Turn on', exact: true }).click();
	await expect(row.locator('.status-word')).toHaveText('on');
	await page.evaluate(async () => {
		(window as unknown as { held: (() => void)[] }).held.forEach((answer) => answer());
		await new Promise((r) => setTimeout(r, 100));
	});
	await expect(row.locator('.status-word')).toHaveText('on');
});

/** Holds the writes to the mute on every table until told how to answer the next one. */
async function holdEveryWrites(page: Page) {
	const held: import('@playwright/test').Route[] = [];
	await page.route('**/api/accounts/me/reminder-mute', (route) => void held.push(route));
	return async (answer: 'ok' | 'fail') => {
		await expect.poll(() => held.length).toBeGreaterThan(0);
		const route = held.shift()!;
		if (answer === 'ok') return route.fallback();
		expectFailedRequest({ status: 500, path: /\/api\/accounts\/me\/reminder-mute$/ });
		return route.fulfill({ status: 500, json: { error: 'The server would not.' } });
	};
}

test('a mute that failed from a bell stops showing once a later one works', async ({ page }) => {
	const { me, other } = names();
	const id = await seedRow6([me, other]);
	await devLogin(page.context().request, me);
	expect(
		(await page.context().request.post('/api/accounts/me/reminder-mute', { data: { days: 3 } })).ok(),
	).toBeTruthy();
	await page.goto('/profile');
	const answer = await holdEveryWrites(page);

	await rowOf(page, id)
		.getByRole('button', { name: /^Muted/ })
		.click();
	await sheetOf(page)
		.getByRole('button', { name: /^1 week/ })
		.click();
	await sheetOf(page).getByRole('button', { name: 'Close' }).click();
	await answer('fail');
	await expect(rowOf(page, id)).toContainText('The server would not.');

	await page.getByRole('button', { name: 'Unmute' }).click();
	await answer('ok');
	await expect(lineWords(page)).toHaveCount(0);
	await expect(page.getByText('The server would not.')).toHaveCount(0);
});

test("a table's own sheet, opened while every table is being muted, shuts when that takes its bell", async ({
	page,
}) => {
	const { me, other } = names();
	const id = await seedRow6([me, other]);
	await devLogin(page.context().request, me);
	await fakePush(page, 'on');
	await page.goto('/profile');
	const answer = await holdEveryWrites(page);

	await muteAll(page).click();
	await sheetOf(page)
		.getByRole('button', { name: /^3 days/ })
		.click();
	await sheetOf(page).getByRole('button', { name: 'Close' }).click();
	await expect(sheetOf(page)).toHaveCount(0);
	await rowOf(page, id).getByRole('button', { name: /^Mute/ }).click();
	await expect(sheetOf(page)).toBeVisible();

	await answer('ok');
	await expect(lineWords(page)).toBeVisible();
	await expect(sheetOf(page)).toHaveCount(0);
});

test('the keyboard stays put as the device button and the line above the tables change', async ({ page }) => {
	const { me, other } = names();
	await seedRow6([me, other]);
	await devLogin(page.context().request, me);
	expect(
		(await page.context().request.post('/api/accounts/me/reminder-mute', { data: { days: 3 } })).ok(),
	).toBeTruthy();
	await fakePush(page, 'on');
	await page.goto('/profile');
	const off = section(page).getByRole('button', { name: 'Turn off both on this device' });
	const on = section(page).getByRole('button', { name: 'Turn both on' });
	const ringed = () => page.evaluate(() => document.activeElement?.matches(':focus-visible'));

	// A tap: where the browser focused the button, the next one takes over with no ring.
	await off.click();
	await expect(on).toBeFocused();
	expect(await ringed()).toBe(false);

	await on.press('Enter');
	await expect(off).toBeFocused();
	expect(await ringed()).toBe(true);
	await off.press('Enter');
	await expect(on).toBeFocused();

	await page.getByRole('button', { name: 'Unmute' }).press('Enter');
	await expect(lineWords(page)).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Your tables' })).toBeFocused();
});

const topOf = async (control: Locator) => (await control.boundingBox())!.y;

// The line above "Your tables" comes and goes with the mute. The control used must not ride on
// it, with the browser's scroll anchoring (Chrome, Firefox) or without it (Safari).
for (const anchoring of ['on', 'off']) {
	test(`muting and unmuting every table leave the control used where it was (scroll anchoring ${anchoring})`, async ({
		page,
	}) => {
		const { me, other } = names();
		const id = await seedRow6([me, other]);
		await seedRow6([me, other]);
		await devLogin(page.context().request, me);
		await fakePush(page, 'on');
		await page.setViewportSize({ width: 375, height: 667 });
		await page.goto('/profile');
		if (anchoring === 'off') await page.addStyleTag({ content: '* { overflow-anchor: none !important; }' });
		const sheet = sheetOf(page);
		const inMiddle = (control: Locator) => control.evaluate((el) => el.scrollIntoView({ block: 'center' }));
		const stays = async (control: Locator, from: number) =>
			expect(Math.abs((await topOf(control)) - from)).toBeLessThanOrEqual(2);

		// From the section, both ways. The page is taller with the line than without it.
		const button = section(page).getByRole('button', { name: /every table/ });
		await inMiddle(button);
		let from = await topOf(button);
		await button.click();
		await sheet.getByRole('button', { name: /^3 days/ }).click();
		await expect(lineWords(page)).toHaveCount(1);
		await expect(sheet).toHaveCount(0);
		await stays(button, from);
		await button.click();
		await sheet.getByRole('button', { name: 'Unmute' }).click();
		await expect(lineWords(page)).toHaveCount(0);
		await expect(sheet).toHaveCount(0);
		await stays(button, from);

		// From a row's sheet, which can only end it. The row is put near the top of the screen,
		// with room above it for the line to go.
		await button.click();
		await sheet.getByRole('button', { name: /^3 days/ }).click();
		await expect(lineWords(page)).toHaveCount(1);
		const bell = rowOf(page, id).locator('.bell');
		await bell.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 40));
		from = await topOf(bell);
		await bell.click();
		await sheet.getByRole('button', { name: 'Unmute' }).click();
		await expect(lineWords(page)).toHaveCount(0);
		await expect(sheet).toHaveCount(0);
		await stays(bell, from);
	});
}
