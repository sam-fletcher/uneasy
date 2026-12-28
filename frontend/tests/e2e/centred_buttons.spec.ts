import {
	test,
	expect,
	request as pwRequest,
	type Browser,
	type BrowserContext,
	type Locator,
	type Page,
} from './fixtures';
import { cleanupGameAfterEach, visitTable } from './helpers';
import { playerContext } from './helpers/endgame';
import * as ec from './helpers/exchange_courtiers';
import * as md from './helpers/make_demands';
import { playTurnScene } from './helpers/turn_scene';
import { closeContextsAfterEach, openAll, seedWarGame, warAtCostRow } from './helpers/make_war';
import * as sa from './helpers/seek_answers';
import { E2E } from './baseUrl';

// What this spec is about comes after a roll, so the roll's sheet is closed as it gets in the way.
test.use({ passRollSheets: true });

// In Play, a button that makes or declines a move is centred, with any button
// beside it, whatever else is on the screen (owner, 2026-12-12, amended
// 2026-12-24). One rule on the Play pane's container does it
// (shared/actionButton.css), so what is pinned here is where buttons end up on
// screen, at a phone's width.

const track = cleanupGameAfterEach();
closeContextsAfterEach();
ec.closeContextsAfterEach();
md.cleanupAfterEach();
const opened: BrowserContext[] = [];
test.afterEach(async () => {
	for (const c of opened.splice(0)) await c.close().catch(() => {});
});

/** How far `button` sits from each side of the step column's (or the lobby's) content box. */
const gaps = (button: Locator) =>
	button.evaluate((el) => {
		const panel = el.closest<HTMLElement>('.scene-panel, .lobby')!;
		const style = getComputedStyle(panel);
		const box = panel.getBoundingClientRect();
		const from = box.left + panel.clientLeft + parseFloat(style.paddingLeft);
		const to = box.left + panel.clientLeft + panel.clientWidth - parseFloat(style.paddingRight);
		const r = el.getBoundingClientRect();
		return { left: Math.round(r.left - from), right: Math.round(to - r.right) };
	});

/** How far off centre the buttons are, taken together as one group. */
async function offCentre(...buttons: Locator[]) {
	const all = await Promise.all(buttons.map(gaps));
	return Math.abs(Math.min(...all.map((g) => g.left)) - Math.min(...all.map((g) => g.right)));
}

async function expectCentred(...buttons: Locator[]) {
	for (const b of buttons) await expect(b).toBeVisible();
	await expect.poll(() => offCentre(...buttons)).toBeLessThanOrEqual(1);
}

async function expectAtTheLeft(button: Locator) {
	await expect(button).toBeVisible();
	await expect.poll(async () => (await gaps(button)).left).toBe(0);
	// Not merely full width, which would be at the left and in the middle both.
	expect((await gaps(button)).right).toBeGreaterThan(20);
}

test("a scene's Begin Scene and End Scene are centred", async ({ browser }) => {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const res = await fixture.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob'], current_row: 3 },
	});
	expect(res.ok(), `seed failed: ${await res.text()}`).toBeTruthy();
	const gameID = (await res.json()).game_id as number;
	track(gameID);
	await fixture.dispose();

	const ctx = await browser.newContext({ baseURL: E2E, viewport: { width: 375, height: 812 } });
	opened.push(ctx);
	expect((await ctx.request.post('/api/dev/login?username=alice')).ok()).toBeTruthy();
	const page = await ctx.newPage();
	await visitTable(page, gameID);

	await expectCentred(page.getByRole('button', { name: 'Begin Scene' }));

	const started = await ctx.request.post(`/api/tables/${gameID}/scenes`, {
		data: { location_custom: 'The Orangery', time_elapsed: 'days', situation: 'The court waits.', peer_ids: [] },
	});
	expect(started.ok(), `start scene: ${await started.text()}`).toBeTruthy();
	await expectCentred(page.getByRole('button', { name: 'End Scene' }));
});

test('a step button is centred, and so is each of two stacked picks', async ({ browser }) => {
	// Alice ranked first on knowledge keeps the difficulty low enough for a make.
	const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
	await sa.openTables(t);
	const { page } = t.alice;
	const button = (name: string) => page.getByRole('button', { name, exact: true });

	await expectCentred(button('Post & open the roll'));
	const roll = await sa.castFromUI(t, 'The holdfast sits on an old smugglers road.');
	// A main button and its way out that fill the width: the row reaches both sides, as it did.
	await expect.poll(async () => (await gaps(button('Call difficulty vote'))).left).toBe(0);
	await expect.poll(async () => (await gaps(button('Skip vote'))).right).toBe(0);

	await sa.forceRoll(t.alice.ctx.request, roll.id, { outcome: 'make', result: 2 });
	await expectCentred(button('Apply choices'));
	await sa.more(page, sa.OPT.breakResource).click();
	await sa.more(page, sa.OPT.declareTruth).click();
	// A stepper makes no move: in every row the − stays at the row's left edge and
	// the + beside the count.
	const strays = await page.locator('.stepper-row').evaluateAll((rows) =>
		rows.map((row) => {
			const [minus, count, plus] = [...row.children].map((c) => c.getBoundingClientRect());
			return Math.round(minus!.left - row.getBoundingClientRect().left + (plus!.left - count!.right - 8));
		}),
	);
	expect(strays.length).toBeGreaterThan(1);
	expect(strays).toEqual(strays.map(() => 0));
	await button('Apply choices').click();

	// Two parts of one step, one above the other: both make a move.
	await expectCentred(button('Break resource'));
	await expectCentred(button('Declare truth'));
});

