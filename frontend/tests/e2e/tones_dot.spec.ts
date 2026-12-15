import { test, expect, type Browser, type BrowserContext, type Page } from './fixtures';
import {
	afterTwoFrames,
	cleanupGameAfterEach,
	openPane,
	openTones,
	tableTitle,
	watchFrames,
	visitTable,
	reloadTable,
} from './helpers';
import { E2E } from './baseUrl';

// The blue dot on the Tones row of the chat header (migration 068). When one
// player changes a tone, the other player's Tones row wears the dot; opening the
// Tones sheet clears it for good (the server keeps the marker, so a reload leaves
// it clear). It does NOT roll up: the Chat tab's dot stays for messages only, and
// it never says who or what changed (tones are anonymous).
//
// Two players, so two browser contexts: cookies are shared across the tabs of one
// context, and one jar would make both pages the same player. Alice is on a phone
// (375px), where the Chat tab exists and could have taken the dot; Bob's window
// is wide.

const PHONE = { width: 375, height: 812 };
const WIDE = { width: 1280, height: 800 };

const track = cleanupGameAfterEach();
const opened: BrowserContext[] = [];
test.afterEach(async () => {
	for (const c of opened.splice(0)) await c.close().catch(() => {});
});

async function player(browser: Browser, who: string, viewport: { width: number; height: number }) {
	const ctx = await browser.newContext({ baseURL: E2E, viewport });
	opened.push(ctx);
	const login = await ctx.request.post(`/api/dev/login?username=${who}`);
	expect(login.ok(), `dev-login for ${who}`).toBeTruthy();
	return ctx;
}

const tonesRow = (page: Page) => page.getByRole('button', { name: /^Tones/ });
const tonesDot = (page: Page) => tonesRow(page).getByRole('img', { name: 'Tones changed' });
const chatTab = (page: Page) => page.getByRole('navigation', { name: 'Panes' }).getByRole('button', { name: 'Chat' });
const sheet = (page: Page) => page.getByRole('dialog');

/** Taps the first tone tile in the open sheet and waits for the server to take it. */
async function tapFirstTile(page: Page) {
	const put = page.waitForResponse((r) => r.request().method() === 'PUT' && /\/tone\/\d+$/.test(r.url()));
	await sheet(page).locator('.tone-tile').first().click();
	expect((await put).ok()).toBeTruthy();
}

async function setup(browser: Browser) {
	const aliceCtx = await player(browser, 'alice', PHONE);
	const bobCtx = await player(browser, 'bob', WIDE);
	const { game } = await (await aliceCtx.request.post('/api/tables')).json();
	track(game.id);
	const join = await bobCtx.request.post('/api/tables/join', { data: { join_code: game.join_code } });
	expect(join.ok(), 'bob joins by code').toBeTruthy();

	const alice = await aliceCtx.newPage();
	const aliceFrames = watchFrames(alice);
	const bob = await bobCtx.newPage();
	await Promise.all([visitTable(alice, game.id), visitTable(bob, game.id)]);
	await Promise.all([expect(tableTitle(alice)).toBeVisible(), expect(tableTitle(bob)).toBeVisible()]);
	return { gameID: game.id as number, alice, aliceFrames, bob };
}

test("another player's tone change lights the Tones row, not the Chat tab, and opening the sheet clears it for good", async ({
	browser,
}) => {
	const { alice, bob } = await setup(browser);

	// Alice is on Chat, where the row lives. Nothing has changed yet.
	await openPane(alice, 'Chat');
	await expect(tonesRow(alice)).toBeVisible();
	await expect(tonesDot(alice)).toHaveCount(0);

	// Bob changes a tone. Anonymous: Alice is told nothing but "something changed".
	await openTones(bob);
	await tapFirstTile(bob);

	await expect(tonesDot(alice)).toBeVisible();
	// It does not roll up: the Chat tab she is standing on wears no dot (a dot on it
	// means new messages, and there are none).
	await expect(chatTab(alice).getByRole('img')).toHaveCount(0);
	// Nor does the row say who or what: a dot and a word, no name.
	await expect(tonesRow(alice)).not.toContainText(/bob/i);

	// Bob's own change did not light his own dot, not now and not after a reload.
	await sheet(bob).getByRole('button', { name: 'Close' }).click();
	await expect(tonesDot(bob)).toHaveCount(0);
	await reloadTable(bob);
	await expect(tableTitle(bob)).toBeVisible();
	await expect(tonesDot(bob)).toHaveCount(0);

	// The dot is the server's, not a page's: a reload keeps it lit until she looks.
	await reloadTable(alice);
	await expect(tableTitle(alice)).toBeVisible();
	await openPane(alice, 'Chat');
	await expect(tonesDot(alice)).toBeVisible();

	// Opening the sheet is looking. The dot clears, and stays clear.
	const marked = alice.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/seen/tones'));
	await tonesRow(alice).click();
	expect((await marked).ok()).toBeTruthy();
	await sheet(alice).getByRole('button', { name: 'Close' }).click();
	await expect(tonesDot(alice)).toHaveCount(0);

	await reloadTable(alice);
	await expect(tableTitle(alice)).toBeVisible();
	await openPane(alice, 'Chat');
	await expect(tonesRow(alice)).toBeVisible();
	await expect(tonesDot(alice)).toHaveCount(0);
});

