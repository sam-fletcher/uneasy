import { test, expect, type Browser, type BrowserContext, type Page, type Response } from './fixtures';
import { afterTwoFrames, cleanupGameAfterEach, openTones, tableTitle, visitTable } from './helpers';
import { E2E } from './baseUrl';

// "Anyone can raise a tone; only the player who raised it can lower it"
// (migration 072). Each player keeps their own setting, the tile shows the
// strictest, and a tile someone else holds above your own setting wears the floor
// arrow (a tie wears none: yours wins, and it is yours to take down). The unit tests
// pin the tap's steps, the paint and the refetch rules; this is the wiring, as
// two players in two browser contexts (cookies are shared across the tabs of one
// context, and one jar would make both pages the same player), on a phone.

const PHONE = { width: 375, height: 812 };

const track = cleanupGameAfterEach();
const opened: BrowserContext[] = [];
test.afterEach(async () => {
	for (const c of opened.splice(0)) await c.close().catch(() => {});
});

async function player(browser: Browser, who: string) {
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	opened.push(ctx);
	const login = await ctx.request.post(`/api/dev/login?username=${who}`);
	expect(login.ok(), `dev-login for ${who}`).toBeTruthy();
	return ctx;
}

async function setup(browser: Browser) {
	const aliceCtx = await player(browser, 'alice');
	const bobCtx = await player(browser, 'bob');
	const { game } = await (await aliceCtx.request.post('/api/tables')).json();
	track(game.id);
	const join = await bobCtx.request.post('/api/tables/join', { data: { join_code: game.join_code } });
	expect(join.ok(), 'bob joins by code').toBeTruthy();

	const alice = await aliceCtx.newPage();
	await visitTable(alice, game.id);
	await expect(tableTitle(alice)).toBeVisible();
	await openTones(alice);
	/** Bob's own page, for the specs where both players tap. */
	const openBob = async () => {
		const bob = await bobCtx.newPage();
		await visitTable(bob, game.id);
		await expect(tableTitle(bob)).toBeVisible();
		await openTones(bob);
		return bob;
	};

	const { topics } = await (await bobCtx.request.get(`/api/tables/${game.id}/tone`)).json();
	const topicID: number = topics[0].id;
	/** Bob's own setting for the first tile, written through the API. */
	const bobSets = async (status: string) => {
		const res = await bobCtx.request.put(`/api/tables/${game.id}/tone/${topicID}`, { data: { status } });
		expect(res.ok(), `bob sets ${status}`).toBeTruthy();
	};
	return { alice, bobSets, openBob, aliceCtx, gameID: game.id as number, topicID };
}

const isPut = (r: { request(): { method(): string }; url(): string }) =>
	r.request().method() === 'PUT' && /\/tone\/\d+$/.test(r.url());
const tile = (page: Page) => page.locator('.tone-tile').first();
const floorArrow = (page: Page) => tile(page).locator('.tone-tile-floor');

/**
 * Waits for the page to have drawn what a tone request brought it: the arrow's absence means nothing before
 * that. Call it before the write, and await what it returns after.
 */
function drawnAnswer(page: Page, matches: (r: Response) => boolean | Promise<boolean>) {
	const answered = page.waitForResponse(matches);
	return async () => {
		await (await answered).finished();
		await afterTwoFrames(page);
	};
}

/** The page's own read of its view, once it says the other players hold the first tile at `floor`. */
const toneRead = (page: Page, topicID: number, floor: string) =>
	drawnAnswer(page, async (r) => {
		if (r.request().method() !== 'GET' || !/\/tone$/.test(r.url())) return false;
		const { topics } = (await r.json()) as { topics: { id: number; floor_status: string }[] };
		return topics.some((t) => t.id === topicID && t.floor_status === floor);
	});

test('a tile someone raised wears the arrow, can be raised further, and comes back down to their level, never below', async ({
	browser,
}) => {
	const { alice, bobSets } = await setup(browser);
	await expect(tile(alice)).toHaveAttribute('data-status', 'default');
	await expect(floorArrow(alice)).toHaveCount(0);

	// Bob raises it. Alice's tile follows live, and so does the arrow, because her
	// client fetches her own view (her floor) when someone else writes.
	await bobSets('avoid_detail');
	await expect(tile(alice)).toHaveAttribute('data-status', 'avoid_detail');
	await expect(floorArrow(alice)).toHaveCount(1);

	// She can take it on up to Never: her own Never over Bob's Avoid detail has no arrow.
	// Wait for that write to land, or the next wait could catch its answer instead.
	const toNever = alice.waitForResponse(isPut);
	await tile(alice).click();
	await toNever;
	await expect(tile(alice)).toHaveAttribute('data-status', 'never');
	await expect(floorArrow(alice)).toHaveCount(0);

	// And the next tap comes back to Bob's level, not to grey.
	const put = alice.waitForResponse(isPut);
	await tile(alice).click();
	await expect(tile(alice)).toHaveAttribute('data-status', 'avoid_detail');
	await expect(floorArrow(alice)).toHaveCount(1);
	const answer = await (await put).json();
	expect(answer).toMatchObject({ status: 'avoid_detail', own_status: 'default', floor_status: 'avoid_detail' });

	// Alice holds nothing of her own now, so when Bob lowers his, the tile drops.
	await bobSets('default');
	await expect(tile(alice)).toHaveAttribute('data-status', 'default');
	await expect(floorArrow(alice)).toHaveCount(0);
});

