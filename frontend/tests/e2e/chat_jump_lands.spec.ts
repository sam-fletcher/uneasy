import {
	test,
	expect,
	request as pwRequest,
	type APIRequestContext,
	type Browser,
	type BrowserContext,
	type Page,
} from './fixtures';
import { cleanupGameAfterEach, openPane, reloadTable, visitTable } from './helpers';
import { playerContext } from './helpers/endgame';
import { playTurnScene } from './helpers/turn_scene';
import { E2E } from './baseUrl';

// A tap on a plan or scene line in the Public Record takes the chat to the post
// behind it: the post must be on screen when the jump has landed, wherever the
// reader was, whatever the layout, and whether or not the post was loaded. These
// check the post is IN VIEW, not merely in the page: a post scrolled out of
// the feed is still "visible" to Playwright.

const PHONE = { width: 375, height: 812 };
const TWO = { width: 800, height: 1000 };
const THREE = { width: 1280, height: 800 };
const LAYOUTS = [
	['phone', PHONE],
	['two columns', TWO],
	['three columns', THREE],
] as const;

const track = cleanupGameAfterEach();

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

/** A table with a turn scene and a prepared plan far enough behind Alice's read
 *  marker that neither is in the window a fresh load fetches, opened as alice. */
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
// Far from the top, so that older posts are not asked for (their page would hold the plan).
const scrolledUp = (feed: ReturnType<Page['locator']>) => scrollFeedTo(feed, 1500);

/** Waits until the feed has stopped scrolling (a smooth scroll moves it every frame). */
const settled = (feed: ReturnType<Page['locator']>) =>
	feed.evaluate(
		(el) =>
			new Promise<void>((done) => {
				let last = -1;
				let still = 0;
				const frame = () => {
					if (el.scrollTop === last) {
						if (++still >= 20) return done();
					} else {
						still = 0;
						last = el.scrollTop;
					}
					requestAnimationFrame(frame);
				};
				frame();
			}),
	);
/** The post is wholly inside the feed once its scroll has settled. `toBeInViewport()` holds at
 *  the first glimpse of any part of a post, so it passes mid-scroll, and for a post whose foot
 *  is cut off. */
async function expectLanded(feed: ReturnType<Page['locator']>, post: ReturnType<Page['locator']>) {
	await settled(feed);
	await expect
		.poll(() =>
			post.evaluate((el) => {
				const box = el.closest('.feed')!.getBoundingClientRect();
				const at = el.getBoundingClientRect();
				return at.top >= box.top - 1 && at.bottom <= box.bottom + 1;
			}),
		)
		.toBe(true);
}
const read = async (ctx: BrowserContext, gameID: number) => {
	const body = await (await ctx.request.get(`/api/tables/${gameID}/posts`)).json();
	return { marker: body.last_read_post_id as number, newest: body.posts[body.posts.length - 1].id as number };
};
const LONG = (lines: number) => Array.from({ length: lines }, (_, i) => `long line ${i}`).join('\n');

for (const [layout, viewport] of LAYOUTS) {
	test(`${layout}: a plan outside the window lands in view, from a chat following the tail`, async ({ browser }) => {
		const { ctx, page, chat, record, feed } = await longHistory(browser, viewport);
		await openPane(page, 'Public Record');
		await planLine(record).click();
		await expect(chat.locator('.return-to-now')).toBeVisible();
		await expect(planPost(feed)).toBeVisible();
		await expectLanded(feed, planPost(feed));

		// And the way back is the newest post.
		await chat.locator('.return-to-now').click();
		await expect(chat.locator('.return-to-now')).toHaveCount(0);
		await expectLanded(feed, feed.getByText('newmsg-119'));
		await ctx.close();
	});
}

for (const [layout, viewport] of [LAYOUTS[0], LAYOUTS[2]]) {
	test(`${layout}: a plan outside the window lands in view, from a chat scrolled up`, async ({ browser }) => {
		const { ctx, page, chat, record, feed } = await longHistory(browser, viewport);
		await scrolledUp(feed);
		await openPane(page, 'Public Record');
		await planLine(record).click();
		await expect(chat.locator('.return-to-now')).toBeVisible();
		await expectLanded(feed, planPost(feed));
		await ctx.close();
	});

	test(`${layout}: a scene outside the window lands in view`, async ({ browser }) => {
		const { ctx, page, chat, record, feed } = await longHistory(browser, viewport);
		await openPane(page, 'Public Record');
		await sceneLine(record).click();
		await expect(chat.locator('.return-to-now')).toBeVisible();
		await expectLanded(feed, scenePost(feed));
		await ctx.close();
	});

	// A post already loaded makes no request: the window stays live, and the feed scrolls to it.
	test(`${layout}: a plan already loaded lands in view, from a chat following the tail and from one scrolled up`, async ({
		browser,
	}) => {
		const { ctx, bobCtx, gameID, page, chat, record, feed } = await longHistory(browser, viewport, {
			planLate: true,
		});
		// Following the tail, with the plan's post a screen above it.
		await scrollFeedTo(feed, 'end');
		await send(bobCtx.request, gameID, 'after-plan', 40);
		await expectLanded(feed, feed.getByText('after-plan-39'));
		await expect(planPost(feed)).not.toBeInViewport();
		await openPane(page, 'Public Record');
		await planLine(record).click();
		await expectLanded(feed, planPost(feed));
		await expect(chat.locator('.return-to-now')).toHaveCount(0);

		await scrollFeedTo(feed, 'end');
		await expect(planPost(feed)).not.toBeInViewport();
		await openPane(page, 'Public Record');
		await planLine(record).click();
		await expectLanded(feed, planPost(feed));
		await ctx.close();
		await bobCtx.close();
	});
}

