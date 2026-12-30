import { test, expect, type BrowserContext, type Page } from './fixtures';
import { createServer } from 'node:net';
import { afterTwoFrames, cleanupGameAfterEach, openPane, tableTitle, visitTable } from './helpers';
import { E2E } from './baseUrl';

// The table says so when its live connection drops, and takes the notice away
// when the board is current again (docs: ws.ts "Telling the player the table
// has gone quiet"; the strip is table/ConnectionNotice.svelte, drawn at the very
// top of the screen by routes/+layout.svelte from lib/sync/connectionStatus).
//
// HOW THE SOCKET IS CUT. Playwright's `context.setOffline(true)` does not do it:
// against this app, Chromium fired no `close` on the open WebSocket for 8s after
// going offline (ws.ts's retry loop runs only from `close`), so a spec built on
// it would not be exercising the reconnect code at all. Instead an init script
// wraps the page's `WebSocket`:
//
//   - it keeps every socket the page opens, so the spec can really close them
//     (a genuine close event reaches ws.ts, as a server dropping us would); and
//   - while "blocked", it points any NEW socket at a port nothing listens on,
//     so the reconnect attempts fail the way they do against an unreachable
//     server (refused, never opened), through the browser's own WebSocket
//     machinery. The dead URL is `wss://`: the page's CSP allows only
//     same-origin and `wss:` for connections, and a `ws://` one is blocked
//     before it is tried, which Chromium reports as `error` with no `close`
//     and so is not a failure ws.ts's retry loop ever sees.
//
// ws.ts itself, the page, and the real server are all untouched; only where the
// socket points changes.
//
// THE CLOCK. The notice has a 6s threshold and the retries back off from 1s, so
// the page's own timers are what these specs wait on. They run on Playwright's
// fake clock (`page.clock`, installed before the page loads): `runFor` fires the
// page's timers at once instead of sleeping through them. Only the PAGE's time is
// faked. The server and the sockets are real, and a refused socket still fails in
// real milliseconds, so after a `runFor` each step waits on something it can see
// (a socket closed, a title changed), never on a sleep. The clock is not paused:
// time also flows by itself, so loading and reconnecting behave as in life.

const track = cleanupGameAfterEach();
const opened: BrowserContext[] = [];
test.afterEach(async () => {
	for (const c of opened.splice(0)) await c.close().catch(() => {});
});

// What the init script puts on `window`, and the spec drives.
interface SocketControl {
	sockets: WebSocket[];
	blocked: boolean;
}
declare global {
	interface Window {
		__sockets: SocketControl;
	}
}

/** A port nothing listens on: bind to 0, read it, let go. */
async function deadPort(): Promise<number> {
	const server = createServer();
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const port = (server.address() as { port: number }).port;
	await new Promise<void>((resolve) => server.close(() => resolve()));
	return port;
}

/** Call before the page's first navigation. */
async function watchSockets(page: Page) {
	const port = await deadPort();
	await page.addInitScript((dead: number) => {
		const Real = window.WebSocket;
		const control: SocketControl = { sockets: [], blocked: false };
		window.__sockets = control;
		window.WebSocket = new Proxy(Real, {
			construct(target, args: [string | URL, (string | string[])?]) {
				const [url, protocols] = args;
				const to = control.blocked ? `wss://127.0.0.1:${dead}/` : url;
				const socket = new target(to, protocols);
				control.sockets.push(socket);
				return socket;
			},
		});
	}, port);
}

const openSockets = (page: Page) =>
	page.evaluate(() => window.__sockets.sockets.filter((s) => s.readyState === WebSocket.OPEN).length);

/** Cut the connection: close every socket and refuse the reconnects. */
const cut = (page: Page) =>
	page.evaluate(() => {
		window.__sockets.blocked = true;
		for (const s of window.__sockets.sockets) s.close();
	});

/** Let reconnects through again. The next retry (or "Try now") succeeds. */
const restore = (page: Page) =>
	page.evaluate(() => {
		window.__sockets.blocked = false;
	});

// ws.ts's DISCONNECT_NOTICE_DELAY_MS, and the first retry's delay: the page's own numbers.
const NOTICE_AFTER_MS = 6_000;
const FIRST_RETRY_MS = 1_000;

