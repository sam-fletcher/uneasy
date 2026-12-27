import type { APIRequestContext, Page } from '@playwright/test';
import { BOUNDARY_ERROR_PREFIX } from '../../src/lib/boundaryError';
import { test, expect, tableDeleted, expectFailedRequest } from './fixtures';
import { deleteGame } from './helpers';
import { ALLOWED_CONSOLE_ERRORS } from './allowedConsoleErrors';

// Canaries for fixtures.ts: each way a spec can get a page must be one the
// guard hears, and each thing it fails on (the boundary line, an uncaught
// exception, a console.error nothing accounts for, a declared failure that
// never came) must fail. They need
// no game and no server (about:blank logs to the console like any page), so
// they cost milliseconds.
//
// `test.fail()` flips the verdict: the test passes only if it failed. If the
// guard goes blind (a Playwright upgrade changes how contexts are made, a
// refactor drops a listener), the test would pass, and Playwright reports
// "expected to fail, but passed".
//
// That flip can't tell the guard's failure from any other, so each body runs
// inside `unlessGuarded`, which swallows the body's own errors. A body that
// breaks for its own reasons (no page, a changed API) then ends without failing,
// and reads "expected to fail, but passed". Only the guard can fail the test, so
// only the guard can make a canary pass. (A body that hangs is not swallowed: in
// Playwright 1.60 a timeout under `test.fail()` is reported as a failure, not as
// the expected one, so it turns the suite red instead of passing. Checked.)

/** What the table page's boundary logs: the prefix, where, and the Error. */
async function logBoundary(page: Page) {
	await page.evaluate(
		(prefix) => console.error(`${prefix} table phase view (canary)`, new Error('canary')),
		BOUNDARY_ERROR_PREFIX,
	);
}

/** Throws `thrown` (JavaScript source) from a timer, so that nothing catches it: Chrome reports an uncaught exception. */
async function throwUncaught(page: Page, thrown = "new Error('canary: uncaught exception')") {
	await page.evaluate(
		(source) =>
			new Promise<void>((resolve) => {
				setTimeout(() => {
					throw eval(source);
				}, 0);
				setTimeout(resolve, 50);
			}),
		thrown,
	);
}

/** Runs a canary's body so that nothing it throws fails the test; says what it swallowed. */
async function unlessGuarded(body: () => Promise<void>) {
	try {
		await body();
	} catch (err) {
		console.warn('canary body failed for its own reasons (so the guard was never tested):', err);
	}
}

/** The one thing `deleteGame` asks of its request context, answered without a server. */
const deleteEndpointStub = {
	post: async () => ({ ok: () => true, status: () => 204, text: async () => '' }),
} as unknown as APIRequestContext;

test('a page from the `page` fixture that logs the boundary line fails the test', async ({ page }) => {
	test.fail();
	await unlessGuarded(async () => {
		await logBoundary(page);
	});
});

test('a page from browser.newContext() that logs the boundary line fails the test', async ({ browser }) => {
	test.fail();
	await unlessGuarded(async () => {
		const ctx = await browser.newContext();
		const page = await ctx.newPage();
		await logBoundary(page);
		await ctx.close();
	});
});

test('a page from browser.newPage() that logs the boundary line fails the test', async ({ browser }) => {
	test.fail();
	await unlessGuarded(async () => {
		const page = await browser.newPage();
		await logBoundary(page);
	});
});

test('a second page in the same context (a popup, a new tab) that logs it fails the test', async ({
	page,
	context,
}) => {
	test.fail();
	await unlessGuarded(async () => {
		const second = await context.newPage();
		await logBoundary(second);
		await page.goto('about:blank');
	});
});

test('a page closed before the test ends still fails it (a DOM scan at the end would miss it)', async ({ browser }) => {
	test.fail();
	await unlessGuarded(async () => {
		const ctx = await browser.newContext();
		const page = await ctx.newPage();
		await logBoundary(page);
		await page.close();
		await ctx.close();
	});
});

test('an uncaught exception in a page from the `page` fixture fails the test', async ({ page }) => {
	test.fail();
	await unlessGuarded(async () => {
		await throwUncaught(page);
	});
});

test('an uncaught exception in a page from browser.newContext() fails the test', async ({ browser }) => {
	test.fail();
	await unlessGuarded(async () => {
		const ctx = await browser.newContext();
		const page = await ctx.newPage();
		await throwUncaught(page);
		await ctx.close();
	});
});

test('a promise rejection nobody handles fails the test', async ({ page }) => {
	test.fail();
	await unlessGuarded(async () => {
		await page.evaluate(
			() =>
				new Promise<void>((resolve) => {
					void Promise.reject(new Error('canary: unhandled rejection')); // deliberately unhandled: this is the canary
					setTimeout(resolve, 50);
				}),
		);
	});
});

