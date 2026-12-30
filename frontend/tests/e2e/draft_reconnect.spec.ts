import { test, expect, type Page } from './fixtures';
import { afterTwoFrames, cleanupGameAfterEach, expectHeading, tableTitle, visitTable, watchFrames } from './helpers';
import { playerContext, seedGame } from './helpers/endgame';
import { closeContextsAfterEach, runScene, seedWarGame, type WarGame, type Who } from './helpers/make_war';
import { bringBack, cutSocket, holdReads, openSockets, watchSockets } from './helpers/sockets';

// What a watcher sees of the focus player's half-filled form is a broadcast draft, which the server
// keeps no copy of (lib/plans/turnDraft.ts). A phone that slept through a turn change still holds the last
// draft it heard, and must not draw it on the next turn. Each case cuts carol's socket for real
// (helpers/sockets.ts) and makes the moves over the API while the phone is quiet. The scene setup
// form also holds state of its own (picks, an idea walk), which must belong to the turn it was mounted
// for: its cases are at the foot.

const track = cleanupGameAfterEach();
closeContextsAfterEach();

const PHONE = { width: 375, height: 812 };

/** Seeds three players, alice holding the focus, and opens alice's page and carol's, whose socket can be cut. */
async function table(browser: import('@playwright/test').Browser) {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	const alice = await g.ctx.alice.newPage();
	const carol = await g.ctx.carol.newPage();
	await carol.clock.install();
	await watchSockets(carol);
	await carol.addInitScript(() => {
		const w = window as unknown as { __resyncs: number };
		w.__resyncs = 0;
		window.addEventListener('uneasy:table.resynced', () => w.__resyncs++);
	});
	return { g, alice, carol };
}

async function open(g: WarGame, alice: Page, carol: Page) {
	await visitTable(alice, g.gameID);
	await visitTable(carol, g.gameID);
	await expect.poll(() => openSockets(carol)).toBe(1);
}

/**
 * carol's socket goes, and alice puts her phone down too: left open, her page would send a fresh
 * draft when her turn came round again, which could reach carol and hide the one she held.
 */
async function bothSleep(alice: Page, carol: Page) {
	await cutSocket(carol);
	await alice.close();
}

/** Brings carol's socket back and waits until her page has read the table again. */
async function wake(carol: Page) {
	await bringBack(carol);
	await expect
		.poll(() => carol.evaluate(() => (window as unknown as { __resyncs: number }).__resyncs), { timeout: 15_000 })
		.toBeGreaterThan(0);
	await afterTwoFrames(carol);
}

/** `who` sets and ends their turn's scene, over the API. */
async function playTurn(g: WarGame, who: Who) {
	const api = g.ctx[who].request;
	const scene = await api.post(`/api/tables/${g.gameID}/scenes`, {
		data: { situation: 'A quiet moment.', location_custom: 'The Orangery', time_elapsed: 'days', present_peer_ids: [] },
	});
	expect(scene.status(), `${who}'s scene: ${await scene.text()}`).toBe(201);
	const end = await api.post(`/api/tables/${g.gameID}/end-scene`, { data: { record_line: 'The scene closes.' } });
	expect(end.status(), `${who} ends the scene: ${await end.text()}`).toBe(200);
}

async function pass(g: WarGame, who: Who) {
	const res = await g.ctx[who].request.post(`/api/tables/${g.gameID}/pass-focus`);
	expect(res.ok(), `${who} passes: ${await res.text()}`).toBeTruthy();
}

const CASUS = 'Casus belli, opening move, rally cry, et cetera';
const NOTES = 'The border has been insulted once too often.';
// The row, not the form's "Prepare Make War" button. Not anchored at the start: the row's name opens
// with the rank mark's words on the screen of a player the plan would lift.
const warRow = (page: Page) => page.getByRole('button', { name: /Make War By vote/ });

