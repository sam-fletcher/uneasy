import {
	test,
	expect,
	request as pwRequest,
	type Browser,
	type BrowserContext,
	type Page,
	type APIResponse,
} from './fixtures';
import {
	afterTwoFrames,
	animationsDone,
	cleanupGameAfterEach,
	expectHeading,
	openPane,
	tableDrawn,
	visitTable,
} from './helpers';
import { shot } from './helpers/fadeAudit';
import { changes, framesOf, painted, recordFrames, slowRowState, type Frame } from './helpers/stepFrames';
import { playTurnScene } from './helpers/turn_scene';
import * as demand from './helpers/make_demands';
import * as duel from './helpers/propose_duel';
import * as chron from './helpers/chronicle_histories';
import * as seek from './helpers/seek_answers';
import * as liaise from './helpers/clandestinely_liaise';
import { E2E } from './baseUrl';
import {
	seedECGame,
	runScene,
	prepareEC,
	resolveEC,
	offerTrade,
	closeContextsAfterEach,
} from './helpers/exchange_courtiers';
import {
	seedWarGame,
	warAtCostRow,
	warState,
	assetNamed,
	runScene as runWarScene,
	joinWar,
	frontPayer,
	declareWar,
	revealFaces,
	WHO,
	closeContextsAfterEach as closeWarContexts,
	type WarGame,
} from './helpers/make_war';

// A step hands over in two socket messages, and the play area must not show the half of it: every
// frame a player sees is the old step or the new one, for the player who tapped and for both
// watchers. The second message is held back here, so frames are always painted between the two,
// and the whole socket is late, so the player who tapped has their answer and their own reads back
// before either message (the harder of the two orders: on time is not run as well).
//
// One test per kind of read the page makes (scene, plans, wars, vote) and per thing a player would
// notice; when a hand-off counts as a new step is lib/sync/handOff.test.ts's, so add cases there.
//
// Set SHOTS_DIR to also write a screenshot of each seat between the two messages and either side.

const PHONE = { width: 375, height: 812 };
const track = cleanupGameAfterEach();
closeContextsAfterEach();
closeWarContexts();
chron.closeContextsAfterEach();
liaise.closeContextsAfterEach();
demand.cleanupAfterEach();
duel.cleanupDuelsAfterEach();

/** Contexts this file's own seeds opened. */
const opened: BrowserContext[] = [];
test.afterEach(async () => {
	await Promise.all(opened.splice(0).map((c) => c.close().catch(() => {})));
});

async function seats(browser: Browser): Promise<Record<Seat, BrowserContext>> {
	const ctx = {} as Record<Seat, BrowserContext>;
	for (const n of SEATS) {
		ctx[n] = await browser.newContext({ baseURL: E2E, viewport: PHONE });
		opened.push(ctx[n]);
		await ctx[n].request.post(`/api/dev/login?username=${n}`);
	}
	return ctx;
}

/** How long `row_state.changed` is held back: many frames, and more than any server takes locally. */
const GAP_MS = 400;
/** How far a late socket lags the requests: past the helper's read delay, so a read sent after a tap
 *  answers before the first message does. */
const LATE_MS = 500;
const LATE = { late: LATE_MS };

type Seat = 'alice' | 'bob' | 'carol';
const SEATS: Seat[] = ['alice', 'bob', 'carol'];

async function openSlowed(
	g: { gameID: number; ctx: Record<Seat, BrowserContext> },
	socket?: Parameters<typeof slowRowState>[2],
) {
	const pages = {} as Record<Seat, Page>;
	const held = {} as Record<Seat, () => Promise<void>>;
	await Promise.all(
		SEATS.map(async (n) => {
			pages[n] = await g.ctx[n].newPage();
			held[n] = await slowRowState(pages[n], GAP_MS, socket);
			await visitTable(pages[n], g.gameID);
		}),
	);
	return { pages, held };
}

/** Runs one hand-off with every seat recording, and returns each seat's frames. */
async function handOff(
	{ pages, held }: Awaited<ReturnType<typeof openSlowed>>,
	name: string,
	act: () => Promise<unknown>,
	arrived: () => Promise<unknown>,
) {
	// Past the last change's own motion, so the recording starts on a step at rest.
	for (const n of SEATS) await animationsDone(pages[n]);
	for (const n of SEATS) await shot(pages[n], `${name}-1-before-${n}`);
	for (const n of SEATS) await recordFrames(pages[n]);
	const between = SEATS.map((n) => held[n]());
	await act();
	await Promise.all(between);
	for (const n of SEATS) await painted(pages[n]);
	await Promise.all(SEATS.map((n) => shot(pages[n], `${name}-2-between-${n}`)));
	await arrived();
	// A read that answers after the step arrived must not change it again: the helper sends reads
	// 150ms late.
	await pages.alice.waitForTimeout(400);
	for (const n of SEATS) await animationsDone(pages[n]);
	for (const n of SEATS) await shot(pages[n], `${name}-3-after-${n}`);
	const frames = {} as Record<Seat, Frame[]>;
	for (const n of SEATS) frames[n] = await framesOf(pages[n]);
	return frames;
}

/** The hand-off reads as one change: the old step, then the new one, with the heading and the title turning
 *  once at most. A preparation step still asking what may be prepared ('prep(loading)') is a change of its own. */
function expectOneChange(frames: Record<Seat, Frame[]>, from: string, to: string, name: string) {
	for (const n of SEATS) {
		const who = `${name}, ${n}`;
		const steps = changes(frames[n], (f) => f.step);
		expect.soft(steps, `${who}: the step on screen`).toEqual([from, to]);
		// What each step is drawn as, faded or not: no frame of a watcher's words bright in a copy's place.
		const looks = changes(frames[n], (f) => `${f.step} ${f.faded ? 'faded' : 'bright'}`);
		expect.soft(looks.length, `${who}: looks ${looks.join(' > ')}`).toBeLessThanOrEqual(2);
		for (const [part, read] of [
			['who-line', (f: Frame) => f.who],
			['label', (f: Frame) => f.label],
			['title', (f: Frame) => f.title],
		] as const) {
			const seen = changes(frames[n], read);
			expect.soft(seen.length, `${who}: ${part} ${seen.join(' > ')}`).toBeLessThanOrEqual(2);
		}
	}
}

test('scene to preparing, then a refresh to the next scene: old step, then new, at every seat', async ({ browser }) => {
	const g = await seedECGame(browser, { viewport: PHONE });
	track(g.gameID);
	const res = await g.ctx.alice.request.post(`/api/tables/${g.gameID}/scenes`, {
		data: {
			situation: 'A quiet moment before the storm.',
			location_custom: 'The Orangery',
			time_elapsed: 'days',
			present_peer_ids: [],
		},
	});
	expect(res.ok(), await res.text()).toBeTruthy();
	const table = await openSlowed(g, LATE);
	const { alice, bob, carol } = table.pages;
	for (const p of [alice, bob, carol]) await expect(p.locator('.scene-details')).toBeVisible();

	await alice.getByLabel('A summary for the Public Record').fill('The scene closes.');
	const ended = await handOff(
		table,
		'scene-to-prep',
		() => alice.getByRole('button', { name: 'End Scene', exact: true }).click(),
		async () => {
			for (const p of [alice, bob, carol]) await expect(p.getByText('Refresh 0 assets', { exact: true })).toBeVisible();
		},
	);
	expectOneChange(ended, 'scene', 'prep', 'scene to preparing');

	// The step-5 hand-off: the focus passes before the row state says the next player sets a scene.
	await alice.getByText('Refresh 0 assets', { exact: true }).click();
	// Alice is at the foot of the preparation step, where Refresh is.
	const scrolled = (p: Page) => p.locator('.scene-panel').evaluate((el) => el.scrollTop);
	await alice.getByRole('button', { name: 'Refresh 0 Assets', exact: true }).scrollIntoViewIfNeeded();
	expect(await scrolled(alice)).toBeGreaterThan(0);
	const passed = await handOff(
		table,
		'prep-to-setup',
		() => alice.getByRole('button', { name: 'Refresh 0 Assets', exact: true }).click(),
		async () => {
			await expectHeading(bob, 'Your move. Set the scene');
		},
	);
	expectOneChange(passed, 'prep', 'setup', 'refresh to scene setup');
	expect(await scrolled(alice), 'the new step opens at its top').toBe(0);
});

