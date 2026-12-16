import { test, expect, type Browser, type BrowserContext, type Page } from './fixtures';
import {
	animationsDone,
	cleanupGameAfterEach,
	serverHasCaughtUp,
	tableTitle,
	watchFrames,
	visitTable,
	reloadTable,
} from './helpers';
import { E2E } from './baseUrl';
import { closeContextsAfterEach } from './helpers/make_war';

// The Rankings sheet: a podium in the title bar that opens one sheet, the same
// for every seat. While a ranking update is ahead it has two chips, Now and
// After row N, and a warning under the After board only; from row 13 it is the
// Now board alone. The arrows on the After board come from plans that have been
// prepared, which the unit and integration suites cover (rankingsSheet.test.ts,
// rankings_projected_integration_test.go); a seeded table has none, so here the
// After board is the Now board with nothing moving.

const PHONE = { width: 375, height: 812 };
const TWO = { width: 800, height: 1000 };

const track = cleanupGameAfterEach();
// A seeded player has seen no update, so the podium may carry its dot, which is
// part of its name ("Rankings, new update"); these tests are about the sheet.
const podiumOf = (page: Page) => page.getByRole('button', { name: /^Rankings/ });
closeContextsAfterEach();

async function openTable(browser: Browser, body: Record<string, unknown>, viewport = PHONE, as = 'alice') {
	const ctx = await browser.newContext({ baseURL: E2E, viewport });
	expect((await ctx.request.post(`/api/dev/login?username=${as}`)).ok()).toBeTruthy();
	const seed = await ctx.request.post('/api/dev/seed', { data: body });
	expect(seed.ok()).toBeTruthy();
	const { game_id: tableId } = await seed.json();
	track(tableId);
	const page = await ctx.newPage();
	await visitTable(page, tableId);
	await expect(tableTitle(page)).toHaveText(/\S/);
	return { ctx, page };
}

test('row 3: the podium opens Now, After row 4 adds the warning under a board that does not move', async ({
	browser,
}) => {
	const { ctx, page } = await openTable(browser, {
		phase: 'main_event',
		players: ['alice', 'bob', 'carol'],
		current_row: 3,
	});
	const podium = podiumOf(page);
	await expect(podium).toBeVisible();
	await podium.click();

	const sheet = page.getByRole('dialog');
	await expect(sheet.getByRole('heading', { name: 'Rankings' })).toBeVisible();
	const chips = sheet.getByRole('navigation', { name: 'Which board' }).getByRole('button');
	await expect(chips).toHaveText(['Now', 'After row 4']);
	await expect(sheet.getByRole('button', { name: 'Now', exact: true })).toHaveAttribute('aria-current', 'page');
	await expect(sheet.getByText('This can change if anyone prepares')).toBeHidden();

	const board = sheet.locator('.board-grid');
	// The sheet slides up; measure once it has stopped.
	await animationsDone(page);
	const nowBox = (await board.boundingBox())!;
	await sheet.getByRole('button', { name: 'After row 4' }).click();
	await expect(sheet.getByText('This can change if anyone prepares another plan before row 5.')).toBeVisible();
	const afterBox = (await board.boundingBox())!;
	expect(afterBox.y, 'the board stays where it was when the chips flip').toBeCloseTo(nowBox.y, 0);
	expect(afterBox.height).toBeCloseTo(nowBox.height, 0);

	// Reopening starts on Now again.
	await page.keyboard.press('Escape');
	await podium.click();
	await expect(sheet.getByRole('button', { name: 'Now', exact: true })).toHaveAttribute('aria-current', 'page');
	await ctx.close();
});

test('row 13: the same podium, and Now alone with no chips', async ({ browser }) => {
	const { ctx, page } = await openTable(browser, {
		phase: 'main_event',
		players: ['alice', 'bob', 'carol'],
		current_row: 13,
	});
	await podiumOf(page).click();
	const sheet = page.getByRole('dialog');
	await expect(sheet.getByRole('heading', { name: 'Rankings' })).toBeVisible();
	await expect(sheet.locator('.board-grid')).toBeVisible();
	await expect(sheet.getByRole('navigation', { name: 'Which board' })).toHaveCount(0);
	await expect(sheet.getByText('This can change')).toHaveCount(0);
	await ctx.close();
});