// Start has a line of its own with Invite under it, so neither someone joining
// nor the table filling moves Start.
test('the lobby: Start keeps its place, with Invite under it, whoever is seated', async ({ browser }) => {
	const aliceCtx = await playerContext(browser, 'alice');
	opened.push(aliceCtx);
	const { game } = await (await aliceCtx.request.post('/api/tables')).json();
	track(game.id);
	const join = async (name: string) => {
		const ctx = await playerContext(browser, name);
		expect((await ctx.request.post('/api/tables/join', { data: { join_code: game.join_code } })).ok()).toBeTruthy();
		return ctx;
	};
	const page = await aliceCtx.newPage();
	await visitTable(page, game.id);
	const start = page.getByRole('button', { name: 'Start Prologue' });
	const invite = page.getByRole('button', { name: 'Invite friends' });
	const inviteBelowStart = async () => {
		const [s, i] = [(await start.boundingBox())!, (await invite.boundingBox())!];
		return i.y >= s.y + s.height;
	};

	// The host alone: Invite is the move, and still comes second.
	await expectCentred(start);
	await expectCentred(invite);
	await expect.poll(inviteBelowStart).toBe(true);

	const bobCtx = await join('bob');
	opened.push(bobCtx);
	await expect(start).toBeEnabled();
	await expectCentred(start);
	await expectCentred(invite);
	await expect.poll(inviteBelowStart).toBe(true);

	// Invite on its own, as everyone but the host sees it, makes no move.
	const bob = await bobCtx.newPage();
	await visitTable(bob, game.id);
	await expectAtTheLeft(bob.getByRole('button', { name: 'Invite friends' }));

	for (const name of ['carol', 'dave', 'erin']) await (await join(name)).close();
	await expect(invite).toHaveCount(0);
	await expectCentred(start);
});

// A way out is a move too: beside its main button the two are centred together,
// and alone it is centred, whether it is the step's own or the viewer's below a
// copy.
test('a peace vote’s pair is centred as a group, and so is the proposer’s lone Withdraw', async ({ browser }) => {
	const g = await seedWarGame(browser, { width: 375, height: 812 });
	track(g.gameID);
	await warAtCostRow(g, { faces: { alice: 2, bob: 3 } }); // bob pays first
	const proposed = await g.ctx.bob.request.post(`/api/plans/${g.planID}/propose-peace`, {
		data: { terms: 'Withdraw to the old border.' },
	});
	expect(proposed.status(), await proposed.text()).toBe(200);
	const { alice, bob } = await openAll(g);
	const accept = (p: typeof alice) => p.getByRole('button', { name: 'Accept', exact: true });
	const reject = (p: typeof alice) => p.getByRole('button', { name: 'Reject', exact: true });

	await expectCentred(accept(alice), reject(alice));
	// Side by side, not spread to the two edges or stacked.
	const [a, r] = [(await accept(alice).boundingBox())!, (await reject(alice).boundingBox())!];
	expect(r.y).toBe(a.y);
	expect(r.x - (a.x + a.width)).toBeLessThan(12);
	// The proposer's copy of the same screen, and their own Withdraw under it.
	await expectCentred(accept(bob), reject(bob));
	await expectCentred(bob.getByRole('button', { name: 'Withdraw' }));
});

// Make Demands puts a hand beside "Accept" when its winner will keep the peer.
// The hand makes no difference to where the button is.
test('the fair trade’s Accept is centred, without a demand’s hand and with one', async ({ browser }) => {
	const phone = { width: 375, height: 812 };
	const accept = (p: Page) => p.getByRole('button', { name: /^Accept —/ });
	const decline = (p: Page) => p.getByRole('button', { name: /^Decline —/ });

	const plain = await ec.seedECGame(browser, { viewport: phone });
	track(plain.gameID);
	await ec.runScene(plain);
	const planID = await ec.prepareEC(plain);
	await ec.resolveEC(plain, planID);
	await ec.offerTrade(plain, planID);
	const { alice } = await ec.openAll(plain);
	await expect(alice.locator('[data-gain]')).toHaveCount(0);
	await expectCentred(accept(alice));
	await expectCentred(decline(alice));

	const demanded = await openDemandedTrade(browser, phone);
	await expect(demanded.locator('[data-gain="exchange_courtiers/step/fair_trade_accept"]')).toBeVisible();
	await expectCentred(accept(demanded));
	await expectCentred(decline(demanded));
});