// Scene setup is long, and the scene it opens takes its place for everyone: it opens at its top.
test('a scene opening: it starts at its top, wherever the setup was scrolled to', async ({ browser }) => {
	const g = await seedECGame(browser, { viewport: PHONE });
	track(g.gameID);
	const bob = await g.ctx.bob.newPage();
	await visitTable(bob, g.gameID);
	const panel = bob.locator('.scene-panel');
	await expect(bob.locator('.scene-setup')).toBeVisible();
	await panel.evaluate((el) => (el.scrollTop = el.scrollHeight));
	expect(await panel.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);

	const set = await g.ctx.alice.request.post(`/api/tables/${g.gameID}/scenes`, {
		data: {
			// Long enough that the scene's own screen scrolls too: a shorter one would pull the scroll up by itself.
			situation: 'A quiet moment before the storm. '.repeat(12),
			location_custom: 'The Orangery',
			time_elapsed: 'days',
			present_peer_ids: [],
		},
	});
	expect(set.ok(), await set.text()).toBeTruthy();
	await expect(bob.locator('.scene-details')).toBeVisible();
	await expect.poll(() => panel.evaluate((el) => el.scrollTop)).toBe(0);
});

// Exchange Courtiers resolving with bob's offer in: alice accepts, the plan closes, bob sets the next scene.
test('a plan resolving into the next scene: the card, then the setup, at every seat', async ({ browser }) => {
	const name = 'resolve-to-setup';
	const g = await seedECGame(browser, { viewport: PHONE });
	track(g.gameID);
	await runScene(g);
	const planID = await prepareEC(g);
	await resolveEC(g, planID);
	await offerTrade(g, planID);
	const table = await openSlowed(g, LATE);
	const { alice, bob, carol } = table.pages;
	const accept = alice.getByRole('button', { name: 'Accept — exchange without rolling' });
	await expect(accept).toBeVisible();
	for (const p of [bob, carol]) await expect(p.locator('.plan-panel.resolving')).toBeVisible();

	const resolved = await handOff(
		table,
		name,
		() => accept.click(),
		async () => {
			await expectHeading(bob, 'Your move. Set the scene');
			await expectHeading(carol, 'Waiting on bob. Set the scene');
		},
	);
	expectOneChange(resolved, 'card', 'setup', name);
});

// A war that ends with two claims open: each claimant takes theirs, and the last take ends the war's hold. The
// second claimant can tap while the first one's row state, which names their own claim, is still on its way:
// the socket lags the requests by more than a round trip, so their own read of the war answers first. The
// panel's first read is held until the first take is in, so that the panel's war has lost the claim the row
// state on the page still names (lib/war/warGate's `warOnScreen`).
test('two claimants taking their spoils inside one socket lag: the war, then the next step', async ({ browser }) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	// alice alone on side 1, bob and carol on side 2: when alice's turn to pay comes she surrenders.
	await warAtCostRow(g, { joins: [['carol', 2]], faces: { alice: 2, bob: 3, carol: 1 } });
	const spare = ['holding', 'resource', 'artifact'];
	for (let guard = 0; guard < 6 && (await frontPayer(g)) !== 'alice'; guard++) {
		const cost = (await warState(g)).outstanding_costs[0];
		const who = (['bob', 'carol'] as const).find((w) => g.ids[w] === cost.payer_id)!;
		const a = await assetNamed(g, `${who}'s ${spare.shift()}`);
		const res = await g.ctx[who].request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
			data: { opponent_id: cost.opponent_id, choice: 'break_asset', marginalia_id: a.marginalia[0].id },
		});
		expect(res.ok(), await res.text()).toBeTruthy();
	}
	const sur = await g.ctx.alice.request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
		data: {
			opponent_id: g.ids.bob,
			choice: 'break_asset',
			surrender: true,
			marginalia_id: (await assetNamed(g, "alice's holding")).marginalia[0].id,
		},
	});
	expect(sur.ok(), await sur.text()).toBeTruthy();
	const { claims, named } = await (async () => {
		const { row_state: rowState } = await (await g.ctx.alice.request.get(`/api/tables/${g.gameID}/state`)).json();
		const claims = (await warState(g)).open_claims;
		return { claims, named: claims.find((c) => c.id === rowState.claim_id)! };
	})();
	expect(claims, 'bob and carol each hold a claim').toHaveLength(2);
	// The row state names the first claimant's claim. They take first, so the row state that follows names the
	// other's, who is the one at the browser: its page is told of the first take only after its own.
	const firstWho = WHO.find((n) => g.ids[n] === named.claimant_id)!;
	const lastWho = WHO.find((n) => n !== 'alice' && n !== firstWho)!;
	const page = await g.ctx[lastWho].newPage();
	await slowRowState(page, 0, { late: 1000 });
	const panelRead = heldAnswer();
	let firstRead = true;
	await page.route(/\/api\/plans\/\d+\/war-state$/, async (route) => {
		if (firstRead) {
			firstRead = false;
			await panelRead.released;
		}
		await route.fallback();
	});
	// That read is held, so the table is not meant to finish drawing yet (visitTable waits for every
	// read); the checkbox below is what is waited for.
	// eslint-disable-next-line no-restricted-syntax -- a read held on purpose: visitTable would wait for it
	await page.goto(`/table/${g.gameID}`);
	await page.locator('.card', { hasText: "alice's artifact" }).getByRole('checkbox').click();
	const take = page.getByRole('button', { name: 'Take', exact: true });
	await expect(take).toBeEnabled();
	await painted(page);
	await recordFrames(page);

	const first = await g.ctx[firstWho].request.post(`/api/plans/${g.planID}/take-surrender-asset`, {
		data: { surrendered_id: g.ids.alice, asset_id: (await assetNamed(g, "alice's resource")).id },
	});
	expect(first.ok(), await first.text()).toBeTruthy();
	// The panel's own read of the war answers now, after the first take and before that take's row state: the war
	// it holds has lost the first claimant's claim, which the row state on the page still names.
	const answered = page.waitForResponse((r) => /\/war-state$/.test(r.url()) && r.request().method() === 'GET');
	panelRead.release();
	await answered;
	await painted(page);
	await take.click();
	await expect(page.locator('.war-area')).toHaveCount(0);
	// Past the lag, so that everything late has landed.
	await page.waitForTimeout(1200);
	const steps = changes(await framesOf(page), (f) => `${f.step}${f.war ? ` ${f.war}` : ''}`);
	expect(steps, `${lastWho}: the step on screen`).toEqual(['card sides', 'setup']);
});

/** A war's row reached, and the turn on it played as far as its last step: whoever holds the focus is
 *  preparing, and ending that turn moves the record on to the war's first cost of battle. */
async function warTurnEnd(g: WarGame) {
	await runWarScene(g);
	await declareWar(g);
	await revealFaces(g, { alice: 2, bob: 2 });
	const own = await g.ctx.alice.request.post('/api/dev/advance-row', { data: { plan_id: g.planID } });
	expect(own.ok(), await own.text()).toBeTruthy();
	const { game } = await (await g.ctx.alice.request.get(`/api/tables/${g.gameID}`)).json();
	const focus = WHO.find((n) => g.ids[n] === game.focus_player_id)!;
	const scene = await g.ctx[focus].request.post(`/api/tables/${g.gameID}/scenes`, {
		data: {
			situation: 'Swords are drawn.',
			location_custom: 'The Marches',
			time_elapsed: 'days',
			present_peer_ids: [],
		},
	});
	expect(scene.ok(), await scene.text()).toBeTruthy();
	const end = await g.ctx[focus].request.post(`/api/tables/${g.gameID}/end-scene`, {
		data: { record_line: 'The Marches are armed.' },
	});
	expect(end.ok(), await end.text()).toBeTruthy();
	return focus;
}