test('phone: a second jump, from the record again, lands on its post', async ({ browser }) => {
	const { ctx, page, chat, record, feed } = await longHistory(browser, PHONE);
	await openPane(page, 'Public Record');
	await planLine(record).click();
	await expectLanded(feed, planPost(feed));
	await openPane(page, 'Public Record');
	await sceneLine(record).click();
	await expectLanded(feed, scenePost(feed));
	await expect(chat.locator('.return-to-now')).toBeVisible();
	await ctx.close();
});

test('three columns: two taps without waiting land on the second', async ({ browser }) => {
	const { ctx, chat, record, feed } = await longHistory(browser, THREE);
	await planLine(record).click();
	await sceneLine(record).click();
	await expect(chat.locator('.return-to-now')).toBeVisible();
	await expectLanded(feed, scenePost(feed));
	await ctx.close();
});

// A post that arrives as a jump scrolls must not carry the feed to the foot. The
// first stretch of a jump from the foot is still "near the bottom", so the post is
// held back until the jump has begun to scroll, then let through.
test('three columns: a live post arriving while a jump is still scrolling leaves the reader there', async ({
	browser,
}) => {
	const { ctx, bobCtx, gameID, page, record, feed } = await longHistory(browser, THREE, {
		planLate: true,
		holdableSocket: true,
	});
	await scrollFeedTo(feed, 'end');
	await send(bobCtx.request, gameID, 'after-plan', 40);
	await expectLanded(feed, feed.getByText('after-plan-39'));
	await expect(planPost(feed)).not.toBeInViewport();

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
	await send(bobCtx.request, gameID, 'arrived', 1);
	await planLine(record).click();
	await expect(feed.getByText('arrived-0')).toBeAttached();
	await page.waitForTimeout(1500);
	await expectLanded(feed, planPost(feed));
	await ctx.close();
	await bobCtx.close();
});

test('phone: a post arriving while the reader follows the tail is still followed', async ({ browser }) => {
	const { ctx, bobCtx, gameID, feed } = await longHistory(browser, PHONE);
	await scrollFeedTo(feed, 'end');
	await send(bobCtx.request, gameID, 'arrived', 1);
	await expectLanded(feed, feed.getByText('arrived-0'));
	await ctx.close();
	await bobCtx.close();
});

// The marker moves when the reader reads, never because the app scrolled.
test('phone: a jump to history moves nothing the reader has not read', async ({ browser }) => {
	const { ctx, gameID, page, record, feed } = await longHistory(browser, PHONE);
	const marker = async () =>
		(await (await ctx.request.get(`/api/tables/${gameID}/posts?limit=1`)).json()).last_read_post_id as number;
	await expect.poll(marker).toBeGreaterThan(0);
	const before = await marker();
	await openPane(page, 'Public Record');
	await planLine(record).click();
	await expectLanded(feed, planPost(feed));
	await page.waitForTimeout(3000); // past the 2s report debounce
	expect(await marker()).toBe(before);
	await ctx.close();
});

// The follow that a jump must not provoke still follows an edit that makes the last post taller.
for (const [who, lines] of [
	["another player's", 10],
	['your own', 20],
] as const) {
	test(`phone: ${who} edit of the last post, at the foot, is followed`, async ({ browser }) => {
		const { ctx, bobCtx, gameID, feed } = await longHistory(browser, PHONE);
		const author = who === 'your own' ? ctx : bobCtx;
		await scrollFeedTo(feed, 'end');
		const made = await author.request.post(`/api/tables/${gameID}/posts`, { data: { body: 'edit-me' } });
		const id = ((await made.json()) as { post?: { id: number }; id?: number }).post?.id ?? (await made.json()).id;
		await expectLanded(feed, feed.getByText('edit-me'));

		const edited = await author.request.patch(`/api/tables/${gameID}/posts/${id}`, { data: { body: LONG(lines) } });
		expect(edited.ok(), `edit failed: ${await edited.text()}`).toBeTruthy();
		await expectLanded(feed, feed.getByText(`long line ${lines - 1}`));
		await ctx.close();
		await bobCtx.close();
	});
}

