import {
	test,
	expect,
	expectFailedRequest,
	request as pwRequest,
	type APIRequestContext,
	type Page,
	type Route,
} from './fixtures';
import { cleanupGameAfterEach, visitTable } from './helpers';
import { E2E } from './baseUrl';
import { LEAVE_MS } from '../../src/lib/boot/leaveWithin';

// The title that stands in while the app opens and while a page's first data loads
// (docs/style/loading-title.md). It is one element of app.html, and CSS alone shows and hides
// it, so what these check is when it is on screen. `showings` counts the times its fade has
// started: a title that left and came back, or jumped, starts it again.

test.use({ viewport: { width: 375, height: 667 } });

const track = cleanupGameAfterEach();

const title = (page: Page) => page.locator('#loading-title');
const hero = (page: Page) => page.locator('.first > .hero');
const profileDrawn = (page: Page) => page.getByRole('heading', { name: 'Join a table' });
const playerRow = (page: Page) => page.getByRole('navigation', { name: 'Players' }).getByRole('button').first();

interface Seen {
	/** Times the title's fade has started. */
	showings: number;
	/** What each frame has shown, a run of the same counted once. */
	frames: string[];
}
declare global {
	interface Window {
		__seen: Seen;
	}
}

/** Call before the first navigation. */
async function watchTitle(page: Page) {
	await page.addInitScript(() => {
		const seen: Seen = { showings: 0, frames: [] };
		window.__seen = seen;
		document.addEventListener(
			'animationstart',
			(e) => {
				if (e.animationName === 'lt-in') seen.showings++;
			},
			true,
		);
		const drawn = (selector: string) => (document.querySelector(selector)?.getClientRects().length ?? 0) > 0;
		const tick = () => {
			const now = [
				drawn('#loading-title') && 'title',
				drawn('.first > .hero') && 'home',
				drawn('.profile') && 'profile',
				drawn('.load-error') && 'profile-error',
				drawn('nav[aria-label="Players"]') && 'table',
			]
				.filter(Boolean)
				.join('+');
			if (now && seen.frames.at(-1) !== now) seen.frames.push(now);
			requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	});
}

const seen = (page: Page) => page.evaluate(() => window.__seen);

/** What was seen, once a frame has shown `last`: the record is a frame behind the DOM. */
async function seenUpTo(page: Page, last: string) {
	await expect.poll(async () => (await seen(page)).frames.at(-1)).toBe(last);
	return seen(page);
}

/** Holds every request for `url` until released, then lets each through. */
async function hold(page: Page, url: string | RegExp, which: () => boolean = () => true) {
	let release!: () => void;
	const released = new Promise<void>((resolve) => (release = resolve));
	const held = { count: 0, release };
	await page.route(url, async (route: Route) => {
		if (!which()) return route.fallback();
		held.count++;
		await released;
		await route.fallback().catch(() => {});
	});
	return held;
}

const SCRIPTS = /\/_app\/.*\.js$/;
const STYLES = /\/_app\/.*\.css$/;

async function devLogin(api: APIRequestContext, username: string) {
	const res = await api.post(`/api/dev/login?username=${encodeURIComponent(username)}`);
	expect(res.ok(), `dev-login for ${username} failed`).toBeTruthy();
}

async function seedTable(players = ['alice', 'bob']): Promise<number> {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const res = await fixture.post('/api/dev/seed', { data: { phase: 'main_event', players } });
	expect(res.ok(), `seed: ${await res.text()}`).toBeTruthy();
	const body = await res.json();
	await fixture.dispose();
	track(body.game_id);
	return body.game_id;
}

const someone = () => `lt${Math.random().toString(36).slice(2, 7)}`;

/** The title is up, and the page's words for "loading" are there once, for a screen reader,
 *  without being seen. */
async function expectTitleStandsIn(page: Page) {
	await expect(title(page)).toBeVisible();
	await expect(page.getByText(/^Loading…?$/).filter({ visible: true })).toHaveCount(1);
	const words = page.locator('[data-page-loading]');
	if (await words.count()) await expect(words).toHaveCSS('opacity', '0');
}

/** Holds the app's code, its stylesheets and then its data, and walks them through in turn. */
async function openHeld(page: Page, path: string, data: string | RegExp) {
	await watchTitle(page);
	const scripts = await hold(page, SCRIPTS);
	// Only the page's own, asked for before its code came: a route's stylesheet is fetched by
	// the app as it opens the route, which would hold the app back whatever it did about these.
	let codeIn = false;
	const styles = await hold(page, STYLES, () => !codeIn);
	const reads = await hold(page, data);
	// eslint-disable-next-line no-restricted-syntax -- what the page shows while it loads is the subject, and not every path here is a table
	await page.goto(path, { waitUntil: 'commit' });

	// Drawn from the HTML alone: a paint has happened with nothing else in.
	await expectTitleStandsIn(page);
	await expect.poll(() => page.evaluate(() => performance.getEntriesByName('first-paint').length)).toBe(1);
	await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(26, 26, 26)');

	// The code arrives but not the stylesheets: the app waits, so it is never drawn unstyled.
	codeIn = true;
	scripts.release();
	await expect.poll(() => styles.count).toBeGreaterThan(0);
	await page.waitForTimeout(500); // long enough for the app to draw, had it not waited
	await expect(page.locator('main')).toHaveCount(0);
	await expectTitleStandsIn(page);

	styles.release();
	await expect(page.locator('main')).toBeVisible();
	await expect.poll(() => reads.count).toBeGreaterThan(0);
	await expectTitleStandsIn(page);
	return reads;
}

test('a first load of Profile is one title from the HTML to the page', async ({ page }) => {
	await devLogin(page.context().request, someone());
	const reads = await openHeld(page, '/profile', '**/api/accounts/me/tables');
	reads.release();
	await expect(profileDrawn(page)).toBeVisible();
	await expect(title(page)).toBeHidden();
	expect((await seen(page)).showings).toBe(1);
});

test('a first load of a table is one title, which leaves the title bar usable', async ({ page }) => {
	const gameID = await seedTable();
	await devLogin(page.context().request, 'alice');
	const reads = await openHeld(page, `/table/${gameID}`, `**/api/tables/${gameID}/**`);
	// It takes no tap and paints nothing behind itself, so the way out still works.
	await expect(title(page)).toHaveCSS('pointer-events', 'none');
	await expect(title(page)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
	reads.release();
	await expect(playerRow(page)).toBeVisible();
	await expect(title(page)).toBeHidden();
	expect((await seen(page)).showings).toBe(1);
});

test('a first load of home shows the title until home is drawn', async ({ page }) => {
	await watchTitle(page);
	const scripts = await hold(page, SCRIPTS);
	await page.goto('/', { waitUntil: 'commit' });
	await expectTitleStandsIn(page);
	scripts.release();
	await expect(hero(page)).toBeVisible();
	await expect(title(page)).toBeHidden();
	expect((await seen(page)).showings).toBe(1);
});

test('a player signed in before sees one title from home to Profile, and home is never drawn', async ({ page }) => {
	await devLogin(page.context().request, someone());
	// The visit that confirms the session is what leaves the mark.
	await page.goto('/profile');
	await expect(profileDrawn(page)).toBeVisible();

	await watchTitle(page);
	const me = await hold(page, '**/api/accounts/me');
	await page.goto('/', { waitUntil: 'commit' });
	await expect.poll(() => me.count).toBeGreaterThan(0);
	await expect(page.locator('main')).toBeVisible();
	await expectTitleStandsIn(page);
	me.release();
	await expect(profileDrawn(page)).toBeVisible();
	expect(await seenUpTo(page, 'profile')).toEqual({ showings: 1, frames: ['title', 'profile'] });
});

/** Leaves the mark, once, as an earlier visit that was signed in would have. */
const markSignedIn = (page: Page) =>
	page.addInitScript(() => {
		if (sessionStorage.getItem('marked')) return;
		sessionStorage.setItem('marked', '1');
		localStorage.setItem('uneasy:signed-in', '1');
	});
const mark = (page: Page) => page.evaluate(() => localStorage.getItem('uneasy:signed-in'));

test('a mark with no session behind it gives way to home and its form, and is cleared', async ({ page }) => {
	await watchTitle(page);
	await markSignedIn(page);
	const me = await hold(page, '**/api/accounts/me');
	await page.goto('/', { waitUntil: 'commit' });
	await expect(page.locator('main')).toBeVisible();
	await expectTitleStandsIn(page);
	await expect(hero(page)).toBeHidden();
	me.release();
	await expect(page.getByRole('tab', { name: 'Log in' })).toBeVisible();
	await expect(title(page)).toBeHidden();
	expect(await mark(page)).toBeNull();
});

test('when the session check fails, home draws with its error', async ({ page }) => {
	await markSignedIn(page);
	await page.route('**/api/accounts/me', (route) => route.fulfill({ status: 500, json: { error: 'No answer.' } }));
	expectFailedRequest({ status: 500, path: /\/api\/accounts\/me$/ });
	await page.goto('/');
	await expect(page.getByRole('alert')).toContainText('No answer.');
	await expect(hero(page)).toBeVisible();
	await expect(title(page)).toBeHidden();
});

test('when the session check never answers, home draws after ten seconds', async ({ page }) => {
	await page.clock.install();
	await markSignedIn(page);
	const me = await hold(page, '**/api/accounts/me');
	await page.goto('/');
	await expect.poll(() => me.count).toBeGreaterThan(0);
	await expectTitleStandsIn(page);
	await page.clock.runFor(10_000);
	await expect(hero(page)).toBeVisible();
	await expect(title(page)).toBeHidden();
	me.release();
});

test('with no mark, home draws at once while the session is checked', async ({ page }) => {
	const me = await hold(page, '**/api/accounts/me');
	await page.goto('/');
	await expect.poll(() => me.count).toBeGreaterThan(0);
	await expect(hero(page)).toBeVisible();
	await expect(title(page)).toBeHidden();
	me.release();
});

test('signing out clears the mark', async ({ page }) => {
	await devLogin(page.context().request, someone());
	await page.goto('/profile');
	await expect(profileDrawn(page)).toBeVisible();
	expect(await mark(page)).not.toBeNull();
	// Held, so home draws only if signing out itself cleared the mark.
	const me = await hold(page, '**/api/accounts/me');
	await page.getByRole('button', { name: 'Log out' }).click();
	await expect.poll(() => me.count).toBeGreaterThan(0);
	await expect(hero(page)).toBeVisible();
	await expect(title(page)).toBeHidden();
	expect(await mark(page)).toBeNull();
	me.release();
});

test('it shows going to a page with no saved copy, and never for one painted from it', async ({ page }) => {
	const gameID = await seedTable();
	await devLogin(page.context().request, 'alice');
	await watchTitle(page);
	await visitTable(page, gameID);
	const showings = async () => (await seen(page)).showings;
	const first = await showings();

	// Profile has no saved copy yet.
	const tables = await hold(page, '**/api/accounts/me/tables');
	await page.getByRole('link', { name: 'Home' }).click();
	await expectTitleStandsIn(page);
	tables.release();
	await expect(profileDrawn(page)).toBeVisible();
	await expect(title(page)).toBeHidden();
	expect(await showings()).toBe(first + 1);

	// Both now have one: hold the reads, so a title would have time to show.
	const reads = await hold(page, `**/api/tables/${gameID}/**`);
	const again = await hold(page, '**/api/accounts/me/tables');
	await page.locator(`a[href="/table/${gameID}"]`).click();
	await expect.poll(() => reads.count).toBeGreaterThan(0);
	await expect(playerRow(page)).toBeVisible();
	await expect(title(page)).toBeHidden();
	await page.getByRole('link', { name: 'Home' }).click();
	await expect.poll(() => again.count).toBeGreaterThan(0);
	await expect(profileDrawn(page)).toBeVisible();
	await expect(title(page)).toBeHidden();
	expect(await showings()).toBe(first + 1);
	reads.release();
	again.release();
});

test('a phone waking and a dropped connection keep the table as it is', async ({ page }) => {
	const gameID = await seedTable();
	await devLogin(page.context().request, 'alice');
	await watchTitle(page);
	let drop: () => Promise<void> = async () => {};
	await page.routeWebSocket(/\/ws(\?.*)?$/, (socket) => {
		socket.connectToServer();
		drop = () => socket.close();
	});
	await visitTable(page, gameID);
	const before = (await seen(page)).showings;

	const state = await hold(page, `**/api/tables/${gameID}/state`);
	await drop();
	await expect.poll(() => state.count).toBeGreaterThan(0);
	await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
	await expect(title(page)).toBeHidden();
	state.release();
	expect((await seen(page)).showings).toBe(before);
});

test('a failed load takes the title away, and a Retry keeps its plain words', async ({ page }) => {
	let calls = 0;
	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/api/accounts/me', async (route) => {
		if (++calls > 1) await gate;
		await route.fulfill({ status: 500, json: { error: 'No answer.' } });
	});
	await devLogin(page.context().request, someone());
	expectFailedRequest({ status: 500, path: /\/api\/accounts\/me$/, times: 2 });
	await page.goto('/profile');
	await expect(page.getByRole('alert')).toContainText('No answer.');
	await expect(title(page)).toBeHidden();

	await page.getByRole('button', { name: 'Retry' }).click();
	await expect.poll(() => calls).toBe(2);
	await expect(page.getByText('Loading…', { exact: true })).toHaveCSS('opacity', '1');
	await expect(title(page)).toBeHidden();
	release();
	await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
});