/** alice opens Make War with bob picked; carol's copy shows it. */
async function aliceFillsInWar(alice: Page, carol: Page) {
	await alice.getByText('Make War', { exact: true }).click();
	await alice.getByRole('button', { name: 'bob', exact: true }).click();
	await alice.getByPlaceholder(CASUS).fill(NOTES);
	await expect(carol.getByPlaceholder(CASUS)).toHaveValue(NOTES);
}

test('a preparation draft is not drawn on the next player’s turn', async ({ browser }) => {
	const { g, alice, carol } = await table(browser);
	await runScene(g);
	await open(g, alice, carol);
	await aliceFillsInWar(alice, carol);

	await bothSleep(alice, carol);
	await pass(g, 'alice');
	await playTurn(g, 'bob'); // bob is now at his own preparation step
	await wake(carol);

	await expectHeading(carol, /bob/);
	await expect(warRow(carol)).toHaveAttribute('aria-expanded', 'false');
	await expect(carol.getByPlaceholder(CASUS)).toHaveCount(0);
});

test('a preparation draft is not drawn on the same player’s later turn', async ({ browser }) => {
	const { g, alice, carol } = await table(browser);
	await runScene(g);
	await open(g, alice, carol);
	await aliceFillsInWar(alice, carol);

	await bothSleep(alice, carol);
	await pass(g, 'alice');
	await playTurn(g, 'bob');
	await pass(g, 'bob');
	await playTurn(g, 'carol');
	await pass(g, 'carol');
	await playTurn(g, 'alice'); // alice is at her preparation step again
	await wake(carol);

	await expectHeading(carol, /alice/);
	await expect(warRow(carol)).toHaveAttribute('aria-expanded', 'false');
	await expect(carol.getByPlaceholder(CASUS)).toHaveCount(0);
});

test('a preparation draft stays on a phone that wakes on the same turn', async ({ browser }) => {
	const { g, alice, carol } = await table(browser);
	await runScene(g);
	await open(g, alice, carol);
	await aliceFillsInWar(alice, carol);

	await bothSleep(alice, carol);
	await wake(carol);

	await expect(warRow(carol)).toHaveAttribute('aria-expanded', 'true');
	await expect(carol.getByPlaceholder(CASUS)).toHaveValue(NOTES);
});

const PLACE = 'Another location';
const SITUATION = 'The situation';

/** alice half fills in her scene; carol's copy shows it. */
async function aliceFillsInScene(alice: Page, carol: Page) {
	await alice.getByLabel(PLACE).fill('The Orangery');
	await alice.getByLabel(SITUATION).fill('Rain on the glass.');
	await expect(carol.getByLabel(PLACE)).toHaveValue('The Orangery');
	await expect(carol.getByLabel(SITUATION)).toHaveValue('Rain on the glass.');
}

test('a scene setup draft is not drawn on the next player’s turn', async ({ browser }) => {
	const { g, alice, carol } = await table(browser);
	await open(g, alice, carol);
	await aliceFillsInScene(alice, carol);

	await bothSleep(alice, carol);
	await playTurn(g, 'alice');
	await pass(g, 'alice'); // bob is now setting his scene
	await wake(carol);

	await expectHeading(carol, /bob/);
	await expect(carol.getByLabel(PLACE)).toHaveValue('');
	await expect(carol.getByLabel(SITUATION)).toHaveValue('');
});

test('a scene setup draft is not drawn on the same player’s later turn', async ({ browser }) => {
	const { g, alice, carol } = await table(browser);
	await open(g, alice, carol);
	await aliceFillsInScene(alice, carol);

	await bothSleep(alice, carol);
	await playTurn(g, 'alice');
	await pass(g, 'alice');
	await playTurn(g, 'bob');
	await pass(g, 'bob');
	await playTurn(g, 'carol');
	await pass(g, 'carol'); // alice is setting a scene again
	await wake(carol);

	await expectHeading(carol, /alice/);
	await expect(carol.getByLabel(PLACE)).toHaveValue('');
	await expect(carol.getByLabel(SITUATION)).toHaveValue('');
});

