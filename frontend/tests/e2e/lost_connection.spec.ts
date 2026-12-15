import { test, expect, request as pwRequest, type APIRequestContext, type Browser, type Page } from './fixtures';
import { afterTwoFrames, cleanupGameAfterEach, openPane } from './helpers';
import { playerContext, seedGame } from './helpers/endgame';
import { playTurnScene } from './helpers/turn_scene';
import { E2E } from './baseUrl';

// A dropped connection or a redeploy makes a request throw. Each screen or tap
// below says so and can be tried again, and nothing is left uncaught (the
// fixtures fail a test that throws something nothing caught). All at a phone's
// width, where a jump to the chat also switches tabs.
//
// The request is made to fail inside the page, where `fetch` rejects exactly as
// it does with no network, rather than by cutting it at the browser: Chrome
// logs a console.error for a cut request, which the fixtures would need a line
// each on their allow-list to let through.

const PHONE = { width: 375, height: 812 };

const track = cleanupGameAfterEach();

type Switches = {
	__drop: string | null;
	__dropped: number;
	__hold: string | null;
	__held: ((answer?: unknown) => void)[];
	__sockets: WebSocket[];
};

/** Wraps the page's `fetch` so that `drop()` can make matching requests fail and
 *  `hold()` can keep them out, and keeps its sockets so one can be closed. Call
 *  before the page loads; `first` fails requests from the first one on. */
async function flakyConnection(page: Page, first: RegExp | null = null) {
	await page.addInitScript((initial) => {
		const w = window as unknown as Switches;
		w.__drop = initial;
		w.__dropped = 0;
		w.__hold = null;
		w.__held = [];
		w.__sockets = [];
		window.WebSocket = new Proxy(window.WebSocket, {
			construct(target, args: [string | URL, (string | string[])?]) {
				const socket = new target(...args);
				w.__sockets.push(socket);
				return socket;
			},
		});
		const real = window.fetch.bind(window);
		window.fetch = (input, init) => {
			const url = input instanceof Request ? input.url : String(input);
			if (w.__drop && new RegExp(w.__drop).test(url)) {
				w.__dropped++;
				return Promise.reject(new TypeError('Failed to fetch'));
			}
			if (w.__hold && new RegExp(w.__hold).test(url)) {
				return new Promise((done) => {
					w.__held.push((answer) => done(answer ? new Response(JSON.stringify(answer)) : real(input, init)));
				});
			}
			return real(input, init);
		};
	}, first?.source ?? null);
}

const drop = (page: Page, pattern: RegExp) =>
	page.evaluate((p) => ((window as unknown as Switches).__drop = p), pattern.source);
const restore = (page: Page) => page.evaluate(() => ((window as unknown as Switches).__drop = null));
const dropped = (page: Page) => page.evaluate(() => (window as unknown as Switches).__dropped);
const hold = (page: Page, pattern: RegExp) =>
	page.evaluate((p) => ((window as unknown as Switches).__hold = p), pattern.source);
const held = (page: Page) => page.evaluate(() => (window as unknown as Switches).__held.length);
/** Lets every held request through, to the server or to `answer`. */
const release = (page: Page, answer?: object) =>
	page.evaluate((a) => {
		const w = window as unknown as Switches;
		w.__hold = null;
		for (const done of w.__held.splice(0)) done(a);
	}, answer);

/** Lets the oldest held request through to the server, and keeps holding. */
const releaseFirst = (page: Page) =>
	page.evaluate(() => (window as unknown as Switches).__held.splice(0, 1).forEach((done) => done()));

const ME = /\/api\/accounts\/me$/;
const OFFLINE = 'Could not reach the server — check your connection and try again.';

// ── The two screens that could stay loading for good ──────────────────────────

test('the sign-in page says the account check failed, and Try again brings the form', async ({ browser }) => {
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	const page = await ctx.newPage();
	await flakyConnection(page, ME);
	await page.goto('/');

	await expect(page.getByRole('alert')).toHaveText(OFFLINE);
	// Not the form: a signed-in player would think they had been signed out.
	await expect(page.getByLabel('Player name')).toHaveCount(0);
	// The pitch doesn't depend on the account, so it shows.
	await expect(page.getByText('No book. No GM. No scheduling.')).toBeVisible();

	// Its "Sign up free" has no form to go to yet, so it tries again too. The
	// retry fails, and the message stays.
	const before = await dropped(page);
	await page.getByRole('button', { name: 'Sign up free' }).click();
	await expect.poll(() => dropped(page)).toBeGreaterThan(before);
	await expect(page.getByRole('alert')).toHaveText(OFFLINE);
	await expect(page.getByRole('button', { name: 'Try again' })).toBeEnabled();

	// Once it gets through, the tap ends where it would have: on the Sign up form.
	await restore(page);
	await page.getByRole('button', { name: 'Sign up free' }).click();
	const signUp = page.getByRole('tab', { name: 'Sign up' });
	await expect(signUp).toHaveAttribute('aria-selected', 'true');
	await expect(signUp).toBeFocused();
	await expect(signUp).toBeInViewport();
	await expect(page.getByRole('alert')).toHaveCount(0);

	await ctx.close();
});

