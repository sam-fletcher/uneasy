import {
	test,
	expect,
	request as pwRequest,
	type APIRequestContext,
	type Browser,
	type BrowserContext,
	type Page,
	type Request,
} from './fixtures';
import { afterTwoFrames, cleanupGameAfterEach, openPane, reloadTable, visitTable } from './helpers';
import { playerContext } from './helpers/endgame';
import { playTurnScene } from './helpers/turn_scene';
import { claimTurns, openPrologue } from './helpers/prologue_claim';
import { expectLanded, settled } from './helpers/feed';
import { E2E } from './baseUrl';

// A tap on a plan or scene line in the Public Record takes the chat to the post
// behind it: the post must be on screen when the jump has landed, wherever the
// reader was, whatever the layout, and whether or not the post was loaded. These
// check the post is IN VIEW, not merely in the page: a post scrolled out of
// the feed is still "visible" to Playwright.
//
// One test per thing a reader would notice. A long history costs 160 posts to seed,
// so add a case to a test that already has the board it needs before writing a new one, and
// cover pure window logic in lib/chat/chatFeed.test.ts. The page's clock is faked, so
// the 2s read report and the jump's 1.2s settle are run out (`afterReadReport`),
// never slept through.

const PHONE = { width: 375, height: 812 };
const THREE = { width: 1280, height: 800 };
/** A phone on its side: two columns, and a feed only a few posts tall. */
const LAND = { width: 844, height: 390 };

const track = cleanupGameAfterEach();

/** The read reports each page has sent and not yet had answered. */
const reportsOut = new WeakMap<Page, Set<Request>>();

/** A page with a clock the test can move, its read reports counted. Before the page loads. */
async function movableTime(page: Page) {
	await page.clock.install();
	const out = new Set<Request>();
	reportsOut.set(page, out);
	page.on('request', (r) => {
		if (r.method() === 'PUT' && r.url().endsWith('/read-marker')) out.add(r);
	});
	page.on('requestfinished', (r) => out.delete(r));
	page.on('requestfailed', (r) => out.delete(r));
}

/** Runs out the settle of a jump and the debounce of a read report, and waits for the report
 *  that sends, if any: the server's marker is then what the page's reading made it. */
async function afterReadReport(page: Page) {
	await page.clock.runFor(2500);
	await afterTwoFrames(page);
	await expect.poll(() => reportsOut.get(page)!.size, { intervals: [20, 50, 100] }).toBe(0);
}

async function send(api: APIRequestContext, tableId: number, prefix: string, count: number) {
	for (let i = 0; i < count; i++) {
		const res = await api.post(`/api/tables/${tableId}/posts`, { data: { body: `${prefix}-${i}` } });
		expect(res.ok(), `post ${prefix}-${i} failed`).toBeTruthy();
	}
}

/** Lets a test keep the socket's messages back and hand them over at a moment it
 *  chooses: `__wsHold = true` queues them, `__wsRelease()` delivers the queue. The same
 *  for requests: `__fetchHold = "regex"` queues the ones whose URL matches,
 *  `__fetchRelease()` sends them. Call before the page loads. */
async function holdableSockets(page: Page) {
	await page.addInitScript(() => {
		const w = window as unknown as { __wsHold: boolean; __wsQueue: (() => void)[]; __wsRelease: () => void };
		w.__wsHold = false;
		w.__wsQueue = [];
		w.__wsRelease = () => {
			w.__wsHold = false;
			for (const deliver of w.__wsQueue.splice(0)) deliver();
		};
		const f = window as unknown as {
			__fetchHold: string | null;
			__fetchQueue: (() => void)[];
			__fetchRelease: () => void;
		};
		f.__fetchHold = null;
		f.__fetchQueue = [];
		f.__fetchRelease = () => {
			f.__fetchHold = null;
			for (const send of f.__fetchQueue.splice(0)) send();
		};
		const realFetch = window.fetch.bind(window);
		window.fetch = (input, init) => {
			const url = input instanceof Request ? input.url : String(input);
			if (f.__fetchHold && new RegExp(f.__fetchHold).test(url)) {
				return new Promise((done) => f.__fetchQueue.push(() => done(realFetch(input, init))));
			}
			return realFetch(input, init);
		};
		const Real = window.WebSocket;
		const onmessage = Object.getOwnPropertyDescriptor(Real.prototype, 'onmessage')!;
		window.WebSocket = new Proxy(Real, {
			construct(target, args: [string | URL, (string | string[])?]) {
				const sock = new target(...args);
				Object.defineProperty(sock, 'onmessage', {
					get: () => onmessage.get!.call(sock),
					set: (handler: ((e: MessageEvent) => void) | null) =>
						onmessage.set!.call(
							sock,
							handler &&
								((e: MessageEvent) => {
									if (w.__wsHold) w.__wsQueue.push(() => handler.call(sock, e));
									else handler.call(sock, e);
								}),
						),
				});
				return sock;
			},
		});
	});
}

