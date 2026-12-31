import type { BrowserContext, Locator, Page } from '@playwright/test';
import { test, expect, request as pwRequest } from './fixtures';
import { cleanupGameAfterEach, reloadTable, visitTable } from './helpers';
import { playTurnScene } from './helpers/turn_scene';
import { E2E } from './baseUrl';

// The preparation step holds still (owner, 2026-12-31; DECISIONS "Preparing a plan"): opening a
// row shuts another, and the focus player's changes reach a watcher's screen, and what the
// viewer is looking at stays where it is. A watcher sees the focus player's open row and at
// most one more, the one they are reading.
//
// Chromium's own scroll anchoring is turned off: with it on, the browser hides some of the
// jumps these guard against, which not every engine would.

const track = cleanupGameAfterEach();
const PHONE = { width: 375, height: 664 };

async function seed() {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const res = await fixture.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: 3 },
	});
	expect(res.ok(), 'seed').toBeTruthy();
	const gameID = (await res.json()).game_id as number;
	track(gameID);
	await fixture.post('/api/dev/login?username=alice');
	await playTurnScene(fixture, gameID);
	await fixture.dispose();
	return gameID;
}

async function seat(ctx: BrowserContext, gameID: number, who: string): Promise<Page> {
	await ctx.request.post(`/api/dev/login?username=${who}`);
	const page = await ctx.newPage();
	await visitTable(page, gameID);
	await page.addStyleTag({ content: '* { overflow-anchor: none !important; }' });
	await expect(page.locator('.prep-rows .plan-row')).toHaveCount(12);
	return page;
}