test("a table's load error replaces the title", async ({ page }) => {
	const gameID = await seedTable();
	await devLogin(page.context().request, 'alice');
	let calls = 0;
	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));
	// The account check is held, so the page is still loading when its read fails: the error
	// alone has to take the title away.
	const me = await hold(page, '**/api/accounts/me');
	// The first read of the state fails; the ones the page asks again with are held.
	await page.route(`**/api/tables/${gameID}/state`, async (route) => {
		if (++calls === 1) return route.fulfill({ status: 500, json: { error: 'No table today.' } });
		await gate;
		await route.fallback().catch(() => {});
	});
	expectFailedRequest({ status: 500, path: /\/api\/tables\/\d+\/state$/ });
	// eslint-disable-next-line no-restricted-syntax -- the table's read is made to fail, so it never draws
	await page.goto(`/table/${gameID}`);
	await expect(page.getByRole('alert').filter({ hasText: 'No table today.' })).toBeVisible();
	await expect(page.getByText('Loading…', { exact: true })).toHaveCSS('opacity', '1');
	await expect(title(page)).toBeHidden();
	me.release();
	release();
});

test('the connection notice is never under the title', async ({ page }) => {
	const gameID = await seedTable();
	await devLogin(page.context().request, 'alice');
	await page.clock.install();
	await page.routeWebSocket(/\/ws(\?.*)?$/, (socket) => void socket.close());
	// eslint-disable-next-line no-restricted-syntax -- the table has no socket here, so what it draws is the notice
	await page.goto(`/table/${gameID}`);
	await expectTitleStandsIn(page);
	await page.clock.runFor(8_000);
	await expect(page.locator('.connection-notice')).toBeVisible();
	await expect(title(page)).toBeHidden();
	await expect(page.locator('[data-page-loading]')).toHaveCSS('opacity', '1');
});