/** Sends the held request for older posts and waits until the page has its answer. The fake
 *  clock moves the page's timers, not the network. */
async function releaseOlder(page: Page) {
	const answered = page.waitForResponse(/posts\?before=/);
	await page.evaluate(() => (window as unknown as { __fetchRelease: () => void }).__fetchRelease());
	await (await answered).finished();
	await afterTwoFrames(page);
}

/** A table with a turn scene and a prepared plan far enough behind Alice's read
 *  marker that neither is in the window a fresh load fetches (`planLate`: the plan is),
 *  opened as alice. */
async function longHistory(
	browser: Browser,
	viewport: { width: number; height: number },
	{
		planLate = false,
		holdableSocket = false,
		noScrollend = false,
	}: { planLate?: boolean; holdableSocket?: boolean; noScrollend?: boolean } = {},
) {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seeded = await reset.post('/api/dev/seed', { data: { phase: 'main_event', players: ['alice', 'bob'] } });
	const gameID: number = (await seeded.json()).game_id;
	track(gameID);
	await reset.dispose();

	const aliceCtx = await playerContext(browser, 'alice', { viewport });
	const bobCtx = await playerContext(browser, 'bob');
	const preparePlan = async () => {
		const prep = await aliceCtx.request.post(`/api/tables/${gameID}/prepare-plan`, {
			data: { plan_type: 'host_festivity', preparation_notes: 'a grand ball' },
		});
		expect(prep.ok(), `prepare-plan failed: ${await prep.text()}`).toBeTruthy();
	};
	await playTurnScene(aliceCtx.request, gameID);
	if (!planLate) await preparePlan();

	await send(bobCtx.request, gameID, 'filler', 40);
	const { posts } = await (await aliceCtx.request.get(`/api/tables/${gameID}/posts`)).json();
	await aliceCtx.request.put(`/api/tables/${gameID}/read-marker`, {
		data: { last_read_post_id: posts[posts.length - 1].id },
	});
	await send(bobCtx.request, gameID, 'newmsg', 120);
	// Late: the plan's post is in the window a fresh load fetches, near its foot.
	if (planLate) await preparePlan();

	const page = await aliceCtx.newPage();
	await movableTime(page);
	if (holdableSocket) await holdableSockets(page);
	// A browser without `scrollend` (Safari, Firefox before 109): the 1.2s timer ends a jump.
	if (noScrollend)
		await page.addInitScript(() => window.addEventListener('scrollend', (e) => e.stopImmediatePropagation(), true));
	await visitTable(page, gameID);
	const chat = page.locator('[data-pane="chat"]');
	const record = page.locator('[data-pane="record"]');
	const feed = chat.locator('.feed');
	await openPane(page, 'Chat');
	await expect(feed.getByText('newmsg-0')).toBeVisible();
	return { ctx: aliceCtx, bobCtx, gameID, page, chat, record, feed };
}

/** A small table: a turn scene, a prepared plan and `after` posts from bob, all read, opened as
 *  alice with the chat at its foot. A landscape phone, or any wide screen with little to
 *  read, shows a feed this short. */
