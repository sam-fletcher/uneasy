import { test, expect, request as pwRequest, type BrowserContext, type Page } from './fixtures';
import { E2E } from './baseUrl';
import { animationsDone, cleanupGameAfterEach, expectHeading, visitTable } from './helpers';
import { recordMotion, rises } from './helpers/motion';
import { withoutSentEligibility } from './helpers/sockets';
import { playTurnScene } from './helpers/turn_scene';
import {
	closeContextsAfterEach,
	offerTrade,
	prepareEC,
	resolveEC,
	runScene,
	seedECGame,
} from './helpers/exchange_courtiers';
import * as liaise from './helpers/clandestinely_liaise';
import * as war from './helpers/make_war';

// A step that opens a new panel rises into place, for the player whose own move brought it
// (owner, 2026-12-29; lib/motion/stepRise.ts). Everyone else's arrives still, and so does a panel
// that mounts for any other reason. The change of step inside one card is spread_rumors.spec.ts's.

const PHONE = { width: 375, height: 812 };
const track = cleanupGameAfterEach();
closeContextsAfterEach();
liaise.closeContextsAfterEach();
war.closeContextsAfterEach();

const opened: BrowserContext[] = [];
test.afterEach(async () => {
	await Promise.all(opened.splice(0).map((c) => c.close().catch(() => {})));
});

/** A page of `ctx` at the table, with its motion recorded. */
async function recorded(ctx: BrowserContext, gameID: number, prepare?: (page: Page) => Promise<unknown>) {
	const page = await ctx.newPage();
	await prepare?.(page);
	const moved = await recordMotion(page);
	await visitTable(page, gameID);
	return { page, moved, rose: () => rises(page) };
}

const PANEL = 'step-arrives step-rising';
const PLAN_ROWS = 'step-arrives prep-rows step-rising';
const CARD = 'step-live step-groups step-rising';

/** What holds a step's box grey in a watcher's copy (app.css, --watching-opacity). */
const COPY_OPACITY = 0.8;

test('a scene ended, then a refresh: each new panel rises for the player who tapped, and arrives still for the rest', async ({
	browser,
}) => {
	const g = await seedECGame(browser, { viewport: PHONE });
	track(g.gameID);
	const set = await g.ctx.alice.request.post(`/api/tables/${g.gameID}/scenes`, {
		data: {
			situation: 'A quiet moment before the storm.',
			location_custom: 'The Orangery',
			time_elapsed: 'days',
			present_peer_ids: [],
		},
	});
	expect(set.ok(), await set.text()).toBeTruthy();
	const alice = await recorded(g.ctx.alice, g.gameID);
	const bob = await recorded(g.ctx.bob, g.gameID);
	await expect(bob.page.locator('.scene-details')).toBeVisible();

	// Scene to preparing: the plan rows rise. Not the heading or Refresh.
	await alice.page.getByLabel('A summary for the Public Record').fill('The scene closes.');
	await alice.page.getByRole('button', { name: 'End Scene', exact: true }).click();
	await expect.poll(alice.rose).toEqual([PLAN_ROWS]);
	await expect(bob.page.getByText('Refresh 0 assets', { exact: true })).toBeVisible();
	await expect(bob.page.locator('.prep-rows')).toBeVisible();
	await animationsDone(bob.page);
	expect(await bob.moved()).toEqual([]);

	// Preparing to the next player's scene setup: it is bob's step, so alice's arrives already grey.
	await alice.page.getByText('Refresh 0 assets', { exact: true }).click();
	const cdp = await g.ctx.alice.newCDPSession(alice.page);
	await cdp.send('Animation.enable');
	await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.01 });
	await alice.page.getByRole('button', { name: 'Refresh 0 Assets', exact: true }).click();
	const rising = alice.page.locator('.step-rising');
	await expect(rising).toHaveClass(PANEL);
	const opacity = () => rising.evaluate((el) => Number(getComputedStyle(el).opacity));
	// It fades up to the copy's grey and never past it.
	expect(await opacity()).toBeLessThan(COPY_OPACITY / 2);
	await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 });
	await animationsDone(alice.page);
	await expect(rising).toHaveCount(0);
	expect(await alice.page.locator('.step-arrives').evaluate((el) => Number(getComputedStyle(el).opacity))).toBeCloseTo(
		COPY_OPACITY,
	);
	expect(await alice.rose()).toEqual([PLAN_ROWS, PANEL]);
	await expectHeading(bob.page, 'Your move. Set the scene');
	await animationsDone(bob.page);
	expect(await bob.moved()).toEqual([]);
});