test('a tone that changes while the sheet is open leaves no dot behind, and a change after it closes lights it again', async ({
	browser,
}) => {
	const { alice, bob } = await setup(browser);
	await openPane(alice, 'Chat');
	await openTones(bob);

	// Alice has the sheet open while Bob changes a tone.
	await openTones(alice);
	const marked = alice.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/seen/tones'));
	await tapFirstTile(bob);
	expect((await marked).ok(), 'the open sheet reports what it is showing').toBeTruthy();

	await sheet(alice).getByRole('button', { name: 'Close' }).click();
	await expect(tonesDot(alice)).toHaveCount(0);
	await reloadTable(alice);
	await expect(tableTitle(alice)).toBeVisible();
	await openPane(alice, 'Chat');
	await expect(tonesRow(alice)).toBeVisible();
	await expect(tonesDot(alice)).toHaveCount(0);

	// A change after she has closed it is new again.
	await tapFirstTile(bob);
	await expect(tonesDot(alice)).toBeVisible();
	await expect(chatTab(alice).getByRole('img')).toHaveCount(0);
});

test("Alice's own change lights nobody but the other player, and her own dot stays dark", async ({ browser }) => {
	const { alice, bob } = await setup(browser);
	await openPane(alice, 'Chat');
	await openTones(alice);
	await tapFirstTile(alice);
	await sheet(alice).getByRole('button', { name: 'Close' }).click();
	await expect(tonesDot(alice)).toHaveCount(0);

	await expect(tonesDot(bob)).toBeVisible();
	await reloadTable(alice);
	await expect(tableTitle(alice)).toBeVisible();
	await openPane(alice, 'Chat');
	await expect(tonesRow(alice)).toBeVisible();
	await expect(tonesDot(alice)).toHaveCount(0);
});

test("Alice adds a topic and closes the sheet before the answer comes back: her own add's broadcast does not light her dot", async ({
	browser,
}) => {
	const { alice, aliceFrames, bob } = await setup(browser);
	await openPane(alice, 'Chat');
	await openTones(alice);

	// The server takes the add and broadcasts it at once; the answer to Alice's own
	// POST is held back, as a slow connection would. So the broadcast reaches her
	// page first, while the sheet is already shut. That is the order that used to
	// leave her own dot lit.
	await alice.route(/\/tables\/\d+\/tone$/, async (route) => {
		if (route.request().method() !== 'POST') return route.fallback();
		const res = await route.fetch();
		await new Promise((r) => setTimeout(r, 600));
		await route.fulfill({ response: res });
	});

	const toneEvents = () => aliceFrames.filter((f) => f.includes('"tone.updated"')).length;
	const toneEventsBefore = toneEvents();
	await sheet(alice).getByLabel('Add a custom topic').fill('Ferries');
	const posted = alice.waitForResponse((r) => r.request().method() === 'POST' && /\/tone$/.test(r.url()));
	await sheet(alice).getByRole('button', { name: 'Add' }).click();
	// Escape, not the ×: the add row sits at the foot of a scrolled sheet, where the
	// sticky legend lies over the ×.
	await alice.keyboard.press('Escape');
	await expect(sheet(alice)).toHaveCount(0);
	await posted;

	await expect(tonesDot(bob)).toBeVisible(); // Bob is told something changed
	// Alice was told too: her own copy of the broadcast has reached her page (and, with her
	// answer held back, it came first). What is left is her page acting on both.
	await expect.poll(toneEvents, { message: "alice's copy of the tone event" }).toBeGreaterThan(toneEventsBefore);
	await afterTwoFrames(alice);
	await expect(tonesDot(alice)).toHaveCount(0);
	await reloadTable(alice);
	await expect(tableTitle(alice)).toBeVisible();
	await openPane(alice, 'Chat');
	await expect(tonesRow(alice)).toBeVisible();
	await expect(tonesDot(alice)).toHaveCount(0);
});