test('an uncaught throw of a string, which is not an Error, fails the test too', async ({ page }) => {
	test.fail();
	await unlessGuarded(async () => {
		await throwUncaught(page, "'canary: a string, not an Error'");
	});
});

test('a console.error that is not on the allow-list fails the test', async ({ page }) => {
	test.fail();
	await unlessGuarded(async () => {
		await page.evaluate(() => console.error('canary: nothing allows this line', new Error('x')));
	});
});

test('a console.error from a page opened with browser.newContext() fails the test too', async ({ browser }) => {
	test.fail();
	await unlessGuarded(async () => {
		const ctx = await browser.newContext();
		const page = await ctx.newPage();
		await page.evaluate(() => console.error('canary: nothing allows this line either'));
		await ctx.close();
	});
});

// The entry make_war.spec.ts's two failed-list tests rely on. This canary's title carries one of
// those titles, so the only thing that differs from the allowed case is the spec file: a line
// allowed for one spec must still fail a test in another, even one with the same title.
const WAR_ENTRY = ALLOWED_CONSOLE_ERRORS.find(
	(a) => [a.spec].flat().includes('make_war.spec.ts') && a.test !== undefined,
)!;

test(`${[WAR_ENTRY.test].flat()[0]}: make_war's faked 500 is allowed there, and still fails a test in this spec`, async ({
	page,
}) => {
	test.fail();
	await unlessGuarded(async () => {
		// The page is a fake origin, answered by routes, so no server is needed. The 500 is the
		// line the list allows make_war.spec.ts; here, in fixtures.spec.ts, it must count.
		await page.route('http://canary.test/**', (route) =>
			route.request().url().endsWith('/api/tables/999/wars')
				? route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
				: route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>canary</title>' }),
		);
		await page.goto('http://canary.test/');
		const logged = page.waitForEvent('console', (msg) => msg.type() === 'error');
		await page.evaluate(() => fetch('/api/tables/999/wars').then(() => undefined));
		await logged;
	});
});

test('a console.error the allow-list names, for this spec, does not fail the test', async ({ browser }) => {
	const ctx = await browser.newContext();
	const page = await ctx.newPage();
	await page.evaluate(() => console.error('canary: an allow-listed console.error is let through'));
	expect(await page.evaluate(() => 1 + 1)).toBe(2);
	await ctx.close();
});

test('once the test has deleted its game, console errors stop counting (the pages are talking to nothing)', async ({
	page,
}) => {
	tableDeleted();
	await page.evaluate(() => console.error('canary: a 403 from a table that is gone'));
	expect(await page.evaluate(() => 1 + 1)).toBe(2);
});

test('deleteGame is what ends console.error counting: its teardown 403s pass', async ({ page }) => {
	await deleteGame(deleteEndpointStub, 1);
	await page.evaluate(() => console.error('canary: a 403 from a table that is gone'));
	expect(await page.evaluate(() => 1 + 1)).toBe(2);
});

test('a delete made mid-test with its pages closed (pagesOpen: false) leaves console.error counting', async ({
	page,
}) => {
	test.fail();
	await unlessGuarded(async () => {
		await deleteGame(deleteEndpointStub, 1, { pagesOpen: false });
		await page.evaluate(() => console.error('canary: nothing allows this line, and the game was not "torn down"'));
	});
});

test('...but a boundary line still fails the test after the game is deleted', async ({ page }) => {
	test.fail();
	await unlessGuarded(async () => {
		tableDeleted();
		await logBoundary(page);
	});
});

test('...and so does an uncaught exception', async ({ page }) => {
	test.fail();
	await unlessGuarded(async () => {
		tableDeleted();
		await throwUncaught(page);
	});
});

// expectFailedRequest. The fake origin answers `?fail=<status>` with that status and
// `?fail=abort` by aborting, on any path, so no server is needed; the query is not
// part of the path a declaration is matched against.
const POSTS_PATH = '/api/tables/999/posts';
const POSTS = { status: 500, path: /\/api\/tables\/\d+\/posts$/ } as const;
/** The words Chrome uses for a 500, for an app to log as its own. */
const CHROME_WORDS = 'Failed to load resource: the server responded with a status of 500 (Internal Server Error)';