async function shortTable(browser: Browser, viewport: { width: number; height: number }, after: number, before = 0) {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seeded = await reset.post('/api/dev/seed', { data: { phase: 'main_event', players: ['alice', 'bob'] } });
	const gameID: number = (await seeded.json()).game_id;
	track(gameID);
	await reset.dispose();
	const aliceCtx = await playerContext(browser, 'alice', { viewport });
	const bobCtx = await playerContext(browser, 'bob');
	await playTurnScene(aliceCtx.request, gameID);
	await send(bobCtx.request, gameID, 'before', before);
	const prep = await aliceCtx.request.post(`/api/tables/${gameID}/prepare-plan`, {
		data: { plan_type: 'host_festivity', preparation_notes: 'a grand ball' },
	});
	expect(prep.ok(), `prepare-plan failed: ${await prep.text()}`).toBeTruthy();
	await send(bobCtx.request, gameID, 'after', after);
	const { posts } = await (await aliceCtx.request.get(`/api/tables/${gameID}/posts`)).json();
	await aliceCtx.request.put(`/api/tables/${gameID}/read-marker`, {
		data: { last_read_post_id: posts[posts.length - 1].id },
	});
	const page = await aliceCtx.newPage();
	await movableTime(page);
	await visitTable(page, gameID);
	const chat = page.locator('[data-pane="chat"]');
	const record = page.locator('[data-pane="record"]');
	const feed = chat.locator('.feed');
	await openPane(page, 'Chat');
	if (after > 0) await expect(feed.getByText(`after-${after - 1}`)).toBeVisible();
	return { ctx: aliceCtx, bobCtx, gameID, page, chat, record, feed };
}
/** How far the feed is from its foot, in px. */
const gapBelow = (feed: ReturnType<Page['locator']>) =>
	feed.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));

const planLine = (record: ReturnType<Page['locator']>) =>
	record.getByRole('button', { name: /^Host Festivity by alice/ });
const planPost = (feed: ReturnType<Page['locator']>) => feed.getByText('alice prepared Host Festivity');

const sceneLine = (record: ReturnType<Page['locator']>) => record.getByRole('button', { name: /^Scene by alice/ });
const scenePost = (feed: ReturnType<Page['locator']>) => feed.getByText('The Orangery').first();
const scrollFeedTo = (feed: ReturnType<Page['locator']>, top: number | 'end') =>
	feed.evaluate((el, y) => {
		el.scrollTop = y === 'end' ? el.scrollHeight : y;
		el.dispatchEvent(new Event('scroll'));
	}, top);

const read = async (ctx: BrowserContext, gameID: number) => {
	const body = await (await ctx.request.get(`/api/tables/${gameID}/posts`)).json();
	return { marker: body.last_read_post_id as number, newest: body.posts[body.posts.length - 1].id as number };
};
const LONG = (lines: number) => Array.from({ length: lines }, (_, i) => `long line ${i}`).join('\n');

const pillText = async (page: Page) =>
	(await page.locator('button:has-text("new below")').allTextContents()).join('|') || 'none';
const top = (feed: ReturnType<Page['locator']>) => feed.evaluate((el) => Math.round(el.scrollTop));
/** A post that is in view only in part is not seen. */
const wholly = (post: ReturnType<Page['locator']>) =>
	post.evaluate((el) => {
		const box = el.closest('.feed')!.getBoundingClientRect();
		const at = el.getBoundingClientRect();
		return at.top >= box.top - 1 && at.bottom <= box.bottom + 1;
	});
const pill = (page: Page, n: number) => page.getByRole('button', { name: new RegExp(`${n}\\s+new\\s+below`) });
const anyPill = (page: Page) => page.getByRole('button', { name: /new\s+below/ });

// ── Where a jump lands ──────────────────────────────────────────────────────

