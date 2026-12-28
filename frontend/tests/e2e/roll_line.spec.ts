import { test, expect, type BrowserContext, type Locator, type Page } from './fixtures';
import { afterTwoFrames, cleanupGameAfterEach, openPane, reloadTable, visitTable } from './helpers';
import { expectLanded, settled } from './helpers/feed';
import * as duel from './helpers/propose_duel';
import * as sa from './helpers/seek_answers';

// A roll's line in the chat keeps its result back until this player has seen the dice, and has "See the
// dice" under it either way (DECISIONS "The roll's sheet"). What has seen a roll is the sheet's to say; here
// a player marks one over the API, as their other device would, and comes back to the page.

const WIDE = { width: 1280, height: 812 };
const track = cleanupGameAfterEach();
duel.cleanupDuelsAfterEach();
const opened: BrowserContext[] = [];
test.afterEach(async () => {
	await Promise.all(opened.splice(0).map((c) => c.close().catch(() => {})));
});

const rollLine = (page: Page) => page.locator('[data-pane="chat"] .feed [data-code="roll.resolved"]');
const seeButton = (page: Page) => rollLine(page).getByRole('button', { name: 'See the dice' });
const feedOf = (page: Page) => page.locator('[data-pane="chat"] .feed');
const lineBox = async (page: Page) => (await rollLine(page).boundingBox())!;
const KEPT = /^\s*alice rolled \w+ (die|dice) against difficulty \d+\./;
const RESULT = /alice rolled \d+ vs difficulty \d+ → Make/;

/** The player comes back to the tab, which is when the page asks what another device has seen. */
const comeBack = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

/** Notes, from now on, whether the chat ever draws a result, however briefly. */
const watchForResult = (page: Page) =>
	page.evaluate(() => {
		const w = window as Window & { __sawResult?: boolean };
		w.__sawResult = false;
		new MutationObserver(() => {
			const lines = document.querySelectorAll('[data-pane="chat"] [data-code="roll.resolved"]');
			if ([...lines].some((line) => line.textContent?.includes('→'))) w.__sawResult = true;
		}).observe(document.body, { subtree: true, childList: true, characterData: true });
	});
const sawResult = (page: Page) => page.evaluate(() => (window as Window & { __sawResult?: boolean }).__sawResult);