/** Sockets whose `close` has run. The close event is what arms ws.ts's retry and
 *  its 6s notice, so a clock run only means something once this has moved. */
const closedSockets = (page: Page) =>
	page.evaluate(() => window.__sockets.sockets.filter((s) => s.readyState === WebSocket.CLOSED).length);

/** Sockets the page has made to the real server (the blocked ones point at a dead port). */
const realSockets = (page: Page) =>
	page.evaluate(() => window.__sockets.sockets.filter((s) => s.url.includes('/api/tables/')).length);

/** Cut the connection and wait until ws.ts has seen the close. */
async function cutAndWait(page: Page) {
	const before = await closedSockets(page);
	await cut(page);
	await expect.poll(() => closedSockets(page)).toBeGreaterThan(before);
}

/** Cut, then let the 6s threshold go by at once. The notice is up when this returns. */
async function dropUntilNotice(page: Page) {
	await cutAndWait(page);
	await page.clock.runFor(NOTICE_AFTER_MS + 100);
	await expect(notice(page)).toBeVisible();
}

/** The notice. Filtered by its words: other status regions exist. */
const notice = (page: Page) => page.getByRole('status').filter({ hasText: 'Connection lost' });

/** A seeded main-event table, with bob (the viewer, cut off) and alice (who
 *  changes the board while he is away). Returns bob's page, already on it. */
async function setUp(browser: import('@playwright/test').Browser, width = 1280) {
	const alice = await browser.newContext({ baseURL: E2E });
	const bob = await browser.newContext({ baseURL: E2E, viewport: { width, height: 900 } });
	opened.push(alice, bob);
	await alice.request.post('/api/dev/login?username=alice');
	await bob.request.post('/api/dev/login?username=bob');
	const seed = await (
		await alice.request.post('/api/dev/seed', {
			data: { phase: 'main_event', players: ['alice', 'bob'] },
		})
	).json();
	track(seed.game_id);

	const page = await bob.newPage();
	await page.clock.install(); // before the page loads, so every timer it arms is on it
	await watchSockets(page);
	await visitTable(page, seed.game_id);
	await expect(tableTitle(page)).toHaveText('Row 1 · Scene');
	await expect.poll(() => openSockets(page)).toBe(1);
	return { page, alice, gameID: seed.game_id as number };
}

test('a drop that lasts shows the notice; coming back clears it with the board current', async ({ browser }) => {
	const { page, alice, gameID } = await setUp(browser);
	await expect(notice(page)).toHaveCount(0);

	await cutAndWait(page);

	// Not at once: a blip must not flash it. Two seconds in, the retry loop has
	// tried (and failed) once, and the table is still quiet.
	const before = await closedSockets(page);
	await page.clock.runFor(2 * FIRST_RETRY_MS);
	await expect.poll(() => closedSockets(page), { message: 'the first retry was refused' }).toBeGreaterThan(before);
	await expect(notice(page)).toHaveCount(0);

	// Past the 6s threshold it is there, in words, with the way to act.
	await page.clock.runFor(NOTICE_AFTER_MS);
	await expect(notice(page)).toBeVisible();
	await expect(notice(page)).toContainText("This table isn't updating");
	await expect(page.getByRole('button', { name: 'Try now' })).toBeVisible();

	// The board really is stale: the game moves on while bob is cut off, and
	// nothing reaches him.
	const res = await alice.request.post('/api/dev/advance-row', {
		data: { game_id: gameID, advance_to: 2 },
	});
	expect(res.ok()).toBeTruthy();
	// Nothing can reach him: with no socket open there is no way for the server's
	// broadcast to arrive, however long he waits.
	expect(await openSockets(page), 'no socket open').toBe(0);
	await expect(tableTitle(page)).toHaveText('Row 1 · Scene');
	await expect(notice(page)).toBeVisible();

	// The connection returns. No click: the retry loop finds it on its own.
	await restore(page);
	await page.clock.runFor(30_000); // the retry loop's longest wait: it finds the server by itself
	await expect(notice(page)).toHaveCount(0, { timeout: 10_000 });

	// The notice going away means the board is current, not merely that the
	// socket opened: the resync ran and bob has Row 2.
	await expect(tableTitle(page)).toHaveText('Row 2 · Scene');
	await expect.poll(() => openSockets(page)).toBe(1);
});