// From the tail: the follow-the-tail effect once took the new window for an arriving post and
// scrolled the reader past the post they had jumped to.
// On a phone the tap also brings the chat on screen; in three columns it is already there. Each
// width starts its own way, with the first line tapped leading to a post that is not loaded.
// Scrolled up is how a chat opened at its unread divider counts: there the new window keeps the
// old scroll position, so only the jump's own scroll puts the post on screen.
for (const [from, viewport, start, order] of [
	['phone, from the foot', PHONE, 'end', ['plan', 'scene']],
	['three columns, scrolled up', THREE, 1500, ['scene', 'plan']],
] as const) {
	test(`${from}: the record’s ${order[0]} line, then its ${order[1]} line, land on their posts, and Return to now ends on the newest, read`, async ({
		browser,
	}) => {
		const { ctx, bobCtx, gameID, page, chat, record, feed } = await longHistory(browser, viewport);
		await scrollFeedTo(feed, 'end');
		await afterReadReport(page); // the marker is at the foot
		const before = await read(ctx, gameID);
		await scrollFeedTo(feed, start);
		const targets = {
			plan: [planLine(record), planPost(feed)],
			scene: [sceneLine(record), scenePost(feed)],
		};
		for (const name of order) {
			const [line, post] = targets[name];
			await openPane(page, 'Public Record');
			await line.click();
			await expect(chat.locator('.return-to-now')).toBeVisible();
			await expectLanded(feed, post);
		}

		// What arrives while the reader is back there is not read for them.
		await send(bobCtx.request, gameID, 'waiting', 3);
		await afterReadReport(page);
		expect((await read(ctx, gameID)).marker).toBe(before.marker);

		await chat.locator('.return-to-now').click();
		await expect(chat.locator('.return-to-now')).toHaveCount(0);
		await expectLanded(feed, feed.getByText('waiting-2'));
		await expect(anyPill(page)).toHaveCount(0);
		await afterReadReport(page);
		const after = await read(ctx, gameID);
		expect(after.marker).toBe(after.newest);
		await ctx.close();
		await bobCtx.close();
	});
}

// A jump that settles near the foot once scrolled on down to it, and pushed the post out of view.
test('844x390: a plan with posts after it is still in view once the jump has settled', async ({ browser }) => {
	const { ctx, bobCtx, page, record, feed } = await shortTable(browser, LAND, 5);
	await openPane(page, 'Public Record');
	await planLine(record).click();
	await page.clock.runFor(1600); // past the end of the jump
	await expectLanded(feed, planPost(feed));
	await ctx.close();
	await bobCtx.close();
});

// Return to now, tapped as soon as the chip is there, while the jump's smooth scroll has hardly
// begun: a smooth scroll still running took one more step after the write that cancels it, and
// the feed stopped short of the foot.
test('phone: Return to now, tapped while the jump is still scrolling, ends at the foot', async ({ browser }) => {
	const { ctx, page, chat, record, feed } = await longHistory(browser, PHONE);
	await openPane(page, 'Public Record');
	await planLine(record).click();
	await expect(chat.locator('.return-to-now')).toBeVisible();
	await chat.locator('.return-to-now').click();
	await expect(chat.locator('.return-to-now')).toHaveCount(0);
	await settled(feed);
	expect(await gapBelow(feed)).toBe(0);
	await expectLanded(feed, feed.getByText('newmsg-119'));
	await ctx.close();
});

// An older page lands while a jump is scrolling: writing the scroll position to hold the
// reader's place ends the jump's own scroll, and the post it was going to is somewhere else.
test('three columns: older posts that land while a jump is scrolling do not cancel it', async ({ browser }) => {
	const { ctx, bobCtx, gameID, page, record, feed } = await longHistory(browser, THREE, {
		planLate: true,
		holdableSocket: true,
	});
	await send(bobCtx.request, gameID, 'after-plan', 40);
	await page.evaluate(() => ((window as unknown as { __fetchHold: string }).__fetchHold = 'posts\\?before='));
	await scrollFeedTo(feed, 0);
	await expect
		.poll(() => page.evaluate(() => (window as unknown as { __fetchQueue: unknown[] }).__fetchQueue.length))
		.toBe(1);

	await planLine(record).click();
	await page.clock.runFor(100);
	await releaseOlder(page);
	await expectLanded(feed, planPost(feed));
	await ctx.close();
	await bobCtx.close();
});

// An older page that was loading when the reader sent a message (or tapped Return to now or the
// "N new below" chip): the jump is over, and the page must not scroll back to its post. Without
// `scrollend` the jump's settling is still running when the page lands.
test('three columns: an older page that lands after a send does not scroll back to the jump', async ({ browser }) => {
	const { ctx, bobCtx, gameID, page, chat, record, feed } = await longHistory(browser, THREE, {
		planLate: true,
		holdableSocket: true,
		noScrollend: true,
	});
	await send(bobCtx.request, gameID, 'after-plan', 40);
	await page.evaluate(() => ((window as unknown as { __fetchHold: string }).__fetchHold = 'posts\\?before='));
	await scrollFeedTo(feed, 0);
	await expect
		.poll(() => page.evaluate(() => (window as unknown as { __fetchQueue: unknown[] }).__fetchQueue.length))
		.toBe(1);
	await planLine(record).click();
	await page.clock.runFor(100);
	await chat.getByPlaceholder('Write a message…').fill('mine');
	await chat.getByRole('button', { name: 'Send' }).click();
	await expect(feed.getByText('mine', { exact: true })).toBeVisible();
	await releaseOlder(page);
	await page.clock.runFor(1800); // past the end of the jump's settling
	await expectLanded(feed, feed.getByText('mine', { exact: true }));
	expect(await gapBelow(feed)).toBe(0);
	await ctx.close();
	await bobCtx.close();
});