test('a plain Try again brings the sign-in form without moving focus to it', async ({ browser }) => {
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	const page = await ctx.newPage();
	await flakyConnection(page, ME);
	await page.goto('/');
	await expect(page.getByRole('alert')).toHaveText(OFFLINE);

	await restore(page);
	await page.getByRole('button', { name: 'Try again' }).click();
	await expect(page.getByLabel('Player name')).toBeVisible();
	await expect(page.getByRole('tab', { name: 'Log in' })).toHaveAttribute('aria-selected', 'true');
	await expect(page.getByRole('tab', { name: 'Sign up' })).not.toBeFocused();

	await ctx.close();
});

test('a signed-in player whose account check failed is sent on by Try again, to where they were going', async ({
	browser,
}) => {
	const aliceCtx = await playerContext(browser, 'alice');
	const { game } = await (await aliceCtx.request.post('/api/tables')).json();
	track(game.id);

	const page = await aliceCtx.newPage();
	await flakyConnection(page, ME);
	await page.goto(`/?mode=signup&next=/join/${game.join_code}`);

	await expect(page.getByRole('alert')).toHaveText(OFFLINE);
	await expect(page.getByLabel('Player name')).toHaveCount(0);

	await restore(page);
	await page.getByRole('button', { name: 'Try again' }).click();
	// Through the join page, to the table the link was for.
	await page.waitForURL(`**/table/${game.id}`);

	await aliceCtx.close();
});

test('the feedback form says the account check failed, and Try again brings it', async ({ browser }) => {
	const ctx = await playerContext(browser, 'alice');
	const page = await ctx.newPage();
	await flakyConnection(page);
	await page.goto('/profile');
	const open = page.getByRole('button', { name: 'Send feedback' });
	await expect(open).toBeVisible();

	await drop(page, ME);
	await open.click();
	const sheet = page.getByRole('dialog');
	await expect(sheet.getByRole('alert')).toHaveText(OFFLINE);
	await expect(sheet.getByText('Loading…')).toHaveCount(0);

	await sheet.getByRole('button', { name: 'Try again' }).click();
	await expect(sheet.getByRole('alert')).toHaveText(OFFLINE);

	await restore(page);
	await sheet.getByRole('button', { name: 'Try again' }).click();
	await expect(sheet.getByLabel("What's on your mind?")).toBeVisible();
	await expect(sheet.getByRole('alert')).toHaveCount(0);

	await ctx.close();
});

test('a table whose account check failed asks again, and fills in without a reload', async ({ browser }) => {
	const aliceCtx = await playerContext(browser, 'alice');
	const { game } = await (await aliceCtx.request.post('/api/tables')).json();
	track(game.id);

	const page = await aliceCtx.newPage();
	// The repaired table must work, not only draw: what the page does once it knows
	// who you are is checked below. A headless browser has no permission prompt and
	// the server here may have no push key, so both are stood in.
	await page.addInitScript(() => {
		const w = window as unknown as { __asked: number };
		w.__asked = 0;
		Object.defineProperty(Notification, 'permission', { get: () => 'default' });
		Notification.requestPermission = () => {
			w.__asked++;
			return Promise.resolve('denied');
		};
	});
	await page.route('**/api/accounts/me', async (route) => {
		const res = await route.fetch();
		await route.fulfill({ response: res, json: { ...(await res.json()), vapid_public_key: 'a-push-key' } });
	});
	let reports = 0;
	page.on('request', (r) => {
		if (r.url().endsWith(`/api/tables/${game.id}/activity`)) reports++;
	});
	// The first table read fails too, so there is no game to draw: the page must not
	// name a phase it doesn't know, under the error.
	await flakyConnection(page, new RegExp(`${ME.source}|/api/tables/\\d+/state$`));
	// eslint-disable-next-line no-restricted-syntax -- the table's first read is made to fail, so it never draws
	await page.goto(`/table/${game.id}`);
	await expect(page.getByText(OFFLINE)).toBeVisible();
	await expect(page.getByText('Unknown phase.')).toHaveCount(0);

	// Nothing is tapped or reloaded: the connection's own next try asks who this is.
	await restore(page);
	await expect(page.getByRole('button', { name: 'Start Prologue' })).toBeVisible({ timeout: 20_000 });
	await expect(page.getByText(OFFLINE)).toHaveCount(0);

	// Opening the table is reported as use, and the notifications button has its key.
	await expect.poll(() => reports).toBeGreaterThan(0);
	await page.getByRole('button', { name: /Turn on notifications/ }).click();
	await page.getByRole('button', { name: 'Enable notifications' }).click();
	await expect.poll(() => page.evaluate(() => (window as unknown as { __asked: number }).__asked)).toBe(1);

	await aliceCtx.close();
});

