import {
	test,
	expect,
	expectFailedRequest,
	request as pwRequest,
	type APIRequestContext,
	type Locator,
	type Page,
} from './fixtures';
import { afterTwoFrames, deleteGame } from './helpers';
import { noPushKeys } from './helpers/push';
import { E2E } from './baseUrl';

// A failed action on the profile page shows its error beside the control that
// raised it (docs/style/errors.md, rule 1), on this page just above that
// control's row, not in one line above "Your tables", which on a phone sits out
// of sight below the Join button. Each test fails the request it is about, on the real
// page, at the phone size.

test.use({ viewport: { width: 375, height: 667 } });

// The bells here are the ones a table with a device to ring has: a server that can't push asks about
// none, whatever the e2e server is set up with.
test.beforeEach(({ page }) => noPushKeys(page));

const created: number[] = [];
test.afterEach(async ({ request }) => {
	while (created.length) await deleteGame(request, created.pop()!);
});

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

const names = () => {
	const tag = Math.random().toString(36).slice(2, 6);
	return { me: `pe${tag}`, other: `pf${tag}` };
};

/** Enough tables that a control under the list, scrolled to the foot of the screen,
 *  leaves the top of the page well out of sight, where the old single message was. */
async function seedTables(me: string, other: string) {
	for (let i = 0; i < 8; i++) await seedRow6(i % 2 ? [other, me] : [me, other]);
}

/** Scrolls the control to the very foot of the screen, as far down as a player can have it. */
const toTheFoot = (control: Locator) => control.evaluate((el) => el.scrollIntoView({ block: 'end' }));

/** The message and the whole control are on screen, the message just above. */
async function expectAbove(error: Locator, control: Locator) {
	await expect(error).toBeVisible();
	await expect(error, 'the message is wholly on screen').toBeInViewport({ ratio: 1 });
	await expect(control, 'the whole control is on screen').toBeInViewport({ ratio: 1 });
	const errorBox = (await error.boundingBox())!;
	const controlBox = (await control.boundingBox())!;
	expect(errorBox.y + errorBox.height, 'the message sits above the control').toBeLessThanOrEqual(controlBox.y + 1);
}

/** The alert that says `message`, wherever it is drawn. */
const alertWith = (page: Page, message: string) => page.getByRole('alert').filter({ hasText: message });

test('a failed Join shows its error above Join, with Join at the foot of the screen', async ({ page }) => {
	const { me, other } = names();
	await seedTables(me, other);
	await page.route('**/api/tables/join', (route) =>
		route.fulfill({ status: 404, json: { error: 'No table has that join code.' } }),
	);
	await devLogin(page.context().request, me);
	await page.goto('/profile');
	await expect(page.getByRole('heading', { name: 'Your tables' })).toBeVisible();

	await page.getByLabel('Join code or link').fill('ABC123');
	const join = page.getByRole('button', { name: 'Join', exact: true });
	await toTheFoot(join);
	await expect(page.getByRole('heading', { name: 'Your tables' }), 'the top is off screen').not.toBeInViewport();
	expectFailedRequest({ status: 404, path: /\/api\/tables\/join$/ });
	await join.click();

	await expectAbove(alertWith(page, 'No table has that join code.'), join);
	await expect(join).toBeEnabled();
});

test('a failed Create shows its error above Create a new table, and the button unlocks', async ({ page }) => {
	const { me, other } = names();
	await seedTables(me, other);
	await page.route('**/api/tables', (route) => {
		if (route.request().method() !== 'POST') return route.fallback();
		return route.fulfill({ status: 500, json: { error: 'Could not start a new table.' } });
	});
	await devLogin(page.context().request, me);
	await page.goto('/profile');
	await expect(page.getByRole('heading', { name: 'Join a table' })).toBeVisible();

	const create = page.getByRole('button', { name: 'Create a new table' });
	await toTheFoot(create);
	await expect(page.getByRole('heading', { name: 'Your tables' }), 'the top is off screen').not.toBeInViewport();
	expectFailedRequest({ status: 500, path: /\/api\/tables$/ });
	await create.click();

	await expectAbove(alertWith(page, 'Could not start a new table.'), create);
	await expect(create).toBeEnabled();
});