// In two columns a line stands between them, and the title would sit across it.
test.describe('a table in two columns', () => {
	test.use({ viewport: { width: 900, height: 800 } });

	const columnLine = (page: Page) =>
		page.evaluate(() => {
			const chat = document.querySelector('.panes[data-layout="two"] > [data-pane="chat"]');
			return chat && getComputedStyle(chat, '::before').backgroundColor;
		});
	const CLEAR = 'rgba(0, 0, 0, 0)';
	const DRAWN = 'rgb(51, 51, 51)';

	test('has no line under the title, and has it back with the table', async ({ page }) => {
		const gameID = await seedTable();
		await devLogin(page.context().request, 'alice');
		const reads = await hold(page, `**/api/tables/${gameID}/**`);
		// eslint-disable-next-line no-restricted-syntax -- the table's reads are held, to see it loading
		await page.goto(`/table/${gameID}`);
		await expectTitleStandsIn(page);
		await expect.poll(() => columnLine(page)).toBe(CLEAR);
		reads.release();
		await expect(playerRow(page)).toBeVisible();
		await expect.poll(() => columnLine(page)).toBe(DRAWN);
	});

	test('has its line back when the connection notice takes the title away', async ({ page }) => {
		const gameID = await seedTable();
		await devLogin(page.context().request, 'alice');
		await page.clock.install();
		await page.routeWebSocket(/\/ws(\?.*)?$/, (socket) => void socket.close());
		// eslint-disable-next-line no-restricted-syntax -- the table has no socket here, so what it draws is the notice
		await page.goto(`/table/${gameID}`);
		await expectTitleStandsIn(page);
		await expect.poll(() => columnLine(page)).toBe(CLEAR);
		await page.clock.runFor(8_000);
		await expect(page.locator('.connection-notice')).toBeVisible();
		await expect.poll(() => columnLine(page)).toBe(DRAWN);
	});
});