// A track's heading opens the card of its plans (owner, 2026-12-14): a peek, so it opens over the
// sheet and closes on its own, leaving the sheet open. At 360px, the narrowest phone, where a "?"
// beside KNOWLEDGE would not have fitted its column.
test("a track's heading opens its plans, and the card closes without the sheet", async ({ browser }) => {
	const { ctx, page } = await openTable(
		browser,
		{ phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: 3 },
		{ width: 360, height: 740 },
	);
	await podiumOf(page).click();
	const sheet = page.getByRole('dialog');
	await animationsDone(page);
	const knowledge = sheet.getByRole('button', { name: 'Knowledge plans' });
	// The tap box is 44px tall: it reaches 12px below the heading's hairline, over the rank-1 row.
	// A tap 10px below the hairline, at the column's edge, is the heading's.
	const head = (await knowledge.locator('xpath=ancestor::header').boundingBox())!;
	await page.mouse.click(head.x + 4, head.y + head.height + 10);
	const card = page.getByRole('group', { name: 'Knowledge plans' });
	await expect(card.getByRole('listitem')).toHaveText([
		'Make Introductions',
		'Seek Answers',
		'Chronicle Histories',
		'Clandestinely Liaise',
	]);
	await expect(knowledge).toHaveAttribute('aria-expanded', 'true');
	// Above its heading, so the board stays in view, and drawn to its four names rather than
	// across the column (owner, 2026-12-14).
	await animationsDone(page);
	const cardBox = (await card.boundingBox())!;
	const headBox = (await knowledge.boundingBox())!;
	expect(cardBox.y + cardBox.height, 'the card ends above its heading').toBeLessThan(headBox.y);
	expect(cardBox.width, 'the card is narrower than the column').toBeLessThan(250);

	// Another heading moves the card; Escape closes the card and not the sheet.
	await sheet.getByRole('button', { name: 'Esteem plans' }).click();
	await expect(page.getByRole('group', { name: 'Esteem plans' }).getByRole('listitem').first()).toHaveText(
		'Spread Propaganda',
	);
	await page.keyboard.press('Escape');
	await expect(page.getByRole('group', { name: /plans$/ })).toHaveCount(0);
	await expect(sheet.getByRole('heading', { name: 'Rankings' })).toBeVisible();
	await ctx.close();
});

test('the Shake-Up: Now alone', async ({ browser }) => {
	const { ctx, page } = await openTable(browser, {
		phase: 'shake_up',
		players: ['alice', 'bob', 'carol'],
		shake_up_tokens: 3,
		shake_up_step: 'spending',
	});
	await podiumOf(page).click();
	const sheet = page.getByRole('dialog');
	await expect(sheet.locator('.board-grid')).toBeVisible();
	await expect(sheet.getByRole('navigation', { name: 'Which board' })).toHaveCount(0);
	await ctx.close();
});

test('two columns: the sheet covers the left column and leaves the chat alone', async ({ browser }) => {
	const { ctx, page } = await openTable(
		browser,
		{
			phase: 'main_event',
			players: ['alice', 'bob', 'carol'],
			current_row: 3,
		},
		TWO,
	);
	await podiumOf(page).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog).toBeVisible();
	const sheet = (await dialog.boundingBox())!;
	const chat = (await page.getByRole('complementary', { name: 'Chat' }).boundingBox())!;
	expect(sheet.x + sheet.width).toBeLessThanOrEqual(chat.x + 1);
	await ctx.close();
});

test('the title stays centred with the podium there', async ({ browser }) => {
	const { ctx, page } = await openTable(browser, {
		phase: 'main_event',
		players: ['alice', 'bob', 'carol'],
		current_row: 3,
	});
	const box = (await tableTitle(page).boundingBox())!;
	expect(box.x + box.width / 2).toBeCloseTo(PHONE.width / 2, 0);
	await ctx.close();
});

// ── The podium's blue dot ──────────────────────────────────────────────────
// A per-player marker on the server (migration 064): the last rank update seen.
// The dot lights on every seat when an update lands, opening the sheet clears it
// for that player only, and another device of theirs loses it on coming back.

/** Another device (browser context) for a seat of an already-seeded table. */
async function deviceFor(browser: Browser, tableId: number, as: string) {
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	expect((await ctx.request.post(`/api/dev/login?username=${as}`)).ok()).toBeTruthy();
	const page = await ctx.newPage();
	const frames = watchFrames(page);
	await visitTable(page, tableId);
	await expect(tableTitle(page)).toHaveText(/\S/);
	return { ctx, page, frames };
}

/** The browser's own signal for a tab brought back to the front (see
 *  seen_across_devices.spec.ts): hidden, then visible, firing visibilitychange. */
async function comeBack(page: Page) {
	await page.evaluate(() => {
		const set = (state: string) =>
			Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
		set('hidden');
		document.dispatchEvent(new Event('visibilitychange'));
		set('visible');
		document.dispatchEvent(new Event('visibilitychange'));
	});
}