test('a roll’s line keeps its result back until its player has seen the dice', async ({ browser }) => {
	const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
	await sa.openTables(t);
	const roll = await sa.castFromUI(t, 'The ledgers are two sets.');
	const { alice, bob } = t;
	await openPane(alice.page, 'Chat');
	await openPane(bob.page, 'Chat');
	// Enough talk that the feed scrolls, so a button arriving under the newest line has somewhere to go.
	for (let i = 1; i <= 30; i++) {
		await alice.ctx.request.post(`/api/tables/${t.gameID}/posts`, { data: { body: `Ledger ${i}` } });
	}
	// Bob opened the chat at its "new messages" line: the chip takes them to the foot, where they stay.
	const feed = bob.page.locator('[data-pane="chat"] .feed');
	await expect(feed).toContainText('Ledger 30');
	await bob.page.locator('[data-pane="chat"] .new-pill').click();
	await expectLanded(feed, feed.getByText('Ledger 30'));

	// The roll lands with both of them there: neither is ever shown the result.
	await watchForResult(bob.page);
	await sa.forceRoll(alice.ctx.request, roll.id, { outcome: 'make' });
	await expect(seeButton(bob.page)).toBeVisible();
	await expect(rollLine(bob.page)).toContainText(KEPT);
	// Bob was reading at the foot, and still is: the button came in after the line, and is in view.
	await expectLanded(feed, seeButton(bob.page));
	await expect(seeButton(alice.page)).toBeVisible();
	expect(await sawResult(bob.page)).toBe(false);
	const button = (await seeButton(bob.page).boundingBox())!;
	expect(button.height).toBeGreaterThanOrEqual(44);
	// More room under it inside its line than over it, so it can't read as the next line's.
	const words = (await rollLine(bob.page).locator('.log-body').boundingBox())!;
	const line = await lineBox(bob.page);
	expect(line.y + line.height - (button.y + button.height)).toBeGreaterThan(button.y - (words.y + words.height));

	// A tap on the words shows the time, and a second puts it away, on a line not yet seen and on a seen one.
	const tapShowsTime = async (page: Page) => {
		const words = rollLine(page).locator('.log-body');
		await words.click();
		await expect(rollLine(page)).toHaveClass(/show-time/);
		await words.click();
		await expect(rollLine(page)).not.toHaveClass(/show-time/);
	};
	await tapShowsTime(alice.page);

	// Alice sees it on her other device; her line here changes when she comes back. Bob's does not.
	const mark = await alice.ctx.request.put(`/api/tables/${t.gameID}/seen/rolls/${roll.id}`);
	expect(mark.ok(), await mark.text()).toBeTruthy();
	await comeBack(alice.page);
	await expect(rollLine(alice.page)).toContainText(RESULT);
	await expect(seeButton(alice.page)).toBeVisible();
	await tapShowsTime(alice.page);
	await expect(rollLine(bob.page)).toContainText(KEPT);

	// A press on the button is not a tap on the line. Screen readers hear the line's words with it.
	await expect(seeButton(bob.page)).toHaveAccessibleDescription(KEPT);
	await seeButton(alice.page).click();
	await afterTwoFrames(alice.page);
	await expect(rollLine(alice.page)).not.toHaveClass(/show-time/);
	// It opened the sheet, which goes again before the rest.
	const pressed = alice.page
		.getByRole('dialog')
		.filter({ has: alice.page.getByRole('heading', { name: /\broll · / }) });
	await pressed.getByRole('button', { name: 'Close' }).click();
	await expect(pressed).toHaveCount(0);

	// Both as they were after a reload, drawn right from the first paint. Bob's page raises the roll's
	// sheet again, which on a phone would be over the chat: in a wide window the chat is beside Play.
	await bob.page.setViewportSize(WIDE);
	await Promise.all([reloadTable(alice.page), reloadTable(bob.page)]);
	await openPane(alice.page, 'Chat');
	await openPane(bob.page, 'Chat');
	await expect(rollLine(alice.page)).toContainText(RESULT);
	await expect(rollLine(bob.page)).toContainText(KEPT);
	await expect(seeButton(alice.page)).toBeVisible();
	await expect(seeButton(bob.page)).toBeVisible();

	// A line's button opens the roll's sheet, and closing it puts focus back on the line.
	const sheet = alice.page.getByRole('dialog').filter({ has: alice.page.getByRole('heading', { name: /\broll · / }) });
	await expect(sheet).toHaveCount(0);
	await seeButton(alice.page).click();
	await expect(sheet.getByText('MAKE', { exact: true })).toBeVisible();
	await sheet.getByRole('button', { name: 'Close' }).click();
	await expect(sheet).toHaveCount(0);
	await expect(seeButton(alice.page)).toBeFocused();
});

/** A name long enough that the kept-back words take a line more than the result does, at 375px. */
const LONG_NAME = 'Alexandrina Vo';

/** The roller goes by LONG_NAME in the posts this page reads. */
const longName = (page: Page) =>
	page.route('**/api/tables/*/posts**', async (route) => {
		if (route.request().method() !== 'GET') return route.continue();
		const response = await route.fetch();
		const body = (await response.json()) as { posts: { body: string }[] };
		for (const post of body.posts) post.body = post.body.replace('|alice@@', `|${LONG_NAME}@@`);
		await route.fulfill({ response, json: body });
	});

/** The page is told of no current roll, so no sheet waits over the chat of a phone. */
const noSheetWaiting = (page: Page) =>
	page.route('**/rolls/active', async (route) => {
		const response = await route.fetch();
		await route.fulfill({ response, json: { ...(await response.json()), roll: null, waiting: null } });
	});

/** Holds back the list of seen rolls until the returned function is called, which resolves once the page
 *  has it and has drawn. */
async function heldList(page: Page) {
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/seen/rolls', async (route) => {
		await held;
		await route.continue();
	});
	return async () => {
		const answered = page.waitForResponse(/\/seen\/rolls$/);
		release();
		await (await answered).finished();
		await afterTwoFrames(page);
	};
}

/** Scrolls the feed until the top of `el` is `below` px under the top of the feed. */
const scrollTo = async (feed: Locator, el: Locator, below: number) => {
	await el.evaluate((node, gap) => {
		const view = node.closest('.feed')!;
		view.scrollTop += node.getBoundingClientRect().top - view.getBoundingClientRect().top - gap;
	}, below);
	await settled(feed);
};

