import { test, expect, request as pwRequest, type APIRequestContext, type Page } from './fixtures';
import { deleteGame } from './helpers';
import { E2E } from './baseUrl';

// The profile page's table list: groups under small headings (the last, the
// archived tables, shut until opened), each table a tappable row that says the
// table's own title and who is there. What the rows show (titles, clocks, "N
// unread") is pinned for the markup by TableRow.test.ts; this spec checks the
// same page against a real server, with
// real games in each state, and that the row still behaves as a row (the whole
// of it opens the table, the bell beside it does not), and the bell's sheet mutes
// and unmutes.
//
// Every run uses brand-new accounts, so the profile lists exactly these games
// and nothing left over from another spec.

test.use({ viewport: { width: 375, height: 812 } });

const created: number[] = [];
test.afterEach(async ({ request }) => {
	while (created.length) await deleteGame(request, created.pop()!);
});

async function devLogin(api: APIRequestContext, username: string) {
	const res = await api.post(`/api/dev/login?username=${encodeURIComponent(username)}`);
	expect(res.ok(), `dev-login for ${username} failed`).toBeTruthy();
}

/** A Main Event table at row 6 with Seek Answers prepared by the first player,
 *  so the game is waiting on whoever sits first. */
async function seedRow6(players: string[]): Promise<{ id: number; joinCode: string }> {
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
	return { id: body.game_id, joinCode: body.join_code };
}

/** Three tables for `me`: the game waits on me in one, on `other` in the
 *  second, and the third is finished. There is no way to finish a game from the
 *  dev API, so the third is a live table whose list entry is rewritten to
 *  "ended" on its way to the page: the real response, with one phase changed. */
async function openProfile(page: Page, me: string, other: string) {
	const mine = await seedRow6([me, other]);
	const theirs = await seedRow6([other, me]);
	const done = await seedRow6([me, other]);

	await page.route('**/api/accounts/me/tables', async (route) => {
		const res = await route.fetch();
		const json = await res.json();
		for (const t of json.tables) {
			if (t.game_id === done.id) {
				t.phase = 'ended';
				t.waiting_on_player_ids = [];
			}
		}
		await route.fulfill({ response: res, json });
	});

	await devLogin(page.context().request, me);
	await page.goto('/profile');
	await expect(page.getByRole('heading', { name: 'Your tables' })).toBeVisible();
	return { mine, theirs, done };
}

const names = () => {
	const tag = Math.random().toString(36).slice(2, 6);
	return { me: `pt${tag}`, other: `po${tag}` };
};

test('tables sit under the heading that says whose move it is', async ({ page }) => {
	const { me, other } = names();
	const { mine, theirs, done } = await openProfile(page, me, other);

	const you = page.getByRole('list', { name: 'Waiting on you' });
	const others = page.getByRole('list', { name: 'Waiting on others' });
	const finished = page.getByRole('list', { name: 'Finished' });

	await expect(you.locator(`a[href="/table/${mine.id}"]`)).toBeVisible();
	await expect(others.locator(`a[href="/table/${theirs.id}"]`)).toBeVisible();
	await expect(finished.locator(`a[href="/table/${done.id}"]`)).toBeVisible();
	// One row each: nothing sits under two headings.
	await expect(page.locator('a[href^="/table/"]')).toHaveCount(3);
});

test('a group with no tables shows no heading', async ({ page }) => {
	const { me, other } = names();
	const theirs = await seedRow6([other, me]);
	await devLogin(page.context().request, me);
	await page.goto('/profile');
	await expect(page.locator(`a[href="/table/${theirs.id}"]`)).toBeVisible();

	await expect(page.getByRole('heading', { name: 'Waiting on others' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Waiting on you' })).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Finished' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: /^Archived/ })).toHaveCount(0);
});

// There is no way to age a table from the dev API either, so this rewrites one
// list entry the same way: the real response, with one table marked archived.
// How the server decides it is pinned by its integration tests.
test('archived tables sit in a shut group that opens, and stays open over a refetch', async ({ page }) => {
	const { me, other } = names();
	const quiet = await seedRow6([me, other]);
	const live = await seedRow6([other, me]);
	let fetches = 0;
	await page.route('**/api/accounts/me/tables', async (route) => {
		const res = await route.fetch();
		const json = await res.json();
		fetches++;
		for (const t of json.tables) {
			if (t.game_id !== quiet.id) continue;
			t.archived = true;
			// Something only a later answer has, to see it arrive.
			if (fetches > 1) t.unread_count = 7;
		}
		await route.fulfill({ response: res, json });
	});
	await page.clock.install();
	await devLogin(page.context().request, me);
	await page.goto('/profile');

	const toggle = page.getByRole('button', { name: 'Archived · 1' });
	const row = page.locator(`a[href="/table/${quiet.id}"]`);
	await expect(page.locator(`a[href="/table/${live.id}"]`)).toBeVisible();
	await expect(toggle).toHaveAttribute('aria-expanded', 'false');
	await expect(row).toHaveCount(0);
	expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(44);

	await toggle.click();
	await expect(toggle).toHaveAttribute('aria-expanded', 'true');
	await expect(row).toContainText('Row 6 · Seek Answers');
	await expect(row).not.toContainText('waiting on');
	await expect(page.getByRole('button', { name: /reminders for/ })).toHaveCount(0);

	// Coming back to the page refetches the list, once ten seconds have passed.
	await page.clock.fastForward(11_000);
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await expect(row).toContainText('7 unread');
	await expect(toggle).toHaveAttribute('aria-expanded', 'true');

	// Shut again on the next visit: nothing is remembered.
	// eslint-disable-next-line no-restricted-syntax -- the profile page, not a table
	await page.reload();
	await expect(toggle).toHaveAttribute('aria-expanded', 'false');
});

