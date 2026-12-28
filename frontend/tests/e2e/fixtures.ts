/**
 * The `test` every e2e spec uses, in place of `@playwright/test`'s own.
 *
 * It fails a test whose page broke without the spec noticing. Three things
 * count, and each has passed a nightly run before:
 *
 *  1. **The error boundary's fallback.** The table page wraps its phase views
 *     in a `<svelte:boundary>`. When a view throws while rendering, the player
 *     sees "something went wrong" and the boundary logs the error to the
 *     console under `[uneasy:boundary]` (`logBoundaryError`,
 *     src/lib/boundaryError.ts). Nothing else changes: the spec's own
 *     assertions may well still pass over a half-drawn table, which is how a
 *     crash passed the nightly run of 2026-11-08.
 *  2. **An exception nothing caught** (`weberror`: what Playwright's
 *     `pageerror` is for a whole context). A throw in an event handler, an
 *     `$effect` or a promise nobody awaits escapes every boundary, so there is
 *     no fallback and no boundary line, only a half-working page. Always a
 *     failure; there is no allow-list for it.
 *  3. **A `console.error` nothing accounts for.** Chrome logs one for every
 *     4xx/5xx a page's own fetch gets. A spec that causes a failure (faked, or
 *     a refusal it provokes) calls
 *     `expectFailedRequest({ status, path })` just before causing it, which
 *     covers that test's own line and fails the test if the line never comes
 *     (expectedFailures.ts). What a spec cannot declare (a socket that cannot
 *     connect, say) is on tests/e2e/allowedConsoleErrors.ts with its spec and a
 *     reason. Anything else is new, and someone should look at it first.
 *
 * A spec that makes a view throw on purpose declares it with `expectBoundaryError(where)`.
 *
 * So this watches every page's console and exceptions, and fails the test in
 * teardown. A listener sees each one the moment it happens, even when the
 * player dismisses the fallback with "Try again" or the spec closes the page
 * afterwards, where a scan of the DOM at the end of the test would miss both.
 *
 * One quiet period: once a test deletes its game (`tableDeleted()`, which
 * `deleteGame` in helpers.ts calls), `console.error` lines stop counting. The
 * pages are still open for a moment, their socket drops, and the refetch they
 * make on reconnecting gets a 403 or 404 from a table that no longer exists.
 * That is the teardown, not the app. Boundary lines and exceptions still count.
 * A delete made in the middle of a test, with its pages already closed (a helper
 * that reseeds a game), passes `pagesOpen: false` and does not start the quiet
 * period, so the rest of that test is still checked.
 *
 * Pages come from two places, and both are watched:
 *  - the `page` / `context` fixtures, and
 *  - `browser.newContext()` / `browser.newPage()`, which specs and helpers
 *    call for every extra player (24 files do). The guard listens to the
 *    browser's own `context` event for the length of one test. Playwright
 *    emits it while `newContext()` is still running (checked against 1.60:
 *    the server announces the context before it answers the call), so the
 *    listeners are on before anything can open a page in it. The
 *    alternative, wrapping `newContext`/`newPage` on the worker-wide `browser`,
 *    made every such call appear in traces and reports at this file instead of
 *    at the spec line that made it.
 * A page opened in `beforeAll`/`afterAll` is not watched: those run outside any
 * one test, and no spec uses them. If one ever does, give the guard a
 * worker-scoped listener for it, or open its pages inside a test.
 *
 * Specs and helpers import everything from here (`import { test, expect } from
 * './fixtures'`); `export *` below passes the rest of `@playwright/test`
 * through, so each file's change is the module path on its import line.
 * src/lib/e2eFixtures.test.ts, which `make check-fast` runs, fails a file that
 * imports `test` straight from `@playwright/test`, so a new spec can't skip
 * the check.
 */
import { basename } from 'node:path';
import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';
import { BOUNDARY_ERROR_PREFIX } from '../../src/lib/boundaryError';
import { isAllowedConsoleError } from './allowedConsoleErrors';
import { ExpectedFailures, type ExpectedFailure } from './expectedFailures';
import { stillOwnMoves } from './helpers/motion';
import { failureMessage, uncaughtText, type Caught } from './guardReport';

export * from '@playwright/test';

/** The running test's boundaries it means to set off, each true once its line was logged. */
let thrown = new Map<string, boolean>();

/** Call just before making a view throw on purpose, with the message it throws: covers the line that
 *  boundary logs (`logBoundaryError(where, …)`) and SvelteKit's own line for the same error, in this
 *  test, and fails the test if either never comes. */
export function expectBoundaryError(where: string, message: string): void {
	thrown.set(`${BOUNDARY_ERROR_PREFIX} ${where}`, false);
	thrown.set(`Error: ${message}`, false);
}

/**
 * Presses Escape for as long as a roll's sheet is in the way: mid-fall the first press only ends the
 * fall, and a roll that waited behind the sheet takes its place and needs presses of its own. So it
 * closes a sheet that opens again as readily as a new roll's; that one doesn't is roll_sheet.spec.ts's
 * to hold.
 */
async function passRollSheet(page: Page): Promise<void> {
	const sheet = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: /\broll · / }) });
	await page.addLocatorHandler(sheet.first(), async () => {
		await expect(async () => {
			await page.keyboard.press('Escape');
			await expect(sheet).toHaveCount(0, { timeout: 100 });
		}).toPass({ timeout: 10_000 });
	});
}

/**
 * Whether the running test has deleted its game. The worker runs one test at a
 * time and the guard clears this as each test starts, so one flag is enough.
 */