/** Alice's page on her fair-trade decision, under bob's demand for the peers she would gain. */
async function openDemandedTrade(browser: Browser, viewport: { width: number; height: number }) {
	const f = { ...(await md.seedTable()), targetID: 0, demandID: 0, row: 0 };
	const peers = {} as Record<md.Name, number>;
	for (const n of md.PLAYERS) {
		const body = { asset_type: 'peer', name: `${n} courtier`, is_main_character: false, marginalia: ['sharp'] };
		peers[n] = (await md.call(f.api[n], 'post', `/api/dev/tables/${f.gameID}/assets`, body)).asset.id;
	}
	await playTurnScene(f.api.alice, f.gameID);
	f.targetID = (
		await md.call(f.api.alice, 'post', `/api/tables/${f.gameID}/prepare-plan`, {
			plan_type: 'exchange_courtiers',
			target_player_id: f.ids.bob,
			target_asset_id: peers.bob,
			preparation_notes: 'I want your man in my household.',
		})
	).plan.id;
	const { plans } = await md.call(f.api.alice, 'get', `/api/tables/${f.gameID}/plans`);
	f.row = plans.find((p: { id: number }) => p.id === f.targetID).row_number;
	await md.prepareDemand(f);
	await md.reachRow(f);
	await md.rollDemand(f, 'make');
	await md.draftWants(f, {
		bob: ['keep_assets', 'keep_or_change_target'],
		alice: ['control_leverage', 'perform_steps'],
	});
	await md.completeDemand(f);
	await md.startTarget(f);
	await md.call(f.api.bob, 'post', `/api/plans/${f.targetID}/fair-trade`, {
		action: 'offer',
		offered_asset_id: peers.alice,
	});

	const ctx = await browser.newContext({ baseURL: E2E, viewport });
	opened.push(ctx);
	expect((await ctx.request.post('/api/dev/login?username=alice')).ok()).toBeTruthy();
	const page = await ctx.newPage();
	await visitTable(page, f.gameID);
	return page;
}

// A watcher's own move sits under their copy of the waiting player's screen. It
// is not a further part of the copied step, so the copy's button stays where its
// actor sees it.
test('a copied button stays centred with the watcher’s own move below it', async ({ browser }) => {
	const g = await seedWarGame(browser, { width: 375, height: 812 });
	track(g.gameID);
	await warAtCostRow(g); // alice v bob; carol is outside and may still join
	const { carol } = await openAll(g);

	await expect(carol.getByRole('button', { name: 'Choose an option' })).toBeVisible();
	const copy = carol.getByRole('group', { name: "bob's cost of battle" });
	await expectCentred(copy.getByRole('button', { name: 'Pay cost', exact: true }));
});

// The claim sheet is drawn inside the Play pane, not on <body>, so the rule
// leaves it out by name. Its footer's row holds its own two buttons, so the test
// also puts a lone one in the sheet.
test('the claim sheet’s buttons stay where they are, a lone one included', async ({ browser }) => {
	const [alice, bob] = await Promise.all(
		['alice', 'bob'].map(async (name) => {
			const ctx = await browser.newContext({ baseURL: E2E, viewport: { width: 375, height: 812 } });
			opened.push(ctx);
			expect((await ctx.request.post(`/api/dev/login?username=${name}`)).ok()).toBeTruthy();
			return ctx;
		}),
	);
	const { game } = await (await alice!.request.post('/api/tables')).json();
	track(game.id);
	await bob!.request.post('/api/tables/join', { data: { join_code: game.join_code } });
	const started = await alice!.request.post(`/api/tables/${game.id}/start-prologue`);
	expect(started.ok(), `start prologue: ${await started.text()}`).toBeTruthy();

	const page = await alice!.newPage();
	await visitTable(page, game.id);
	await page.getByRole('button', { name: /^Hailing From/ }).click();
	await page.locator('[data-tile-key^="hailing_from::"]').first().click();
	await page.getByRole('button', { name: 'Claim this tile' }).click();
	const sheet = page.locator('.modal-sheet');

	const fromRowRight = await sheet
		.getByRole('button', { name: /^Claim \(/ })
		.evaluate((el) => Math.round(el.parentElement!.getBoundingClientRect().right - el.getBoundingClientRect().right));
	expect(fromRowRight).toBe(0);

	const fromSheetLeft = await sheet.locator('.modal-sheet-scroll').evaluate((scroll) => {
		const lone = document.createElement('button');
		lone.className = 'action-btn primary';
		lone.textContent = 'A lone button';
		scroll.prepend(lone);
		const edge = scroll.getBoundingClientRect().left + parseFloat(getComputedStyle(scroll).paddingLeft);
		return Math.round(lone.getBoundingClientRect().left - edge);
	});
	expect(fromSheetLeft).toBe(0);
});
