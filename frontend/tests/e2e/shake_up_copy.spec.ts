import { test, expect, type Page } from './fixtures';
import { cleanupGameAfterEach, stepHeading, visitTable } from './helpers';
import { playerContext, seedGame } from './helpers/endgame';
import { expectFadeSound, fadeOf, shot } from './helpers/fadeAudit';
import { pingRow, pingRowLevel } from './helpers/pingRow';

// Round 16: every player sees one screen in the Shake-Up. The player the game waits on has their own
// live screen; everyone else sees an inert copy of the FIRST waiting player's, drawn as them and muted
// as a whole (30% grey, 80% opacity)
// (ShakeUpView's screenPlayerID). A copy must send nothing however it is poked. Round 21 (sealed
// rounds): a reactor who has picked keeps THEIR OWN screen (green "Ready", −/+ shut) and never gets a
// copy of the next one; a copy never draws another player's open pick. (Each step's markup is compared
// in phases/shakeUpCopy.test.ts; this is the browser half.)

const track = cleanupGameAfterEach();
// The space from the row's rule to the who-line, the same in every phase (helpers/pingRow.ts).
const PHASE_GAP = 16;

/** Every write this tab sends to the server: the Shake-Up has no draft to relay, so a copy sends none.
 *  (The tab's presence heartbeat, POST .../activity, is the page's own and is left out.) */
function recordWrites(page: Page): string[] {
	const sent: string[] = [];
	page.on('request', (r) => {
		if (r.method() !== 'GET' && r.url().includes('/api/') && !r.url().endsWith('/activity'))
			sent.push(`${r.method()} ${new URL(r.url()).pathname}`);
	});
	return sent;
}

/** The "Token pools" heading's colour. It sits in the screen's frame, outside the open step, so it needs a
 *  switch of its own. It is drawn only while no spend is open. */
const poolsColour = (page: Page) =>
	page.locator('.tokens-panel .sub-heading').evaluate((el) => getComputedStyle(el).color);

/** The space between the rules and the token pools, which are two flex items of the screen. The copy's
 *  switch is `display: contents`, so the gap must survive the fade being put on its children. */
const poolsGap = (page: Page) =>
	page.evaluate(() => {
		const above = document.querySelector('.shake-up .rules')!.getBoundingClientRect();
		const pools = document.querySelector('.shake-up .tokens-panel')!.getBoundingClientRect();
		return Math.round(pools.top - above.bottom);
	});

async function open(browser: import('@playwright/test').Browser, step: 'spending' | 'rolling', tokens: number) {
	const seeded = await seedGame({
		phase: 'shake_up',
		players: ['alice', 'bob', 'carol'],
		shake_up_tokens: tokens,
		shake_up_step: step,
	});
	track(seeded.game_id);
	const ctxs = Object.fromEntries(
		await Promise.all(['alice', 'bob', 'carol'].map(async (n) => [n, await playerContext(browser, n)] as const)),
	);
	const st = await (await ctxs.alice.request.get(`/api/tables/${seeded.game_id}/shake-up`)).json();
	const nameOf = (id: number) => seeded.players.find((p) => p.id === id)!.display_name;
	const pages: Record<string, Page> = {};
	const writes: Record<string, string[]> = {};
	for (const n of Object.keys(ctxs)) {
		pages[n] = await ctxs[n].newPage();
		writes[n] = recordWrites(pages[n]);
		await visitTable(pages[n], seeded.game_id);
	}
	const state = async () => (await ctxs.alice.request.get(`/api/tables/${seeded.game_id}/shake-up`)).json();
	return {
		id: seeded.game_id,
		st,
		nameOf,
		pages,
		writes,
		state,
		ctxs,
		close: () => Promise.all(Object.values(ctxs).map((c) => c.close())),
	};
}