// The Shake-Up turns on its open roll. The table's load used to swallow a failed read of it
// and go on, so a first load with that one read failing drew a Shake-Up with no roll, said
// nothing and never asked again (the roll events only patch a roll that is on screen). Now
// the failed read fails the load, which the connection tries again by itself.
test('a Shake-Up table whose roll read failed asks again, and brings the roll without a reload', async ({
	browser,
}) => {
	const seeded = await seedGame({ phase: 'shake_up', players: ['alice', 'bob', 'carol'] });
	track(seeded.game_id);
	const aliceCtx = await playerContext(browser, 'alice');
	const page = await aliceCtx.newPage();
	const roll = page.getByRole('region', { name: 'Dice roll' });

	await flakyConnection(page, /\/rolls\/active/);
	// eslint-disable-next-line no-restricted-syntax -- a read is made to fail on purpose, so the table is not meant to finish drawing
	await page.goto(`/table/${seeded.game_id}`);
	await expect.poll(() => dropped(page)).toBeGreaterThan(0);
	await expect(page.getByText(OFFLINE)).toBeVisible();
	await expect(roll).toHaveCount(0);

	// Nothing is tapped or reloaded: the connection's own next try reads it again.
	await restore(page);
	await expect(roll).toBeVisible({ timeout: 20_000 });
	await expect(page.getByText(OFFLINE)).toHaveCount(0);

	await aliceCtx.close();
});

// ── The chat ──────────────────────────────────────────────────────────────────

async function send(api: APIRequestContext, tableId: number, prefix: string, count: number) {
	for (let i = 0; i < count; i++) {
		const res = await api.post(`/api/tables/${tableId}/posts`, { data: { body: `${prefix}-${i}` } });
		expect(res.ok(), `post ${prefix}-${i} failed`).toBeTruthy();
	}
}

/** A table with a turn scene and a prepared plan far enough behind Alice's read
 *  marker that neither is in the window a fresh load fetches. */
async function longHistory(browser: Browser, fillers = 40) {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seeded = await reset.post('/api/dev/seed', { data: { phase: 'main_event', players: ['alice', 'bob'] } });
	const gameID: number = (await seeded.json()).game_id;
	track(gameID);
	await reset.dispose();

	const aliceCtx = await playerContext(browser, 'alice');
	const bobCtx = await playerContext(browser, 'bob');
	await playTurnScene(aliceCtx.request, gameID);
	const prep = await aliceCtx.request.post(`/api/tables/${gameID}/prepare-plan`, {
		data: { plan_type: 'host_festivity', preparation_notes: 'a grand ball' },
	});
	expect(prep.ok(), `prepare-plan failed: ${await prep.text()}`).toBeTruthy();

	await send(bobCtx.request, gameID, 'filler', fillers);
	const { posts } = await (await aliceCtx.request.get(`/api/tables/${gameID}/posts`)).json();
	await aliceCtx.request.put(`/api/tables/${gameID}/read-marker`, {
		data: { last_read_post_id: posts[posts.length - 1].id },
	});
	await send(bobCtx.request, gameID, 'newmsg', 120);
	await bobCtx.close();

	const page = await aliceCtx.newPage();
	await flakyConnection(page);
	// eslint-disable-next-line no-restricted-syntax -- a read is made to fail on purpose, so the table is not meant to finish drawing
	await page.goto(`/table/${gameID}`);
	// By element, not by role: a phone hides the pane that isn't showing, which
	// takes it out of the role tree and would make every "not there" pass.
	const chat = page.locator('[data-pane="chat"]');
	const record = page.locator('[data-pane="record"]');
	const feed = chat.locator('.feed');
	await openPane(page, 'Chat');
	await expect(feed.getByText('newmsg-0')).toBeVisible();
	return { ctx: aliceCtx, page, chat, record, feed };
}

