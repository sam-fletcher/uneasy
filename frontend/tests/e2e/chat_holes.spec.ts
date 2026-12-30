import { test, expect, request as pwRequest, type Browser, type Page } from './fixtures';
import { afterTwoFrames, cleanupGameAfterEach, openPane, visitTable, watchFrames } from './helpers';
import { playerContext } from './helpers/endgame';
import { expectLanded, settled } from './helpers/feed';
import { bringBack, cutSocket, failableReads, failNext, holdReads, watchSockets } from './helpers/sockets';
import { playTurnScene } from './helpers/turn_scene';
import { E2E } from './baseUrl';

// The live chat window must end up with every post, in order, however its requests and the socket
// fall: a catch-up that fails, a post that arrives while "Return to now" is out, and a return that
// was already out when the connection came back. Each order is in lib/chat/chatFeed.test.ts; here is one of
// each through the page, and the reader's place when a gap fills above them (a layout, which only a
// browser has).

const track = cleanupGameAfterEach();

async function table(browser: Browser, history: number, viewport = { width: 375, height: 812 }) {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seeded = await reset.post('/api/dev/seed', { data: { phase: 'main_event', players: ['alice', 'bob'] } });
	const gameID: number = (await seeded.json()).game_id;
	track(gameID);
	await reset.dispose();
	const aliceCtx = await playerContext(browser, 'alice', { viewport });
	const bobCtx = await playerContext(browser, 'bob');
	const say = async (body: string) => {
		const res = await bobCtx.request.post(`/api/tables/${gameID}/posts`, { data: { body } });
		expect(res.ok(), `post ${body} failed`).toBeTruthy();
	};
	await playTurnScene(aliceCtx.request, gameID);
	for (let i = 0; i < history; i++) await say(`old-${i}`);
	const { posts } = await (await aliceCtx.request.get(`/api/tables/${gameID}/posts`)).json();
	await aliceCtx.request.put(`/api/tables/${gameID}/read-marker`, {
		data: { last_read_post_id: posts[posts.length - 1].id },
	});
	return { aliceCtx, bobCtx, gameID, say };
}

async function open(page: Page, gameID: number) {
	await visitTable(page, gameID);
	await openPane(page, 'Chat');
	const chat = page.locator('[data-pane="chat"]');
	return { chat, feed: chat.locator('.feed') };
}

/** Jumps to a scene far enough back that the chat shows a history window. */
async function jumpBack(page: Page) {
	await openPane(page, 'Public Record');
	await page
		.locator('[data-pane="record"]')
		.getByRole('button', { name: /^Scene by alice/ })
		.click();
	await expect(page.locator('[data-pane="chat"] .return-to-now')).toBeVisible();
}

/** Scrolls as the reader would, telling the feed at once: left to the browser, the scroll can be heard
 *  after the next post arrives, which the feed would then follow. */
const scrollFeed = (feed: ReturnType<Page['locator']>, move: { to: number } | { by: number }) =>
	feed.evaluate((el, m) => {
		el.scrollTop = 'to' in m ? m.to : el.scrollTop + m.by;
		el.dispatchEvent(new Event('scroll'));
	}, move);

/** The words among `bodies` that the feed shows, top to bottom. */
const shown = (feed: ReturnType<Page['locator']>, bodies: string[]) =>
	feed.evaluate((el, wanted) => {
		const found: string[] = [];
		for (const post of el.querySelectorAll('[data-post-id]')) {
			const text = post.textContent ?? '';
			const hit = wanted.find((w) => text.includes(w));
			if (hit) found.push(hit);
		}
		return found;
	}, bodies);

/** A table where alice's connection dropped, `missed` was said meanwhile, and the catch-up on coming
 *  back failed three times (the reconnect's read, a retry 2 seconds later and one 8 after that): the
 *  last try, another 30 on, is still to come (`LAST_RETRY`). */
const LAST_RETRY = 40_000;