test('the update banner is never under the title', async ({ page }) => {
	await devLogin(page.context().request, someone());
	await page.route('**/_app/version.json', (route) => route.fulfill({ json: { version: 'a later build' } }));
	const tables = await hold(page, '**/api/accounts/me/tables');
	await page.goto('/profile');
	// SvelteKit listens for a return to the tab once the app has drawn.
	await expect(page.locator('main')).toBeVisible();
	await expectTitleStandsIn(page);
	// SvelteKit asks for the version again when the window is focused.
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await expect(page.locator('.update-banner')).toBeVisible();
	await expect(title(page)).toBeHidden();
	tables.release();
});

test('if the app never arrives, a line and a reload link take over after a long wait', async ({ page }) => {
	const scripts = await hold(page, SCRIPTS);
	await page.goto('/', { waitUntil: 'commit' });
	await expectTitleStandsIn(page);
	const reload = page.getByRole('link', { name: 'Reload' });
	await expect(reload).toHaveCount(0); // hidden from a screen reader as well
	await page.keyboard.press('Tab');
	await expect(page.locator(':focus')).toHaveCount(0);

	const pulsing = () =>
		page.evaluate(() =>
			document
				.getAnimations()
				.some((a) => 'animationName' in a && a.animationName === 'lt-pulse' && a.playState === 'running'),
		);
	expect(await pulsing()).toBe(true);
	// Jump the page's CSS animations past the wait.
	await page.evaluate(() => {
		for (const a of document.getAnimations()) a.currentTime = 16_000;
	});
	await expect(page.getByText('This is taking a long time.')).toBeVisible();
	await expect(reload).toBeVisible();
	expect(await pulsing()).toBe(false);

	const reloaded = page.waitForEvent('framenavigated');
	await reload.click();
	await reloaded;
	scripts.release();
	await expect(hero(page)).toBeVisible();
});

