import { test, expect } from './fixtures';
import { cleanupGameAfterEach, tableTitle, visitTable } from './helpers';
import { E2E } from './baseUrl';
import { playerContext, seedGame } from './helpers/endgame';
import { playTurnScene } from './helpers/turn_scene';
import type { Page } from '@playwright/test';

// The table's title names the step of the row (DECISIONS, "The title names the
// row's step"), and it is one choice made on the server: the table's own title
// bar changes with the turn, and the Profile's row says the same words.
//
// Which words each state reads is pinned lower down (tableTitle.test.ts and the
// server's table_title tests); this is the wiring between the two.

const track = cleanupGameAfterEach();

test('the title follows the turn live, and the Profile reads the same', async ({ browser }) => {
	const ctx = await browser.newContext({ baseURL: E2E, viewport: { width: 375, height: 812 } });
	expect((await ctx.request.post('/api/dev/login?username=alice')).ok()).toBeTruthy();
	const seed = await ctx.request.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob'] },
	});
	expect(seed.ok()).toBeTruthy();
	const { game_id: gameID } = await seed.json();
	track(gameID);

	const page = await ctx.newPage();
	// Alice has the focus, so the Play pane asks for her scene ideas: wait for that answer before
	// moving the turn on, or it comes back a 403.
	const ideas = page.waitForResponse('**/scene-ideas');
	await visitTable(page, gameID);
	await ideas;
	await expect(tableTitle(page)).toHaveText('Row 1 · Scene');

	await playTurnScene(ctx.request, gameID);
	await expect(tableTitle(page)).toHaveText('Row 1 · Prepare');

	await page.getByRole('link', { name: 'Home' }).click();
	await expect(page.locator(`a[href="/table/${gameID}"]`)).toContainText('Row 1 · Prepare');
	await ctx.close();
});

/** Holds one read of the first load's second round, so the table stays as its first round left it. Call
 *  what it returns to let the load finish. */
async function holdSecondRound(page: Page, gameID: number): Promise<() => void> {
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route(`**/api/tables/${gameID}/record`, async (route) => {
		await held;
		await route.continue();
	});
	return release;
}

test('a table opened cold names the step before its second round of reads is in', async ({ browser }) => {
	const seeded = await seedGame({ phase: 'main_event', players: ['alice', 'bob'] });
	track(seeded.game_id);
	const gameID = seeded.game_id;
	const ctx = await playerContext(browser, 'alice');
	const page = await ctx.newPage();
	const release = await holdSecondRound(page, gameID);
	// Not visitTable: it waits for the table to be drawn, which the held read is stopping.
	// eslint-disable-next-line no-restricted-syntax -- see above
	await page.goto(`/table/${gameID}`);
	await expect(tableTitle(page)).toHaveText('Row 1 · Scene');
	await expect(page.getByText('Loading…', { exact: true })).toBeVisible();

	// The turn moves on while the load is still out. The socket holds the message until the load lands
	// (lib/sync/ws), and the live row state then wins over the one the load read.
	await playTurnScene(ctx.request, gameID);
	release();
	await expect(tableTitle(page)).toHaveText('Row 1 · Prepare');
	await ctx.close();
});

test('the ending vote is named on a table already open, and on one opened cold', async ({ browser }) => {
	const seeded = await seedGame({ phase: 'main_event', players: ['alice', 'bob'], current_row: 7 });
	track(seeded.game_id);
	const gameID = seeded.game_id;
	const [aliceCtx, bobCtx] = await Promise.all([playerContext(browser, 'alice'), playerContext(browser, 'bob')]);

	const alice = await aliceCtx.newPage();
	const ideas = alice.waitForResponse('**/scene-ideas');
	await visitTable(alice, gameID);
	await ideas;
	await expect(tableTitle(alice)).toHaveText('Row 7 · Scene');

	// The focus player passing on row 7 is what opens the vote.
	await playTurnScene(aliceCtx.request, gameID);
	const pass = await aliceCtx.request.post(`/api/tables/${gameID}/pass-focus`);
	expect(pass.ok(), `pass-focus: ${await pass.text()}`).toBeTruthy();
	await expect(tableTitle(alice)).toHaveText('Row 7 · Ending Vote');

	const bob = await bobCtx.newPage();
	const release = await holdSecondRound(bob, gameID);
	// eslint-disable-next-line no-restricted-syntax -- not visitTable: the held read stops the table drawing
	await bob.goto(`/table/${gameID}`);
	await expect(tableTitle(bob)).toHaveText('Row 7 · Ending Vote');
	await expect(bob.getByText('Loading…', { exact: true })).toBeVisible();
	release();
	await expect(bob.locator('.endgame-vote')).toBeVisible();
	await Promise.all([aliceCtx.close(), bobCtx.close()]);
});