// The other direction: a row state that opens a war's hold draws the war's panel, from wars the page
// reads apart from the row state. The old step stays until they are in.
test("a war's cost falling due: the preparing, then the whole war, at every seat", async ({ browser }) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	const focus = await warTurnEnd(g);
	const table = await openSlowed(g);
	await table.pages[focus].getByText('Refresh 0 assets', { exact: true }).click();

	const opened = await handOff(
		table,
		'war-opens',
		() => table.pages[focus].getByRole('button', { name: 'Refresh 0 Assets', exact: true }).click(),
		async () => {
			for (const n of SEATS) await expect(table.pages[n].locator('.war-area .war-sides')).toBeVisible();
		},
	);
	for (const n of SEATS) {
		const steps = changes(opened[n], (f) => `${f.step}${f.war ? ` ${f.war}` : ''}`);
		expect.soft(steps, `${n}: the step on screen`).toEqual(['prep', 'card sides']);
	}
});

// A tab that was away (a phone asleep, the socket gone) comes back to a war's hold through the page's own resync, not
// through the gate's messages: the same frames, the same order.
test("a tab that was away comes back to a war's cost: the preparing it left, then the whole war", async ({
	browser,
}) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	const focus = await warTurnEnd(g);
	const away = WHO.find((n) => n !== focus)!;
	const page = await g.ctx[away].newPage();
	let down = false;
	let live: { close: () => Promise<void> } | null = null;
	await page.routeWebSocket(/\/ws(\?.*)?$/, (socket) => {
		if (down) {
			void socket.close();
			return;
		}
		socket.connectToServer();
		live = socket;
	});
	// The wars arrive well after the resync's other reads (a round trip in production, and a busy phone).
	await page.route(/\/api\/tables\/\d+\/wars$/, async (route) => {
		await new Promise((r) => setTimeout(r, 400));
		await route.fallback();
	});
	await visitTable(page, g.gameID);
	await expect(page.locator('.prep-section')).toBeVisible();
	down = true;
	await live!.close();

	// The turn ends while the tab is away.
	const pass = await g.ctx[focus].request.post(`/api/tables/${g.gameID}/refresh-assets`, { data: { asset_ids: [] } });
	expect(pass.ok(), await pass.text()).toBeTruthy();
	await expect(page.locator('.prep-section')).toBeVisible();

	await recordFrames(page);
	down = false;
	await expect(page.locator('.war-area .war-sides')).toBeVisible({ timeout: 15_000 });
	await tableDrawn(page);
	const steps = changes(await framesOf(page), (f) => `${f.step}${f.war ? ` ${f.war}` : ''}`);
	expect(steps, `${away}: the step on screen`).toEqual(['prep', 'card sides']);
});

/** An answer a route keeps back until the test says. */
function heldAnswer() {
	let release = () => {};
	const released = new Promise<void>((resolve) => (release = resolve));
	return { released, release: () => release() };
}

/**
 * A tab at the war's preparing step whose socket the test drops and lets back at will, for the resync specs: each
 * time it is let back the page resyncs. Nothing the table does while it is down reaches the page.
 */
async function resyncRig(browser: Browser) {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	const focus = await warTurnEnd(g);
	const away = WHO.find((n) => n !== focus && n !== 'carol')!;
	const page = await g.ctx[away].newPage();
	let down = false;
	let live: { close: () => Promise<void>; send: (m: string) => void } | null = null;
	await page.routeWebSocket(/\/ws(\?.*)?$/, (socket) => {
		if (down) {
			void socket.close();
			return;
		}
		const server = socket.connectToServer();
		socket.onMessage((m) => server.send(m));
		server.onMessage((m) => socket.send(m));
		live = socket;
	});
	return {
		g,
		focus,
		away,
		page,
		/** Drops the socket, and refuses it until `back`. */
		async drop() {
			down = true;
			await live!.close();
		},
		/** Lets the socket back: the page resyncs. */
		back() {
			down = false;
		},
		/** Says something to the page over the socket that is up, as the server would. */
		say(type: string, payload: Record<string, unknown>) {
			live!.send(JSON.stringify({ type, payload }));
		},
		/** Drops the socket that is up, which reconnects at once. */
		async blip() {
			await live!.close();
		},
		/** The turn ends: the record moves on to the war's first cost of battle, at the next row. */
		async endTurn() {
			const res = await g.ctx[focus].request.post(`/api/tables/${g.gameID}/refresh-assets`, {
				data: { asset_ids: [] },
			});
			expect(res.ok(), await res.text()).toBeTruthy();
		},
	};
}

/** Holds back the answer to the first request of `url` the page makes after `armed()` turns true: the server reads
 *  it at once, and the page is given the (older) answer when the test releases it. */
async function holdFirstAnswer(page: Page, url: RegExp, armed: () => boolean) {
	const held = { n: 0, ...heldAnswer() };
	await page.route(url, async (route) => {
		if (!armed() || held.n++ > 0) return route.fallback();
		const response = await route.fetch();
		await held.released;
		await route.fulfill({ response }).catch(() => {});
	});
	return held;
}

/** Lets a held answer go, and waits until the page has it and everything it set off is read. */
async function deliver(page: Page, held: { release: () => void }, url: RegExp) {
	const answered = page.waitForResponse((r) => url.test(r.url()));
	held.release();
	await (await answered).finished();
	await tableDrawn(page);
}

/** Both costs of battle of the war's first cost row, paid by whoever owes them in turn. */
async function payBothCosts(g: WarGame) {
	for (let guard = 0; guard < 4; guard++) {
		const costs = (await warState(g)).outstanding_costs;
		if (costs.length === 0) break;
		const who = WHO.find((n) => g.ids[n] === costs[0].payer_id)!;
		const res = await g.ctx[who].request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
			data: {
				opponent_id: costs[0].opponent_id,
				choice: 'break_asset',
				marginalia_id: (await assetNamed(g, `${who}'s holding`)).marginalia[0].id,
			},
		});
		expect(res.ok(), await res.text()).toBeTruthy();
	}
	expect((await warState(g)).outstanding_costs, 'both costs are paid').toHaveLength(0);
}

// The wars of a returning tab are read ahead, and a read that is slow or never answers holds nothing for longer than
// the cap: the table moves on without them, and they fill in when they come.
test('a tab that was away, the wars unanswered: it moves on at the cap, and the war fills in when it comes', async ({
	browser,
}) => {
	const rig = await resyncRig(browser);
	const { page } = rig;
	const wars = heldAnswer();
	let holding = false;
	let asked = 0;
	await page.route(/\/api\/tables\/\d+\/wars$/, async (route) => {
		if (holding) {
			asked++;
			await wars.released;
		}
		await route.fallback();
	});
	await page.clock.install();
	await visitTable(page, rig.g.gameID);
	await expect(page.locator('.prep-section')).toBeVisible();
	await rig.drop();
	await rig.endTurn();

	holding = true;
	rig.back();
	await page.clock.runFor(5000); // the reconnect's back-off
	await expect.poll(() => asked, { timeout: 20_000 }).toBeGreaterThan(0);
	await page.clock.runFor(3500); // lib/sync/handOff's cap
	const heading = page.locator('.step-heading .step-label');
	await expect(heading).toContainText('cost of battle');
	wars.release();
	await expect(page.locator('.war-area .war-sides')).toBeVisible();
});