test('a blip that heals inside the threshold never shows the notice', async ({ browser }) => {
	const { page, alice, gameID } = await setUp(browser);

	await cutAndWait(page);
	await restore(page); // the first retry (1s) finds the server
	await page.clock.runFor(FIRST_RETRY_MS);
	await expect.poll(() => openSockets(page), { timeout: 5000 }).toBe(1);

	// The socket is open, but the table is not "live" until its resync has landed,
	// and the drop's timer stops only then. The game moving on is the proof it has:
	// the event is held while the resync runs and delivered after it.
	const res = await alice.request.post('/api/dev/advance-row', { data: { game_id: gameID, advance_to: 2 } });
	expect(res.ok()).toBeTruthy();
	await expect(tableTitle(page)).toHaveText('Row 2 · Scene');

	// Now go past the whole threshold and then some. If reconnecting did not cancel
	// the drop's timer, the notice would turn up at 6s for a connection that is
	// fine.
	await page.clock.runFor(NOTICE_AFTER_MS + 1500);
	await expect(notice(page)).toHaveCount(0);
	await expect(tableTitle(page)).toHaveText('Row 2 · Scene');
});

test('"Try now" retries at once and clears the notice when the connection is back', async ({ browser }) => {
	const { page, alice, gameID } = await setUp(browser);

	await dropUntilNotice(page);
	const tryNow = page.getByRole('button', { name: 'Try now' });

	// Still unreachable: the attempt fails and the strip stays. The button never
	// changes: no "Trying…" label, no aria-disabled, whether or not an attempt is
	// in flight. A retrying assertion would wait out a label that shows only while
	// one is, so every state the strip's button passes through is recorded.
	await page.locator('.connection-notice').evaluate((strip) => {
		const seen = new Set<string>();
		(window as unknown as { __tryNow: Set<string> }).__tryNow = seen;
		const read = () => {
			for (const b of strip.querySelectorAll('button'))
				seen.add(`${b.textContent!.trim()}|${b.getAttribute('aria-disabled')}`);
		};
		read();
		new MutationObserver(read).observe(strip, {
			subtree: true,
			childList: true,
			characterData: true,
			attributes: true,
		});
	});
	const refusedBefore = await closedSockets(page);
	await tryNow.click();
	await expect.poll(() => closedSockets(page), { message: 'the attempt was refused' }).toBeGreaterThan(refusedBefore);
	await afterTwoFrames(page);
	await expect(notice(page)).toBeVisible();
	expect(await page.evaluate(() => [...(window as unknown as { __tryNow: Set<string> }).__tryNow])).toEqual([
		'Try now|null',
	]);

	// Reachable again, and the next retry could be many seconds off (the backoff
	// has grown): the button does not wait for it.
	await alice.request.post('/api/dev/advance-row', { data: { game_id: gameID, advance_to: 2 } });
	await restore(page);
	await page.getByRole('button', { name: 'Try now' }).click();
	await expect(notice(page)).toHaveCount(0, { timeout: 4000 });
	await expect(tableTitle(page)).toHaveText('Row 2 · Scene');
});

test('tapping "Try now" repeatedly leaves one socket, not several', async ({ browser }) => {
	// The button is never disabled, so a player on a bad network taps it again
	// and again. Each tap reaches ws.ts's retryNow; only the first may start an
	// attempt.
	const { page } = await setUp(browser);
	await dropUntilNotice(page);

	await restore(page);
	const madeBefore = await realSockets(page);
	const tryNow = page.getByRole('button', { name: 'Try now' });
	// Fast taps, in one task, so the later ones land while the first attempt is
	// still connecting or resyncing (the button may vanish under the last).
	await tryNow.evaluate((el) => {
		for (let i = 0; i < 5; i++) (el as HTMLButtonElement).click();
	});
	await expect(notice(page)).toHaveCount(0, { timeout: 10_000 });
	// Every tap that would connect does so in the tap itself, so the sockets made
	// are all there by now: one, not five.
	expect(await realSockets(page), 'one new socket for five taps').toBe(madeBefore + 1);
	await expect.poll(() => openSockets(page), { message: 'one live socket' }).toBe(1);
});