test('a scene setup draft stays on a phone that wakes on the same turn', async ({ browser }) => {
	const { g, alice, carol } = await table(browser);
	await open(g, alice, carol);
	await aliceFillsInScene(alice, carol);

	await bothSleep(alice, carol);
	await wake(carol);

	await expect(carol.getByLabel(PLACE)).toHaveValue('The Orangery');
	await expect(carol.getByLabel(SITUATION)).toHaveValue('Rain on the glass.');
});

// Not a reconnect: the load that brings the Main Event's first row is still out when the focus
// player's first draft arrives, and a live load holds no events back.
test('a draft that arrives while the Main Event’s opening load is out is kept', async ({ browser }) => {
	const names = ['alice', 'bob', 'carol', 'dave'];
	const { game_id: id } = await seedGame({ phase: 'prologue_closing', players: names });
	track(id);
	const seats = await Promise.all(names.map((n) => playerContext(browser, n)));
	const [, , carolCtx, daveCtx] = seats;
	const dave = await daveCtx.newPage(); // the seed gives dave the first turn
	const carol = await carolCtx.newPage();
	const state = await holdReads(carol, new RegExp(`/api/tables/${id}/state$`));
	const frames = watchFrames(carol);
	await visitTable(dave, id);
	await visitTable(carol, id);
	await expect(tableTitle(carol)).toHaveText('Prologue · Closing');

	// The last player to ready starts the Main Event; only that load is held.
	for (const [i, seat] of seats.entries()) {
		if (i === seats.length - 1) state.arm(true);
		const ready = await seat.request.post(`/api/tables/${id}/prologue/closing-ready`, { data: { ready: true } });
		expect(ready.ok(), `closing-ready: ${await ready.text()}`).toBeTruthy();
	}
	await expect.poll(() => state.held()).toBe(1);
	await dave.getByLabel(PLACE).fill('The Orangery');
	// carol draws no form until her load is in, so her socket says the draft has reached her.
	await expect.poll(() => frames.some((f) => f.includes('scene_setup.draft') && f.includes('The Orangery'))).toBe(true);
	await afterTwoFrames(carol);
	await expect(tableTitle(carol), 'her load is still out').not.toHaveText(/^Row/);

	state.arm(false);
	state.release();
	await expect(tableTitle(carol)).toHaveText(/^Row\s+1/);
	await expect(carol.getByLabel(PLACE)).toHaveValue('The Orangery');

	await Promise.all(seats.map((c) => c.close()));
});

// The form's own state. Its ideas are asked for when it is mounted, and its picks live only in it, so
// there is one form to each turn (lib/plans/turnDraft.ts, sceneTurnKey). Row 3 is an open row, which the two
// noted peers give more than one idea, so there is a reroll.

const form = (page: Page) => page.locator('.scene-setup');
const idea = (page: Page) => form(page).locator('.idea:not(.ghost)');
const reroll = (page: Page) => form(page).getByRole('button', { name: 'Another scene idea' });
const holding = (page: Page) => form(page).getByRole('checkbox').first();
const days = (page: Page) => form(page).getByRole('button', { name: 'Days later' });

const seated: import('@playwright/test').BrowserContext[] = [];
test.afterEach(async () => {
	for (const c of seated.splice(0)) await c.close().catch(() => {});
});

/** Three players at row 3, alice to set the scene, on a table with two noted peers. */
async function openRow(browser: import('@playwright/test').Browser): Promise<WarGame> {
	const { game_id: id } = await seedGame({ phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: 3 });
	track(id);
	const [alice, bob, carol] = await Promise.all(['alice', 'bob', 'carol'].map((n) => playerContext(browser, n)));
	seated.push(alice, bob, carol);
	for (const [name, note] of [
		['Captain Vell', 'Owes the crown a ship.'],
		['Brother Ansel', 'Speaks for the chapter house.'],
	]) {
		const res = await alice.request.post(`/api/dev/tables/${id}/assets`, {
			data: { asset_type: 'peer', name, marginalia: [note] },
		});
		expect(res.ok(), `add ${name}: ${await res.text()}`).toBeTruthy();
	}
	// The ids, plan and reveal of a WarGame go unused: playTurn and pass need only the contexts.
	return { gameID: id, ids: { alice: 0, bob: 0, carol: 0 }, ctx: { alice, bob, carol }, planID: 0, revealID: 0 };
}