let tableGone = false;

/** The running test's declared failures; null between tests. */
let expected: ExpectedFailures | null = null;

/** The most a test's end waits for a declared failure's line, which can arrive just after its answer. */
const SETTLE_MS = 1000;

/**
 * Call just before causing a failure the page is meant to get:
 * `expectFailedRequest({ status: 409, path: /\/api\/accounts\/me$/ })`, or
 * `status: 'aborted'` for `route.abort()`; `times` when it happens more than
 * once. It covers Chrome's "Failed to load resource" line only, for that status
 * and path, that many times, in this test only, and the test fails if the line
 * never comes. See expectedFailures.ts.
 */
export function expectFailedRequest(failure: ExpectedFailure): void {
	if (!expected) throw new Error('expectFailedRequest: call it inside a test');
	expected.declare(failure);
}

/** Waits, briefly, for the lines of declared failures not seen yet. */
async function settle(declared: ExpectedFailures) {
	const until = Date.now() + SETTLE_MS;
	while (!tableGone && declared.unmet().length > 0 && Date.now() < until)
		await new Promise((resolve) => setTimeout(resolve, 20));
}

/**
 * Call when a test deletes the game its pages are on. From here a page's
 * failed fetches are the table being gone, not the app, so `console.error`
 * stops counting for this test (see the header).
 */
export function tableDeleted(): void {
	tableGone = true;
}

export const test = base.extend<{
	boundaryGuard: { watch(context: BrowserContext): void; settle(): Promise<void> };
	passRollSheets: boolean;
}>({
	// A spec whose subject is what comes after a roll turns this on (`test.use({ passRollSheets: true })`):
	// every page then closes the roll's sheet as soon as it is in the way. What such a spec can't catch
	// is a sheet where none belongs, or one that opens again, which roll_sheet.spec.ts and every other
	// spec still would.
	passRollSheets: [false, { option: true }],
	boundaryGuard: [
		async ({ browser, passRollSheets }, use, testInfo) => {
			thrown = new Map();
			const caught: Caught[] = [];
			const origin = { spec: basename(testInfo.file), title: testInfo.title };
			tableGone = false;
			// This test's own, which its listeners close over: a late line from an earlier
			// test's page can't use up a declaration made here.
			const declared = new ExpectedFailures();
			expected = declared;
			// One wait is enough, whichever teardown comes first: it listens to every context.
			let waited: Promise<void> | undefined;
			const settleOnce = () => (waited ??= settle(declared));
			const watched = new WeakSet<BrowserContext>();
			const watch = (context: BrowserContext) => {
				if (watched.has(context)) return;
				watched.add(context);
				// Not the guard's business, but this is where every context of a test is met.
				void stillOwnMoves(context).catch(() => {});
				if (passRollSheets) context.on('page', (page) => void passRollSheet(page).catch(() => {}));
				// A context-level listener hears every page in it, including popups.
				context.on('console', (msg) => {
					const text = msg.text();
					const url = msg.page()?.url() ?? '(no page)';
					const meant = [...thrown.keys()].find((line) => text.startsWith(line));
					if (meant) {
						thrown.set(meant, true);
					} else if (text.includes(BOUNDARY_ERROR_PREFIX)) {
						caught.push({ kind: 'boundary', url, text });
					} else if (msg.type() === 'error' && !tableGone) {
						// Chrome's own network lines carry no URL in the text; it is in the location.
						const where = msg.location().url;
						const line = where ? `${text} @ ${where}` : text;
						if (declared.claim({ text, url: where, args: msg.args().length })) return;
						if (!isAllowedConsoleError(line, origin)) caught.push({ kind: 'console.error', url, text: line });
					}
				});
				// An exception nothing caught: in a handler, an $effect, a promise.
				context.on('weberror', (webError) => {
					caught.push({
						kind: 'uncaught',
						url: webError.page()?.url() ?? '(no page)',
						text: uncaughtText(webError.error()),
					});
				});
			};

			// The `browser` is shared by every test in the worker: listen for this
			// test's contexts only, and stop afterwards.
			browser.on('context', watch);
			try {
				await use({ watch, settle: settleOnce });
				// A test that used neither the `page` nor the `context` fixture has not waited yet.
				await settleOnce();
			} finally {
				browser.off('context', watch);
				expected = null;
			}
			for (const miss of declared.unmet()) caught.push({ kind: 'unseen', url: '', text: miss });
			for (const [line, seen] of thrown) if (!seen) caught.push({ kind: 'unseen', url: '', text: line });

			// Throwing here, after the test body and its afterEach hooks, fails the
			// test and is reported next to whatever the body itself ran into. The
			// message is the whole report: this file's own stack would be noise, and
			// so would any stack at all, since Playwright prints every frame it finds
			// in the message a second time at the end. The pages' own frames are
			// already in the message, under the line that logged them.
			if (caught.length > 0) {
				const failure = new Error(failureMessage(caught));
				failure.stack = '';
				throw failure;
			}
		},
		// Runs for every test without the spec asking, so no spec can forget it.
		{ auto: true },
	],

	// The `page` fixture's own context. The `context` event above would hear it too, as
	// long as the listener is on before the context is made; depending on boundaryGuard
	// makes that so, whatever order Playwright sets fixtures up in.
	// (tests/e2e/fixtures.spec.ts checks the outcome for each way of getting a page.)
	context: async ({ context, boundaryGuard }, use) => {
		boundaryGuard.watch(context);
		await use(context);
		// Before the context closes: a line still on its way would be lost.
		await boundaryGuard.settle();
	},
});