for (const [what, line, landed] of [
	['a plan', /^Host Festivity by alice/, 'alice prepared Host Festivity'],
	['a scene', /^Scene by alice/, 'The Orangery'],
] as const) {
	test(`a failed jump to ${what} says so in the Public Record, and leaves the chat as it was`, async ({ browser }) => {
		const { ctx, page, chat, record, feed } = await longHistory(browser);
		await openPane(page, 'Public Record');
		const entry = record.getByRole('button', { name: line });

		// Both requests a jump makes: finding the post, then fetching around it.
		for (const request of [/\/posts\/anchor/, /\/posts\?around=/]) {
			await drop(page, request);
			const before = await dropped(page);
			await entry.click();
			await expect.poll(() => dropped(page)).toBeGreaterThan(before);
			// Still on the Public Record, where the tap was.
			await expect(record.getByRole('alert')).toHaveText(OFFLINE);
			await expect(entry).toBeVisible();
			await expect(chat.locator('.return-to-now')).toHaveCount(0);
			await expect(feed.getByText('newmsg-119')).toHaveCount(1);
		}

		await restore(page);
		await entry.click();
		await expect(chat.locator('.return-to-now')).toBeVisible();
		await expect(feed.getByText(landed, { exact: false }).first()).toBeVisible();
		await expect(record.getByRole('alert')).toHaveCount(0);

		await ctx.close();
	});
}

test('a failed Return to now says so under the chat, and can be tapped again', async ({ browser }) => {
	const { ctx, page, chat, record, feed } = await longHistory(browser);
	await openPane(page, 'Public Record');
	await record.getByRole('button', { name: /^Host Festivity by alice/ }).click();
	const back = chat.getByRole('button', { name: 'Return to now' });
	await expect(back).toBeVisible();

	await drop(page, /\/api\/tables\/\d+\/posts$/);
	await back.click();
	await expect(chat.getByRole('alert')).toHaveText(OFFLINE);
	// Still the window it had.
	await expect(back).toBeVisible();
	await expect(feed.getByText('alice prepared Host Festivity')).toBeVisible();

	await restore(page);
	await back.click();
	await expect(back).toHaveCount(0);
	await expect(chat.getByRole('alert')).toHaveCount(0);
	await expect(feed.getByText('newmsg-119')).toBeVisible();

	await ctx.close();
});

/** A table in history mode, on the plan's post, with one Return to now failed. */
async function failedReturn(browser: Browser) {
	const table = await longHistory(browser);
	const { page, record, chat } = table;
	await openPane(page, 'Public Record');
	await record.getByRole('button', { name: /^Host Festivity by alice/ }).click();
	const back = chat.locator('.return-to-now');
	await expect(back).toBeVisible();
	await drop(page, /\/api\/tables\/\d+\/posts$/);
	await back.click();
	await expect(chat.getByRole('alert')).toHaveText(OFFLINE);
	await restore(page);
	return { ...table, back };
}

test("a failed Return to now's message goes when a jump lands somewhere", async ({ browser }) => {
	const { ctx, page, chat, record, back } = await failedReturn(browser);
	await openPane(page, 'Public Record');
	await record.getByRole('button', { name: /^Scene by alice/ }).click();
	await expect(back).toBeVisible();
	await expect(chat.getByRole('alert')).toHaveCount(0);
	await ctx.close();
});

// A catch-up asked for while the chat was live can answer after a jump. One with
// more to send than it may loads the window afresh, which used to replace the
// slice the player had jumped to with the live window. It must leave it alone, and
// what it was after must still turn up when the player returns to now.
test('a catch-up that answers after a jump leaves the window jumped to, and Return to now brings the rest', async ({
	browser,
}) => {
	const { ctx, page, chat, record, feed } = await longHistory(browser);
	await hold(page, /\/posts\?after=/);
	await page.evaluate(() => {
		for (const s of (window as unknown as Switches).__sockets) s.close();
	});
	await expect.poll(() => held(page)).toBeGreaterThan(0);
	const gameID = Number(page.url().split('/').pop());
	await send(ctx.request, gameID, 'while-away', 1);

	await openPane(page, 'Public Record');
	await record.getByRole('button', { name: /^Host Festivity by alice/ }).click();
	const back = chat.locator('.return-to-now');
	await expect(back).toBeVisible();

	// The table's own load goes on to read the plans once the chat's catch-up has
	// settled, whether it landed or was dropped: that is the sign to wait for.
	const settled = page.waitForResponse(/\/api\/tables\/\d+\/plans$/);
	await release(page, { posts: [], has_more_before: false, has_more_after: true, last_read_post_id: 0 });
	await settled;
	await afterTwoFrames(page);
	await expect(back).toBeVisible();
	await expect(feed.getByText('alice prepared Host Festivity')).toBeVisible();

	await back.click();
	await expect(back).toHaveCount(0);
	await expect(feed.getByText('while-away-0')).toBeVisible();
	await ctx.close();
});