// What the reader has not seen is not marked read because the app scrolled.
test('three columns: a post that arrives as a jump from the foot begins is not marked read, and has its pill', async ({
	browser,
}) => {
	const { ctx, bobCtx, gameID, page, record, feed } = await longHistory(browser, THREE, {
		planLate: true,
		holdableSocket: true,
	});
	await scrollFeedTo(feed, 'end');
	await send(bobCtx.request, gameID, 'after-plan', 40);
	await expectLanded(feed, feed.getByText('after-plan-39'));
	await page.waitForTimeout(2600); // past the 2s report debounce: the marker is at the foot
	const before = await read(ctx, gameID);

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
	await expect(page.getByRole('button', { name: /1 new below/ })).toBeVisible();
	await page.waitForTimeout(3500);
	const after = await read(ctx, gameID);
	expect(after.newest).toBeGreaterThan(before.newest);
	expect(after.marker).toBe(before.marker);
	await ctx.close();
	await bobCtx.close();
});

// A jump to a post that is already in view moves nothing. A post that arrives just after,
// below the fold, is waiting under the reader, with its pill, and unread; it is not
// scrolled to, which pushed the post the reader had jumped to out of view.
test('three columns: a post that arrives just after a jump to a post in view, at the foot, waits below, unread', async ({
	browser,
}) => {
	const { ctx, bobCtx, gameID, page, record, feed } = await longHistory(browser, THREE, { planLate: true });
	await scrollFeedTo(feed, 'end');
	await expectLanded(feed, planPost(feed));
	await page.waitForTimeout(2600); // the marker is at the foot
	const before = await read(ctx, gameID);
	const at = await gapBelow(feed);

	await planLine(record).click(); // nothing to scroll: no scrollend comes, the timer ends the jump
	await send(bobCtx.request, gameID, 'below', 1);
	await expect(feed.getByText('below-0')).toBeAttached();
	await page.waitForTimeout(1600); // past the end of the jump
	await expect(page.getByRole('button', { name: /1 new below/ })).toBeVisible();
	expect(await gapBelow(feed)).toBeGreaterThan(at); // the reader stayed, the post is below
	await expect(planPost(feed)).toBeInViewport();
	await page.waitForTimeout(2600); // past the 2s report debounce
	const after = await read(ctx, gameID);
	expect(after.newest).toBeGreaterThan(before.newest);
	expect(after.marker).toBe(before.marker);

	// Going down to it reads it.
	await page.getByRole('button', { name: /1 new below/ }).click();
	await expectLanded(feed, feed.getByText('below-0'));
	await expect.poll(async () => (await read(ctx, gameID)).marker, { timeout: 8000 }).toBe(after.newest);
	await ctx.close();
	await bobCtx.close();
});

// The reader's own scroll, soon after a jump to a post in view at the foot, stays: the app
// used to scroll them back to the foot when the jump's settling ended.
for (const up of [60, 120]) {
	test(`three columns: scrolling ${up}px up just after a jump to a post in view, at the foot, is not undone`, async ({
		browser,
	}) => {
		const { ctx, page, record, feed } = await longHistory(browser, THREE, { planLate: true });
		await scrollFeedTo(feed, 'end');
		await expectLanded(feed, planPost(feed));
		await planLine(record).click();
		await feed.hover();
		await page.waitForTimeout(200);
		await page.mouse.wheel(0, -up);
		await page.waitForTimeout(1800); // past the end of the jump
		expect(await gapBelow(feed)).toBeGreaterThanOrEqual(up - 5);
		await ctx.close();
	});
}

// A short feed: the jump's post is in view before and after, whatever follows it.
for (const [name, viewport, after] of [
	['844x390', { width: 844, height: 390 }, 5],
	['667x375', { width: 667, height: 375 }, 2],
] as const) {
	test(`${name}: a plan with ${after} posts after it is still in view once the jump has settled`, async ({
		browser,
	}) => {
		const { ctx, bobCtx, page, record, feed } = await shortTable(browser, viewport, after);
		await openPane(page, 'Public Record');
		await planLine(record).click();
		await page.waitForTimeout(1600); // past the end of the jump
		await expectLanded(feed, planPost(feed));
		await ctx.close();
		await bobCtx.close();
	});
}