test('once the app has drawn, the long-wait line never shows', async ({ page }) => {
	await devLogin(page.context().request, someone());
	const tables = await hold(page, '**/api/accounts/me/tables');
	await page.goto('/profile');
	await expectTitleStandsIn(page);
	await expect(page.locator('#loading-stalled')).toHaveCSS('display', 'none');
	// And the pulse goes on for as long as the data takes.
	expect(
		await page.evaluate(() =>
			document
				.getAnimations()
				.filter((a) => 'animationName' in a && a.animationName === 'lt-pulse')
				.map((a) => a.effect!.getTiming().iterations),
		),
	).toEqual([Infinity]);
	tables.release();
});

test('with reduced motion it fades in and does not pulse', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	const scripts = await hold(page, SCRIPTS);
	await page.goto('/', { waitUntil: 'commit' });
	await expect(title(page)).toBeVisible();
	expect(
		await page.evaluate(() =>
			document
				.querySelector('#loading-title')!
				.getAnimations({ subtree: true })
				.map((a) => (a as CSSAnimation).animationName),
		),
	).toEqual(['lt-in']);
	scripts.release();
});

// The redirects a load can end in. Each page's code is slowed, which would leave an empty
// page on screen if the page called itself loaded before it had been left.
const slowPages = (page: Page) =>
	page.route(/\/_app\/immutable\/nodes\/.*\.js$/, async (route) => {
		await new Promise((resolve) => setTimeout(resolve, 600));
		await route.fallback().catch(() => {});
	});

/** A signed-out table page opens its socket before it knows; the refusal is not what these are about. */
const noSocket = (page: Page) => page.routeWebSocket(/\/ws(\?.*)?$/, (socket) => void socket.close());