// "Return to now" is out, slowly, and the player taps a line in the Public Record
// instead. That is where they meant to go: the chip stops saying it is loading,
// the late window changes nothing, and the chip works again.
test('a Return to now that answers after a jump lands nowhere, and its chip is not stuck', async ({ browser }) => {
	const { ctx, page, chat, record, feed } = await longHistory(browser);
	await openPane(page, 'Public Record');
	await record.getByRole('button', { name: /^Host Festivity by alice/ }).click();
	const back = chat.locator('.return-to-now');
	await expect(back).toHaveText('Return to now');

	await hold(page, /\/api\/tables\/\d+\/posts$/);
	await back.click();
	await expect(back).toHaveText('Loading…');
	await expect.poll(() => held(page)).toBe(1);

	await openPane(page, 'Public Record');
	await record.getByRole('button', { name: /^Scene by alice/ }).click();
	await expect(feed.getByText('The Orangery', { exact: false }).first()).toBeVisible();
	await expect(back).toHaveText('Return to now');

	const late = page.waitForResponse(/\/api\/tables\/\d+\/posts$/);
	await release(page);
	await late;
	await afterTwoFrames(page);
	await expect(back).toBeVisible();
	await expect(feed.getByText('newmsg-119')).toHaveCount(0);
	await expect(feed.getByText('The Orangery', { exact: false }).first()).toBeInViewport();

	// Tapped again, it asks again, and lands.
	await back.click();
	await expect(back).toHaveCount(0);
	await expect(feed.getByText('newmsg-119')).toBeVisible();
	await ctx.close();
});

// Older posts were being asked for when the player jumped from the Public Record:
// that page is for the window they left, so it must not be put above the one they
// landed on, nor move it.
test('older posts that answer after a jump are not added to the window jumped to', async ({ browser }) => {
	// Far enough between the plan and the live window that the late page holds posts
	// the jumped-to window does not.
	const { ctx, page, chat, record, feed } = await longHistory(browser, 150);
	await hold(page, /\/posts\?before=/);
	await feed.evaluate((el) => {
		el.scrollTop = 0;
		el.dispatchEvent(new Event('scroll'));
	});
	await expect.poll(() => held(page)).toBe(1);

	await openPane(page, 'Public Record');
	await record.getByRole('button', { name: /^Host Festivity by alice/ }).click();
	await expect(chat.locator('.return-to-now')).toBeVisible();
	const landed = feed.getByText('alice prepared Host Festivity');
	await expect(landed).toBeVisible();
	await expect(landed).toBeInViewport();
	const firstPost = () => feed.locator('[data-post-id]').first().getAttribute('data-post-id');
	const first = await firstPost();

	const late = page.waitForResponse(/\/posts\?before=/);
	await releaseFirst(page);
	await late;
	await afterTwoFrames(page);
	expect(await firstPost()).toBe(first);
	await expect(landed).toBeInViewport();
	await ctx.close();
});

// The reader keeps reading while older posts are on their way. Those posts go in
// above, and the reader's place is the one they have when they arrive, not the
// one they had when they were asked for: a jump to a post already loaded is the
// same move as this scroll.
test('older posts that answer after the reader has scrolled on hold the place they are at now', async ({ browser }) => {
	const { ctx, page, feed } = await longHistory(browser);
	await hold(page, /\/posts\?before=/);
	await feed.evaluate((el) => {
		el.scrollTop = 0;
		el.dispatchEvent(new Event('scroll'));
	});
	await expect.poll(() => held(page)).toBe(1);

	// Then they read on, down the feed.
	await feed.evaluate((el) => (el.scrollTop = 600));
	await afterTwoFrames(page);
	const mark = await feed.evaluate((el) => {
		const box = el.getBoundingClientRect();
		const post = [...el.querySelectorAll('[data-post-id]')].find((p) => p.getBoundingClientRect().top - box.top > 100)!;
		return { id: post.getAttribute('data-post-id'), y: Math.round(post.getBoundingClientRect().top - box.top) };
	});

	const late = page.waitForResponse(/\/posts\?before=/);
	await releaseFirst(page);
	await late;
	await expect(feed.getByText('filler-0')).toHaveCount(1);
	await expect
		.poll(() =>
			feed.evaluate(
				(el, id) =>
					Math.round(
						el.querySelector(`[data-post-id="${id}"]`)!.getBoundingClientRect().top - el.getBoundingClientRect().top,
					),
				mark.id,
			),
		)
		.toBeCloseTo(mark.y, -1);
	await ctx.close();
});