// When the step had to ask for its plan rows, they land after it. With Refresh opened meanwhile they
// arrive still: rising, they would push it down under the player's thumb.
test('Refresh opened before the plan rows land: they arrive still', async ({ browser }) => {
	const g = await seedECGame(browser, { viewport: PHONE });
	track(g.gameID);
	const set = await g.ctx.alice.request.post(`/api/tables/${g.gameID}/scenes`, {
		data: {
			situation: 'A quiet moment before the storm.',
			location_custom: 'The Orangery',
			time_elapsed: 'days',
			present_peer_ids: [],
		},
	});
	expect(set.ok(), await set.text()).toBeTruthy();
	const { page, rose } = await recorded(g.ctx.alice, g.gameID, withoutSentEligibility);
	let send!: () => void;
	const held = new Promise<void>((done) => (send = done));
	await page.route('**/plan-eligibility', async (route) => {
		await held;
		await route.continue();
	});
	await page.getByLabel('A summary for the Public Record').fill('The scene closes.');
	await page.getByRole('button', { name: 'End Scene', exact: true }).click();
	await page.getByText('Refresh 0 assets', { exact: true }).click();
	send();
	await expect(page.locator('.prep-rows')).toBeVisible();
	await animationsDone(page);
	expect(await rose()).toEqual([]);
});

// Alice takes bob's offer: the plan closes and bob sets the next scene.
for (const [motion, names] of [
	['no-preference', ['step-rise']],
	['reduce', ['step-fade-in']],
] as const) {
	test(`a plan's last step: the next scene ${motion === 'reduce' ? 'fades in where it stands' : 'rises'} for the player who tapped`, async ({
		browser,
	}) => {
		const g = await seedECGame(browser, { viewport: PHONE });
		track(g.gameID);
		await runScene(g);
		const planID = await prepareEC(g);
		await resolveEC(g, planID);
		await offerTrade(g, planID);
		const alice = await recorded(g.ctx.alice, g.gameID);
		const bob = await recorded(g.ctx.bob, g.gameID);
		await alice.page.emulateMedia({ reducedMotion: motion });
		await expect(bob.page.locator('.plan-panel.resolving')).toBeVisible();

		await alice.page.getByRole('button', { name: 'Accept — exchange without rolling' }).click();
		await expect.poll(alice.rose).toEqual([motion === 'reduce' ? 'step-arrives step-rising' : PANEL]);
		expect(await alice.moved()).toEqual(names);
		await expectHeading(bob.page, 'Your move. Set the scene');
		await animationsDone(bob.page);
		expect(await bob.moved()).toEqual([]);
	});
}