// Two resyncs out at once, finishing in the wrong order. A tab comes back to a cost of battle and its resync waits on
// a held read; the socket drops again, both costs are paid, and the second resync lands the next step first. The
// first, landing last, must not put "Pay the cost of battle" back over it (with no war panel: nothing there
// drew it): the newest resync to land wins (lib/sync/resyncOrder).
test('two resyncs landing in the wrong order: the newer one’s step stays', async ({ browser }) => {
	const rig = await resyncRig(browser);
	const { page } = rig;
	// The first resync's read of the plans is the held one, so it lands last. It is held before it is
	// sent, so that it answers with the plans as they are by then.
	const plans = /\/api\/tables\/\d+\/plans$/;
	let armed = false;
	const held = { n: 0, ...heldAnswer() };
	await page.route(plans, async (route) => {
		if (armed && held.n++ === 0) await held.released;
		await route.fallback();
	});
	await visitTable(page, rig.g.gameID);
	await expect(page.locator('.prep-section')).toBeVisible();

	// The turn ends while the table is away: the cost of battle is the row it comes back to.
	await rig.drop();
	await rig.endTurn();
	armed = true;
	rig.back();
	await expect.poll(() => held.n, { timeout: 20_000 }).toBeGreaterThan(0);

	// While the first resync waits: both costs are paid, and the socket drops again.
	await payBothCosts(rig.g);
	await rig.blip();

	// The second resync lands the next step; the first, landing last, leaves it.
	const heading = page.locator('.step-heading .step-label');
	// Waited for by what only the second brings: the screen from before both has no cost of battle either.
	await expect(heading).toContainText('Set the scene', { timeout: 20_000 });
	await deliver(page, held, plans);
	await expect(heading, `${rig.away}: the step the first resync read is back`).not.toContainText('cost of battle');
	await expect(page.locator('.war-area')).toHaveCount(0);
});

// The page's wiring of lib/sync/resyncOrder, each case on a real page (the rule itself is in resyncOrder.test.ts).
//
// A live row state that comes while a load waits outranks what the load read before it. A reconnect's load buffers
// the socket's events until it lands (lib/sync/ws), so this is the load of a phase change, which does not: it reads
// the preparing step, its plans are slow, the turn ends and the socket says the cost of battle is here. The load,
// landing last, must not put the preparing step back.
test('a live row state that arrives while a phase change’s load waits is not undone when it lands', async ({
	browser,
}) => {
	const rig = await resyncRig(browser);
	const { page, g } = rig;
	let armed = false;
	const plans = /\/api\/tables\/\d+\/plans$/;
	const held = await holdFirstAnswer(page, plans, () => armed);
	await visitTable(page, g.gameID);
	await expect(page.locator('.prep-section')).toBeVisible();

	armed = true;
	rig.say('phase.changed', { phase: 'main_event' }); // the page reads the table again, unbuffered
	await expect.poll(() => held.n, { timeout: 20_000 }).toBeGreaterThan(0);
	// The load has read the preparing step and waits on its plans. The turn ends, and the socket says so.
	await rig.endTurn();
	const heading = page.locator('.step-heading .step-label');
	await expect(heading).toContainText('cost of battle', { timeout: 20_000 });
	await deliver(page, held, plans);
	await expect(heading, `${rig.away}: the load put the step it read back`).toContainText('cost of battle');
	await expect(page.locator('.prep-section')).toHaveCount(0);
});

// The first answer of a resync that lands after a newer one's must not put its game back: a resync reads the
// preparing step at row 3, is held, the turn ends (row 4), the socket drops again and the second resync lands
// row 4. The first lands last, and the row stays 4.
test('the game of an older resync that lands last is not written over the newer one’s', async ({ browser }) => {
	const rig = await resyncRig(browser);
	const { page } = rig;
	let armed = false;
	const state = /\/api\/tables\/\d+\/state$/;
	const held = await holdFirstAnswer(page, state, () => armed);
	await visitTable(page, rig.g.gameID);
	await expect(page.locator('.prep-section')).toBeVisible();
	const title = page.locator('.title-bar .title');
	await expect(title).toContainText('Row 3');

	await rig.drop();
	armed = true;
	rig.back();
	// The first resync reads row 3 now, and its answer is held. The turn ends, and a second resync lands row 4.
	await expect.poll(() => held.n, { timeout: 20_000 }).toBeGreaterThan(0);
	await rig.endTurn();
	await rig.blip();
	await expect(title).toContainText('Row 4', { timeout: 20_000 });
	await deliver(page, held, state);
	await expect(title, `${rig.away}: the older resync's game is back`).toContainText('Row 4');
});

// A delay vote's last face closes it: the war gets its row and the turn passes on.
test("the last face of a war's delay vote: the vote, then the next step, at every seat", async ({ browser }) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await runWarScene(g);
	await declareWar(g);
	await revealFaces(g, { alice: 2 });
	const table = await openSlowed(g, LATE);
	const { bob } = table.pages;
	for (const n of SEATS) await expect(table.pages[n].locator('.war-area .war-sides')).toBeVisible();
	await bob.getByRole('button', { name: 'Pick 2', exact: true }).click();

	const closed = await handOff(
		table,
		'delay-closes',
		() => bob.getByRole('button', { name: 'Submit', exact: true }).click(),
		async () => {
			for (const n of SEATS) await expect(table.pages[n].locator('.war-area')).toHaveCount(0);
		},
	);
	for (const n of SEATS) {
		const steps = changes(closed[n], (f) => `${f.step}${f.war ? ` ${f.war}` : ''}`);
		expect.soft(steps, `${n}: the step on screen`).toEqual(['card vote+sides', 'setup']);
	}
});