test("a watcher's copy of the announce step is the spender's form and announces nothing", async ({ browser }) => {
	const g = await open(browser, 'spending', 2);
	const spender = g.nameOf(g.st.current_actor);
	const watchers = Object.keys(g.pages).filter((n) => n !== spender);
	const watcher = g.pages[watchers[0]];

	const copy = watcher.locator('[data-watching="true"]');
	const form = copy.locator('.announce-form');
	await expect(form.getByText('Pick one option. It costs one token.')).toHaveCount(0); // the deleted line (2026-12-03)
	await expect(form.getByRole('group', { name: 'Option to spend a token on' })).toBeVisible();
	await shot(watcher, 'shakeup-announce-watcher');
	await shot(g.pages[spender], 'shakeup-announce-actor');
	await expectFadeSound(watcher);
	await expect(g.pages[spender].locator('[data-watching="true"]')).toHaveCount(0); // the spender's own is live
	// "Ping me when it's my move" is the watcher's alone (watcher_ping_row.spec.ts; this headless browser's push is off),
	// level with the step under it like every other phase's.
	await expect(pingRow(watcher)).toBeVisible();
	await expect(pingRow(g.pages[spender])).toHaveCount(0);
	expect(await pingRowLevel(watcher)).toEqual({ dx: 0, gap: PHASE_GAP });

	// Poke every control in the copy, with force: nothing is picked, nothing is sent.
	for (const chip of await form.getByRole('button').all()) await chip.click({ force: true });
	await expect(form.locator('[aria-pressed="true"]')).toHaveCount(0);
	await form.getByRole('button', { name: /^Announce/ }).click({ force: true });
	expect((await g.state()).open_spend, 'a watcher announces nothing').toBeUndefined();
	expect(g.writes[watchers[0]], 'a watcher sends nothing').toEqual([]);

	// The spender's own tab does write (so the empty list above means something).
	await g.pages[spender].getByRole('button', { name: /^Bump up a rank/ }).click();
	await g.pages[spender].getByRole('button', { name: /^Announce/ }).click();
	await expect.poll(async () => (await g.state()).open_spend?.spend.player_id).toBe(g.st.current_actor);
	expect(g.writes[spender].length).toBeGreaterThan(0);
	await g.close();
});