// Bob's plan waits on row 2. Alice's refresh moves the record onto it, and her page has never needed
// its panel's code: it is held back well past the second her move counts for.
test('a card whose code is still on its way: Loading… is still, and the card rises when it is drawn', async ({
	browser,
}) => {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const seeded = await fixture.post('/api/dev/seed', {
		data: {
			phase: 'main_event',
			players: ['alice', 'bob', 'carol'],
			current_row: 1,
			plans: [{ preparer_idx: 1, plan_type: 'propose_decree', category: 'power', row: 2, row_order: 1 }],
		},
	});
	expect(seeded.ok(), await seeded.text()).toBeTruthy();
	const seed = await seeded.json();
	await fixture.dispose();
	track(seed.game_id);
	const ctx = async (name: string) => {
		const c = await browser.newContext({ baseURL: E2E, viewport: PHONE });
		opened.push(c);
		await c.request.post(`/api/dev/login?username=${name}`);
		return c;
	};
	const aliceCtx = await ctx('alice');
	await playTurnScene(aliceCtx.request, seed.game_id);
	const alice = await recorded(aliceCtx, seed.game_id);
	const bob = await recorded(await ctx('bob'), seed.game_id);
	await alice.page.getByText('Refresh 0 assets', { exact: true }).click();
	await expect(alice.page.locator('.prep-rows')).toBeVisible();

	let send!: () => void;
	const held = new Promise<void>((done) => (send = done));
	await alice.page.route(/\/_app\/immutable\/.+\.js$/, async (route) => {
		await held;
		await route.continue();
	});
	await alice.page.getByRole('button', { name: 'Refresh 0 Assets', exact: true }).click();
	await expect(alice.page.getByText('Loading…', { exact: true })).toBeVisible();
	await alice.page.waitForTimeout(2000);
	expect(await alice.moved()).toEqual([]);
	send();

	await expect.poll(alice.rose).toEqual([CARD]);
	await expect(bob.page.locator('.plan-panel.resolving')).toBeVisible();
	await animationsDone(bob.page);
	expect(await bob.moved()).toEqual([]);
});

// A sheet's panel mounts as it is opened, which is no new step, even while the viewer's own move is out.
test("opening the war's sheet while your own move is out: nothing rises", async ({ browser }) => {
	const g = await war.seedWarGame(browser, PHONE);
	track(g.gameID);
	await war.runScene(g);
	await war.declareWar(g);
	await war.revealFaces(g, { alice: 2, bob: 2 });
	const { game } = await (await g.ctx.alice.request.get(`/api/tables/${g.gameID}`)).json();
	const focus = war.WHO.find((n) => g.ids[n] === game.focus_player_id)!;
	await playTurnScene(g.ctx[focus].request, g.gameID);
	const { page, rose } = await recorded(g.ctx[focus], g.gameID);
	await page.getByText(/^Refresh\s+\d+\s+assets?$/).click();

	let send!: () => void;
	const held = new Promise<void>((done) => (send = done));
	await page.route(`**/api/tables/${g.gameID}/refresh-assets`, async (route) => {
		await held;
		await route.continue();
	});
	const sent = page.waitForRequest(`**/api/tables/${g.gameID}/refresh-assets`);
	await page.getByRole('button', { name: /^Refresh\s+\d+\s+Assets?$/ }).click();
	await sent;
	await page.locator('.war-band').click();
	await expect(page.locator('.war-sheet .plan-panel')).toBeVisible();
	await animationsDone(page);
	expect(await rose()).toEqual([]);
	send();
});

// Carol joins a war while its delay vote is a copy on her screen. Her move is out as the vote closes:
// the step she tapped from was not hers, so what takes its place arrives still.
test('a move made from a watcher’s copy: the next panel arrives still', async ({ browser }) => {
	const g = await war.seedWarGame(browser, PHONE);
	track(g.gameID);
	await war.runScene(g);
	await war.declareWar(g);
	const { page, rose } = await recorded(g.ctx.carol, g.gameID);

	let send!: () => void;
	const held = new Promise<void>((done) => (send = done));
	await page.route(`**/api/plans/${g.planID}/join-war`, async (route) => {
		await held;
		await route.continue();
	});
	await page.getByRole('button', { name: 'Join alice', exact: true }).click();
	const sent = page.waitForRequest(`**/api/plans/${g.planID}/join-war`);
	await page.getByRole('button', { name: 'Join alice’s side' }).click();
	await sent;
	await war.revealFaces(g, { alice: 2, bob: 2 });
	await expect(page.locator('.scene-setup')).toBeVisible();
	await animationsDone(page);
	expect(await rose()).toEqual([]);
	send();
});

// The last turn's refresh takes the table into the Shake-Up: a whole new view, which arrives still.
test('a new phase after your own move arrives still', async ({ browser }) => {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const seeded = await fixture.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: 13 },
	});
	expect(seeded.ok(), await seeded.text()).toBeTruthy();
	const seed = await seeded.json();
	await fixture.dispose();
	track(seed.game_id);
	const c = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	opened.push(c);
	await c.request.post('/api/dev/login?username=alice');
	await playTurnScene(c.request, seed.game_id);
	const { page, rose } = await recorded(c, seed.game_id);
	await page.getByText('Refresh 0 assets', { exact: true }).click();
	await page.getByRole('button', { name: 'Refresh 0 Assets', exact: true }).click();

	// The Shake-Up's own step cell mounts here, and it is the last thing of the view to do so.
	await expect(page.locator('.step-cell .step-live')).toBeVisible();
	await animationsDone(page);
	expect(await rose()).toEqual([]);
});