async function fakeSite(page: Page) {
	await page.route('http://canary.test/**', (route) => {
		const url = new URL(route.request().url());
		const fail = url.searchParams.get('fail');
		if (fail === 'abort') return route.abort();
		if (fail) return route.fulfill({ status: Number(fail), contentType: 'application/json', body: '{}' });
		// A script at an API path, so that its console.error says it came from that path.
		if (url.searchParams.has('script'))
			return route.fulfill({ contentType: 'text/javascript', body: `console.error(${JSON.stringify(CHROME_WORDS)})` });
		return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>canary</title>' });
	});
	await page.goto('http://canary.test/');
}

/** Fetches `path` so that it fails, and waits for Chrome's line about it. */
async function failRequest(page: Page, path: string, fail: number | 'abort' = 500) {
	const logged = page.waitForEvent('console', (msg) => msg.type() === 'error');
	await page.evaluate(
		(url) =>
			fetch(url).then(
				() => undefined,
				() => undefined,
			),
		`${path}?fail=${fail}`,
	);
	await logged;
}

test('a declared failure does not fail the test', async ({ page }) => {
	await fakeSite(page);
	expectFailedRequest(POSTS);
	await failRequest(page, POSTS_PATH);
});

test('a declared failure on a page from browser.newContext() does not fail it either', async ({ browser }) => {
	const ctx = await browser.newContext();
	const page = await ctx.newPage();
	await fakeSite(page);
	expectFailedRequest({ ...POSTS, times: 2 });
	await failRequest(page, POSTS_PATH);
	await failRequest(page, POSTS_PATH);
	await ctx.close();
});

test('an aborted request declared as such does not fail the test', async ({ page }) => {
	await fakeSite(page);
	expectFailedRequest({ status: 'aborted', path: POSTS.path });
	await failRequest(page, POSTS_PATH, 'abort');
});

test("a declared failure that comes just after the test's body is waited for", async ({ page }) => {
	await fakeSite(page);
	expectFailedRequest(POSTS);
	// Sent half a second from now, when the body is over: only the wait at the test's end can see it.
	await page.evaluate((url) => {
		setTimeout(() => void fetch(url), 500);
	}, `${POSTS_PATH}?fail=500`);
});

// Serial, so the last two run in this order in one worker: what an earlier test declared
// and never used must not be there for the next.
test.describe.serial('a failure nothing declared, or not as declared', () => {
	test('fails the test', async ({ page }) => {
		test.fail();
		await unlessGuarded(async () => {
			await fakeSite(page);
			await failRequest(page, POSTS_PATH);
		});
	});

	test('one more than the declared once fails the test', async ({ page }) => {
		test.fail();
		await unlessGuarded(async () => {
			await fakeSite(page);
			expectFailedRequest({ ...POSTS, times: 1 });
			await failRequest(page, POSTS_PATH);
			await failRequest(page, POSTS_PATH);
		});
	});

	test('another status on the same path fails the test', async ({ page }) => {
		test.fail();
		await unlessGuarded(async () => {
			await fakeSite(page);
			// Only the wrong one happens: were it taken for the declared one, nothing would be left to fail.
			expectFailedRequest({ ...POSTS, status: 409 });
			await failRequest(page, POSTS_PATH, 500);
		});
	});

	test('the same status on another path fails the test', async ({ page }) => {
		test.fail();
		await unlessGuarded(async () => {
			await fakeSite(page);
			expectFailedRequest(POSTS);
			await failRequest(page, '/api/tables/999/wars');
		});
	});

	test("an app's console.error with Chrome's words, from the declared path, fails the test", async ({ page }) => {
		test.fail();
		await unlessGuarded(async () => {
			await fakeSite(page);
			expectFailedRequest(POSTS);
			const logged = page.waitForEvent('console', (msg) => msg.type() === 'error');
			await page.addScriptTag({ url: `${POSTS_PATH}?script` });
			await logged;
		});
	});

	test('a declared failure that never happens fails the test', async ({ page }) => {
		test.fail();
		await unlessGuarded(async () => {
			await fakeSite(page);
			expectFailedRequest(POSTS);
		});
	});

	test('...even after the game is deleted, when console errors stop counting', async ({ page }) => {
		test.fail();
		await unlessGuarded(async () => {
			await fakeSite(page);
			expectFailedRequest(POSTS);
			tableDeleted();
		});
	});

	test('a declaration seen only in part fails the test...', async ({ page }) => {
		test.fail();
		await unlessGuarded(async () => {
			await fakeSite(page);
			expectFailedRequest({ ...POSTS, times: 2 });
			await failRequest(page, POSTS_PATH);
		});
	});

	test('...and what it did not use is gone by the next test', async ({ page }) => {
		test.fail();
		await unlessGuarded(async () => {
			await fakeSite(page);
			await failRequest(page, POSTS_PATH);
		});
	});
});