// A voter who is not the last has nothing to wait out: their face stays lit under "Submitted", as it does after a reload.
test('a delay vote with a face still owed: the voter’s own face stays lit once it is in', async ({ browser }) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await runWarScene(g);
	await declareWar(g);
	await joinWar(g, 'carol', 1);
	await revealFaces(g, { alice: 2 });
	const bob = await g.ctx.bob.newPage();
	// The row state that says the game now waits on carol is behind his own answer by a second and a half.
	await slowRowState(bob, 0, { late: 1500 });
	await visitTable(bob, g.gameID);
	await bob.getByRole('button', { name: 'Pick 3', exact: true }).click();
	await bob.getByRole('button', { name: 'Submit', exact: true }).click();
	await expect(bob.getByRole('button', { name: 'Submitted' })).toBeVisible();
	await expect(bob.getByRole('button', { name: 'Pick 3', exact: true })).toHaveAttribute('aria-pressed', 'true');
	await bob.waitForTimeout(800);
	await expect(bob.getByRole('button', { name: 'Submitted' })).toBeVisible();
	await expect(bob.getByRole('button', { name: 'Pick 3', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

// One plan resolving and the next starting can land in the same hand-off (a Make Demands, then the plan it
// targets). The next plan's card must be its own, not the last one's handed new data. The second plan is stood
// in for here: a copy of the first under another id, waiting on the same player, in place of the row state.
test('the next plan resolving in the same hand-off gets a card of its own', async ({ browser }) => {
	const g = await seedECGame(browser, { viewport: PHONE });
	track(g.gameID);
	await runScene(g);
	const planID = await prepareEC(g);
	await resolveEC(g, planID);
	await offerTrade(g, planID);
	const nextID = planID + 100_000;
	const { plan } = await (await g.ctx.alice.request.get(`/api/plans/${planID}`)).json();
	const { row_state: rowState } = await (await g.ctx.alice.request.get(`/api/tables/${g.gameID}`)).json();
	// A watcher's page: the player who acted refetches the whole plan list, which would drop the stand-in.
	const carol = await g.ctx.carol.newPage();
	let resolved = false;
	const held = await slowRowState(carol, GAP_MS, {
		rewrite: (msg) => {
			if (msg.type === 'plan.resolved') resolved = true;
			if (msg.type !== 'row_state.changed' || !resolved) return [msg];
			return [
				{ type: 'plan.prepared', payload: { plan: { ...plan, id: nextID, status: 'resolving' } } },
				{ type: 'row_state.changed', payload: { row_state: { ...rowState, plan_id: nextID } } },
			];
		},
	});
	await visitTable(carol, g.gameID);
	// The card carries everything its panel holds: mark it, and the next plan's must not be the marked one.
	const card = carol.locator('.plan-panel');
	await card.evaluate((el) => el.setAttribute('data-first-plan', ''));

	const between = held();
	const res = await g.ctx.alice.request.post(`/api/plans/${planID}/fair-trade`, { data: { action: 'accept' } });
	expect(res.ok(), await res.text()).toBeTruthy();
	await between;
	await carol.waitForTimeout(GAP_MS * 2);
	await expect(card).toBeVisible();
	await expect(card).not.toHaveAttribute('data-first-plan');
});

// A post made while a move is on its way is never lost, the socket cut or not. Chat goes out behind whatever the
// server holds for the move, in the order it was made (hub/outbox.go has its own tests); and a page whose socket
// drops in that gap reads the table afresh, the post and the step with it. The cut is the case run here.
test('a post made in the middle of a slow move arrives once, and loses nothing, with the socket cut', async ({
	browser,
}) => {
	const g = await seedECGame(browser, { viewport: PHONE });
	track(g.gameID);
	await g.ctx.alice.request.post(`/api/tables/${g.gameID}/scenes`, {
		data: {
			situation: 'A quiet moment before the storm.',
			location_custom: 'The Orangery',
			time_elapsed: 'days',
			present_peer_ids: [],
		},
	});
	// Sockets are kept by the page so the test can cut them, as a phone going under a bridge does.
	await g.ctx.bob.addInitScript(() => {
		const w = window as unknown as { __sockets: WebSocket[] };
		w.__sockets = [];
		window.WebSocket = new Proxy(window.WebSocket, {
			construct(target, args: [string | URL, (string | string[])?]) {
				const socket = new target(...args);
				w.__sockets.push(socket);
				return socket;
			},
		});
	});
	const bob = await g.ctx.bob.newPage();
	const held = await slowRowState(bob, GAP_MS);
	await visitTable(bob, g.gameID);
	await expect(bob.locator('.scene-details')).toBeVisible();
	await openPane(bob, 'Chat');
	const said = bob.locator('[aria-label="Chat"] .message').filter({ hasText: 'said in the middle of the move' });

	const between = held();
	const ended = await g.ctx.alice.request.post(`/api/tables/${g.gameID}/end-scene`, {
		data: { record_line: 'The scene closes.' },
	});
	expect(ended.ok(), await ended.text()).toBeTruthy();
	await between;
	const said1 = await g.ctx.carol.request.post(`/api/tables/${g.gameID}/posts`, {
		data: { body: 'said in the middle of the move' },
	});
	expect(said1.ok(), await said1.text()).toBeTruthy();
	await bob.evaluate(() => (window as unknown as { __sockets: WebSocket[] }).__sockets.forEach((s) => s.close()));

	await expect(said).toHaveCount(1);
	await openPane(bob, 'Play');
	await expect(bob.locator('.prep-section')).toBeVisible();
	await bob.waitForTimeout(GAP_MS * 2);
	await expect(said, 'once, not doubled by the catch-up').toHaveCount(1);
});

// ── A step that passes on inside a plan ──
// The card stays, and what changes is the plan's row, which the page used to read after the frame: for a round trip
// the new row state was drawn over the old step, as the next player's. plan.updated carries the row now.

/** From here no read of a plan is answered, so the frame alone must bring each seat's new card. */
async function holdPlanReads(pages: Record<Seat, Page>) {
	for (const n of SEATS)
		await pages[n].route(/\/api\/plans\/\d+$/, (route) =>
			route.request().method() === 'GET' ? undefined : route.fallback(),
		);
}

/** Each seat's card is the old step and then the new one, and the heading never says the new step over the old. */
function expectPassedOn(
	frames: Record<Seat, Frame[]>,
	name: string,
	from: string,
	to: string,
	step: (card: string) => string,
) {
	for (const n of SEATS) {
		const who = `${name}, ${n}`;
		expect
			.soft(
				changes(frames[n], (f) => step(f.card)),
				`${who}: the card`,
			)
			.toEqual([from, to]);
		for (const line of ['who', 'label'] as const) {
			const [first, last] = [frames[n][0][line], frames[n].at(-1)![line]];
			if (first === last) continue;
			const early = frames[n].filter((f) => f[line] === last && step(f.card) === from);
			expect.soft(early.length, `${who}: frames with "${last}" over the old step`).toBe(0);
		}
	}
}

/** Alice's Spread Rumors about bob's holding, resolving, its dice forced to a make of 2: alice picks. */
async function seedRumor(browser: Browser) {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const seeded = await demand.call(fixture, 'post', '/api/dev/seed', { phase: 'main_event', players: SEATS });
	await fixture.dispose();
	const gameID: number = seeded.game_id;
	track(gameID);
	const ctx = await seats(browser);
	const api = ctx.alice.request;
	const { assets } = await demand.call(api, 'get', `/api/tables/${gameID}/assets`);
	const target = (assets as { id: number; name: string }[]).find((a) => a.name === "bob's holding")!;
	await playTurnScene(api, gameID);
	const prepared = await demand.call(api, 'post', `/api/tables/${gameID}/prepare-plan`, {
		plan_type: 'spread_rumors',
		target_asset_id: target.id,
		preparation_notes: 'Something about the Duchess and her wine.',
	});
	const planID: number = prepared.plan.id;
	await demand.call(api, 'post', '/api/dev/advance-row', { game_id: gameID, advance_to: 5 });
	// Advancing onto the row may already have started it.
	await api.post(`/api/plans/${planID}/resolve`);
	const cast = await demand.call(api, 'post', `/api/plans/${planID}/sr-cast-roll`, {
		rumor: 'The Duchess waters her wine.',
		how: 'In every tavern.',
	});
	await demand.call(api, 'post', '/api/dev/force-roll', { roll_id: cast.roll.id, outcome: 'make', result: 2 });
	return { gameID, ctx };
}

// The roll's sheet is in the way of what comes after a roll, which is what these two are about.
test.describe('after a roll', () => {
	test.use({ passRollSheets: true });

	test('Spread Rumors: asking for consent, then agreeing with a step left, at every seat', async ({ browser }) => {
		const g = await seedRumor(browser);
		const table = await openSlowed(g);
		const { alice, bob } = table.pages;
		await alice.getByRole('button', { name: 'More Take an asset from' }).click();
		await alice.getByRole('button', { name: 'More Hide the source' }).click();
		await alice.getByRole('button', { name: 'Next: choose assets' }).click();
		await alice.locator('.choices-section .card', { hasText: "bob's artifact" }).getByRole('checkbox').click();
		await holdPlanReads(table.pages);

		const asked = await handOff(
			table,
			'rumor-asks',
			() => alice.getByRole('button', { name: 'Request consent' }).click(),
			() => expectHeading(bob, 'Your move. Consent to the take'),
		);
		expectPassedOn(asked, 'asking consent', 'picking', 'consent', (c) =>
			c.includes('Consent needed') ? 'consent' : 'picking',
		);

		// The step in between was the preparer's own view of the request just answered: "Asking bob to give up …".
		const agreed = await handOff(
			table,
			'rumor-agrees',
			() => bob.getByRole('button', { name: 'Agree', exact: true }).click(),
			() => expectHeading(alice, 'Your move. Hide the source'),
		);
		expectPassedOn(agreed, 'agreeing', 'consent', 'hide', (c) =>
			c.includes('Consent needed') ? 'consent' : c.includes('Hide on one of') ? 'hide' : `between: ${c.slice(-60)}`,
		);
	});

	test('Make Demands: a draft pick passes on, at every seat', async ({ browser }) => {
		const f = await demand.seedMD();
		await demand.prepareDemand(f);
		await demand.reachRow(f);
		await demand.rollDemand(f, 'make');
		const table = await openSlowed({ gameID: f.gameID, ctx: await seats(browser) });
		const { row_state: row } = await demand.call(f.api.alice, 'get', `/api/tables/${f.gameID}/state`);
		const picker: Seat = row.acting_player_ids.includes(f.ids.alice) ? 'alice' : 'bob';
		const next: Seat = picker === 'alice' ? 'bob' : 'alice';
		await table.pages[picker].getByRole('button', { name: /^Control leverage/ }).click();
		await holdPlanReads(table.pages);

		const picked = await handOff(
			table,
			'draft-pick',
			() => table.pages[picker].getByRole('button', { name: 'Pick option' }).click(),
			() => expectHeading(table.pages[next], 'Your move. Draft pick'),
		);
		expectPassedOn(picked, 'a draft pick', 'none', 'one', (c) =>
			c.includes('1 of 4 picked') ? 'one' : c.includes('0 of 4 picked') ? 'none' : c,
		);
	});
});

/** A duel open at its stakes, each duellist with a second asset to lay. */
async function seedStakes(browser: Browser) {
	const g = await duel.seedDuel(browser, { viewport: PHONE });
	const second = {
		alice: await duel.addPeer(g, 'alice', 'Alice Second'),
		bob: await duel.addPeer(g, 'bob', 'Bob Second'),
	};
	await duel.openDuel(g);
	return { g, second };
}

test('Propose Duel: the last stake passes the step to the first bout, at every seat', async ({ browser }) => {
	const { g, second } = await seedStakes(browser);
	await duel.selectStakes(g, 'alice', [second.alice]);
	const table = await openSlowed(g);
	const { alice, bob } = table.pages;
	await bob.locator('.choices-section .card', { hasText: 'Bob Second' }).getByRole('checkbox').click();
	await holdPlanReads(table.pages);

	const staked = await handOff(
		table,
		'last-stake',
		() => bob.getByRole('button', { name: /^Commit 1 stake/ }).click(),
		() => expectHeading(alice, 'Your move. Declare the bout'),
	);
	expectPassedOn(staked, 'the last stake', 'stakes', 'bouts', (c) =>
		c.includes('How a bout works') ? 'bouts' : c.includes('The stakes') ? 'stakes' : c,
	);
});

// The duel's stakes and bouts are a read of their own, asked by the move's event and again by the plan it changes.
// Two moves a moment apart must not leave the first one's answer on screen.
test('Propose Duel: an older answer of the duel’s own read, landing last, is not drawn', async ({ browser }) => {
	const { g, second } = await seedStakes(browser);
	const carol = await duel.openTable(g, 'carol');
	const card = carol.locator('.plan-panel.resolving');
	await expect(card).toContainText('The stakes');

	const held: Array<() => Promise<void>> = [];
	let holding = true;
	await carol.route('**/duel-state', async (route) => {
		if (!holding) return route.fallback();
		const response = await route.fetch();
		held.push(() => route.fulfill({ response }));
	});
	await duel.selectStakes(g, 'alice', [second.alice]);
	await expect.poll(() => held.length).toBeGreaterThan(0);
	await painted(carol);
	holding = false;
	await duel.selectStakes(g, 'bob', [second.bob]);
	await expect(card).toContainText('Bob Second');

	for (const answer of held) await answer();
	await painted(carol);
	await expect(card).toContainText('Bob Second');
});

/** Notes, on every painted frame from now on, a bouts screen that isn't showing both of the viewer's own dice. */
async function watchOwnDice(page: Page) {
	await page.evaluate(() => {
		const w = window as unknown as { __lostDice: string[] };
		w.__lostDice = [];
		const tick = () => {
			const dice = [...document.querySelectorAll('.bout-grid .stake-line.is-mine [role="img"]')].map((d) =>
				d.getAttribute('aria-label')!,
			);
			if (document.querySelector('.bout-grid') && (dice.length !== 2 || dice.some((d) => d.includes('hidden'))))
				w.__lostDice.push(dice.join(' | ') || 'none');
			requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	});
}

// The duel's events carry what everyone may see of it, so a bout is drawn with the step it moves: no read of the
// duel or of the plan is answered here. A duellist's own dice, which only a read gives, stay as they were.
test('Propose Duel: a declare, an answer and the last bout are drawn from their messages, at every seat', async ({
	browser,
}) => {
	// bob wins, so the roll is a mar with a claim left for him to make: a claim with no choice in it settles
	// itself, and takes the card with it.
	const d = await duel.duelWithDice(browser, 'bobWins', { alice: 2, bob: 2 }, { viewport: PHONE });
	const table = await openSlowed(d);
	const { pages } = table;
	for (const n of SEATS) await expect(pages[n].locator('.bout-grid')).toBeVisible();
	await holdPlanReads(pages);
	for (const n of SEATS) await pages[n].route('**/duel-state', () => undefined);
	for (const n of ['alice', 'bob'] as const) await watchOwnDice(pages[n]);

	const card = (n: Seat) => pages[n].locator('.plan-panel.resolving');
	const bout = (c: string) =>
		c.includes('Remaining') || c.includes('Played')
			? `${c.includes('Played') ? 'one played' : 'none played'}${/calls (higher|lower) with/.test(c) ? ', called' : ''}`
			: 'roll';
	const move = async (name: string, from: string, to: string, act: () => Promise<APIResponse>) => {
		const frames = await handOff(
			table,
			name,
			async () => expect((await act()).ok()).toBeTruthy(),
			async () => {
				for (const n of SEATS)
					await expect.poll(async () => bout((await card(n).textContent())!.replace(/\s+/g, ' '))).toBe(to);
			},
		);
		expectPassedOn(frames, name, from, to, bout);
	};

	await move('declare', 'none played', 'none played, called', () =>
		duel.declare(d, 'alice', d.aliceStake, duel.aliceCall(d, false)),
	);
	await move('answer', 'none played, called', 'one played', () => duel.respond(d, 'bob', d.bobStake));

	const [actorID] = (await duel.rowState(d)).acting_player_ids!;
	const [declarer, responder] = actorID === d.ids.alice ? (['alice', 'bob'] as const) : (['bob', 'alice'] as const);
	// Each duellist's next stake and its die, as only its owner reads them.
	const next = async (who: 'alice' | 'bob') =>
		(await duel.duelState(d, who)).stakes.find((x) => x.player_id === d.ids[who] && !x.is_resolved)!;
	const [mine, theirs] = [await next(declarer), await next(responder)];
	// A tie drops its dice, and leaves alice none all the same.
	const call = duel.callFor(mine.hidden_die!, theirs.hidden_die!, declarer === 'bob') ?? 'high';
	await move('declare-2', 'one played', 'one played, called', () => duel.declare(d, declarer, mine.id, call));
	await move('last-answer', 'one played, called', 'roll', () => duel.respond(d, responder, theirs.id));

	for (const n of ['alice', 'bob'] as const)
		expect(await pages[n].evaluate(() => (window as unknown as { __lostDice: string[] }).__lostDice), n).toEqual([]);
});

// A cast opens the roll, which was a read too. roll.created carries the dice and players, so with no read of the plan
// or of the roll answered, each seat's card still goes from the preparer's form straight to the roll.
async function expectCastInOne(pages: Record<Seat, Page>, form: string, cast: () => Promise<unknown>) {
	await holdPlanReads(pages);
	for (const n of SEATS)
		await pages[n].route(/\/api\/rolls\/\d+$/, (route) =>
			route.request().method() === 'GET' ? undefined : route.fallback(),
		);
	// The caster's answer after the move's message, as it mostly is. Ahead of it, the answer alone is drawn, "Loading…".
	await pages.alice.route(/\/api\/plans\/\d+\/(seek-)?cast-roll$/, async (route) => {
		const response = await route.fetch();
		await new Promise((resolve) => setTimeout(resolve, 300));
		await route.fulfill({ response });
	});
	for (const n of SEATS) await expect(pages[n].getByText(form)).toBeVisible();
	for (const n of SEATS) await animationsDone(pages[n]);
	for (const n of SEATS) await recordFrames(pages[n]);
	await cast();
	for (const n of SEATS) await expect(pages[n].getByRole('button', { name: 'Call difficulty vote' })).toBeVisible();
	// Past the caster's own answer.
	await pages.alice.waitForTimeout(400);
	const frames = {} as Record<Seat, Frame[]>;
	for (const n of SEATS) frames[n] = await framesOf(pages[n]);
	expectPassedOn(frames, 'the cast', 'form', 'roll', (c) =>
		c.includes('Call difficulty vote') ? 'roll' : c.includes(form) ? 'form' : `between: ${c.slice(-80)}`,
	);
}

test('Seek Answers: a cast puts the roll up with its move, at every seat', async ({ browser }) => {
	const t = await seek.setUp(browser, track, opened);
	await seek.openTables(t);
	const pages = { alice: t.alice.page, bob: t.bob.page, carol: t.carol.page };
	await expectCastInOne(pages, 'Restate your methods of research', () => seek.castFromUI(t, 'The ledgers lie.'));
});

test('Chronicle Histories: a cast puts the roll up with its move, at every seat', async ({ browser }) => {
	const g = await chron.seedCHGame(browser, PHONE);
	track(g.gameID);
	await chron.runScene(g);
	await chron.resolveCH(g, await chron.prepareCH(g));
	const pages = {} as Record<Seat, Page>;
	for (const n of SEATS) {
		pages[n] = await g.ctx[n].newPage();
		await visitTable(pages[n], g.gameID);
	}
	await pages.alice.getByPlaceholder('Describe the moment from the past').fill('A cold archive, long ago.');
	const cast = pages.alice.getByRole('button', { name: 'Set the scene & gather your dice' });
	// The form is named by its field: the tapped button reads "…" until its request answers.
	await expectCastInOne(pages, 'Set the scene (this goes to the chat)', () => cast.click());
});

// A war's move changes the war and who it waits on together. The page reads the wars apart from the move's
// messages, so it reads them before it draws them: with those reads slow, the old step stays, whole.

/** Holds back every read of a war or of the wars, from now on, by a round trip to production and more. */
async function slowWarReads(page: Page, ms = 600) {
	await page.route(/\/api\/(tables\/\d+\/wars|plans\/\d+\/war-state)$/, async (route) => {
		await new Promise((r) => setTimeout(r, ms));
		await route.fallback().catch(() => {});
	});
}

/** A war at its cost of battle, open at every seat with the war reads slowed, and recording. */
async function warAtPayment(browser: Browser, opts: Parameters<typeof warAtCostRow>[1]) {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await warAtCostRow(g, opts);
	const pages = {} as Record<Seat, Page>;
	for (const n of SEATS) {
		pages[n] = await g.ctx[n].newPage();
		await visitTable(pages[n], g.gameID);
		await expect(pages[n].locator('.war-area .owed-line').first()).toBeVisible();
	}
	for (const n of SEATS) await slowWarReads(pages[n]);
	for (const n of SEATS) await animationsDone(pages[n]);
	for (const n of SEATS) await recordFrames(pages[n]);
	return { g, pages };
}

/** `who` pays against `opponent` by tearing their holding, over the API. */
async function pay(g: WarGame, who: Seat, opponent: Seat) {
	const holding = await assetNamed(g, `${who}'s holding`);
	const res = await g.ctx[who].request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
		data: { opponent_id: g.ids[opponent], choice: 'break_asset', marginalia_id: holding.marginalia[0].id },
	});
	expect(res.status(), await res.text()).toBe(200);
}

/** The steps a war's payment list went through at a seat. */
const costs = async (page: Page) => changes(await framesOf(page), (f) => f.cost);

test('a payment passing the cost on: the old list, then the new one with its form, at every seat', async ({
	browser,
}) => {
	const { pages } = await warAtPayment(browser, { faces: { alice: 2, bob: 3 } });
	const form = pages.bob.getByRole('group', { name: 'Your cost of battle' });
	await form.getByRole('button', { name: 'alice', exact: true }).click();
	await form.locator('.card', { hasText: "bob's holding" }).locator('.m-tap').click();
	await form.getByRole('button', { name: 'Pay cost' }).click();
	for (const n of SEATS) await expect(pages[n].locator('.war-area .owed-against')).toHaveCount(1);

	const old = "2 bob's cost of battle: Pay cost";
	const next = "1 alice's cost of battle: Pay cost";
	expect.soft(await costs(pages.carol), 'the watcher').toEqual([old, next]);
	expect.soft(await costs(pages.alice), 'the next payer').toEqual([old, '1 Your cost of battle: Pay cost']);
	// The payer's button works until the step moves: never the old form, free again.
	expect
		.soft(await costs(pages.bob), 'the payer')
		.toEqual(['2 Your cost of battle: Pay cost', '2 Your cost of battle: …', next]);
});

test('two payments in quick succession: each list whole and in order, at every seat', async ({ browser }) => {
	const { g, pages } = await warAtPayment(browser, {
		enemies: ['bob', 'carol'],
		faces: { alice: 2, bob: 3, carol: 1 },
	});
	expect(await frontPayer(g)).toBe('carol');
	await pay(g, 'carol', 'alice');
	await pay(g, 'bob', 'alice');
	for (const n of SEATS) await expect(pages[n].locator('.war-area .owed-against')).toHaveCount(2);

	const whose = (who: Seat, at: Seat) => (who === at ? 'Your' : `${who}'s`);
	for (const n of SEATS) {
		const state = (owed: number, payer: Seat) => `${owed} ${whose(payer, n)} cost of battle: Pay cost`;
		const seen = await costs(pages[n]);
		// The middle one may be passed over, when both answers are in together.
		const all = [state(4, 'carol'), state(3, 'bob'), state(2, 'alice')];
		expect.soft([all, [all[0], all[2]]], `${n}: ${seen.join(' → ')}`).toContainEqual(seen);
	}
});

// A read of the wars that outlasts the cap: the move is drawn without it, the new heading over the old war, and
// the panel's own read brings that right. When the slow one does answer it is the older, and takes nothing back.
test('a read of the wars that answers after the cap takes nothing back, at a watcher', async ({ browser }) => {
	const { g, pages } = await warAtPayment(browser, {
		enemies: ['bob', 'carol'],
		faces: { alice: 2, bob: 3, carol: 1 },
	});
	const { alice } = pages;
	let answerList = () => {};
	const listDue = new Promise<void>((r) => (answerList = r));
	let lists = 0;
	await alice.route(/\/api\/tables\/\d+\/wars$/, async (route) => {
		if (++lists > 1) return; // no later read of the list answers
		const response = await route.fetch(); // the war as it was after the first payment
		await listDue;
		await route.fulfill({ response });
	});
	let readOwn = () => {};
	const ownDue = new Promise<void>((r) => (readOwn = r));
	await alice.route(/\/api\/plans\/\d+\/war-state$/, async (route) => {
		await ownDue;
		await route.fallback().catch(() => {});
	});
	const owed = alice.locator('.war-area .owed-against');

	await pay(g, 'carol', 'alice');
	await expect(alice.locator('.step-heading .who-line .layer.current')).toContainText('bob', { timeout: 10_000 });
	await expect(owed, 'the cap: the new heading over the old war').toHaveCount(4);
	readOwn();
	await expect(owed).toHaveCount(3);
	await pay(g, 'bob', 'alice');
	await expect(owed).toHaveCount(2, { timeout: 10_000 });

	const answered = alice.waitForResponse(/\/wars$/);
	answerList();
	await (await answered).finished();
	await afterTwoFrames(alice);
	const lines = changes(await framesOf(alice), (f) => f.cost.split(' ')[0]);
	expect(lines).toEqual(['4', '3', '2']);
	await alice.unrouteAll({ behavior: 'ignoreErrors' });
});

// Two payments inside the cap, the first read of the list still out: both moves are drawn at the cap, the panel
// asks for its war, and the slow read answers before anything newer does. Taken by the panel, it would drop the
// panel's own newer answer and leave the payer with three payments and no form.
test('two payments, then the cap: a slow read of the list leaves the next payer their form', async ({ browser }) => {
	const { g, pages } = await warAtPayment(browser, {
		enemies: ['bob', 'carol'],
		faces: { alice: 2, bob: 3, carol: 1 },
	});
	const { alice } = pages;
	let answerSlow = () => {};
	const slowDue = new Promise<void>((r) => (answerSlow = r));
	let answerRest = () => {};
	const restDue = new Promise<void>((r) => (answerRest = r));
	let lists = 0;
	let read = false;
	await alice.route(/\/api\/tables\/\d+\/wars$/, async (route) => {
		const mine = ++lists;
		if (mine === 2) return; // the second move's read never answers
		if (mine === 1) {
			const response = await route.fetch(); // the war after the first payment
			read = true;
			await slowDue;
			return route.fulfill({ response });
		}
		await restDue;
		await route.fallback().catch(() => {});
	});
	await alice.route(/\/api\/plans\/\d+\/war-state$/, async (route) => {
		await restDue;
		await route.fallback().catch(() => {});
	});

	await pay(g, 'carol', 'alice');
	await expect.poll(() => read).toBe(true);
	await pay(g, 'bob', 'alice');
	await expect.poll(() => lists).toBe(2);
	await expect(alice.locator('.step-heading .who-line .layer.current')).toContainText('Your move', {
		timeout: 10_000, // the cap
	});
	const answered = alice.waitForResponse(/\/wars$/);
	answerSlow();
	await (await answered).finished();
	await afterTwoFrames(alice);
	answerRest();
	await expect(alice.locator('.war-area .owed-against')).toHaveCount(2);
	const form = alice.getByRole('group', { name: 'Your cost of battle' });
	await expect(form.locator('button.primary')).toHaveText('Pay cost');
	await alice.unrouteAll({ behavior: 'ignoreErrors' });
});

// Nothing about a proposal can be told from the war already on screen, so the panel takes the page's.
test('peace terms proposed: the terms and their vote arrive with the heading, at the voter and a watcher', async ({
	browser,
}) => {
	const { g, pages } = await warAtPayment(browser, { faces: { alice: 2, bob: 3 } });
	const res = await g.ctx.bob.request.post(`/api/plans/${g.planID}/propose-peace`, {
		data: { terms: 'A hostage each way.' },
	});
	expect(res.status(), await res.text()).toBe(200);
	for (const n of SEATS) await expect(pages[n].locator('.war-area').getByText('A hostage each way.')).toBeVisible();

	for (const n of ['alice', 'carol'] as const) {
		// Nobody pays while terms are on the table, so the list goes as the vote arrives.
		expect.soft(await costs(pages[n]), n).toEqual(["2 bob's cost of battle: Pay cost", '0 no form + Accept']);
	}
});

// A declaration opens the delay vote, which draws the war's panel: the page reads the wars and the panel's code
// before it opens. The reveal is the widget's own read, after.
test('a war declared: the preparing, then the sides, then the vote, at every seat', async ({ browser }) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await runWarScene(g);
	const pages = {} as Record<Seat, Page>;
	for (const n of SEATS) {
		pages[n] = await g.ctx[n].newPage();
		await visitTable(pages[n], g.gameID);
	}
	const { alice } = pages;
	await alice.getByText('Make War', { exact: true }).click();
	await alice.getByRole('button', { name: 'bob', exact: true }).click();
	await alice.getByPlaceholder('Why are you going to war?').fill('Insulted.');
	for (const n of SEATS) {
		await slowWarReads(pages[n]);
		await pages[n].route(/\/(_app\/immutable|api\/reveals)\//, async (route) => {
			await new Promise((r) => setTimeout(r, 600));
			await route.fallback().catch(() => {});
		});
	}
	for (const n of SEATS) await animationsDone(pages[n]);
	for (const n of SEATS) await recordFrames(pages[n]);
	await alice.getByRole('button', { name: 'Prepare to Make War' }).click();
	for (const n of SEATS) await expect(pages[n].locator('.war-area .face-row')).toBeVisible({ timeout: 15_000 });

	for (const n of SEATS) {
		const steps = changes(await framesOf(pages[n]), (f) => `${f.step}${f.war ? ` ${f.war}` : ''}`);
		// The vote's locked form is drawn with the sides, so no frame shows the sides over a vote still loading.
		expect.soft(steps, `${n}: the step on screen`).toEqual(['prep', 'card vote+sides']);
		await pages[n].unrouteAll({ behavior: 'ignoreErrors' });
	}
});

test('a Liaise declared: its delay vote opens with its panel in, at every seat', async ({ browser }) => {
	const g = await liaise.seedLiaise(browser, 'none');
	track(g.gameID);
	const pages = {} as Record<Seat, Page>;
	for (const n of SEATS) {
		pages[n] = await g.ctx[n].newPage();
		await visitTable(pages[n], g.gameID);
		await pages[n].route(/\/_app\/immutable\//, async (route) => {
			await new Promise((r) => setTimeout(r, 600));
			await route.fallback().catch(() => {});
		});
	}
	for (const n of SEATS) await recordFrames(pages[n]);
	await liaise.prepareLiaison(g);
	for (const n of SEATS) await expect(pages[n].locator('.face-row')).toBeVisible({ timeout: 15_000 });

	for (const n of SEATS) {
		const frames = await framesOf(pages[n]);
		expect.soft(frames.filter((f) => f.loading).length, `${n}: frames with “Loading…”`).toBe(0);
		await pages[n].unrouteAll({ behavior: 'ignoreErrors' });
	}
});