// A feed too short to scroll: a post that arrives while a jump settles is on screen, and the
// reader who then sends is read up to it: nothing scrolls, so nothing but the end of the
// settling reports it.
test('three columns: in a feed too short to scroll, a post that arrives as a jump settles is read', async ({
	browser,
}) => {
	const { ctx, bobCtx, gameID, chat, record, feed } = await shortTable(browser, THREE, 0);
	expect(await feed.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
	await planLine(record).click();
	await send(bobCtx.request, gameID, 'late', 1);
	await expect(feed.getByText('late-0')).toBeVisible();
	await chat.getByPlaceholder('Write a message…').fill('mine');
	await chat.getByRole('button', { name: 'Send' }).click();
	await expect(feed.getByText('mine', { exact: true })).toBeVisible();
	await expect
		.poll(async () => (await read(ctx, gameID)).marker, { timeout: 8000 })
		.toBe((await read(ctx, gameID)).newest);
	await ctx.close();
	await bobCtx.close();
});

// A jump from the "New messages" divider to a post at the foot of the window: the scroll is
// the reader going there, and they are read up to it once they have arrived.
test('three columns: a jump from the unread divider to a post at the foot reads up to it', async ({ browser }) => {
	const { ctx, gameID, record, feed } = await longHistory(browser, THREE, { planLate: true });
	const before = await read(ctx, gameID);
	expect(before.marker).toBeLessThan(before.newest);
	await planLine(record).click();
	await expectLanded(feed, planPost(feed));
	await expect.poll(async () => (await read(ctx, gameID)).marker, { timeout: 8000 }).toBe(before.newest);
	await ctx.close();
});

// The reader takes the scroll into their own hands mid-jump and reaches the foot: a post that
// arrives then is followed. Only the end of the scroll says the jump is over (a timer is
// the fallback, later).
test('three columns: a reader who scrolls to the foot themselves, mid-jump, still follows the tail', async ({
	browser,
}) => {
	const { ctx, bobCtx, gameID, page, record, feed } = await longHistory(browser, THREE, { planLate: true });
	await scrollFeedTo(feed, 'end');
	await send(bobCtx.request, gameID, 'after-plan', 40);
	await expectLanded(feed, feed.getByText('after-plan-39'));
	await planLine(record).click();
	await feed.hover();
	await page.waitForTimeout(150);
	await page.mouse.wheel(0, 10000);
	await page.waitForTimeout(300);
	await send(bobCtx.request, gameID, 'arrived', 1);
	await expectLanded(feed, feed.getByText('arrived-0'));
	await ctx.close();
	await bobCtx.close();
});

// A jump is still scrolling when Return to now is tapped: the reader ends on the newest line.
test('three columns: Return to now, tapped as another jump begins to scroll, ends on the newest post', async ({
	browser,
}) => {
	const { ctx, chat, record, feed } = await longHistory(browser, THREE);
	await planLine(record).click();
	await expect(chat.locator('.return-to-now')).toBeVisible();
	await expectLanded(feed, planPost(feed));
	await sceneLine(record).click(); // already loaded: a smooth scroll, no request
	await feed.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
	await chat.locator('.return-to-now').click();
	await expect(chat.locator('.return-to-now')).toHaveCount(0);
	await expectLanded(feed, feed.getByText('newmsg-119'));
	await ctx.close();
});

// Return to now, tapped as soon as the chip is there, while the jump's smooth scroll has hardly
// begun: the scroll must end at the foot. A smooth scroll still running took one more step after
// the write that cancels it, 78, 26 and 11px short at these three moments.
for (const [ms, noScrollend] of [
	[0, false],
	[50, false],
	[100, false],
	[0, true],
	[50, true],
	[100, true],
] as const) {
	test(`phone: Return to now, tapped ${ms}ms after the chip appears${noScrollend ? ', with no scrollend' : ''}, ends at the foot`, async ({
		browser,
	}) => {
		const { ctx, page, chat, record, feed } = await longHistory(browser, PHONE, { noScrollend });
		await openPane(page, 'Public Record');
		await planLine(record).click();
		await expect(chat.locator('.return-to-now')).toBeVisible();
		await page.waitForTimeout(ms);
		await chat.locator('.return-to-now').click();
		await expect(chat.locator('.return-to-now')).toHaveCount(0);
		await settled(feed);
		expect(await gapBelow(feed)).toBe(0);
		await expectLanded(feed, feed.getByText('newmsg-119'));
		await ctx.close();
	});
}

// An older page that was loading when the reader sent a message, or tapped Return to now or the
// "N new below" chip: the jump is over, and the page must not scroll back to its post. Without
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
	await page.waitForTimeout(100);
	await chat.getByPlaceholder('Write a message…').fill('mine');
	await chat.getByRole('button', { name: 'Send' }).click();
	await expect(feed.getByText('mine', { exact: true })).toBeVisible();
	await page.evaluate(() => (window as unknown as { __fetchRelease: () => void }).__fetchRelease());
	await page.waitForTimeout(1800); // past the end of the jump's settling
	await expectLanded(feed, feed.getByText('mine', { exact: true }));
	expect(await gapBelow(feed)).toBe(0);
	await ctx.close();
	await bobCtx.close();
});