test('a tile under someone’s Never has nothing higher: it sends nothing, wiggles, and the key lights', async ({
	browser,
}) => {
	const { alice, bobSets } = await setup(browser);
	await bobSets('never');
	await expect(tile(alice)).toHaveAttribute('data-status', 'never');
	await expect(floorArrow(alice)).toHaveCount(1);

	const puts: string[] = [];
	alice.on('request', (req) => {
		if (req.method() === 'PUT' && /\/tone\/\d+$/.test(req.url())) puts.push(req.url());
	});
	const keyLine = alice.locator('.tone-legend-floor');
	await expect(keyLine).toHaveAttribute('data-lit', 'false');

	await tile(alice).click();
	await expect(keyLine).toHaveAttribute('data-lit', 'true');
	await expect(tile(alice)).toHaveAttribute('data-wiggle', 'true');
	// It settles again, and the tile is unchanged.
	await expect(keyLine).toHaveAttribute('data-lit', 'false', { timeout: 5_000 });
	await expect(tile(alice)).toHaveAttribute('data-status', 'never');
	expect(puts, 'no write for a tap that found nothing higher').toEqual([]);
});

test('a write hidden under a stricter setting moves your floor without moving the tile', async ({ browser }) => {
	const { alice, bobSets, topicID } = await setup(browser);

	// Alice holds Never. The tile is hers, so no arrow.
	const wrote = drawnAnswer(alice, (r) => isPut(r) && r.request().postDataJSON().status === 'never');
	await tile(alice).click();
	await tile(alice).click();
	await tile(alice).click();
	await wrote();
	await expect(tile(alice)).toHaveAttribute('data-status', 'never');
	await expect(floorArrow(alice)).toHaveCount(0);

	// Bob goes to Include: hidden under Alice's Never. Alice's tile stays; her floor
	// is now Include, which is below the tile, so there is still no arrow.
	const heardInclude = toneRead(alice, topicID, 'include');
	await bobSets('include');
	await heardInclude();
	await expect(tile(alice)).toHaveAttribute('data-status', 'never');
	await expect(floorArrow(alice)).toHaveCount(0);

	// Then Bob goes to Never too: the tile is the same, and now it is his as well.
	// Two Nevers are a tie: Alice's is as strict as his, so there is still no arrow.
	const heardNever = toneRead(alice, topicID, 'never');
	await bobSets('never');
	await heardNever();
	await expect(tile(alice)).toHaveAttribute('data-status', 'never');
	await expect(floorArrow(alice)).toHaveCount(0);
});

test('two Nevers lock no one: a tap clears yours and the arrow appears, the next finds nothing higher, and the other player takes the tile down', async ({
	browser,
}) => {
	const { alice, bobSets, openBob, topicID } = await setup(browser);
	const bob = await openBob();

	// Both hold Never: a tie. Alice taps up to it on her sheet. Bob's Never goes in through
	// the API, because the sheet cannot reach it: once Alice holds Never over his No opinion
	// his tap finds nothing higher. A tie is what the migration copied for every old Never,
	// and what two taps that cross on the wire leave; this stands in for both. Each sheet
	// refetches its own view when the other's write lands.
	await tile(alice).click();
	await tile(alice).click();
	await tile(alice).click();
	await expect(tile(alice)).toHaveAttribute('data-status', 'never');
	await expect(tile(bob)).toHaveAttribute('data-status', 'never'); // Alice's, over his nothing
	await expect(floorArrow(bob)).toHaveCount(1);
	const bobRefreshed = toneRead(bob, topicID, 'never');
	const aliceRefreshed = toneRead(alice, topicID, 'never');
	await bobSets('never');
	await Promise.all([bobRefreshed(), aliceRefreshed()]);
	// Neither sheet shows an arrow now: each one's own Never is as strict as the other's.
	await expect(floorArrow(alice)).toHaveCount(0);
	await expect(floorArrow(bob)).toHaveCount(0);

	// Alice taps: it wraps like any other top. Her own is cleared, the tile stays Never
	// (Bob still holds it), and now the arrow appears on her sheet: it is Bob's alone.
	const cleared = alice.waitForResponse(isPut);
	const bobHeardCleared = toneRead(bob, topicID, 'default');
	await tile(alice).click();
	expect(await (await cleared).json()).toMatchObject({
		status: 'never',
		own_status: 'default',
		floor_status: 'never',
	});
	await expect(tile(alice)).toHaveAttribute('data-status', 'never');
	await expect(floorArrow(alice)).toHaveCount(1);
	await bobHeardCleared();
	await expect(floorArrow(bob)).toHaveCount(0); // his is the only one left: nothing above it

	// Her next tap finds nothing higher: no write, the tile wiggles, the key lights.
	const puts: string[] = [];
	alice.on('request', (req) => {
		if (req.method() === 'PUT' && /\/tone\/\d+$/.test(req.url())) puts.push(req.url());
	});
	await tile(alice).click();
	await expect(alice.locator('.tone-legend-floor')).toHaveAttribute('data-lit', 'true');
	await expect(tile(alice)).toHaveAttribute('data-wiggle', 'true');
	await expect(alice.locator('.tone-legend-floor')).toHaveAttribute('data-lit', 'false', { timeout: 5_000 });
	expect(puts, 'no write for a tap that found nothing higher').toEqual([]);

	// Bob taps his: the last holder lets go, and the tile drops for both.
	const dropped = bob.waitForResponse(isPut);
	await tile(bob).click();
	expect(await (await dropped).json()).toMatchObject({
		status: 'default',
		own_status: 'default',
		floor_status: 'default',
	});
	await expect(tile(bob)).toHaveAttribute('data-status', 'default');
	await expect(tile(alice)).toHaveAttribute('data-status', 'default');
	await expect(floorArrow(alice)).toHaveCount(0);
});