test('a failed account edit shows its error above Save, with Save at the foot of the screen, and Cancel clears it', async ({
	page,
}) => {
	const { me } = names();
	await page.route('**/api/accounts/me', (route) => {
		if (route.request().method() !== 'PATCH') return route.fallback();
		return route.fulfill({ status: 409, json: { error: 'That player name is taken.' } });
	});
	await devLogin(page.context().request, me);
	await page.goto('/profile');
	await expect(page.getByRole('heading', { name: 'Account' })).toBeVisible();

	await page.getByRole('button', { name: 'Edit player name' }).click();
	await page.getByLabel('Player name', { exact: true }).fill('someone else');
	const save = page.getByRole('button', { name: 'Save', exact: true });
	await toTheFoot(save);
	expectFailedRequest({ status: 409, path: /\/api\/accounts\/me$/ });
	await save.click();

	const error = alertWith(page, 'That player name is taken.');
	await expectAbove(error, save);
	const row = page.locator('div.row', { has: error });
	await row.getByRole('button', { name: 'Cancel', exact: true }).click();
	await expect(error).toHaveCount(0);
	await expect(page.getByLabel('Player name', { exact: true })).toHaveCount(0);
});

test('a failed mute shows its error in the sheet, or on the row once the sheet is shut', async ({ page }) => {
	const { me, other } = names();
	const id = await seedRow6([me, other]);
	// Each mute is held until the test answers it with a failure.
	const held: (() => void)[] = [];
	await page.route(`**/api/tables/${id}/reminder-mute`, async (route) => {
		await new Promise<void>((answer) => held.push(answer));
		await route.fulfill({ status: 500, json: { error: 'Reminders could not be changed.' } });
	});
	// The turn passes and comes back by rewriting whom the real list says the table waits on.
	let passed = false;
	await page.route('**/api/accounts/me/tables', async (route) => {
		const res = await route.fetch();
		const json = await res.json();
		if (passed) for (const t of json.tables) t.waiting_on_player_ids = [];
		await route.fulfill({ response: res, json });
	});
	await page.clock.install();
	await devLogin(page.context().request, me);
	await page.goto('/profile');

	const bell = page.getByRole('button', { name: /reminders for Row 6 · Seek Answers/ });
	const sheet = page.getByRole('dialog');
	const length = sheet.getByRole('button', { name: /^3 days/ });
	const row = page.locator('li', { has: page.locator(`a[href="/table/${id}"]`) });
	const error = row.getByRole('alert');
	const fail = async () => {
		await expect.poll(() => held.length).toBe(1);
		expectFailedRequest({ status: 500, path: /\/api\/tables\/\d+\/reminder-mute$/ });
		held.pop()!();
	};

	await bell.click();
	await length.click();
	// Off while the request is out, so a second tap sends nothing more.
	await expect(length).toBeDisabled();
	await fail();
	await expect(sheet.getByRole('alert')).toHaveText('Reminders could not be changed.');
	await expect(error).toHaveCount(0);
	// The sheet unlocks after a failure, so the player can try again. Shutting it drops the error.
	await expect(length).toBeEnabled();
	await sheet.getByRole('button', { name: 'Close' }).click();
	await expect(error).toHaveCount(0);
	await expect(bell).toHaveText('Mute');

	// Shut before the answer comes: the row says so.
	await bell.click();
	await length.click();
	await sheet.getByRole('button', { name: 'Close' }).click();
	await fail();
	await expect(error).toHaveText('Reminders could not be changed.');
	await expectAbove(error, row.locator(`a[href="/table/${id}"]`));

	// Coming back to the page refetches the list, once ten seconds have passed.
	const comeBack = async () => {
		await page.clock.fastForward(11_000);
		await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	};
	passed = true;
	await comeBack();
	await expect(bell).toHaveCount(0);
	await expect(error).toHaveCount(0);

	passed = false;
	await comeBack();
	await expect(bell).toBeVisible();
	await expect(error, "the last wait's failure is not about this one").toHaveCount(0);
});