// A second jump begun while the first is settling: what arrived since the first began is
// still below the reader, unseen.
test('three columns: a second jump, while the first settles, keeps the pill for a post that arrived meanwhile', async ({
	browser,
}) => {
	const { ctx, bobCtx, gameID, page, record, feed } = await longHistory(browser, THREE, { planLate: true });
	await scrollFeedTo(feed, 'end');
	await expectLanded(feed, planPost(feed));
	await page.waitForTimeout(2600);
	const before = await read(ctx, gameID);
	await planLine(record).click();
	// 12 lines: the second jump scrolls down to centre the plan and still leaves this post's
	// foot ~95px below the fold, within the 150px that counts as "near the bottom".
	const posted = await bobCtx.request.post(`/api/tables/${gameID}/posts`, { data: { body: LONG(12) } });
	expect(posted.ok()).toBeTruthy();
	await expect(feed.getByText('long line 11')).toBeAttached();
	await planLine(record).click();
	await page.waitForTimeout(1600); // past the end of the second jump
	await expect(page.getByRole('button', { name: /1 new below/ })).toBeVisible();
	await page.waitForTimeout(2600);
	expect((await read(ctx, gameID)).marker).toBe(before.marker);
	await ctx.close();
	await bobCtx.close();
});

// A pill that was already up before the jump: those posts are still unseen when the jump settles
// near the foot with the newest below the fold. The jump did not read them.
test('844x390: posts waiting under the pill before a jump to a post near the foot are still unseen after it', async ({
	browser,
}) => {
	const { ctx, bobCtx, gameID, page, record, feed } = await shortTable(browser, { width: 844, height: 390 }, 0, 6);
	await page.waitForTimeout(2600);
	await scrollFeedTo(feed, 0);
	await send(bobCtx.request, gameID, 'waiting', 3);
	await expect(page.getByRole('button', { name: /3 new below/ })).toBeVisible();
	const before = await read(ctx, gameID);

	await openPane(page, 'Public Record');
	await planLine(record).click();
	await page.waitForTimeout(1600); // past the end of the jump
	await expectLanded(feed, planPost(feed));
	await expect(page.getByRole('button', { name: /3 new below/ })).toBeVisible();
	// Settled within reach of the foot (150px), the newest post wholly below the fold.
	const gap = await gapBelow(feed);
	expect(gap).toBeGreaterThan(0);
	expect(gap).toBeLessThanOrEqual(150);
	await page.waitForTimeout(2600); // past the 2s report debounce
	expect((await read(ctx, gameID)).marker).toBe(before.marker);

	// Reading down to them by hand reads them.
	await scrollFeedTo(feed, 'end');
	await expectLanded(feed, feed.getByText('waiting-2'));
	await expect(page.getByRole('button', { name: /new below/ })).toHaveCount(0);
	await expect.poll(async () => (await read(ctx, gameID)).marker, { timeout: 8000 }).toBe(before.newest);
	await ctx.close();
	await bobCtx.close();
});

// Reading on by hand: scrolling back to within reach of the foot carries the feed to it, so a
// post that was below the fold is on screen when it is marked read.
test('phone: scrolling by hand to within reach of the foot brings the unseen post into view before it is read', async ({
	browser,
}) => {
	const { ctx, bobCtx, gameID, page, feed } = await longHistory(browser, PHONE);
	await scrollFeedTo(feed, 'end');
	await page.waitForTimeout(2600);
	await feed.evaluate((el) => {
		el.scrollTop = el.scrollHeight - el.clientHeight - 700;
	});
	await send(bobCtx.request, gameID, 'unseen', 1);
	await bobCtx.request.post(`/api/tables/${gameID}/posts`, { data: { body: LONG(8) } });
	await expect(feed.getByText('long line 7')).toBeAttached();
	await expect(page.getByRole('button', { name: /new below/ })).toBeVisible();
	const before = await read(ctx, gameID);
	await feed.evaluate((el) => {
		el.scrollTop = el.scrollHeight - el.clientHeight - 130;
	});
	await expectLanded(feed, feed.getByText('long line 7'));
	await expect.poll(async () => (await read(ctx, gameID)).marker, { timeout: 8000 }).toBeGreaterThan(before.marker);
	await ctx.close();
	await bobCtx.close();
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
	await page.waitForTimeout(100);
	await page.evaluate(() => (window as unknown as { __fetchRelease: () => void }).__fetchRelease());
	await expectLanded(feed, planPost(feed));
	await ctx.close();
	await bobCtx.close();
});

// ── What the reader has really seen ──────────────────────────────────────────
// The read marker, the "N new below" chip and the feed's following the tail all go by one
// thing: the newest post the reader has had on screen. These are the places "within reach
// of the foot" used to stand in for it.