// ── What the reader has really seen ─────────────────────────────────────────
// The read marker, the "N new below" chip and the feed's following the tail all go by one
// thing: the newest post the reader has had on screen.

// A post that arrives as a jump scrolls must not carry the feed to the foot, nor be marked read
// because the app scrolled. The first stretch of a jump from the foot is still "near the bottom",
// so the post is held back until the jump has begun to scroll, then let through.
test('three columns: a post arriving while a jump is still scrolling leaves the reader there, unread, under the chip', async ({
	browser,
}) => {
	const { ctx, bobCtx, gameID, page, record, feed } = await longHistory(browser, THREE, {
		planLate: true,
		holdableSocket: true,
	});
	await scrollFeedTo(feed, 'end');
	await send(bobCtx.request, gameID, 'after-plan', 40);
	await expectLanded(feed, feed.getByText('after-plan-39'));
	await afterReadReport(page);
	const before = await read(ctx, gameID);

	// Held until the feed has scrolled 20px up: still near the foot, so a reader there is
	// "following the tail". Released in the scroll event itself, not after a poll.
	await page.evaluate(() => {
		const w = window as unknown as { __wsHold: boolean; __wsRelease: () => void };
		const el = document.querySelector('[data-pane="chat"] .feed') as HTMLElement;
		const start = el.scrollTop;
		w.__wsHold = true;
		el.addEventListener('scroll', function release() {
			if (el.scrollTop > start - 20) return;
			el.removeEventListener('scroll', release);
			w.__wsRelease();
		});
	});
	await send(bobCtx.request, gameID, 'unseen-post', 1);
	await planLine(record).click();
	await expect(feed.getByText('unseen-post-0')).toBeAttached();
	await expectLanded(feed, planPost(feed));
	await expect(pill(page, 1)).toBeVisible();
	await afterReadReport(page);
	const after = await read(ctx, gameID);
	expect(after.newest).toBeGreaterThan(before.newest);
	expect(after.marker).toBe(before.marker);

	// Going down to it reads it.
	await pill(page, 1).click();
	await expectLanded(feed, feed.getByText('unseen-post-0'));
	await afterReadReport(page);
	expect((await read(ctx, gameID)).marker).toBe(after.newest);
	await ctx.close();
	await bobCtx.close();
});

// A jump that settles within reach of the foot with posts still below the fold reads none of
// them: the chip counts them, and one that arrives afterwards joins it. Scrolling away from the
// foot leaves the reader there; scrolling towards it carries the feed down, so a post is on
// screen when it is marked read.
test('844x390: posts below the fold after a jump near the foot stay unread under the chip until the reader goes down', async ({
	browser,
}) => {
	const { ctx, bobCtx, gameID, page, record, feed } = await longHistory(browser, LAND, { planLate: true });
	await scrollFeedTo(feed, 'end');
	await afterReadReport(page); // the marker is at the foot
	await scrollFeedTo(feed, 2500);
	await send(bobCtx.request, gameID, 'kept', 3);
	await expect(feed.getByText('kept-2')).toBeAttached();
	const before = await read(ctx, gameID);

	await openPane(page, 'Public Record');
	await planLine(record).click();
	await settled(feed);
	await page.clock.runFor(1600); // past the end of the jump
	await expectLanded(feed, planPost(feed));
	await expect(pill(page, 3)).toBeVisible();
	const gap = await gapBelow(feed);
	expect(gap, 'settled within reach of the foot, with a post below the fold').toBeGreaterThan(0);
	expect(gap).toBeLessThanOrEqual(150);

	await send(bobCtx.request, gameID, 'kept-more', 1);
	await expect(pill(page, 4)).toBeVisible();
	await expect(planPost(feed)).toBeInViewport();
	await afterReadReport(page);
	expect((await read(ctx, gameID)).marker).toBe(before.marker);

	const at = await top(feed);
	await scrollFeedTo(feed, at - 20);
	await page.clock.runFor(1500);
	expect(await top(feed), 'a nudge away from the foot does not carry the feed there').toBe(at - 20);
	await expect(pill(page, 4)).toBeVisible();

	await scrollFeedTo(feed, at);
	await expect(anyPill(page)).toHaveCount(0);
	await expectLanded(feed, feed.getByText('kept-more-0'));
	await afterReadReport(page);
	expect((await read(ctx, gameID)).marker).toBeGreaterThan(before.marker);
	await ctx.close();
	await bobCtx.close();
});