// The number on the installed app's icon. The OS draws it, so what a test can see
// is the call: the Badging API is stubbed to record what the page asks for.
test('the app-icon badge is the number of tables waiting on you', async ({ page }) => {
	await page.addInitScript(() => {
		const w = window as unknown as { __badge: (number | 'cleared')[] };
		w.__badge = [];
		Object.defineProperties(navigator, {
			setAppBadge: { value: async (n: number) => void w.__badge.push(n) },
			clearAppBadge: { value: async () => void w.__badge.push('cleared') },
		});
	});
	const badge = () => page.evaluate(() => (window as unknown as { __badge: (number | 'cleared')[] }).__badge);

	const { me, other } = names();
	const first = await seedRow6([me, other]);
	await seedRow6([me, other]);
	await seedRow6([other, me]);
	const quiet = await seedRow6([me, other]);
	let allQuiet = false;
	await page.route('**/api/accounts/me/tables', async (route) => {
		const res = await route.fetch();
		const json = await res.json();
		for (const t of json.tables) {
			if (t.game_id === quiet.id || allQuiet) t.archived = true;
			// A muted table is still waiting on you.
			if (t.game_id === first.id) t.reminder_muted_until = '2099-01-01T00:00:00Z';
		}
		await route.fulfill({ response: res, json });
	});
	await devLogin(page.context().request, me);

	await page.goto('/profile');
	await expect.poll(badge).toEqual([2]);

	allQuiet = true;
	// eslint-disable-next-line no-restricted-syntax -- the profile page, not a table
	await page.reload();
	await expect.poll(badge).toEqual(['cleared']);
});

test("a row says the table's title and its players, and shows no join code", async ({ page }) => {
	const { me, other } = names();
	const { mine, done } = await openProfile(page, me, other);

	const row = page.locator(`a[href="/table/${mine.id}"]`);
	await expect(row).toContainText('Row 6 · Seek Answers');
	await expect(row).toContainText(me);
	await expect(row).toContainText(other);
	// The game is waiting on me here, and the row says so in words as well as the clock.
	await expect(row).toContainText('the game is waiting on you');

	// A finished table reads "Game over" and waits on no one.
	const finishedRow = page.locator(`a[href="/table/${done.id}"]`);
	await expect(finishedRow).toContainText('Game over');
	await expect(finishedRow).not.toContainText('waiting on');

	// The code is for inviting someone, which is done from the table, not here.
	await expect(page.getByText(mine.joinCode)).toHaveCount(0);
	await expect(page.getByText(done.joinCode)).toHaveCount(0);
});

test('unread chat shows as "N unread" on the row it belongs to, and no other', async ({ page, browser }) => {
	const { me, other } = names();
	const { mine, theirs, done } = await openProfile(page, me, other);

	// Bob posts in the live table I owe a move in, and in the finished one I
	// haven't opened: a finished table shows its unread chat too (R19-40-A).
	const otherCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(otherCtx.request, other);
	for (const tableID of [mine.id, done.id]) {
		for (const body of ['first', 'second']) {
			const res = await otherCtx.request.post(`/api/tables/${tableID}/posts`, { data: { body } });
			expect(res.ok(), 'chat post failed').toBeTruthy();
		}
	}
	await otherCtx.close();

	// eslint-disable-next-line no-restricted-syntax -- the profile page, not a table
	await page.reload();
	await expect(page.locator(`a[href="/table/${mine.id}"]`)).toContainText('2 unread');
	const finishedRow = page.locator(`a[href="/table/${done.id}"]`);
	await expect(finishedRow).toContainText('2 unread');
	await expect(finishedRow).toContainText('Game over');
	await expect(page.locator(`a[href="/table/${theirs.id}"]`)).not.toContainText(/\d+\s+unread/);
});