async function missedByAFailedCatchUp(
	browser: Browser,
	missed: string[],
	viewport?: { width: number; height: number },
) {
	const seeded = await table(browser, 0, viewport);
	const page = await seeded.aliceCtx.newPage();
	await page.clock.install();
	await watchSockets(page);
	await failableReads(page, /\/posts\?after=/);
	const { chat, feed } = await open(page, seeded.gameID);
	await seeded.say('before-drop');
	await expect(feed.getByText('before-drop')).toBeVisible();
	await cutSocket(page);
	for (const body of missed) await seeded.say(body);
	await failNext(page, 3);
	await bringBack(page);
	const planLine = page.locator('[data-pane="record"]').getByRole('button', { name: /^Host Festivity by alice/ });
	/** A line in the record, and its post in the chat, both after the gap. */
	const prepare = async () => {
		const res = await seeded.aliceCtx.request.post(`/api/tables/${seeded.gameID}/prepare-plan`, {
			data: { plan_type: 'host_festivity', preparation_notes: 'a grand ball' },
		});
		expect(res.ok(), `prepare-plan failed: ${await res.text()}`).toBeTruthy();
	};
	const planPost = feed.getByText('alice prepared Host Festivity');
	return { ...seeded, page, chat, feed, prepare, planLine, planPost };
}

test('a post missed by a catch-up that failed is fetched again, in its place', async ({ browser }) => {
	const { aliceCtx, bobCtx, page, feed, say } = await missedByAFailedCatchUp(browser, ['missed-while-away']);
	await say('arrived-live-after');
	await expect(feed.getByText('arrived-live-after')).toBeVisible();
	await expect(feed.getByText('missed-while-away')).toHaveCount(0);

	await page.clock.runFor(LAST_RETRY);
	const all = ['before-drop', 'missed-while-away', 'arrived-live-after'];
	await expect.poll(() => shown(feed, all)).toEqual(all);
	await aliceCtx.close();
	await bobCtx.close();
});

test('posts filled in above a reader who has scrolled up do not move what they are reading', async ({ browser }) => {
	const missed = Array.from({ length: 6 }, (_, i) => `missed-${i}`);
	const { aliceCtx, bobCtx, page, feed, say } = await missedByAFailedCatchUp(browser, missed);
	for (let i = 0; i < 40; i++) await say(`later-${i}`);
	await expect(feed.getByText('later-39')).toBeVisible();
	// Back up from the foot, far enough not to be following it, and well below the gap.
	const reading = feed.getByText('later-20');
	await reading.evaluate((el) => {
		el.scrollIntoView({ block: 'center' });
		el.closest('.feed')!.dispatchEvent(new Event('scroll'));
	});
	await expect(reading).toBeInViewport();
	const was = (await reading.boundingBox())!.y;

	await page.clock.runFor(LAST_RETRY);
	await expect(feed.getByText('missed-5')).toHaveCount(1);
	await afterTwoFrames(page);
	await expect(reading).toBeInViewport();
	expect(Math.abs((await reading.boundingBox())!.y - was)).toBeLessThan(2);
	await aliceCtx.close();
	await bobCtx.close();
});

const several = (word: string, count: number) => Array.from({ length: count }, (_, i) => `${word}-${i}`);