// Opening at the divider marks nothing read until the reader scrolls down; a jump from there to
// a post near the foot leaves the posts below the fold unread, with no chip: they are the backlog
// the divider counts, not new arrivals.
test('844x390: a jump from the unread divider to a post near the foot leaves the newest post, below the fold, unread', async ({
	browser,
}) => {
	const { ctx, bobCtx, gameID, page, record, feed } = await longHistory(browser, LAND, { planLate: true });
	await send(bobCtx.request, gameID, 'after', 4);
	await reloadTable(page);
	await openPane(page, 'Chat');
	await expect(feed.getByText('after-3')).toBeAttached();
	await afterReadReport(page);
	const before = await read(ctx, gameID);
	expect(before.marker, 'the divider holds the marker').toBeLessThan(before.newest);

	await openPane(page, 'Public Record');
	await planLine(record).click();
	await settled(feed);
	await page.clock.runFor(1800);
	await expectLanded(feed, planPost(feed));
	expect(await wholly(feed.getByText('after-3')), 'the newest post is below the fold').toBe(false);
	await afterReadReport(page);
	expect((await read(ctx, gameID)).marker).toBeLessThan(before.newest);
	expect(await pillText(page)).toBe('none');
	await ctx.close();
	await bobCtx.close();
});

// The follow that a jump must not provoke still follows an edit that makes the last post taller.
test('phone: an edit of the last post, at the foot, is followed', async ({ browser }) => {
	const { ctx, bobCtx, gameID, feed } = await longHistory(browser, PHONE);
	await scrollFeedTo(feed, 'end');
	const made = await bobCtx.request.post(`/api/tables/${gameID}/posts`, { data: { body: 'edit-me' } });
	const json = (await made.json()) as { post?: { id: number }; id?: number };
	const id = json.post?.id ?? json.id;
	await expectLanded(feed, feed.getByText('edit-me'));

	const edited = await bobCtx.request.patch(`/api/tables/${gameID}/posts/${id}`, { data: { body: LONG(10) } });
	expect(edited.ok(), `edit failed: ${await edited.text()}`).toBeTruthy();
	await expectLanded(feed, feed.getByText('long line 9'));
	await ctx.close();
	await bobCtx.close();
});

// A newest post taller than the feed can never be wholly on screen: reaching its foot is
// seeing it.
test('844x390: a post taller than the feed, arriving at the foot, is read', async ({ browser }) => {
	const { ctx, bobCtx, gameID, page, feed } = await shortTable(browser, LAND, 3);
	await afterReadReport(page);
	const before = await read(ctx, gameID);
	await bobCtx.request.post(`/api/tables/${gameID}/posts`, { data: { body: LONG(12) } });
	await expect(feed.getByText('long line 11')).toBeAttached();
	await settled(feed);
	expect(await gapBelow(feed)).toBe(0);
	expect(await wholly(feed.getByText('long line 0')), 'its head is above the fold: it is taller than the feed').toBe(
		false,
	);
	await afterReadReport(page);
	expect((await read(ctx, gameID)).marker).toBeGreaterThan(before.marker);
	await ctx.close();
	await bobCtx.close();
});