test('the whole row opens the table, but its bell only opens the mute sheet', async ({ page }) => {
	const { me, other } = names();
	const { mine, theirs } = await openProfile(page, me, other);

	// The bell exists only on a table that is waiting on me.
	const bell = page.getByRole('button', { name: /reminders for Row 6 · Seek Answers/ });
	await expect(bell).toHaveCount(1);
	await expect(bell).toHaveText('Mute');
	await expect(page.locator(`a[href="/table/${theirs.id}"]`)).toBeVisible();
	const box = await bell.boundingBox();
	expect(box!.width).toBeGreaterThanOrEqual(44);
	expect(box!.height).toBeGreaterThanOrEqual(44);

	// Tapping the bell stays here, and nothing is sent until a length is picked.
	await bell.click();
	await expect(page).toHaveURL(/\/profile$/);
	const sheet = page.getByRole('dialog');
	await expect(sheet.getByRole('heading', { name: 'Mute reminders' })).toBeVisible();
	await expect(sheet).toContainText('Row 6 · Seek Answers. It stays your move, and pings still reach you.');
	await expect(sheet.getByRole('button', { name: 'Unmute' })).toHaveCount(0);
	for (const length of ['3 days', '1 week', '3 weeks']) {
		const button = sheet.getByRole('button', { name: new RegExp(`^${length} until `) });
		// Rounded: the sheet's buttons can measure 43.99994 where the layout says 44.
		expect(Math.round((await button.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
	}

	// A length mutes, on the real server, and shuts the sheet.
	await sheet.getByRole('button', { name: /^1 week/ }).click();
	await expect(sheet).toHaveCount(0);
	await expect(bell).toHaveText('Muted');
	// eslint-disable-next-line no-restricted-syntax -- the profile page, not a table
	await page.reload();
	await expect(bell).toHaveText('Muted');

	// Muted, the same tap offers Unmute as the main button.
	await bell.click();
	await expect(sheet.getByRole('heading', { name: /^Muted until / })).toBeVisible();
	await expect(sheet).toContainText('Or mute from now for:');
	const unmute = sheet.getByRole('button', { name: 'Unmute' });
	await expect(unmute).toHaveClass(/primary/);
	await unmute.click();
	await expect(sheet).toHaveCount(0);
	await expect(bell).toHaveText('Mute');

	// Tapping anywhere else on the row, here its far right edge (the arrow), opens the table.
	const row = page.locator(`a[href="/table/${mine.id}"]`);
	const rowBox = (await row.locator('xpath=..').boundingBox())!;
	await page.mouse.click(rowBox.x + rowBox.width - 4, rowBox.y + rowBox.height / 2);
	await expect(page).toHaveURL(new RegExp(`/table/${mine.id}$`));
});

// A refresh can find the reminders ended under an open sheet. It shuts, and must not
// open again by itself when the table's bell comes back.
test('a sheet shut because its bell went does not come back with the bell', async ({ page }) => {
	const { me, other } = names();
	const mine = await seedRow6([me, other]);
	let ended = false;
	await page.route('**/api/accounts/me/tables', async (route) => {
		const res = await route.fetch();
		const json = await res.json();
		for (const t of json.tables) if (t.game_id === mine.id) t.reminder_exhausted = ended;
		await route.fulfill({ response: res, json });
	});
	await page.clock.install();
	await devLogin(page.context().request, me);
	await page.goto('/profile');
	const comeBack = async () => {
		await page.clock.fastForward(11_000);
		await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	};
	const bell = page.getByRole('button', { name: /reminders for Row 6 · Seek Answers/ });
	const sheet = page.getByRole('dialog');
	await bell.click();
	await expect(sheet).toBeVisible();

	ended = true;
	await comeBack();
	await expect(bell).toHaveCount(0);
	await expect(sheet).toHaveCount(0);

	ended = false;
	await comeBack();
	await expect(bell).toBeVisible();
	await expect(sheet).toHaveCount(0);
});

test('Join is grey until a code is typed, and creating a table is the secondary button', async ({ page }) => {
	const { me } = names();
	await devLogin(page.context().request, me);
	await page.goto('/profile');

	const join = page.getByRole('button', { name: 'Join', exact: true });
	await expect(join).toBeDisabled();
	await page.getByLabel('Join code or link').fill('abc123');
	await expect(join).toBeEnabled();

	await expect(join).toHaveClass(/primary/);
	await expect(page.getByRole('button', { name: 'Create a new table' })).toHaveClass(/secondary/);
	// Join and Send feedback are the page's two main buttons: each is where the eye should go
	// (docs/style/components/pages-outside-a-game.md, "A main button marks where we want the eye to go").
	await expect(page.locator('button.action-btn.primary')).toHaveText(['Join', 'Send feedback']);
});

test('the page never scrolls sideways, at 320 (WCAG 1.4.10 reflow)', async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 800 });
	const { me, other } = names();
	await openProfile(page, me, other);
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
	);
	expect(overflow).toBeLessThanOrEqual(0);
});