const litPodium = (page: Page) => page.getByRole('button', { name: 'Rankings, new update' });
const darkPodium = (page: Page) => page.getByRole('button', { name: 'Rankings', exact: true });

test('the dot lights for every seat when the row-4 update lands, and opening clears it for that player only', async ({
	browser,
}) => {
	const contexts: BrowserContext[] = [];
	const { ctx, page: alice } = await openTable(browser, {
		phase: 'main_event',
		players: ['alice', 'bob', 'carol'],
		current_row: 4,
	});
	contexts.push(ctx);
	const tableId = Number(new URL(alice.url()).pathname.split('/').pop());
	const bob = await deviceFor(browser, tableId, 'bob');
	contexts.push(bob.ctx);

	// Row 4: only the Prologue's update has landed, and neither seat has opened the
	// sheet, so both have the dot. Both look, and it clears.
	for (const page of [alice, bob.page]) {
		await expect(litPodium(page)).toBeVisible();
		await litPodium(page).click();
		await expect(page.getByRole('dialog').getByRole('heading', { name: 'Rankings' })).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(darkPodium(page)).toBeVisible();
	}

	// The row 4 -> 5 advance runs the first update. Nobody reloads: the dot comes
	// with the row advance, for every seat.
	const advance = await ctx.request.post('/api/dev/advance-row', { data: { game_id: tableId, advance_to: 5 } });
	expect(advance.ok()).toBeTruthy();
	await expect(litPodium(alice)).toBeVisible();
	await expect(litPodium(bob.page)).toBeVisible();

	// Alice opens the sheet: her dot clears, bob's stays.
	await litPodium(alice).click();
	await expect(alice.getByRole('dialog').getByRole('heading', { name: 'Rankings' })).toBeVisible();
	await alice.keyboard.press('Escape');
	await expect(darkPodium(alice)).toBeVisible();
	await expect(litPodium(bob.page)).toBeVisible();

	// And it holds across a reload: the marker is on the server.
	await reloadTable(alice);
	await expect(darkPodium(alice)).toBeVisible();
	await reloadTable(bob.page);
	await expect(litPodium(bob.page)).toBeVisible();
	for (const c of contexts) await c.close();
});

test('a second device of the same player loses the dot on coming back', async ({ browser }) => {
	const { ctx, page: laptop } = await openTable(
		browser,
		{
			phase: 'main_event',
			players: ['alice', 'bob', 'carol'],
			current_row: 5,
		},
		PHONE,
		'bob',
	);
	const tableId = Number(new URL(laptop.url()).pathname.split('/').pop());
	const phone = await deviceFor(browser, tableId, 'bob');
	await expect(litPodium(laptop)).toBeVisible();
	await expect(litPodium(phone.page)).toBeVisible();

	await litPodium(laptop).click();
	await expect(laptop.getByRole('dialog').getByRole('heading', { name: 'Rankings' })).toBeVisible();
	// Nothing is pushed to the other device... (the server has said all it will
	// once a later message has reached it)
	await serverHasCaughtUp(phone.frames, ctx.request, tableId);
	await expect(litPodium(phone.page)).toBeVisible();
	// ...it asks when the player comes back to it.
	await comeBack(phone.page);
	await expect(darkPodium(phone.page)).toBeVisible();
	await phone.ctx.close();
	await ctx.close();
});

test('an update that lands while the sheet is open never lights the dot', async ({ browser }) => {
	const { ctx, page } = await openTable(browser, {
		phase: 'main_event',
		players: ['alice', 'bob', 'carol'],
		current_row: 8,
	});
	const tableId = Number(new URL(page.url()).pathname.split('/').pop());
	await litPodium(page).click();
	const sheet = page.getByRole('dialog');
	await expect(sheet.getByRole('heading', { name: 'Rankings' })).toBeVisible();

	// The row 8 -> 9 advance runs the second update under the open sheet.
	const advance = await ctx.request.post('/api/dev/advance-row', { data: { game_id: tableId, advance_to: 9 } });
	expect(advance.ok()).toBeTruthy();
	await expect(tableTitle(page)).toHaveText(/Row\s+9/);
	await page.keyboard.press('Escape');
	await expect(darkPodium(page)).toBeVisible();
	// The server agrees: a reload keeps it dark.
	await reloadTable(page);
	await expect(darkPodium(page)).toBeVisible();
	await ctx.close();
});