test('the reaction window: a copy for the spender, a picked reactor keeps their own screen, and nothing sent by a copy', async ({
	browser,
}) => {
	const g = await open(browser, 'spending', 2);
	const spenderName = g.nameOf(g.st.current_actor);
	const [reactA, reactB] = Object.keys(g.pages).filter((n) => n !== spenderName);
	const spender = g.pages[spenderName];
	await spender.getByRole('button', { name: /^Bump up a rank/ }).click();
	await spender.getByRole('button', { name: /^Announce/ }).click();

	// Both reactors are owed, each on their own live screen; the spender sees a copy of the first one's.
	await expect(g.pages[reactA].locator('.spend-panel')).toBeVisible();
	await expect(g.pages[reactB].locator('.spend-panel')).toBeVisible();
	await expect(g.pages[reactA].locator('[data-watching="true"]')).toHaveCount(0);
	const copy = spender.locator('[data-watching="true"] .spend-panel');
	await expect(copy).toBeVisible();
	// In the reactor's words and drawn as the reactor: their controls, not the spender's own screen.
	await expect(copy.getByRole('button', { name: 'Let it stand' })).toBeVisible();
	await expect(copy.locator('.react-controls')).toBeVisible();
	expect((await g.state()).open_spend.pending_reactor_ids).toHaveLength(2);

	// Every control in the copy says it is inert (−/+ carry an aria-disabled of their own, which copyGuard
	// would otherwise leave as "false").
	await expect(copy.getByRole('button', { name: 'Increase the move by 1' })).toHaveAttribute('aria-disabled', 'true');
	await expect(copy.getByRole('button', { name: 'Decrease the move by 1' })).toHaveAttribute('aria-disabled', 'true');

	// The spender pokes the copy's buttons: nothing is picked, nothing is sent after the announce.
	const sentBefore = g.writes[spenderName].length;
	for (const name of ['Increase the move by 1', 'Decrease the move by 1', /^Let it stand|^Raise|^Counteract/]) {
		await copy.getByRole('button', { name }).first().click({ force: true });
	}
	expect((await g.state()).open_spend.pending_reactor_ids, 'a copy picks nothing').toHaveLength(2);
	expect(g.writes[spenderName].length, 'a copy sends nothing').toBe(sentBefore);

	// reactA picks. The game still waits on reactB, but reactA KEEPS THEIR OWN screen (R21-155): the green
	// "Ready ✓ (tap to undo)", −/+ shut, not a grey copy of reactB's.
	const a = g.pages[reactA];
	await a.getByRole('button', { name: 'Let it stand' }).click();
	await expect(a.getByRole('button', { name: 'Ready ✓ (tap to undo)' })).toBeVisible();
	await shot(a, 'shakeup-picked-reactor');
	await expect(a.locator('.shake-up [data-watching="true"]')).toHaveCount(0);
	// Their screen is their own all the way up: the page's heading is not faded either, and they get no
	// "Ping me" row (it is for a viewer looking at a copy), while the spender, who is looking at one, does.
	await expect(a.locator('[data-watching="true"]')).toHaveCount(0);
	expect(await fadeOf(stepHeading(a).locator('.label, .step-label, .step-text').first())).toEqual({
		filter: 'none',
		opacity: '1',
	});
	await expect(pingRow(a)).toHaveCount(0);
	await expect(pingRow(spender)).toBeVisible();
	await expect(a.getByRole('button', { name: 'Increase the move by 1' })).toBeDisabled();
	// The spender's copy moves on to reactB's screen: reactA's pick is on none of it.
	// The who-line drops reactA first: until it does, the copy may not have moved, and "nothing of reactA's
	// is shown" would be true of a page that has not heard of the pick.
	await expect(stepHeading(spender)).toContainText(`Waiting on ${reactB}.`);
	await expect(spender.locator('[data-watching="true"] .react-controls')).toBeVisible();
	await expect(spender.getByText('Ready ✓')).toHaveCount(0);
	await expect(spender.getByText('You picked')).toHaveCount(0);
	const sp0 = (await (await g.ctxs[spenderName].request.get(`/api/tables/${g.id}/shake-up`)).json()).open_spend;
	expect(sp0.my_pick, 'the spender holds no pick').toBeNull();
	expect(JSON.stringify(sp0.rounds ?? []), 'no revealed round yet').toBe('[]');
	expect(sp0.picked_ids).toHaveLength(1);

	// reactB watches nothing of reactA's pick either: their own screen is live and shows no "Ready".
	// (reactB's own who-line stops naming reactA once the pick has reached their page.)
	await expect(stepHeading(g.pages[reactB])).toHaveText(/^Your\s+move\.\s/);
	await expect(g.pages[reactB].getByText('Ready ✓')).toHaveCount(0);
	await expect(g.pages[reactB].locator('.shake-up [data-watching="true"]')).toHaveCount(0);

	// reactA's tab pokes nothing it shouldn't: the green button is its own, and undoing is a real write.
	const writesA = g.writes[reactA].length;
	await a.getByRole('button', { name: 'Ready ✓ (tap to undo)' }).click();
	await expect(a.getByRole('button', { name: 'Let it stand' })).toBeVisible();
	expect(g.writes[reactA].length, 'undo is one write').toBe(writesA + 1);
	expect((await g.state()).open_spend.picked_ids).toHaveLength(0);
	await g.close();
});

test('once the window closes the cost is fixed: a watcher with tokens gets a plain copy of the pay screen, and a late pick is refused', async ({
	browser,
}) => {
	const g = await open(browser, 'spending', 3);
	const spenderName = g.nameOf(g.st.current_actor);
	const [reactA, reactB] = Object.keys(g.pages).filter((n) => n !== spenderName);
	const spender = g.pages[spenderName];
	await spender.getByRole('button', { name: /^Bump up a rank/ }).click();
	await spender.getByRole('button', { name: /^Announce/ }).click();
	const a = g.pages[reactA];
	await a.getByRole('button', { name: 'Increase the move by 1' }).click();
	await a.getByRole('button', { name: 'Raise by 1' }).click();
	await g.pages[reactB].getByRole('button', { name: 'Let it stand' }).click();
	// Round 1 raised the cost and spent only one side's tokens, so no second round opens: the window closes.

	// The spender chooses, and both reactors (who still hold tokens) watch a copy of it.
	await expect(spender.getByRole('button', { name: 'Pay 1 more' })).toBeVisible();
	for (const n of [reactA, reactB]) {
		const page = g.pages[n];
		await expect(page.locator('[data-watching="true"]').getByRole('button', { name: 'Pay 1 more' })).toBeVisible();
		await expect(page.locator('.react-controls'), 'no move of their own once the cost is fixed').toHaveCount(0);
		await shot(page, `shakeup-pay-watcher-${n}`);
		await expectFadeSound(page);
		await expect(page.getByRole('button', { name: 'Increase the move by 1' })).toHaveCount(0);
	}
	// The copy is inert: poking it sends nothing.
	const writesB = g.writes[reactB].length;
	await g.pages[reactB]
		.locator('[data-watching="true"]')
		.getByRole('button', { name: 'Pay 1 more' })
		.click({ force: true });
	expect(g.writes[reactB].length, 'the pay copy sends nothing').toBe(writesB);
	expect((await g.state()).open_spend.spend.id).toBeGreaterThan(0);

	// The server agrees: a late pick or withdraw is a 409 and changes nothing; the removed adjust/pass
	// routes (round 21) are gone for a tab still on old code.
	const sp = (await g.state()).open_spend;
	const late = await g.ctxs[reactB].request.post(`/api/tables/${g.id}/shake-up/pick`, {
		data: { spend_id: sp.spend.id, round: sp.round, move: 1 },
	});
	expect(late.status()).toBe(409);
	const lateWithdraw = await g.ctxs[reactB].request.post(`/api/tables/${g.id}/shake-up/withdraw`, {
		data: { spend_id: sp.spend.id, round: sp.round },
	});
	expect(lateWithdraw.status()).toBe(409);
	const oldRoute = await g.ctxs[reactB].request.post(`/api/tables/${g.id}/shake-up/adjust`, {
		data: { spend_id: sp.spend.id, adjustment: 1 },
	});
	expect(oldRoute.status(), 'a tab on old code gets a 404 and needs a reload').toBe(404);
	expect((await g.state()).open_spend.extra).toBe(sp.extra);
	await g.close();
});