test('a signed-out visitor to a table goes from the title to home, with no empty table between', async ({ page }) => {
	const gameID = await seedTable();
	await watchTitle(page);
	await noSocket(page);
	await slowPages(page);
	// eslint-disable-next-line no-restricted-syntax -- the table sends a signed-out visitor away, so it never draws
	await page.goto(`/table/${gameID}`);
	await expect(hero(page)).toBeVisible();
	await expect(title(page)).toBeHidden();
	const { showings, frames } = await seenUpTo(page, 'home');
	expect(showings).toBe(1);
	// The player row is in the DOM of a table still loading, under the title, and goes with it.
	expect(frames.filter((f) => f === 'table')).toEqual([]);
});

test('a signed-out visitor to Profile goes from the title to home', async ({ page }) => {
	await watchTitle(page);
	await slowPages(page);
	expectFailedRequest({ status: 401, path: /\/api\/accounts\/me\/tables$/ });
	expectFailedRequest({ status: 401, path: /\/api\/passkeys$/ });
	await page.goto('/profile');
	await expect(hero(page)).toBeVisible();
	const { showings, frames } = await seenUpTo(page, 'home');
	expect(showings).toBe(1);
	expect(frames).toEqual(['title', 'home']);
});

test('a redirect that cannot be made does not leave the title up', async ({ page }) => {
	const gameID = await seedTable();
	// SvelteKit logs what stopped it. This test's own refusal is kept out of the console,
	// which would otherwise fail it (fixtures.ts).
	await page.addInitScript(() => {
		const log = console.error;
		console.error = (...args: unknown[]) => {
			if (!String(args[0]).includes('refused by the spec')) log(...args);
		};
	});
	await noSocket(page);
	const me = await hold(page, '**/api/accounts/me');
	// eslint-disable-next-line no-restricted-syntax -- the redirect is made to fail, so the table never draws
	await page.goto(`/table/${gameID}`);
	await expect.poll(() => me.count).toBeGreaterThan(0);
	// The table's code is in; what home needs now throws as it is read.
	await page.route(SCRIPTS, (route) =>
		route.fulfill({ contentType: 'text/javascript', body: "throw new Error('refused by the spec');" }),
	);
	me.release();
	await expect(page.getByText('Internal Error')).toBeVisible();
	await expect(title(page)).toBeHidden();
});

/** Opens `path` signed out and leaves it redirecting to home for good: the page's own code
 *  is in, and what home needs is asked for and never sent. */
async function openRedirectThatHangs(page: Page, path: string) {
	await page.clock.install();
	const me = await hold(page, '**/api/accounts/me');
	// eslint-disable-next-line no-restricted-syntax -- the redirect hangs, so no page is ever drawn here
	await page.goto(path);
	await expect.poll(() => me.count).toBeGreaterThan(0);
	let asked = 0;
	await page.route(SCRIPTS, () => void asked++);
	me.release();
	await expect.poll(() => asked).toBeGreaterThan(0);
	await expectTitleStandsIn(page);
}

test('a redirect from Profile that hangs gives way to its Retry', async ({ page }) => {
	expectFailedRequest({ status: 401, path: /\/api\/accounts\/me\/tables$/, times: 2 });
	expectFailedRequest({ status: 401, path: /\/api\/passkeys$/, times: 2 });
	await openRedirectThatHangs(page, '/profile');
	await page.clock.runFor(LEAVE_MS);
	const retry = page.getByRole('button', { name: 'Retry' });
	await expect(retry).toBeVisible();
	await expect(title(page)).toBeHidden();
	// Home's code still hangs, so this waits again, in the words a Retry always has.
	await retry.click();
	await expect(page.getByText('Loading…', { exact: true })).toHaveCSS('opacity', '1');
	await expect(title(page)).toBeHidden();
});

test('a redirect from a table that hangs stops the loading', async ({ page }) => {
	const gameID = await seedTable();
	await noSocket(page);
	await openRedirectThatHangs(page, `/table/${gameID}`);
	await page.clock.runFor(LEAVE_MS);
	// Not the title alone, which a connection notice would also hide.
	await expect(page.getByText('Loading…', { exact: true })).toHaveCount(0);
	await expect(title(page)).toBeHidden();
});