// The reader's place is held by how far the posts under it moved, not by how much
// the whole feed grew: a live post arriving at the foot, or a group opening below
// them, while the page was out, would otherwise shift them by that much too.
test('older posts that answer after live posts arrived below hold the place by what went in above', async ({
	browser,
}) => {
	const { ctx, page, feed } = await longHistory(browser);
	const gameID = Number(page.url().split('/').pop());
	await hold(page, /\/posts\?before=/);
	await feed.evaluate((el) => {
		el.scrollTop = 0;
		el.dispatchEvent(new Event('scroll'));
	});
	await expect.poll(() => held(page)).toBe(1);
	const mark = await feed.evaluate((el) => {
		const box = el.getBoundingClientRect();
		const post = [...el.querySelectorAll('[data-post-id]')].find((p) => p.getBoundingClientRect().top - box.top > 100)!;
		return { id: post.getAttribute('data-post-id'), y: Math.round(post.getBoundingClientRect().top - box.top) };
	});

	// Posts arrive at the foot, far from where the reader is, while the page is out.
	const bobCtx = await playerContext(browser, 'bob');
	await send(bobCtx.request, gameID, 'while-out', 10);
	await expect(feed.getByText('while-out-9')).toBeAttached();
	await bobCtx.close();

	const late = page.waitForResponse(/\/posts\?before=/);
	await releaseFirst(page);
	await late;
	await expect(feed.getByText('filler-0')).toHaveCount(1);
	await expect
		.poll(() =>
			feed.evaluate(
				(el, id) =>
					Math.round(
						el.querySelector(`[data-post-id="${id}"]`)!.getBoundingClientRect().top - el.getBoundingClientRect().top,
					),
				mark.id,
			),
		)
		.toBeCloseTo(mark.y, -1);
	await ctx.close();
});

test('Return to now says it is loading while it is out, and a second tap asks nothing more', async ({ browser }) => {
	const { ctx, page, chat, record } = await longHistory(browser);
	await openPane(page, 'Public Record');
	await record.getByRole('button', { name: /^Host Festivity by alice/ }).click();
	const back = chat.locator('.return-to-now');
	await expect(back).toHaveText('Return to now');

	await hold(page, /\/api\/tables\/\d+\/posts$/);
	await back.click();
	await expect(back).toHaveText('Loading…');
	await back.click();
	expect(await held(page)).toBe(1);

	await release(page);
	await expect(back).toHaveCount(0);
	await ctx.close();
});

test('older posts that fail to load are asked for again, and by a button for a reader at the very top', async ({
	browser,
}) => {
	const { ctx, page, chat, feed } = await longHistory(browser);
	const older = feed.getByText('filler-0');
	const button = chat.getByRole('button', { name: 'Load older messages' });
	const scrollTo = (top: number) =>
		feed.evaluate((el, y) => {
			el.scrollTop = y;
			el.dispatchEvent(new Event('scroll'));
		}, top);
	await expect(older).toHaveCount(0);

	await drop(page, /\/posts\?before=/);
	await scrollTo(0);
	await expect(button).toBeVisible();
	await expect(chat.getByRole('alert')).toHaveCount(0);

	// The next scroll near the top asks again.
	const before = await dropped(page);
	await scrollTo(40);
	await expect.poll(() => dropped(page)).toBeGreaterThan(before);

	// At the very top no scroll can happen, so there is something to tap.
	await scrollTo(0);
	// The browser's own scroll event follows a frame later; let it fail too, so
	// that only the tap can be what loads them.
	await afterTwoFrames(page);
	await expect(button).toBeVisible();
	await restore(page);
	await afterTwoFrames(page);
	await expect(older).toHaveCount(0);
	await button.click();
	await expect(older).toHaveCount(1);
	await expect(button).toHaveCount(0);

	await ctx.close();
});
