import { test, expect, type Browser, type Locator, type Page } from './fixtures';
import { cleanupGameAfterEach, openPane, visitTable } from './helpers';
import { seedGame, playerContext } from './helpers/endgame';
import { openSeededChoosing } from './helpers/prologue_claim';
import { NAMES, closeContextsAfterEach, seedHFGame, startFestivity } from './helpers/host_festivity';

// The table page is exactly as tall as the screen: its panes scroll, the page never does. A page
// even a little taller is what an iPhone's keyboard trips over: Safari pans up by the extra too, so
// the chat's message box sits high over a blank band, and closing the keyboard leaves the table
// scrolled up, half its height, until a reload. Playwright has no soft keyboard, so this pins the
// height and the iOS simulator is what shows the keyboard.
//
// What made it taller was text hidden for screen readers inside a pane's scroller that wasn't
// `position: relative`. So each check needs its pane scrolling, with hidden text far down it.

// An iPhone SE's screen, and what Safari's bars leave of it: short enough that each pane scrolls.
const PHONE = { width: 375, height: 667 };
const IN_SAFARI = { width: 375, height: 548 };

const track = cleanupGameAfterEach();
closeContextsAfterEach();

/** The page is as tall as the screen, with `column` scrolling inside it. */
async function expectPageFits(page: Page, column: Locator) {
	// Not scrolling, the pane has nothing that could stick out, and the check would pass for nothing.
	await expect
		.poll(() =>
			column.evaluate((el) =>
				[...el.querySelectorAll('*')].some(
					(e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight,
				),
			),
		)
		.toBe(true);
	expect(await page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight)).toBe(
		0,
	);
}

/** A main-event table opened by alice, who has the focus. */
async function openMainEvent(browser: Browser, viewport: typeof PHONE) {
	const seeded = await seedGame({ phase: 'main_event', players: ['alice', 'bob'] });
	track(seeded.game_id);
	const ctx = await playerContext(browser, 'alice', { viewport });
	const page = await ctx.newPage();
	await visitTable(page, seeded.game_id);
	return { ctx, page, gameID: seeded.game_id };
}

test('Play: a festivity', async ({ browser }) => {
	const g = await seedHFGame(browser, PHONE);
	track(g.gameID);
	await startFestivity(g);
	const page = await g.ctx[NAMES[0]].newPage();
	await visitTable(page, g.gameID);
	const play = page.getByRole('region', { name: 'Play' });
	await expect(play.getByText('The talk of the event')).toBeVisible();
	await expectPageFits(page, play);
});

test('Public Record: the thirteen rows', async ({ browser }) => {
	const { ctx, page } = await openMainEvent(browser, IN_SAFARI);
	await openPane(page, 'Public Record');
	const record = page.getByRole('complementary', { name: 'Public Record' });
	await expect(record.locator('.record-row')).toHaveCount(13);
	await expectPageFits(page, record);
	await ctx.close();
});

test('Chat: a feed of messages', async ({ browser }) => {
	const { ctx, page, gameID } = await openMainEvent(browser, PHONE);
	const bob = await playerContext(browser, 'bob');
	for (let i = 0; i < 20; i++) {
		const res = await bob.request.post(`/api/tables/${gameID}/posts`, { data: { body: `talk ${i}` } });
		expect(res.ok()).toBeTruthy();
	}
	await openPane(page, 'Chat');
	const chat = page.getByRole('complementary', { name: 'Chat' });
	await expect(chat.getByText('talk 19')).toBeVisible();
	await expectPageFits(page, chat);
	await ctx.close();
	await bob.close();
});

test('Play: the Prologue, mid-round', async ({ browser }) => {
	const { gameID, seats } = await openSeededChoosing(browser, track, PHONE, {});
	const page = seats.alice.page;
	await visitTable(page, gameID);
	const play = page.getByRole('region', { name: 'Play' });
	await expect(play.locator('.prologue-view')).toBeVisible();
	await expectPageFits(page, play);
});

test('Play: the Shake-Up, spending', async ({ browser }) => {
	const seeded = await seedGame({
		phase: 'shake_up',
		players: ['alice', 'bob', 'carol'],
		shake_up_step: 'spending',
		shake_up_tokens: 5,
	});
	track(seeded.game_id);
	const ctx = await playerContext(browser, 'alice', { viewport: IN_SAFARI });
	const page = await ctx.newPage();
	await visitTable(page, seeded.game_id);
	const play = page.getByRole('region', { name: 'Play' });
	await expect(play.locator('.shake-up')).toBeVisible();
	await expectPageFits(page, play);
	await ctx.close();
});