// No dev route ages a wait, so the list is rewritten to say the reminders have ended.
test('a failed restart shows its error on the row, until the line it came from goes', async ({ page }) => {
	const { me, other } = names();
	const id = await seedRow6([me, other]);
	const held: (() => void)[] = [];
	await page.route(`**/api/tables/${id}/reminder-restart`, async (route) => {
		await new Promise<void>((answer) => held.push(answer));
		await route.fulfill({ status: 500, json: { error: 'could not restart reminders' } });
	});
	let ended = true;
	await page.route('**/api/accounts/me/tables', async (route) => {
		const res = await route.fetch();
		const json = await res.json();
		for (const t of json.tables) t.reminder_exhausted = ended;
		await route.fulfill({ response: res, json });
	});
	await page.clock.install();
	await devLogin(page.context().request, me);
	await page.goto('/profile');

	const row = page.locator('li', { has: page.locator(`a[href="/table/${id}"]`) });
	const restart = row.getByRole('button', { name: /^Restart reminders/ });
	const error = row.getByRole('alert');
	await restart.click();
	// Off while the request is out, so a second tap sends nothing more.
	await expect(restart).toBeDisabled();
	await expect.poll(() => held.length).toBe(1);
	expectFailedRequest({ status: 500, path: /\/api\/tables\/\d+\/reminder-restart$/ });
	held.pop()!();
	await expect(error).toHaveText('could not restart reminders');
	await expectAbove(error, restart);
	await expect(restart).toBeEnabled();
	await expect(page).toHaveURL(/\/profile$/);

	// A later read finds them going again: the line and its error leave together.
	const comeBack = async () => {
		await page.clock.fastForward(11_000);
		await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	};
	ended = false;
	await comeBack();
	await expect(restart).toHaveCount(0);
	await expect(error).toHaveCount(0);

	ended = true;
	await comeBack();
	await expect(restart).toBeVisible();
	await expect(error, "the last wait's failure is not about this one").toHaveCount(0);
});

/** Answers the first read of the account with a 500, and lets the rest through. */
async function failFirstAccountRead(page: Page, message: string) {
	let calls = 0;
	await page.route('**/api/accounts/me', (route) => {
		if (route.request().method() !== 'GET' || ++calls > 1) return route.fallback();
		return route.fulfill({ status: 500, json: { error: message } });
	});
}

test('a failed retry of the load shows Loading… while it runs and its message again after', async ({ page }) => {
	const MESSAGE = 'Could not reach your account.';
	let calls = 0;
	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/api/accounts/me', async (route) => {
		if (route.request().method() !== 'GET') return route.fallback();
		calls++;
		// The first answer fails; the retry is held until the test lets it fail too.
		if (calls > 1) await gate;
		return route.fulfill({ status: 500, json: { error: MESSAGE } });
	});
	const { me } = names();
	await devLogin(page.context().request, me);
	// The load and its Retry both fail.
	expectFailedRequest({ status: 500, path: /\/api\/accounts\/me$/, times: 2 });
	await page.goto('/profile');

	const message = alertWith(page, MESSAGE);
	await expect(message).toBeVisible();
	await page.getByRole('button', { name: 'Retry' }).click();
	await expect.poll(() => calls).toBe(2);
	await expect(page.getByText('Loading…', { exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Retry' }), 'no second tap while it runs').toHaveCount(0);

	release();
	await expect(message).toBeVisible();
	await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
});

test('a retry whose account answers before its tables shows no half page', async ({ page }) => {
	await failFirstAccountRead(page, 'Could not reach your account.');
	let calls = 0;
	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/api/accounts/me/tables', async (route) => {
		if (++calls > 1) await gate;
		return route.fallback();
	});
	const { me } = names();
	await devLogin(page.context().request, me);
	expectFailedRequest({ status: 500, path: /\/api\/accounts\/me$/ });
	await page.goto('/profile');

	const answered = page.waitForResponse((r) => r.url().endsWith('/api/accounts/me') && r.ok());
	await page.getByRole('button', { name: 'Retry' }).click();
	await answered;
	await expect.poll(() => calls).toBe(2);
	await afterTwoFrames(page);
	await expect(page.getByText('Loading…', { exact: true })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Join a table' })).toHaveCount(0);

	release();
	await expect(page.getByRole('heading', { name: 'Join a table' })).toBeVisible();
	await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a retry that works scrolls to the section the link named', async ({ page }) => {
	const { me, other } = names();
	await seedTables(me, other);
	await failFirstAccountRead(page, 'Could not reach your account.');
	await devLogin(page.context().request, me);
	expectFailedRequest({ status: 500, path: /\/api\/accounts\/me$/ });
	await page.goto('/profile#notifications');

	await page.getByRole('button', { name: 'Retry' }).click();
	const heading = page.getByRole('heading', { name: 'Notifications' });
	await expect(heading).toBeInViewport();
	expect((await heading.boundingBox())!.y, 'at the top of the screen').toBeLessThan(100);
});