// A post with nothing drawn (one inside a folded scene, an edit that "Hide edits" hides) must
// neither stay unread for ever nor be counted as one the reader has not seen.
test('phone: posts with nothing drawn, in a folded scene or a hidden edit, are read at the foot', async ({
	browser,
}) => {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seeded = await reset.post('/api/dev/seed', { data: { phase: 'main_event', players: ['alice', 'bob'] } });
	const gameID: number = (await seeded.json()).game_id;
	track(gameID);
	await reset.dispose();
	const aliceCtx = await playerContext(browser, 'alice', { viewport: PHONE });
	const page = await aliceCtx.newPage();
	await movableTime(page);
	await visitTable(page, gameID);
	const feed = page.locator('[data-pane="chat"] .feed');
	await openPane(page, 'Chat');
	await playTurnScene(aliceCtx.request, gameID);
	await expect(feed.locator('.scene-summary')).toBeVisible();
	const scene = await read(aliceCtx, gameID);
	await expect(feed.locator(`[data-post-id="${scene.newest}"]`), 'the newest post is not drawn').toHaveCount(0);
	await afterReadReport(page);
	expect((await read(aliceCtx, gameID)).marker).toBe(scene.newest);

	const peer = await aliceCtx.request.post(`/api/dev/tables/${gameID}/assets`, {
		data: { asset_type: 'peer', name: 'Zed', is_main_character: false, marginalia: ['a contact'] },
	});
	expect(peer.ok(), `peer: ${await peer.text()}`).toBeTruthy();
	const made = (await peer.json()) as { asset?: { id: number }; id?: number };
	const renamed = await aliceCtx.request.put(`/api/assets/${made.asset?.id ?? made.id}`, {
		data: { name: 'Zed Two' },
	});
	expect(renamed.ok(), `rename: ${await renamed.text()}`).toBeTruthy();
	await expect.poll(async () => (await read(aliceCtx, gameID)).newest).toBeGreaterThan(scene.newest);
	await afterReadReport(page);
	const after = await read(aliceCtx, gameID);
	expect(after.marker).toBe(after.newest);
	await expect(anyPill(page)).toHaveCount(0);
	await aliceCtx.close();
});

// Nothing to scroll, so no scroll event says these were seen, yet they were: on opening the
// chat, and on coming back to it after a post arrived while another pane was up.
test('phone: unread posts that fit the screen are read on opening the chat, and so is one that arrived while away', async ({
	browser,
}) => {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seeded = await reset.post('/api/dev/seed', { data: { phase: 'main_event', players: ['alice', 'bob'] } });
	const gameID: number = (await seeded.json()).game_id;
	track(gameID);
	await reset.dispose();
	const aliceCtx = await playerContext(browser, 'alice', { viewport: PHONE });
	const bobCtx = await playerContext(browser, 'bob');
	await send(bobCtx.request, gameID, 'short', 3);
	const before = await read(aliceCtx, gameID);
	expect(before.marker).toBeLessThan(before.newest);
	const page = await aliceCtx.newPage();
	await movableTime(page);
	await visitTable(page, gameID);
	const feed = page.locator('[data-pane="chat"] .feed');
	await openPane(page, 'Chat');
	await expect(feed.getByText('short-2')).toBeVisible();
	expect(await feed.evaluate((el) => el.scrollHeight <= el.clientHeight), 'nothing to scroll').toBe(true);
	await afterReadReport(page);
	expect((await read(aliceCtx, gameID)).marker).toBe(before.newest);

	await openPane(page, 'Play');
	await send(bobCtx.request, gameID, 'while-away', 1);
	await expect(feed.getByText('while-away-0')).toBeAttached();
	await openPane(page, 'Chat');
	await expect(feed.getByText('while-away-0')).toBeVisible();
	await afterReadReport(page);
	const after = await read(aliceCtx, gameID);
	expect(after.marker).toBe(after.newest);
	await aliceCtx.close();
	await bobCtx.close();
});

