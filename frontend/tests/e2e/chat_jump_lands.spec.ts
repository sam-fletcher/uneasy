import { test, expect, request as pwRequest, type APIRequestContext, type Browser, type Page } from './fixtures';
import { cleanupGameAfterEach, openPane } from './helpers';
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

/** A table with a turn scene and a prepared plan far enough behind Alice's read
 *  marker that neither is in the window a fresh load fetches, opened as alice. */
/** Lets a test keep the socket's messages back and hand them over at a moment it
 *  chooses: `__wsHold = true` queues them, `__wsRelease()` delivers the queue. Call
 *  before the page loads. */
async function holdableSockets(page: Page) {
	await page.addInitScript(() => {
		const w = window as unknown as { __wsHold: boolean; __wsQueue: (() => void)[]; __wsRelease: () => void };
		w.__wsHold = false;
		w.__wsQueue = [];
		w.__wsRelease = () => {
			w.__wsHold = false;
			for (const deliver of w.__wsQueue.splice(0)) deliver();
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

async function longHistory(
	browser: Browser,
	viewport: { width: number; height: number },
	{ planLate = false, holdableSocket = false }: { planLate?: boolean; holdableSocket?: boolean } = {},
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
	await page.goto(`/table/${gameID}`);
	const chat = page.locator('[data-pane="chat"]');
	const record = page.locator('[data-pane="record"]');
	const feed = chat.locator('.feed');
	await openPane(page, 'Chat');
	await expect(feed.getByText('newmsg-0')).toBeVisible();
	return { ctx: aliceCtx, bobCtx, gameID, page, chat, record, feed };
}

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

for (const [layout, viewport] of LAYOUTS) {
	test(`${layout}: a plan outside the window lands in view, from a chat following the tail`, async ({ browser }) => {
		const { ctx, page, chat, record, feed } = await longHistory(browser, viewport);
		await openPane(page, 'Public Record');
		await planLine(record).click();
		await expect(chat.locator('.return-to-now')).toBeVisible();
		await expect(planPost(feed)).toBeVisible();
		await expect(planPost(feed)).toBeInViewport();

		// And the way back is the newest post.
		await chat.locator('.return-to-now').click();
		await expect(chat.locator('.return-to-now')).toHaveCount(0);
		await expect(feed.getByText('newmsg-119')).toBeInViewport();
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
		await expect(planPost(feed)).toBeInViewport();
		await ctx.close();
	});

	test(`${layout}: a scene outside the window lands in view`, async ({ browser }) => {
		const { ctx, page, chat, record, feed } = await longHistory(browser, viewport);
		await openPane(page, 'Public Record');
		await sceneLine(record).click();
		await expect(chat.locator('.return-to-now')).toBeVisible();
		await expect(scenePost(feed)).toBeInViewport();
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
		await expect(feed.getByText('after-plan-39')).toBeInViewport();
		await expect(planPost(feed)).not.toBeInViewport();
		await openPane(page, 'Public Record');
		await planLine(record).click();
		await expect(planPost(feed)).toBeInViewport();
		await expect(chat.locator('.return-to-now')).toHaveCount(0);

		await scrollFeedTo(feed, 'end');
		await expect(planPost(feed)).not.toBeInViewport();
		await openPane(page, 'Public Record');
		await planLine(record).click();
		await expect(planPost(feed)).toBeInViewport();
		await ctx.close();
		await bobCtx.close();
	});
}

test('phone: two jumps in a row land on the second, whichever answers last', async ({ browser }) => {
	const { ctx, page, chat, record, feed } = await longHistory(browser, PHONE);
	await openPane(page, 'Public Record');
	await planLine(record).click();
	await expect(planPost(feed)).toBeInViewport();
	await openPane(page, 'Public Record');
	await sceneLine(record).click();
	await expect(scenePost(feed)).toBeInViewport();
	await expect(chat.locator('.return-to-now')).toBeVisible();
	await ctx.close();
});

test('three columns: two taps without waiting land on the second', async ({ browser }) => {
	const { ctx, chat, record, feed } = await longHistory(browser, THREE);
	await planLine(record).click();
	await sceneLine(record).click();
	await expect(chat.locator('.return-to-now')).toBeVisible();
	await expect(scenePost(feed)).toBeInViewport();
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
	await expect(feed.getByText('after-plan-39')).toBeInViewport();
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
	await expect(planPost(feed)).toBeInViewport();
	await ctx.close();
	await bobCtx.close();
});

test('phone: a post arriving while the reader follows the tail is still followed', async ({ browser }) => {
	const { ctx, bobCtx, gameID, feed } = await longHistory(browser, PHONE);
	await scrollFeedTo(feed, 'end');
	await send(bobCtx.request, gameID, 'arrived', 1);
	await expect(feed.getByText('arrived-0')).toBeInViewport();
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
	await expect(planPost(feed)).toBeInViewport();
	await page.waitForTimeout(3000); // past the 2s report debounce
	expect(await marker()).toBe(before);
	await ctx.close();
});