// The choice panel's promote is an asset edit that ends a step, and its call says so
// (lib/api/assets.ts). Conscripting, with no peer left to promote, has a route of its own. The
// retinue's promote can end the same step and isn't marked: the retinue is a sheet over Play, and
// nothing moves behind a sheet.
for (const way of ['promote a peer', 'conscript a new one'] as const) {
	test(`a new main character, ${way}: the next panel rises`, async ({ browser }) => {
		const fixture = await pwRequest.newContext({ baseURL: E2E });
		const seeded = await fixture.post('/api/dev/seed', {
			data: { phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: 3 },
		});
		expect(seeded.ok(), await seeded.text()).toBeTruthy();
		const seed = await seeded.json();
		await fixture.dispose();
		track(seed.game_id);
		const ctx = async (name: string) => {
			const c = await browser.newContext({ baseURL: E2E, viewport: PHONE });
			opened.push(c);
			await c.request.post(`/api/dev/login?username=${name}`);
			return c;
		};
		const aliceCtx = await ctx('alice');

		// bob takes alice's main character, so the table waits on her choice.
		if (way === 'promote a peer') {
			const made = await aliceCtx.request.post(`/api/dev/tables/${seed.game_id}/assets`, {
				data: { name: 'Captain Vell', asset_type: 'peer', marginalia: ['Keeps the harbour ledgers.'] },
			});
			expect(made.ok(), await made.text()).toBeTruthy();
		}
		const { assets } = await (await aliceCtx.request.get(`/api/tables/${seed.game_id}/assets`)).json();
		const mc = assets.find(
			(a: { owner_id: number; is_main_character: boolean }) => a.owner_id === seed.players[0].id && a.is_main_character,
		);
		const taken = await aliceCtx.request.post('/api/dev/take-asset', {
			data: { asset_id: mc.id, player_id: seed.players[1].id },
		});
		expect(taken.ok(), await taken.text()).toBeTruthy();

		const alice = await recorded(aliceCtx, seed.game_id);
		const bob = await recorded(await ctx('bob'), seed.game_id);
		const choice = alice.page.locator('.mc-choice');
		if (way === 'promote a peer') {
			await choice.locator('.card', { hasText: 'Captain Vell' }).getByRole('checkbox').click();
			await choice.getByRole('button', { name: 'Make main character' }).click();
		} else {
			await choice.locator('.acf input[type="text"]').fill('Sergeant Orrin');
			await choice.locator('.acf textarea').fill('Owes the harbour a favour.');
			await choice.getByRole('button', { name: 'Conscript new main character' }).click();
		}

		await expect.poll(alice.rose).toEqual([PANEL]);
		await expect(bob.page.locator('.scene-setup')).toBeVisible();
		await animationsDone(bob.page);
		expect(await bob.moved()).toEqual([]);
	});
}

// Liaise's copy is drawn afresh for each voter (MainEventView's `{#key}`). That is the same vote,
// not a new step, though the viewer's own move is what brought it.
test('your face in on a Liaise delay vote: the copy drawn for the next voter arrives still', async ({ browser }) => {
	const g = await liaise.seedLiaise(browser, 'prepared', PHONE);
	track(g.gameID);
	const { page, rose } = await recorded(g.ctx.alice, g.gameID);
	await page.getByRole('button', { name: 'Pick 1', exact: true }).click();
	await page.getByRole('button', { name: 'Submit', exact: true }).click();

	// bob's ballot now, drawn again, with alice's locked one beside it.
	await expect(page.getByRole('group', { name: 'Your locked ballot' })).toBeVisible();
	await animationsDone(page);
	expect(await rose()).toEqual([]);
});