// A short chat, the reader scrolled up, a post arrives: the chip says so. Then the whole feed
// fits (the keyboard closes, the phone turns): nothing scrolls, so no scroll event says what is
// on screen now. The chip is still there, and tapping it must read the post.
test('844x390: the "new below" chip, tapped once the whole feed fits, reads the post it names', async ({ browser }) => {
	const { ctx, bobCtx, gameID, page, feed } = await shortTable(browser, LAND, 8);
	await afterReadReport(page);
	await scrollFeedTo(feed, 0);
	const room = await gapBelow(feed);
	expect(room, 'far enough from the foot that the reader is not following').toBeGreaterThan(150);
	await send(bobCtx.request, gameID, 'late', 1);
	await expect(feed.getByText('late-0')).toBeAttached();
	await expect(pill(page, 1)).toBeVisible();
	const before = await read(ctx, gameID);

	await page.setViewportSize({ width: LAND.width, height: 1600 });
	await expect.poll(() => feed.evaluate((el) => el.scrollHeight <= el.clientHeight), 'the whole feed fits').toBe(true);
	await expect(pill(page, 1), 'nothing scrolled: the chip is still there').toBeVisible();
	await pill(page, 1).click();
	await expect(anyPill(page)).toHaveCount(0);
	await afterReadReport(page);
	expect((await read(ctx, gameID)).marker).toBe(before.newest);
	await ctx.close();
	await bobCtx.close();
});

/** A Prologue table with alice's claim in the middle of a long chat, all read, so a fresh load
 *  doesn't fetch it. `later` is one of the claim's lines after its first; the round's pip, which
 *  asks the server where to land, is answered with it. */
async function claimHistory(browser: Browser, viewport: { width: number; height: number }) {
	const { gameID, seats } = await openPrologue(browser, track, viewport);
	const { alice, bob } = seats;
	await send(bob.ctx.request, gameID, 'before', 40);
	await claimTurns(gameID, seats, 1);
	await send(bob.ctx.request, gameID, 'newmsg', 120);
	const { posts } = await (await alice.ctx.request.get(`/api/tables/${gameID}/posts?limit=200`)).json();
	const first = posts.findIndex((p: { system_data: { tile_id?: string } | null }) => p.system_data?.tile_id);
	const later: number = posts[first + 1].id;
	expect(posts[first + 1].created_at, 'the claim has a second line').toBe(posts[first].created_at);
	await alice.ctx.request.put(`/api/tables/${gameID}/read-marker`, {
		data: { last_read_post_id: posts[posts.length - 1].id },
	});

	const page = alice.page;
	await movableTime(page);
	await holdableSockets(page);
	await page.route(/\/posts\/anchor/, (route) => route.fulfill({ json: { post_id: later } }));
	await visitTable(page, gameID);
	const feed = page.locator('[data-pane="chat"] .feed');
	const pip = page.locator('[data-pane="record"]').getByRole('button', { name: /^Round 1, .*Open in Chat$/ });
	const row = feed.locator('.claim-row');
	const ctxs = Object.values(seats).map((s) => s.ctx);
	return { page, feed, pip, row, close: () => Promise.all(ctxs.map((c) => c.close())) };
}

// A shut claim draws none of its lines, so a jump to any post inside one goes to its row.
test('phone: a jump to a line inside a claim lands on the claim’s row, which stays shut', async ({ browser }) => {
	const { page, feed, pip, row, close } = await claimHistory(browser, PHONE);
	await openPane(page, 'Chat');
	await expect(feed.getByText('newmsg-119')).toBeVisible();
	await expect(row).toHaveCount(0);

	await openPane(page, 'Public Record');
	await pip.click();
	// The page's clock is stopped, so the flash's mark stays until it is run on.
	await expect(row).toHaveAttribute('data-jump-pulse');
	await expectLanded(feed, row);
	await expect(row).toHaveAttribute('aria-expanded', 'false');
	await close();
});

// The same, with an older page landing while the jump is still scrolling.
test('three columns: older posts that land while a jump to a claim’s line is scrolling do not cancel it', async ({
	browser,
}) => {
	const { page, feed, pip, row, close } = await claimHistory(browser, THREE);
	await pip.click();
	await expectLanded(feed, row);
	await page.clock.runFor(1600); // past the end of the jump

	await page.evaluate(() => ((window as unknown as { __fetchHold: string }).__fetchHold = 'posts\\?before='));
	await scrollFeedTo(feed, 'end');
	await scrollFeedTo(feed, 0);
	await expect
		.poll(() => page.evaluate(() => (window as unknown as { __fetchQueue: unknown[] }).__fetchQueue.length))
		.toBe(1);

	await pip.click();
	await page.clock.runFor(100);
	await releaseOlder(page);
	await expectLanded(feed, row);
	await close();
});