const LAND = { width: 844, height: 390 };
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
/** Adds a peer to alice's retinue, to rename: the rename is an edit "Hide edits" hides. */
async function addPeer(ctx: BrowserContext, gameID: number) {
	const res = await ctx.request.post(`/api/dev/tables/${gameID}/assets`, {
		data: { asset_type: 'peer', name: 'Zed', is_main_character: false, marginalia: ['a contact'] },
	});
	expect(res.ok(), `peer: ${await res.text()}`).toBeTruthy();
	const body = await res.json();
	return (body.asset?.id ?? body.id) as number;
}
const rename = async (ctx: BrowserContext, assetID: number, name: string) => {
	const res = await ctx.request.put(`/api/assets/${assetID}`, { data: { name } });
	expect(res.ok(), `rename: ${await res.text()}`).toBeTruthy();
};

// A jump settles within reach of the foot with posts that arrived meanwhile still below the fold:
// the chip says so, and the marker stays. One more post must join them, not read them.
test('844x390: a post that arrives after a jump kept its chip joins the chip, and none of them is read', async ({
	browser,
}) => {
	const { ctx, bobCtx, gameID, page, record, feed } = await longHistory(browser, LAND, { planLate: true });
	await scrollFeedTo(feed, 'end');
	await page.waitForTimeout(2600); // the marker is at the foot
	await scrollFeedTo(feed, 2500);
	await send(bobCtx.request, gameID, 'kept', 2);
	await expect(feed.getByText('kept-1')).toBeAttached();
	const before = await read(ctx, gameID);

	await openPane(page, 'Public Record');
	await planLine(record).click();
	await page.waitForTimeout(1800); // past the end of the jump
	await expectLanded(feed, planPost(feed));
	await expect(page.getByRole('button', { name: /2 new below/ })).toBeVisible();
	const gap = await gapBelow(feed);
	expect(gap, 'settled within reach of the foot, with a post below the fold').toBeGreaterThan(0);
	expect(gap).toBeLessThanOrEqual(150);

	await send(bobCtx.request, gameID, 'kept-more', 1);
	await expect(page.getByRole('button', { name: /3 new below/ })).toBeVisible();
	await expect(planPost(feed)).toBeInViewport();
	await page.waitForTimeout(3000); // past the 2s report debounce
	expect((await read(ctx, gameID)).marker).toBe(before.marker);
	await ctx.close();
	await bobCtx.close();
});

test('three columns: a post that arrives during a jump from the foot, then another after it, are both unread', async ({
	browser,
}) => {
	const { ctx, bobCtx, gameID, page, record, feed } = await longHistory(browser, THREE, { planLate: true });
	await scrollFeedTo(feed, 'end');
	await page.waitForTimeout(2600);
	const before = await read(ctx, gameID);
	await planLine(record).click();
	await send(bobCtx.request, gameID, 'during', 1);
	await page.waitForTimeout(1800);
	await expectLanded(feed, planPost(feed));
	await expect(feed.getByText('during-0')).toBeAttached();
	await send(bobCtx.request, gameID, 'then', 1);
	await expect(feed.getByText('then-0')).toBeAttached();
	await page.waitForTimeout(3000);
	expect(await wholly(feed.getByText('then-0')), 'it is below the fold').toBe(false);
	expect((await read(ctx, gameID)).marker).toBe(before.marker);
	await expect(page.getByRole('button', { name: /2 new below/ })).toBeVisible();
	await ctx.close();
	await bobCtx.close();
});

// An edit that "Hide edits" hides has no post drawn: it must neither stop the feed
// following the tail (nothing to find on screen) nor count as a post the reader has not seen.
for (const [name, whileUp] of [
	['at the foot when a jump to a post in view settles', false],
	['while the reader was up, before a jump to a post near the foot', true],
] as const) {
	test(`three columns: an edit that is hidden, newest ${name}, does not stop the feed following`, async ({
		browser,
	}) => {
		const { ctx, bobCtx, gameID, page, record, feed } = await longHistory(browser, THREE, { planLate: true });
		const peerID = await addPeer(ctx, gameID);
		await page.waitForTimeout(300);
		await scrollFeedTo(feed, 'end');
		await page.waitForTimeout(2600);
		const before = await read(ctx, gameID);
		if (whileUp) {
			await scrollFeedTo(feed, 2500);
			await rename(ctx, peerID, 'Zed Two');
			await page.waitForTimeout(500);
			await planLine(record).click();
		} else {
			await planLine(record).click();
			await rename(ctx, peerID, 'Zed Two');
		}
		await page.waitForTimeout(1800);
		await expectLanded(feed, planPost(feed));
		const hidden = await read(ctx, gameID);
		expect(hidden.newest, 'the rename is a post of its own').toBeGreaterThan(before.newest);

		await send(bobCtx.request, gameID, 'next', 1);
		await expectLanded(feed, feed.getByText('next-0'));
		await expect(page.getByRole('button', { name: /new below/ })).toHaveCount(0);
		await expect
			.poll(async () => (await read(ctx, gameID)).marker, { timeout: 8000 })
			.toBe((await read(ctx, gameID)).newest);
		await ctx.close();
		await bobCtx.close();
	});
}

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
	await page.waitForTimeout(2600);
	const before = await read(ctx, gameID);
	expect(before.marker, 'the divider holds the marker').toBeLessThan(before.newest);

	await openPane(page, 'Public Record');
	await planLine(record).click();
	await page.waitForTimeout(1800);
	await expectLanded(feed, planPost(feed));
	expect(await wholly(feed.getByText('after-3')), 'the newest post is below the fold').toBe(false);
	await page.waitForTimeout(3000);
	expect((await read(ctx, gameID)).marker).toBeLessThan(before.newest);
	expect(await pillText(page)).toBe('none');
	await ctx.close();
	await bobCtx.close();
});