test("the roll for tokens: a watcher sees the roller's leverage screen and rolls nothing", async ({ browser }) => {
	const g = await open(browser, 'rolling', 0);
	const roller = g.nameOf(g.st.current_roller_id);
	const watchers = Object.keys(g.pages).filter((n) => n !== roller);
	const watcher = g.pages[watchers[0]];

	const copy = watcher.locator('[data-watching="true"]');
	await expect(copy.getByRole('button', { name: /^Roll the dice|^Commit \d+ and roll/ })).toBeVisible();
	await expect(watcher.getByText('is rolling for')).toHaveCount(0);
	await expect(g.pages[roller].locator('[data-watching="true"]')).toHaveCount(0);

	await shot(watcher, 'shakeup-rolling-watcher');
	await shot(g.pages[roller], 'shakeup-rolling-actor');
	// The copy keeps the roller's own colours (the section labels, "Token pools" are the same gold) and is
	// muted as a whole, the frame (rules, token pools) and the open step alike.
	const labelColour = (page: Page, root: string) =>
		page
			.locator(`${root} .section-label`)
			.first()
			.evaluate((el) => getComputedStyle(el).color);
	expect(await labelColour(watcher, '[data-watching="true"]'), "a copy keeps the actor's colours").toBe(
		await labelColour(g.pages[roller], 'body'),
	);
	expect(await poolsColour(watcher)).toBe(await poolsColour(g.pages[roller]));
	const FADED = { filter: 'grayscale(0.3)', opacity: '0.8' };
	expect(await fadeOf(watcher.locator('.tokens-panel .sub-heading')), '"Token pools" is under the fade').toEqual(FADED);
	expect(await fadeOf(watcher.locator('.rules')), 'the rules are under the fade').toEqual(FADED);
	expect(await fadeOf(copy.locator('.section-label').first())).toEqual(FADED);
	expect(await fadeOf(g.pages[roller].locator('.tokens-panel .sub-heading'))).toEqual({ filter: 'none', opacity: '1' });
	expect(await fadeOf(stepHeading(watcher).locator('[data-own]')), "the who-line is the watcher's own").toEqual({
		filter: 'none',
		opacity: '1',
	});
	// Fading the frame's boxes (not the display: contents switch) keeps the gap above the token pools.
	expect(await poolsGap(watcher), "the gap above TOKEN POOLS is the live screen's").toBe(
		await poolsGap(g.pages[roller]),
	);
	expect(await poolsGap(watcher)).toBeGreaterThan(8);
	await expectFadeSound(watcher);

	await copy.getByRole('button', { name: /^Roll the dice/ }).click({ force: true });
	expect(g.writes[watchers[0]], 'a watcher rolls nothing').toEqual([]);
	expect((await g.state()).current_roller_id, "the roll is still the roller's").toBe(g.st.current_roller_id);
	await g.close();
});