test('the Shake-Up and a game with no update behind it carry no dot once seen', async ({ browser }) => {
	const { ctx, page } = await openTable(browser, {
		phase: 'shake_up',
		players: ['alice', 'bob', 'carol'],
		shake_up_tokens: 3,
		shake_up_step: 'spending',
	});
	await litPodium(page).click();
	await expect(page.getByRole('dialog').getByRole('heading', { name: 'Rankings' })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(darkPodium(page)).toBeVisible();
	await ctx.close();
});

test('a marker that loads after the sheet is open never leaves the dot lit when it closes', async ({ browser }) => {
	// A table returned to is painted from its snapshot, which shows the podium
	// before /state has said what this player has seen (the marker is not
	// snapshotted, so the dot is dark). Open the sheet in that gap: when /state
	// lands the marker says "update unseen", the dot would light under the open
	// sheet, and unless that is reported at once it is lit when the sheet closes.
	const { ctx, page } = await openTable(browser, {
		phase: 'main_event',
		players: ['alice', 'bob', 'carol'],
		current_row: 5,
	});
	const tableId = Number(new URL(page.url()).pathname.split('/').pop());
	await expect(litPodium(page)).toBeVisible();

	// Out to the profile and back in by clicking, which is what paints a snapshot
	// (a hard navigation drops the cache).
	await page.locator('a.home').click();
	const card = page.locator(`a.table-link[href="/table/${tableId}"]`);
	await expect(card).toBeVisible();
	// /state is held until the sheet is open: the slow production round trip,
	// without guessing how long the sheet takes to open.
	let letStateThrough!: () => void;
	const stateHeld = new Promise<void>((go) => (letStateThrough = go));
	const stateLanded = new Promise<void>((release) => {
		void page.route(new RegExp(`/api/tables/${tableId}/state(\\?|$)`), async (route) => {
			await stateHeld;
			await route.continue();
			release();
		});
	});
	await card.click();
	// Painted from the snapshot: the podium is there and, with the marker not
	// loaded yet, dark.
	await expect(darkPodium(page)).toBeVisible();
	await darkPodium(page).click();
	await expect(page.getByRole('dialog').getByRole('heading', { name: 'Rankings' })).toBeVisible();

	// Let /state land: the marker says nothing has been seen, so the dot would be
	// lit, but the sheet is open and the player is looking at the ranks. It must
	// be reported at once, so wait for the report itself.
	const reported = page.waitForResponse(
		(r) => r.request().method() === 'PUT' && r.url().endsWith(`/api/tables/${tableId}/seen/rankings`),
	);
	letStateThrough();
	await stateLanded;
	await reported;
	await page.keyboard.press('Escape');
	await expect(darkPodium(page)).toBeVisible();
	// The server agrees: it was reported, not just hidden locally.
	await reloadTable(page);
	await expect(darkPodium(page)).toBeVisible();
	await ctx.close();
});

test('row 1: the podium first appears with its dot lit for every seat, and opening clears it', async ({ browser }) => {
	// The main event's start: the Prologue's update has landed (update 0) and a new
	// player has seen none, so every seat gets the dot. The owner welcomed that: it
	// draws attention to a new permanent button.
	const { ctx, page: alice } = await openTable(browser, {
		phase: 'main_event',
		players: ['alice', 'bob', 'carol'],
		current_row: 1,
	});
	const tableId = Number(new URL(alice.url()).pathname.split('/').pop());
	const bob = await deviceFor(browser, tableId, 'bob');
	await expect(litPodium(alice)).toBeVisible();
	await expect(litPodium(bob.page)).toBeVisible();
	await alice.screenshot({ path: 'test-results/rankings-row1-alice.png' });

	await litPodium(alice).click();
	await expect(alice.getByRole('dialog').getByRole('heading', { name: 'Rankings' })).toBeVisible();
	await alice.keyboard.press('Escape');
	await expect(darkPodium(alice)).toBeVisible();
	await expect(litPodium(bob.page)).toBeVisible(); // bob's own marker, untouched
	await bob.ctx.close();
	await ctx.close();
});

test("the Prologue's closing keeps the podium, and its sheet is the final board with no chips", async ({ browser }) => {
	const { ctx, page } = await openTable(browser, {
		phase: 'prologue_closing',
		players: ['alice', 'bob', 'carol'],
	});
	await expect(tableTitle(page)).toHaveText(/Prologue/);
	await expect(podiumOf(page)).toHaveCount(1);
	await expect(page.getByRole('button', { name: 'How to play & feedback' })).toBeVisible();
	await podiumOf(page).click();
	const sheet = page.getByRole('dialog');
	await expect(sheet.getByRole('heading', { name: 'Rankings' })).toBeVisible();
	await expect(sheet.locator('.track-board')).toBeVisible();
	await expect(sheet.locator('.rankings-tabs')).toHaveCount(0);
	await page.screenshot({ path: 'test-results/rankings-closing-podium.png' });
	await ctx.close();
});