// After a jump that kept its chip, the reader nudges the feed. Away from the foot, nothing
// moves; towards it, the feed is carried to the foot, and the post is on screen when it is read.
test('844x390: a nudge away from the foot, after a jump kept its chip, leaves the reader; one towards it reads', async ({
	browser,
}) => {
	const { ctx, bobCtx, gameID, page, record, feed } = await longHistory(browser, LAND, { planLate: true });
	await scrollFeedTo(feed, 'end');
	await page.waitForTimeout(2600);
	await scrollFeedTo(feed, 2500);
	await send(bobCtx.request, gameID, 'nudge', 3);
	await expect(feed.getByText('nudge-2')).toBeAttached();
	const before = await read(ctx, gameID);
	await openPane(page, 'Public Record');
	await planLine(record).click();
	await page.waitForTimeout(1800);
	await expectLanded(feed, planPost(feed));
	await expect(page.getByRole('button', { name: /3 new below/ })).toBeVisible();

	const at = await top(feed);
	await scrollFeedTo(feed, at - 20);
	await page.waitForTimeout(1500);
	expect(await top(feed), 'a nudge away from the foot does not carry the feed there').toBe(at - 20);
	await expectLanded(feed, planPost(feed));
	await expect(page.getByRole('button', { name: /3 new below/ })).toBeVisible();

	await scrollFeedTo(feed, at);
	await expect(page.getByRole('button', { name: /new below/ })).toHaveCount(0);
	await expectLanded(feed, feed.getByText('nudge-2'));
	await expect.poll(async () => (await read(ctx, gameID)).marker, { timeout: 8000 }).toBeGreaterThan(before.marker);
	await ctx.close();
	await bobCtx.close();
});

// A newest post taller than the feed can never be wholly on screen: reaching its foot is
// seeing it.
test('844x390: a post taller than the feed, arriving at the foot, is read', async ({ browser }) => {
	const { ctx, bobCtx, gameID, page, feed } = await shortTable(browser, LAND, 3);
	await page.waitForTimeout(2600);
	const before = await read(ctx, gameID);
	await bobCtx.request.post(`/api/tables/${gameID}/posts`, { data: { body: LONG(12) } });
	await expect(feed.getByText('long line 11')).toBeAttached();
	await settled(feed);
	expect(await gapBelow(feed)).toBe(0);
	expect(await wholly(feed.getByText('long line 0')), 'its head is above the fold: it is taller than the feed').toBe(
		false,
	);
	await expect.poll(async () => (await read(ctx, gameID)).marker, { timeout: 8000 }).toBeGreaterThan(before.marker);
	await ctx.close();
	await bobCtx.close();
});

// The newest post is inside a folded scene: its header, on screen, is as much of it as is drawn.
test('phone: the post that ends a scene, folded into one line, is read at the foot', async ({ browser }) => {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seeded = await reset.post('/api/dev/seed', { data: { phase: 'main_event', players: ['alice', 'bob'] } });
	const gameID: number = (await seeded.json()).game_id;
	track(gameID);
	await reset.dispose();
	const aliceCtx = await playerContext(browser, 'alice', { viewport: PHONE });
	const page = await aliceCtx.newPage();
	await visitTable(page, gameID);
	const feed = page.locator('[data-pane="chat"] .feed');
	await openPane(page, 'Chat');
	await page.waitForTimeout(500);
	await playTurnScene(aliceCtx.request, gameID);
	await expect(feed.locator('.scene-summary')).toBeVisible();
	const { newest } = await read(aliceCtx, gameID);
	await expect(feed.locator(`[data-post-id="${newest}"]`), 'the newest post is not drawn').toHaveCount(0);
	await expect.poll(async () => (await read(aliceCtx, gameID)).marker, { timeout: 8000 }).toBe(newest);
	await aliceCtx.close();
});