test('a reconnect whose fetch fails keeps the notice up, and clears it when a fetch lands', async ({ browser }) => {
	// The case a tab waking from sleep or a redeploy hits: the socket reconnects
	// fine, but the first fetch over a dead pooled connection fails. The page's
	// own load swallows that failure (a background refresh must not blank the
	// board), so the socket alone would say "live" over a board that never
	// refreshed, and with the socket staying open nothing would fetch again.
	const { page, alice, gameID } = await setUp(browser);

	let stateFails = true;
	let stateAttempts = 0;
	await page.route(new RegExp(`/api/tables/${gameID}/state(\\?|$)`), (route) => {
		stateAttempts += 1;
		return stateFails ? route.abort('failed') : route.continue();
	});

	await dropUntilNotice(page);
	const res = await alice.request.post('/api/dev/advance-row', {
		data: { game_id: gameID, advance_to: 2 },
	});
	expect(res.ok()).toBeTruthy();

	// The server is reachable again: the socket will open, but its fetch fails.
	await restore(page);
	const closedBefore = await closedSockets(page);
	await page.getByRole('button', { name: 'Try now' }).click();
	await expect.poll(() => stateAttempts, { timeout: 10_000 }).toBeGreaterThan(0);
	// A failed resync makes ws.ts close the socket it opened. That close is how
	// the page has answered the failure, and a page that wrongly called the table
	// live would have done so by now.
	await expect.poll(() => closedSockets(page)).toBeGreaterThan(closedBefore);
	await expect(notice(page), 'a failed resync is not a live table').toBeVisible();
	await expect(tableTitle(page)).toHaveText('Row 1 · Scene');

	// A fetch gets through: the notice goes, and with it the stale board. The
	// retries have backed off, so run the clock to the next one.
	stateFails = false;
	await page.clock.runFor(30_000);
	await expect(notice(page)).toHaveCount(0, { timeout: 10_000 });
	await expect(tableTitle(page)).toHaveText('Row 2 · Scene');
});

/** Move inside the app the way a link does (SvelteKit takes the click over), so
 *  the page is not reloaded and the layout's state survives, as it does for a
 *  player. */
async function clientNavigate(page: Page, href: string) {
	await page.evaluate((to) => {
		const a = document.createElement('a');
		a.href = to;
		a.id = '__client-nav';
		document.body.appendChild(a);
		a.click();
		a.remove();
	}, href);
}

test('at 375px the notice sits at the very top, on the raised grey, and its 44px button fits', async ({ browser }) => {
	const { page } = await setUp(browser, 375);

	await dropUntilNotice(page);

	const button = page.getByRole('button', { name: 'Try now' });
	const box = await button.boundingBox();
	expect(box, 'the button is on screen').not.toBeNull();
	expect(box!.height, 'a 44px tap target').toBeGreaterThanOrEqual(44);
	expect(box!.x + box!.width, 'inside the viewport').toBeLessThanOrEqual(375);

	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
	);
	expect(overflow, 'no horizontal scroll').toBeLessThanOrEqual(0);

	// The very top of the screen: nothing above it, and the whole table (title
	// bar, player row, panes) below it, so it can't be read as the chips' own.
	const strip = page.locator('.connection-notice');
	const stripBox = await strip.boundingBox();
	expect(stripBox!.y, 'flush with the top of the screen').toBe(0);
	const panes = await page.locator('.panes').boundingBox();
	expect(stripBox!.y + stripBox!.height).toBeLessThanOrEqual(panes!.y);
	const title = await tableTitle(page).boundingBox();
	expect(stripBox!.y + stripBox!.height, 'above the title bar').toBeLessThanOrEqual(title!.y);

	// The raised grey, with its line under it.
	const look = await strip.evaluate((el) => {
		const cs = getComputedStyle(el);
		const raised = getComputedStyle(document.documentElement).getPropertyValue('--color-surface').trim();
		const probe = document.createElement('div');
		probe.style.background = raised;
		document.body.appendChild(probe);
		const raisedRGB = getComputedStyle(probe).backgroundColor;
		probe.remove();
		return { bg: cs.backgroundColor, raisedRGB, line: cs.borderBottomWidth };
	});
	expect(look.bg).toBe(look.raisedRGB);
	expect(look.line).toBe('1px');

	// The whole frame fits the viewport with the strip in it: the chat strip is
	// still on screen at the bottom (the strip takes room from the shell).
	const docHeight = await page.evaluate(() => document.documentElement.scrollHeight);
	expect(docHeight).toBeLessThanOrEqual(900);
});