test('a reader keeps their place as a roll’s words change height', async ({ browser }) => {
	const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
	await sa.openTables(t);
	const roll = await sa.castFromUI(t, 'The ledgers are two sets.');
	await sa.forceRoll(t.alice.ctx.request, roll.id, { outcome: 'make' });
	for (let i = 1; i <= 40; i++) {
		await t.alice.ctx.request.post(`/api/tables/${t.gameID}/posts`, { data: { body: `After ${i}` } });
	}

	// Bob and Carol's pages draw the chat before the list of seen rolls answers.
	const { bob, carol } = t;
	const release = await Promise.all(
		[bob.page, carol.page].map(async (page) => {
			await longName(page);
			await noSheetWaiting(page);
			const answer = await heldList(page);
			// eslint-disable-next-line no-restricted-syntax -- a table meant to be slow: one read is held back
			await page.reload();
			await openPane(page, 'Chat');
			await expect(rollLine(page)).toContainText(`${LONG_NAME} rolled`);
			await settled(feedOf(page));
			return answer;
		}),
	);

	// The line is as tall before the list answers as after: its button is there from the start.
	const before = (await lineBox(bob.page)).height;
	await expect(seeButton(bob.page)).toBeAttached();
	await Promise.all(release.map((answer) => answer()));
	expect((await lineBox(bob.page)).height).toBe(before);

	// Bob reads talk below the line, which leaves it above his view; Carol has the line itself at the top
	// of hers, its words just out of sight above and its button still showing. Both are far enough from
	// the foot that nothing carries them to it.
	const reading = feedOf(bob.page)
		.locator('.message')
		.filter({ hasText: /After\s+5\b/ });
	await scrollTo(feedOf(bob.page), reading, 20);
	await scrollTo(feedOf(carol.page), seeButton(carol.page), 4);
	for (const page of [bob.page, carol.page]) {
		const fromFoot = await feedOf(page).evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
		expect(fromFoot).toBeGreaterThan(200);
	}
	const above = await lineBox(bob.page);
	expect(above.y + above.height).toBeLessThan((await feedOf(bob.page).boundingBox())!.y);
	const words = (await rollLine(carol.page).locator('.log-body').boundingBox())!;
	expect(words.y + words.height).toBeLessThan((await feedOf(carol.page).boundingBox())!.y);
	const next = feedOf(carol.page)
		.locator('.message')
		.filter({ hasText: /After\s+1\b/ });
	const readingAt = (await reading.boundingBox())!.y;
	const buttonAt = (await seeButton(carol.page).boundingBox())!.y;
	const nextAt = (await next.boundingBox())!.y;

	// Both see the roll on another device: the result takes a line less.
	for (const player of [bob, carol]) {
		const mark = await player.ctx.request.put(`/api/tables/${t.gameID}/seen/rolls/${roll.id}`);
		expect(mark.ok(), await mark.text()).toBeTruthy();
		await comeBack(player.page);
		await expect(rollLine(player.page)).toContainText(/rolled\s+\d+\s+vs\s+difficulty/);
		await afterTwoFrames(player.page);
		expect((await lineBox(player.page)).height).toBeLessThan(before - 10);
	}
	expect((await reading.boundingBox())!.y).toBeCloseTo(readingAt, 0);
	expect((await seeButton(carol.page).boundingBox())!.y).toBeCloseTo(buttonAt, 0);
	expect((await next.boundingBox())!.y).toBeCloseTo(nextAt, 0);
});