const row = (page: Page, plan: string) => page.locator('.plan-row', { has: page.locator(`#plan-row-${plan}`) });
const head = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}\\b`) });
const topOf = (el: Locator) => el.evaluate((e) => e.getBoundingClientRect().top);

/** Scrolls the play pane so that `el`'s top is `from` pixels below the pane's. */
const scrollTo = (el: Locator, from: number) =>
	el.evaluate((e, from) => {
		const pane = e.closest('.scene-panel')!;
		pane.scrollBy(0, e.getBoundingClientRect().top - pane.getBoundingClientRect().top - from);
	}, from);

test('the focus player’s tapped row stays put, with another open above it', async ({ browser }) => {
	const gameID = await seed();
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	const page = await seat(ctx, gameID, 'alice');

	await head(page, 'Exchange Courtiers').click();
	await expect(page.locator('#plan-row-exchange_courtiers')).toBeVisible();
	const lower = head(page, 'Spread Rumors');
	await scrollTo(lower, 300);
	const before = await topOf(lower);
	await lower.click();
	await expect(page.locator('#plan-row-spread_rumors')).toBeVisible();
	await expect(page.locator('#plan-row-exchange_courtiers')).toHaveCount(0);
	expect(Math.abs((await topOf(lower)) - before)).toBeLessThan(1);
	await ctx.close();
});

test('picking a target inside a form holds the pressed row, as the one above it shuts', async ({ browser }) => {
	const gameID = await seed();
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	const page = await seat(ctx, gameID, 'alice');

	await head(page, 'Spread Rumors').click();
	const form = page.locator('#plan-row-spread_rumors');
	const targets = form.locator('.difficulty-row');
	await expect(form.locator('.plan-form')).toBeVisible();
	if ((await targets.count()) === 0) await form.getByRole('button', { name: /bob/i }).first().click();
	await expect(targets.nth(1)).toBeVisible();
	await targets.first().click();
	const lower = targets.last();
	await scrollTo(lower, 300);
	const before = await topOf(lower);
	await lower.click();
	await expect(lower).toHaveAttribute('aria-pressed', 'true');
	await expect.poll(async () => Math.abs((await topOf(lower)) - before)).toBeLessThan(1);
	await ctx.close();
});

test('a watcher’s reading stays put and stays open, its form blank, as the focus player moves on', async ({
	browser,
}) => {
	const gameID = await seed();
	const aliceCtx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	const bobCtx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	const alice = await seat(aliceCtx, gameID, 'alice');
	const bob = await seat(bobCtx, gameID, 'bob');
	const sent: string[] = [];
	bob.on('websocket', (ws) => ws.on('framesent', (f) => sent.push(String(f.payload))));

	await head(alice, 'Spread Propaganda').click();
	await alice.locator('#plan-row-spread_propaganda textarea').fill('Words the focus player typed.');
	const reading = bob.locator('#plan-row-spread_propaganda');
	await expect(reading.locator('textarea')).toHaveValue('Words the focus player typed.');

	// bob has scrolled into the row past its title.
	await scrollTo(reading.locator('p').first(), 0);
	const before = await topOf(reading.locator('p').first());

	// alice moves to a plan above it.
	await head(alice, 'Exchange Courtiers').click();
	await expect(bob.locator('#plan-row-exchange_courtiers')).toBeVisible();
	// Blank, and still blank as alice types on the plan they moved to.
	await alice.locator('#plan-row-exchange_courtiers textarea').fill('Words for another plan.');
	await expect(bob.locator('#plan-row-exchange_courtiers textarea')).toHaveValue('Words for another plan.');
	await expect(reading.locator('textarea')).toHaveValue('');
	expect(Math.abs((await topOf(reading.locator('p').first())) - before)).toBeLessThan(1);

	// Not reading the one alice leaves next, bob keeps their own and no third.
	await head(alice, 'Host Festivity').click();
	await expect(bob.locator('#plan-row-host_festivity')).toBeVisible();
	await expect(bob.locator('#plan-row-exchange_courtiers')).toHaveCount(0);
	await expect(reading).toBeVisible();

	// Opening another shuts it.
	await head(bob, 'Seek Answers').click();
	await expect(bob.locator('#plan-row-seek_answers')).toBeVisible();
	await expect(reading).toHaveCount(0);
	expect(sent.filter((f) => f.includes('prepare_plan.draft'))).toEqual([]);

	await aliceCtx.close();
	await bobCtx.close();
});

test('a watcher’s row with “About this plan” open is kept when the focus player leaves it', async ({ browser }) => {
	const gameID = await seed();
	const aliceCtx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	const bobCtx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	const alice = await seat(aliceCtx, gameID, 'alice');
	const bob = await seat(bobCtx, gameID, 'bob');

	await head(alice, 'Seek Answers').click();
	const seek = bob.locator('#plan-row-seek_answers');
	await seek.getByRole('button', { name: 'About this plan' }).click();
	await head(alice, 'Host Festivity').click();
	await expect(bob.locator('#plan-row-host_festivity')).toBeVisible();
	await expect(seek.locator('dl')).toBeVisible();

	// The row alice leaves next is one bob never read.
	await head(alice, 'Propose Duel').click();
	await expect(bob.locator('#plan-row-propose_duel')).toBeVisible();
	await expect(bob.locator('#plan-row-host_festivity')).toHaveCount(0);
	await expect(row(bob, 'seek_answers')).toHaveClass(/open/);

	await aliceCtx.close();
	await bobCtx.close();
});

test('a watcher part-way down a form that grows with the draft keeps their place', async ({ browser }) => {
	const gameID = await seed();
	const aliceCtx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	const bobCtx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	const alice = await seat(aliceCtx, gameID, 'alice');
	const bob = await seat(bobCtx, gameID, 'bob');

	await head(alice, 'Clandestinely Liaise').click();
	const theirs = bob.locator('#plan-row-clandestinely_liaise');
	const details = theirs.locator('label.form-label');
	await scrollTo(details, 0);
	const before = await topOf(details);
	const height = () => theirs.evaluate((e) => e.getBoundingClientRect().height);
	const short = await height();

	// Picking a partner adds their peers above what bob is reading.
	await alice.locator('#plan-row-clandestinely_liaise').getByRole('button', { name: /bob/ }).first().click();
	await expect.poll(height).toBeGreaterThan(short + 40);
	await expect.poll(async () => Math.abs((await topOf(details)) - before)).toBeLessThan(1);

	// And moving to a plan above takes them away again, along with the form's picks.
	await head(alice, 'Exchange Courtiers').click();
	await expect(bob.locator('#plan-row-exchange_courtiers')).toBeVisible();
	expect(Math.abs((await topOf(details)) - before)).toBeLessThan(1);

	await aliceCtx.close();
	await bobCtx.close();
});

test('a watcher keeps a title the top edge has partly cut off where it is', async ({ browser }) => {
	const gameID = await seed();
	const aliceCtx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	const bobCtx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	const alice = await seat(aliceCtx, gameID, 'alice');
	const bob = await seat(bobCtx, gameID, 'bob');

	await head(alice, 'Seek Answers').click();
	await expect(bob.locator('#plan-row-seek_answers')).toBeVisible();
	const title = head(bob, 'Seek Answers');
	await scrollTo(title, -30);
	const before = await topOf(title);

	await head(alice, 'Host Festivity').click();
	await expect(bob.locator('#plan-row-host_festivity')).toBeVisible();
	await expect(bob.locator('#plan-row-seek_answers')).toHaveCount(0);
	expect(Math.abs((await topOf(title)) - before)).toBeLessThan(1);

	await aliceCtx.close();
	await bobCtx.close();
});

test('pressing into a text box near the foot keeps the browser’s scroll to it', async ({ browser }) => {
	const gameID = await seed();
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	const page = await seat(ctx, gameID, 'alice');

	await head(page, 'Seek Answers').click();
	const label = page.locator('#plan-row-seek_answers label.form-label');
	const box = label.locator('textarea');
	const pane = page.locator('.scene-panel');
	const footOf = (el: Locator) => el.evaluate((e) => e.getBoundingClientRect().bottom);

	// The label's words, with the box itself below the foot.
	await scrollTo(label, (await pane.evaluate((e) => e.clientHeight)) - 30);
	const at = (await label.boundingBox())!;
	await page.mouse.click(at.x + 20, at.y + 8);
	await expect(box).toBeFocused();
	// Past the frame a held press is corrected in.
	await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
	expect(await footOf(box)).toBeLessThanOrEqual(await footOf(pane));
	await ctx.close();
});

test('a watcher’s own tap is held, and their plan on screen beats an “About” left open below', async ({ browser }) => {
	const gameID = await seed();
	const aliceCtx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	const bobCtx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	const alice = await seat(aliceCtx, gameID, 'alice');
	const bob = await seat(bobCtx, gameID, 'bob');

	// A second plan below their first: the first shuts above it.
	await head(bob, 'Exchange Courtiers').click();
	const lower = head(bob, 'Seek Answers');
	await scrollTo(lower, 300);
	const before = await topOf(lower);
	await lower.click();
	await expect(bob.locator('#plan-row-exchange_courtiers')).toHaveCount(0);
	expect(Math.abs((await topOf(lower)) - before)).toBeLessThan(1);

	await head(alice, 'Host Festivity').click();
	await bob.locator('#plan-row-host_festivity').getByRole('button', { name: 'About this plan' }).click();
	// A press inside a row is corrected in the next frame: scroll once that has been.
	await bob.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
	await scrollTo(lower, 0);
	await head(alice, 'Propose Duel').click();
	await expect(bob.locator('#plan-row-propose_duel')).toBeVisible();
	await expect(bob.locator('#plan-row-seek_answers')).toBeVisible();
	await expect(bob.locator('#plan-row-host_festivity')).toHaveCount(0);

	await aliceCtx.close();
	await bobCtx.close();
});

test('preparing a plan doesn’t leave it open as the watcher’s own', async ({ browser }) => {
	const gameID = await seed();
	const aliceCtx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	const bobCtx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	await bobCtx.request.post('/api/dev/login?username=bob');
	const alice = await seat(aliceCtx, gameID, 'alice');
	const bob = await bobCtx.newPage();
	// Of what follows the preparation, bob hears only that it happened, so the turn stays put
	// (as when a delay vote falls through and the same step comes back).
	let preparing = false;
	await bob.routeWebSocket(/\/ws(\?.*)?$/, (ws) => {
		const server = ws.connectToServer();
		server.onMessage((message) => {
			if (!preparing) return ws.send(message);
			// A move arrives as one batch: keep only the event that clears the draft.
			const events = (JSON.parse(String(message)).payload?.events ?? []) as { type: string }[];
			const prepared = events.filter((e) => e.type === 'plan.prepared');
			if (prepared.length > 0) ws.send(JSON.stringify({ type: 'table.batch', payload: { events: prepared } }));
		});
	});
	await visitTable(bob, gameID);

	await head(alice, 'Seek Answers').click();
	const seek = bob.locator('#plan-row-seek_answers');
	await seek.getByRole('button', { name: 'About this plan' }).click();
	// bob's screen is inside the row, so what is at its top goes with the row: the next title,
	// the first thing to survive, is what stays.
	const next = head(bob, 'Chronicle Histories');
	await scrollTo(seek.locator('textarea'), 40);
	const before = await topOf(next);
	const seekHead = head(bob, 'Seek Answers');
	const height = () => seekHead.evaluate((e) => e.getBoundingClientRect().height);
	const short = await height();
	preparing = true;
	await alice.locator('#plan-row-seek_answers textarea').fill('Quietly.');
	await alice.getByRole('button', { name: 'Prepare to Seek Answers' }).click();
	// Its row is shut, so the head is all there is.
	await expect(head(bob, 'Seek Answers')).toContainText('Prepared by');
	await expect(seek).toHaveCount(0);
	// Less what its "Prepared by" line adds above: that arrives by its own read, afterwards.
	expect(Math.abs((await topOf(next)) - before - ((await height()) - short))).toBeLessThan(1);

	await aliceCtx.close();
	await bobCtx.close();
});

test('the focus player’s own draft, echoed back, scrolls nothing', async ({ browser }) => {
	const gameID = await seed();
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	const page = await seat(ctx, gameID, 'alice');
	let echoes = 0;
	page.on('websocket', (ws) =>
		ws.on('framereceived', (f) => (echoes += String(f.payload).includes('Echoed words') ? 1 : 0)),
	);
	await reloadTable(page);
	await expect(page.locator('.prep-rows .plan-row')).toHaveCount(12);
	await head(page, 'Seek Answers').click();
	await page.evaluate(() => {
		const w = window as unknown as { scrolls: number };
		w.scrolls = 0;
		const pane = document.querySelector('.scene-panel')!;
		const scrollBy = pane.scrollBy.bind(pane) as (o: ScrollToOptions) => void;
		pane.scrollBy = (o?: ScrollToOptions | number) => {
			w.scrolls++;
			scrollBy(o as ScrollToOptions);
		};
	});

	await page.locator('#plan-row-seek_answers textarea').fill('Echoed words');
	await expect.poll(() => echoes).toBeGreaterThan(0);
	// The echo is on the page's socket; give its handlers a frame.
	await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
	expect(await page.evaluate(() => (window as unknown as { scrolls: number }).scrolls)).toBe(0);
	await ctx.close();
});