async function sleeper(g: WarGame, who: Who) {
	const page = await g.ctx[who].newPage();
	await page.clock.install();
	await watchSockets(page);
	await page.addInitScript(() => {
		const w = window as unknown as { __resyncs: number };
		w.__resyncs = 0;
		window.addEventListener('uneasy:table.resynced', () => w.__resyncs++);
	});
	const ideaReads = { n: 0 };
	page.on('request', (r) => {
		if (r.url().endsWith('/scene-ideas')) ideaReads.n++;
	});
	await visitTable(page, g.gameID);
	await expect.poll(() => openSockets(page)).toBe(1);
	return { page, ideaReads };
}

/** alice picks a holding and a time, on the idea her reroll lands on. Returns that idea. */
async function alicePicks(page: Page) {
	await expect(idea(page)).toContainText('Set a scene');
	const first = await idea(page).innerText();
	for (let i = 0; i < 20 && (await idea(page).innerText()) === first; i++) await reroll(page).click();
	await holding(page).click();
	await days(page).click();
	await expect(holding(page)).toHaveAttribute('aria-checked', 'true');
	await expect(days(page)).toHaveAttribute('aria-pressed', 'true');
	const shown = await idea(page).innerText();
	expect(shown).not.toBe(first);
	return shown;
}

test('a phone that wakes from watching a scene setup to its own gets a scene idea and a reroll', async ({
	browser,
}) => {
	const g = await openRow(browser);
	const alice = await g.ctx.alice.newPage();
	await visitTable(alice, g.gameID);
	const carol = await sleeper(g, 'carol');
	await aliceFillsInScene(alice, carol.page);

	await bothSleep(alice, carol.page);
	await playTurn(g, 'alice');
	await pass(g, 'alice');
	await playTurn(g, 'bob');
	await pass(g, 'bob'); // carol is now setting her scene
	carol.ideaReads.n = 0;
	await wake(carol.page);

	await expectHeading(carol.page, /Your\s+move/);
	await expect(idea(carol.page)).toContainText('Set a scene');
	await expect(reroll(carol.page)).toBeVisible();
	await expect(reroll(carol.page)).not.toHaveAttribute('aria-disabled', 'true');
	await expect(carol.page.getByLabel(PLACE)).toHaveValue('');
	expect(carol.ideaReads.n, 'the ideas are asked for once on her turn').toBe(1);
});

test('the focus player’s picks and idea stay on a phone that wakes on the same turn', async ({ browser }) => {
	const g = await openRow(browser);
	const alice = await sleeper(g, 'alice');
	const shown = await alicePicks(alice.page);
	alice.ideaReads.n = 0;

	await cutSocket(alice.page);
	await wake(alice.page);

	await expect(holding(alice.page)).toHaveAttribute('aria-checked', 'true');
	await expect(days(alice.page)).toHaveAttribute('aria-pressed', 'true');
	await expect(idea(alice.page)).toHaveText(shown.trim());
	expect(alice.ideaReads.n, 'the walk is not fetched again').toBe(0);
});

test('a player who wakes on their own later scene setup starts it clean', async ({ browser }) => {
	const g = await openRow(browser);
	const alice = await sleeper(g, 'alice');
	await alicePicks(alice.page);
	alice.ideaReads.n = 0;

	await cutSocket(alice.page);
	// Played from another device while this one sleeps.
	for (const who of ['alice', 'bob', 'carol'] as const) {
		await playTurn(g, who);
		await pass(g, who);
	}
	await wake(alice.page);

	await expectHeading(alice.page, /Your\s+move/);
	await expect(holding(alice.page)).toHaveAttribute('aria-checked', 'false');
	await expect(days(alice.page)).toHaveAttribute('aria-pressed', 'false');
	await expect(idea(alice.page)).toContainText('Set a scene');
	expect(alice.ideaReads.n, 'a new turn asks for its ideas').toBe(1);
});