test('a jump from the Public Record lands though a roll’s line changes on the way', async ({ browser }) => {
	const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
	await sa.openTables(t);
	const roll = await sa.castFromUI(t, 'The ledgers are two sets.');
	for (let i = 1; i <= 20; i++) {
		await t.alice.ctx.request.post(`/api/tables/${t.gameID}/posts`, { data: { body: `Before ${i}` } });
	}
	await sa.forceRoll(t.alice.ctx.request, roll.id, { outcome: 'make' });
	for (let i = 1; i <= 30; i++) {
		await t.alice.ctx.request.post(`/api/tables/${t.gameID}/posts`, { data: { body: `After ${i}` } });
	}
	const { bob } = t;
	const mark = await bob.ctx.request.put(`/api/tables/${t.gameID}/seen/rolls/${roll.id}`);
	expect(mark.ok(), await mark.text()).toBeTruthy();
	await longName(bob.page);
	const answer = await heldList(bob.page);
	// eslint-disable-next-line no-restricted-syntax -- a table meant to be slow: one read is held back
	await bob.page.reload();
	await openPane(bob.page, 'Chat');
	const feed = feedOf(bob.page);
	await expect(rollLine(bob.page)).toContainText(`${LONG_NAME} rolled`);
	// From the foot, once the feed has landed wherever a fresh page lands it.
	await settled(feed);
	await feed.evaluate((el) => (el.scrollTop = el.scrollHeight));
	await expectLanded(feed, feed.locator('.message').filter({ hasText: /After\s+30\b/ }));

	// The jump is to the line that opened the plan, above the roll's. The list answers as it scrolls.
	// Notes how far down the feed still was when the words changed.
	await feed.evaluate((view) => {
		new MutationObserver((_, observer) => {
			const line = view.querySelector('[data-code="roll.resolved"] .log-body')!;
			if (!line.textContent?.includes('→')) return;
			observer.disconnect();
			(window as Window & { __changedAt?: number }).__changedAt = view.scrollTop;
		}).observe(view, { subtree: true, childList: true, characterData: true });
	});
	await openPane(bob.page, 'Public Record');
	await bob.page
		.locator('[data-pane="record"]')
		.getByRole('button', { name: /^Seek Answers by alice/ })
		.click();
	await answer();
	await expect(rollLine(bob.page)).toContainText(/rolled\s+\d+\s+vs\s+difficulty/);
	await expectLanded(feed, feed.locator('[data-code="plan.resolving"]'));
	// Well short of the post it was going to, which is at the head of the feed.
	const changedAt = await bob.page.evaluate(() => (window as Window & { __changedAt?: number }).__changedAt);
	expect(changedAt).toBeGreaterThan(200);
});

test('the line that ends a duel says its result to everyone', async ({ browser }) => {
	const d = await duel.duelWithDice(
		browser,
		'aliceWins',
		{ alice: 1, bob: 1 },
		{ viewport: { width: 375, height: 812 } },
	);
	const bob = await duel.openTable(d, 'bob');
	await openPane(bob, 'Chat');
	expect((await duel.declare(d, 'alice', d.aliceStake, duel.aliceCall(d, true))).ok()).toBeTruthy();
	expect((await duel.respond(d, 'bob', d.bobStake)).ok()).toBeTruthy();

	// The duel is over, so its lines are folded under the plan's header.
	const unfold = async () => {
		const header = bob.locator(`[data-pane="chat"] .feed .plan-header[data-plan-id="${d.planID}"]`);
		await expect(header).toContainText('Make');
		if ((await header.getAttribute('aria-expanded')) === 'false') await header.click();
	};
	await unfold();
	await expect(rollLine(bob)).toContainText('→ Make');
	await expect(rollLine(bob).getByRole('button')).toHaveCount(0);
	await reloadTable(bob);
	await openPane(bob, 'Chat');
	await unfold();
	await expect(rollLine(bob)).toContainText('→ Make');
	await expect(rollLine(bob).getByRole('button')).toHaveCount(0);
});

test('a line from before posts counted their dice says its result, and has the button', async ({ browser }) => {
	const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
	await visitTable(t.alice.page, t.gameID);
	const roll = await sa.castFromUI({ ...t, bob: t.alice, carol: t.alice }, 'The ledgers are two sets.');
	await sa.forceRoll(t.alice.ctx.request, roll.id, { outcome: 'make' });

	// The same post as an older server wrote it: no counts in its data.
	await t.bob.page.route('**/api/tables/*/posts**', async (route) => {
		const response = await route.fetch();
		const body = (await response.json()) as { posts: { system_data: Record<string, unknown> | null }[] };
		for (const post of body.posts) {
			delete post.system_data?.dice_for;
			delete post.system_data?.dice_against;
		}
		await route.fulfill({ response, json: body });
	});
	// Bob hasn't seen the roll, so its sheet is over Play; in a wide window the chat is beside it.
	await t.bob.page.setViewportSize(WIDE);
	await visitTable(t.bob.page, t.gameID);
	await expect(rollLine(t.bob.page)).toContainText(RESULT);
	await expect(seeButton(t.bob.page)).toBeVisible();
});