test('leaving the table while it is down clears the warning, and it never shows on the profile page', async ({
	browser,
}) => {
	const { page } = await setUp(browser, 375);
	await dropUntilNotice(page);

	await clientNavigate(page, '/profile');
	await expect(page).toHaveURL(/\/profile$/);
	await expect(notice(page)).toHaveCount(0);
	// Nothing on the profile page can bring it back: no socket there. Run the
	// clock past the retry loop's longest wait: a connection left running would
	// have tried again (a new socket) and shown its notice by now.
	const made = await page.evaluate(() => window.__sockets.sockets.length);
	await page.clock.runFor(31_000);
	expect(await page.evaluate(() => window.__sockets.sockets.length), 'no new socket attempted').toBe(made);
	await expect(notice(page)).toHaveCount(0);
});

test('going from one table to another does not carry the warning or the old connection over', async ({ browser }) => {
	const { page, gameID } = await setUp(browser, 375);
	// A second table for bob, to move to without a reload.
	const alice = await browser.newContext({ baseURL: E2E });
	opened.push(alice);
	await alice.request.post('/api/dev/login?username=alice');
	const seed2 = await (
		await alice.request.post('/api/dev/seed', { data: { phase: 'main_event', players: ['alice', 'bob'] } })
	).json();
	track(seed2.game_id);
	const other = seed2.game_id as number;
	expect(other).not.toBe(gameID);

	await dropUntilNotice(page);
	await restore(page); // table B must be reachable
	/** How many sockets the page has ever opened to table A. */
	const socketsToA = () =>
		page.evaluate((id) => window.__sockets.sockets.filter((s) => s.url.includes(`/tables/${id}/ws`)).length, gameID);

	await clientNavigate(page, `/table/${other}`);
	await expect(page).toHaveURL(new RegExp(`/table/${other}$`));
	// B's own connection, not A's: the warning is gone, and one live socket
	// belongs to B.
	await expect(notice(page)).toHaveCount(0, { timeout: 10_000 });
	await expect(tableTitle(page)).toHaveText('Row 1 · Scene');
	await expect
		.poll(() =>
			page.evaluate(
				(id) =>
					window.__sockets.sockets.filter((s) => s.readyState === WebSocket.OPEN && s.url.includes(`/tables/${id}/ws`))
						.length,
				other,
			),
		)
		.toBe(1);
	// A's sockets were already shut by the cut, so none being open says little. A retry loop left running for A
	// would open another: run the clock past its longest wait.
	const made = await socketsToA();
	await page.clock.runFor(31_000);
	expect(await socketsToA(), 'no new socket to the table left behind').toBe(made);
});

test('a player who was cut off while a message was edited sees the new words once back', async ({ browser }) => {
	// The edit is announced by a WebSocket event, and a cut-off tab never gets it. The
	// post is already in bob's window, so the "anything newer than my last post?"
	// catch-up has nothing to say about it: the reconnect has to ask what was edited.
	const { page, alice, gameID } = await setUp(browser, 375);
	await openPane(page, 'Chat');
	const chat = page.locator('[aria-label="Chat"]');

	const posted = await alice.request.post(`/api/tables/${gameID}/posts`, { data: { body: 'Meet at the old mill' } });
	expect(posted.ok()).toBeTruthy();
	const { post } = (await posted.json()) as { post: { id: number } };
	await expect(chat.locator('.message', { hasText: 'Meet at the old mill' })).toBeVisible();

	await dropUntilNotice(page);
	const edited = await alice.request.patch(`/api/tables/${gameID}/posts/${post.id}`, {
		data: { body: 'Meet at the new mill' },
	});
	expect(edited.ok()).toBeTruthy();
	expect(await openSockets(page), 'no socket open, so the edit event cannot reach him').toBe(0);
	await expect(chat.locator('.message', { hasText: 'old mill' })).toBeVisible();

	await restore(page);
	await page.clock.runFor(30_000);
	await expect(notice(page)).toHaveCount(0, { timeout: 10_000 });

	const message = chat.locator('.message', { hasText: 'new mill' });
	await expect(message).toBeVisible();
	await expect(message).toContainText('(edited)');
	await expect(chat.getByText('old mill')).toHaveCount(0);
});