// Posts that arrived while the reader was in a window they jumped into, read after Return to now.
test('phone: Return to now, after a jump into history with posts waiting, ends on the newest, read', async ({
	browser,
}) => {
	const { ctx, bobCtx, gameID, page, chat, record, feed } = await longHistory(browser, PHONE);
	await scrollFeedTo(feed, 'end');
	await page.waitForTimeout(2600);
	await scrollFeedTo(feed, 1800);
	await send(bobCtx.request, gameID, 'waiting', 3);
	await expect(feed.getByText('waiting-2')).toBeAttached();
	await openPane(page, 'Public Record');
	await planLine(record).click();
	await expect(chat.locator('.return-to-now')).toBeVisible();
	await page.waitForTimeout(1800);
	const inHistory = await read(ctx, gameID);
	await chat.locator('.return-to-now').click();
	await expectLanded(feed, feed.getByText('waiting-2'));
	await expect(page.getByRole('button', { name: /new below/ })).toHaveCount(0);
	await expect.poll(async () => (await read(ctx, gameID)).marker, { timeout: 8000 }).toBe(inHistory.newest);
	await ctx.close();
	await bobCtx.close();
});

// A short run of unread posts that fits on screen: the feed has nothing to scroll, so no
// scroll event says they were seen, yet they were.
test('three columns: unread posts that fit on the screen are read once the chat opens', async ({ browser }) => {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seeded = await reset.post('/api/dev/seed', { data: { phase: 'main_event', players: ['alice', 'bob'] } });
	const gameID: number = (await seeded.json()).game_id;
	track(gameID);
	await reset.dispose();
	const aliceCtx = await playerContext(browser, 'alice', { viewport: THREE });
	const bobCtx = await playerContext(browser, 'bob');
	await send(bobCtx.request, gameID, 'short', 3);
	const before = await read(aliceCtx, gameID);
	expect(before.marker).toBeLessThan(before.newest);
	const page = await aliceCtx.newPage();
	await visitTable(page, gameID);
	const feed = page.locator('[data-pane="chat"] .feed');
	await openPane(page, 'Chat');
	await expect(feed.getByText('short-2')).toBeVisible();
	expect(await feed.evaluate((el) => el.scrollHeight <= el.clientHeight), 'nothing to scroll').toBe(true);
	await expect.poll(async () => (await read(aliceCtx, gameID)).marker, { timeout: 8000 }).toBe(before.newest);
	await aliceCtx.close();
	await bobCtx.close();
});

// A post that arrived while the chat was another tab: what is on screen when the reader
// comes back is what they have seen. (A pane that is not shown is still laid out, so the feed
// followed the post there and counted it; this guards that it is still read.)
test('phone: a post that arrived while the chat was another tab is read when the reader comes back to it', async ({
	browser,
}) => {
	const { ctx, bobCtx, gameID, page, feed } = await shortTable(browser, PHONE, 2);
	await page.waitForTimeout(2600);
	await openPane(page, 'Play');
	await send(bobCtx.request, gameID, 'while-away', 1);
	await page.waitForTimeout(500);
	const before = await read(ctx, gameID);
	expect(before.marker).toBeLessThan(before.newest);
	await openPane(page, 'Chat');
	await expect(feed.getByText('while-away-0')).toBeVisible();
	await expect.poll(async () => (await read(ctx, gameID)).marker, { timeout: 8000 }).toBe(before.newest);
	await ctx.close();
	await bobCtx.close();
});

// A short chat, the reader scrolled up, a post arrives: the chip says so. Then the whole feed
// fits (the keyboard closes, the phone turns): nothing scrolls, so no scroll event says what is
// on screen now. The chip is still there, and tapping it must read the post: it was a tap that
// wrote a scrollTop that did not change.
test('844x390: the "new below" chip, tapped once the whole feed fits, reads the post it names', async ({ browser }) => {
	const { ctx, bobCtx, gameID, page, feed } = await shortTable(browser, LAND, 8);
	await page.waitForTimeout(2600);
	await scrollFeedTo(feed, 0);
	const room = await gapBelow(feed);
	expect(room, 'far enough from the foot that the reader is not following').toBeGreaterThan(150);
	await send(bobCtx.request, gameID, 'late', 1);
	await expect(feed.getByText('late-0')).toBeAttached();
	await expect(page.getByRole('button', { name: /1 new below/ })).toBeVisible();
	const before = await read(ctx, gameID);

	await page.setViewportSize({ width: LAND.width, height: 1600 });
	await expect.poll(() => feed.evaluate((el) => el.scrollHeight <= el.clientHeight), 'the whole feed fits').toBe(true);
	await expect(
		page.getByRole('button', { name: /1 new below/ }),
		'nothing scrolled: the chip is still there',
	).toBeVisible();
	await page.getByRole('button', { name: /1 new below/ }).click();
	await expect(page.getByRole('button', { name: /new below/ })).toHaveCount(0);
	await expect.poll(async () => (await read(ctx, gameID)).marker, { timeout: 8000 }).toBe(before.newest);
	await ctx.close();
	await bobCtx.close();
});