// The reader is near the foot with a post below the fold they have not seen: the feed moving itself down
// to hold their place must not pass for them heading there, which would carry them to it and read it.
test('844x390: posts filled in above a reader near the foot do not carry them to what they have not seen', async ({
	browser,
}) => {
	const { aliceCtx, bobCtx, page, feed, say, prepare, planLine, planPost } = await missedByAFailedCatchUp(
		browser,
		several('missed', 6),
		{ width: 844, height: 390 },
	);
	for (const body of several('later', 12)) await say(body);
	await prepare();
	await expect(planPost).toBeAttached();
	// Away from the foot, where posts then arrive below, and back to near it by a jump.
	await scrollFeed(feed, { by: -300 });
	for (const body of several('unseen', 3)) await say(body);
	await expect(feed.getByText('unseen-2')).toBeAttached();
	await openPane(page, 'Public Record');
	await planLine.click();
	await settled(feed);
	await page.clock.runFor(1600); // past the end of the jump
	const pill = page.getByRole('button', { name: /3\s+new\s+below/ });
	await expect(pill).toBeVisible();
	const gapBelow = () => feed.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
	expect(await gapBelow()).toBeGreaterThan(0);
	expect(await gapBelow()).toBeLessThanOrEqual(150);
	const was = (await planPost.boundingBox())!.y;

	await page.clock.runFor(LAST_RETRY);
	await expect(feed.getByText('missed-5')).toHaveCount(1);
	await settled(feed);
	expect(Math.abs((await planPost.boundingBox())!.y - was)).toBeLessThan(2);
	expect(await gapBelow()).toBeGreaterThan(0);
	await expect(pill).toBeVisible();
	await aliceCtx.close();
	await bobCtx.close();
});

// The posts go in above the jump's target, which moves while the feed is still scrolling to where it was.
test('posts filled in while a jump is still scrolling leave it landing on its post', async ({ browser }) => {
	const { aliceCtx, bobCtx, page, feed, say, prepare, planLine, planPost } = await missedByAFailedCatchUp(
		browser,
		several('missed', 12),
	);
	await prepare();
	for (const body of several('after', 30)) await say(body);
	await expect(feed.getByText('after-29')).toBeAttached();
	await scrollFeed(feed, { to: 0 });
	const retry = await holdReads(page, /\/posts\?after=/);
	retry.arm(true);
	await page.clock.runFor(LAST_RETRY);
	await expect.poll(retry.held).toBeGreaterThan(0);

	await openPane(page, 'Public Record');
	await planLine.click();
	await page.clock.runFor(100);
	retry.release();
	await expect(feed.getByText('missed-11')).toHaveCount(1);
	await expectLanded(feed, planPost);
	await aliceCtx.close();
	await bobCtx.close();
});

test('a post that arrives while Return to now is out is in the window it lands on', async ({ browser }) => {
	const { aliceCtx, bobCtx, gameID, say } = await table(browser, 110);
	const page = await aliceCtx.newPage();
	const frames = watchFrames(page);
	const window_ = await holdReads(page, /\/posts$/);
	const { chat, feed } = await open(page, gameID);
	await jumpBack(page);

	window_.arm(true);
	await chat.locator('.return-to-now').click();
	await expect.poll(window_.held).toBe(1);
	await say('sent-during-return');
	await expect.poll(() => frames.some((f) => f.includes('sent-during-return'))).toBeTruthy();
	window_.release();
	await expect(chat.locator('.return-to-now')).toHaveCount(0);
	await say('sent-after-return');
	await expect(feed.getByText('sent-after-return')).toBeVisible();

	const all = ['old-109', 'sent-during-return', 'sent-after-return'];
	await expect.poll(() => shown(feed, all)).toEqual(all);
	await aliceCtx.close();
	await bobCtx.close();
});

test('a Return to now already out when the connection comes back is caught up', async ({ browser }) => {
	const { aliceCtx, bobCtx, gameID, say } = await table(browser, 110);
	const page = await aliceCtx.newPage();
	await page.clock.install();
	await watchSockets(page);
	const window_ = await holdReads(page, /\/posts$/);
	const { chat, feed } = await open(page, gameID);
	await jumpBack(page);

	window_.arm(true);
	await chat.locator('.return-to-now').click();
	await expect.poll(window_.held).toBe(1);
	await cutSocket(page);
	await say('missed-while-away');
	const caughtUp = page.waitForResponse(/posts\?after=/);
	await bringBack(page);
	await (await caughtUp).finished();
	window_.release();
	await expect(chat.locator('.return-to-now')).toHaveCount(0);

	const all = ['old-109', 'missed-while-away'];
	await expect.poll(() => shown(feed, all)).toEqual(all);
	await aliceCtx.close();
	await bobCtx.close();
});
