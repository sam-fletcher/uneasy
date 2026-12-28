import { test, expect, type BrowserContext, type Page } from './fixtures';
import { cleanupGameAfterEach, openPane, reloadTable, visitTable } from './helpers';
import { expectLanded, settled } from './helpers/feed';
import * as duel from './helpers/propose_duel';
import * as sa from './helpers/seek_answers';
import { failableReads, failNext } from './helpers/sockets';

// A roll's line in the chat keeps its result back until this player has seen the dice (DECISIONS "The
// roll's sheet"). What has seen a roll is the sheet's to say; here a player marks one over the API, as their
// other device would, and comes back to the page.

const track = cleanupGameAfterEach();
duel.cleanupDuelsAfterEach();
const opened: BrowserContext[] = [];
test.afterEach(async () => {
	await Promise.all(opened.splice(0).map((c) => c.close().catch(() => {})));
});

const rollLine = (page: Page) => page.locator('[data-pane="chat"] .feed [data-code="roll.resolved"]');
const seeButton = (page: Page) => rollLine(page).getByRole('button', { name: 'See the roll' });
const openButton = (page: Page) => rollLine(page).getByRole('button', { name: 'Open the roll' });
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
	expect((await seeButton(bob.page).boundingBox())!.height).toBeGreaterThanOrEqual(44);

	// Alice has a tap's time showing on her line, which until she has seen the dice is a line like any other.
	await rollLine(alice.page)
		.locator('.log-time')
		.evaluate((chip) => chip.closest<HTMLElement>('.log')!.click());
	await expect(rollLine(alice.page)).toHaveClass(/show-time/);

	// Alice sees it on her other device; her line here changes when she comes back. Bob's does not.
	const mark = await alice.ctx.request.put(`/api/tables/${t.gameID}/seen/rolls/${roll.id}`);
	expect(mark.ok(), await mark.text()).toBeTruthy();
	await comeBack(alice.page);
	await expect(rollLine(alice.page)).toContainText(RESULT);
	await expect(openButton(alice.page)).toBeVisible();
	await expect(seeButton(alice.page)).toHaveCount(0);
	// The line is a target now, where no tap could put the time away.
	await expect(rollLine(alice.page)).not.toHaveClass(/show-time/);
	const box = (await openButton(alice.page).boundingBox())!;
	expect(box.height).toBeGreaterThanOrEqual(44);
	await expect(seeButton(bob.page)).toBeVisible();

	// Both as they were after a reload, drawn right from the first paint.
	await Promise.all([reloadTable(alice.page), reloadTable(bob.page)]);
	await openPane(alice.page, 'Chat');
	await openPane(bob.page, 'Chat');
	await expect(rollLine(alice.page)).toContainText(RESULT);
	await expect(rollLine(bob.page)).toContainText(KEPT);
	await expect(seeButton(bob.page)).toBeVisible();
});

test('a reader below a roll’s line keeps their place as its button comes and goes', async ({ browser }) => {
	const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
	await sa.openTables(t);
	const roll = await sa.castFromUI(t, 'The ledgers are two sets.');
	await sa.forceRoll(t.alice.ctx.request, roll.id, { outcome: 'make' });
	for (let i = 1; i <= 40; i++) {
		await t.alice.ctx.request.post(`/api/tables/${t.gameID}/posts`, { data: { body: `After ${i}` } });
	}

	// Bob's page draws the chat before the list of seen rolls answers: the line has nothing to press yet.
	const { bob } = t;
	let answer = () => {};
	const held = new Promise<void>((resolve) => (answer = resolve));
	await bob.page.route('**/seen/rolls', async (route) => {
		await held;
		await route.continue();
	});
	// eslint-disable-next-line no-restricted-syntax -- a table meant to be slow: one read is held back
	await bob.page.reload();
	await openPane(bob.page, 'Chat');
	const feed = bob.page.locator('[data-pane="chat"] .feed');
	await expect(rollLine(bob.page)).toContainText(KEPT);
	await settled(feed);

	// They scroll to read talk below the line, which leaves it above their view.
	const reading = feed.locator('.message').filter({ hasText: /After\s+5\b/ });
	await reading.evaluate((el) => {
		const view = el.closest('.feed')!;
		view.scrollTop += el.getBoundingClientRect().top - view.getBoundingClientRect().top - 20;
	});
	await settled(feed);
	// Far enough from the foot that nothing carries them to it.
	const fromFoot = () => feed.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
	expect(await fromFoot()).toBeGreaterThan(200);
	const top = async () => (await reading.boundingBox())!.y;
	const was = await top();
	const lineFoot = (await rollLine(bob.page).boundingBox())!;
	expect(lineFoot.y + lineFoot.height).toBeLessThan((await feed.boundingBox())!.y);
	await expect(seeButton(bob.page)).toHaveCount(0);

	// The button arrives above them.
	answer();
	await expect(seeButton(bob.page)).toBeAttached();
	expect(await top()).toBeCloseTo(was, 0);

	// And leaves, the roll seen on their other device.
	const mark = await bob.ctx.request.put(`/api/tables/${t.gameID}/seen/rolls/${roll.id}`);
	expect(mark.ok(), await mark.text()).toBeTruthy();
	await comeBack(bob.page);
	await expect(openButton(bob.page)).toBeAttached();
	expect(await top()).toBeCloseTo(was, 0);
});

test('a line whose list of seen rolls can’t be read offers the dice at once', async ({ browser }) => {
	const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
	await failableReads(t.bob.page, /\/seen\/rolls$/);
	await sa.openTables(t);
	const roll = await sa.castFromUI(t, 'The ledgers are two sets.');
	await openPane(t.bob.page, 'Chat');
	await failNext(t.bob.page, 100);
	await sa.forceRoll(t.alice.ctx.request, roll.id, { outcome: 'make' });

	// Sooner than the five seconds after which any unnamed roll is offered.
	await expect(seeButton(t.bob.page)).toBeVisible({ timeout: 3000 });
	await expect(rollLine(t.bob.page)).toContainText(KEPT);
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

test('a line from before posts counted their dice says its result, and opens', async ({ browser }) => {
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
	await visitTable(t.bob.page, t.gameID);
	await openPane(t.bob.page, 'Chat');
	await expect(rollLine(t.bob.page)).toContainText(RESULT);
	await expect(openButton(t.bob.page)).toBeVisible();
});