test('a load error goes when a later refresh brings the tables', async ({ page }) => {
	const { me, other } = names();
	const id = await seedRow6([me, other]);
	let calls = 0;
	await page.route('**/api/accounts/me/tables', (route) =>
		++calls === 1 ? route.fulfill({ status: 500, json: { error: 'x' } }) : route.fallback(),
	);
	await page.clock.install();
	await devLogin(page.context().request, me);
	expectFailedRequest({ status: 500, path: /\/api\/accounts\/me\/tables$/ });
	await page.goto('/profile');
	const message = alertWith(page, 'Could not load your tables.');
	await expect(message).toBeVisible();

	// Coming back to the page refetches the list, once ten seconds have passed.
	await page.clock.fastForward(11_000);
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await expect(page.locator(`a[href="/table/${id}"]`)).toBeVisible();
	await expect(message).toHaveCount(0);
});

test('a slow failure does not pull back a player who has scrolled away', async ({ page }) => {
	const { me, other } = names();
	await seedTables(me, other);
	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/api/tables/join', async (route) => {
		await gate;
		return route.fulfill({ status: 404, json: { error: 'No table has that join code.' } });
	});
	await devLogin(page.context().request, me);
	await page.goto('/profile');
	await page.getByLabel('Join code or link').fill('ABC123');
	const join = page.getByRole('button', { name: 'Join', exact: true });
	await toTheFoot(join);
	expectFailedRequest({ status: 404, path: /\/api\/tables\/join$/ });
	await join.click();

	await page.evaluate(() => window.scrollTo(0, 0));
	await expect(join).not.toBeInViewport();
	release();
	await expect(alertWith(page, 'No table has that join code.')).toHaveCount(1);
	await afterTwoFrames(page);
	expect(await page.evaluate(() => window.scrollY), 'the page stayed where the player put it').toBe(0);
});

test('a failed passkey removal shows above that passkey, and no other', async ({ page }) => {
	const passkey = (id: number, created_at: string) => ({ id, created_at, last_used_at: null });
	await page.route('**/api/passkeys', (route) =>
		route.fulfill({ json: { passkeys: [passkey(1, '2026-01-02T00:00:00Z'), passkey(2, '2026-03-04T00:00:00Z')] } }),
	);
	await page.route('**/api/passkeys/2', (route) =>
		route.fulfill({ status: 500, json: { error: 'That passkey could not be removed.' } }),
	);
	const { me } = names();
	await devLogin(page.context().request, me);
	await page.goto('/profile');

	const lines = page.locator('.passkey-list li');
	await expect(lines).toHaveCount(2);
	const second = lines.nth(1);
	const remove = second.getByRole('button', { name: 'Remove passkey' });
	await toTheFoot(remove);
	expectFailedRequest({ status: 500, path: /\/api\/passkeys\/\d+$/ });
	await remove.click();

	await expectAbove(second.getByRole('alert'), remove);
	await expect(page.getByRole('alert')).toHaveCount(1);
	await expect(remove).toHaveAttribute('aria-disabled', 'false');
});