// A tab that was away while a delay vote was declared comes back to it through the page's own resync, which has
// no frame to take the new plan from.
async function awayAtEverySeat(g: { gameID: number; ctx: Record<Seat, BrowserContext> }) {
	const pages = {} as Record<Seat, Page>;
	const live: Record<string, { close: () => Promise<void> }> = {};
	let down = false;
	for (const n of SEATS) {
		const page = (pages[n] = await g.ctx[n].newPage());
		await page.routeWebSocket(/\/ws(\?.*)?$/, (socket) => {
			if (down) return void socket.close();
			socket.connectToServer();
			live[n] = socket;
		});
		// A busy phone: the wars and the panel's code come well after the resync's other reads.
		await page.route(/\/api\/tables\/\d+\/wars$|\/_app\/immutable\//, async (route) => {
			await new Promise((r) => setTimeout(r, 600));
			await route.fallback().catch(() => {});
		});
		await visitTable(page, g.gameID);
	}
	return {
		pages,
		async drop() {
			down = true;
			for (const n of SEATS) await live[n].close();
		},
		async back() {
			for (const n of SEATS) await recordFrames(pages[n]);
			down = false;
		},
	};
}

test('a tab that was away comes back to a war’s delay vote: the step it left, then the whole vote', async ({
	browser,
}) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await runWarScene(g);
	const away = await awayAtEverySeat(g);
	for (const n of SEATS) await expect(away.pages[n].locator('.prep-section')).toBeVisible();
	await away.drop();
	await declareWar(g);
	await away.back();
	for (const n of SEATS) await expect(away.pages[n].locator('.war-area .face-row')).toBeVisible({ timeout: 20_000 });
	for (const n of SEATS) await expect(away.pages[n].locator('.war-area .war-sides')).toBeVisible();
	for (const n of SEATS) await tableDrawn(away.pages[n]);
	for (const n of SEATS) {
		const frames = await framesOf(away.pages[n]);
		const steps = changes(frames, (f) => `${f.step}${f.war ? ` ${f.war}` : ''}${f.loading ? ' loading' : ''}`);
		expect.soft(steps, `${n}: the step on screen`).toEqual(['prep', 'card vote+sides']);
		await away.pages[n].unrouteAll({ behavior: 'ignoreErrors' });
	}
});

test('a tab that was away comes back to a Liaise’s delay vote: the step it left, then the whole vote', async ({
	browser,
}) => {
	const g = await liaise.seedLiaise(browser, 'none');
	track(g.gameID);
	const away = await awayAtEverySeat(g);
	await away.drop();
	await liaise.prepareLiaison(g);
	await away.back();
	for (const n of SEATS) await expect(away.pages[n].locator('.face-row')).toBeVisible({ timeout: 20_000 });
	for (const n of SEATS) await tableDrawn(away.pages[n]);
	for (const n of SEATS) {
		const frames = await framesOf(away.pages[n]);
		const steps = changes(frames, (f) => `${f.step}${f.loading ? ' loading' : ''}${f.tiles ? ' vote' : ''}`);
		expect.soft(steps, `${n}: the step on screen`).toEqual(['setup', 'none vote']);
		await away.pages[n].unrouteAll({ behavior: 'ignoreErrors' });
	}
});
