import { test, expect, type Browser, type BrowserContext, type Page } from './fixtures';
import { cleanupGameAfterEach, expectHeading, openPane, visitTable } from './helpers';
import { shot } from './helpers/fadeAudit';
import { changes, framesOf, painted, recordFrames, slowRowState, type Frame } from './helpers/stepFrames';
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
	advanceTo,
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
// watchers. The second message is held back here, so frames are always painted between the two.
// Each hand-off also runs with the socket late, so the player who tapped has their answer and their
// own reads back before either message.
//
// Set SHOTS_DIR to also write a screenshot of each seat between the two messages and either side.

const PHONE = { width: 375, height: 812 };
const track = cleanupGameAfterEach();
closeContextsAfterEach();
closeWarContexts();

/** How long `row_state.changed` is held back: many frames, and more than any server takes locally. */
const GAP_MS = 400;
/** How far a late socket lags the requests: past the helper's read delay, so a read sent after a tap
 *  answers before the first message does. */
const LATE_MS = 500;
const SOCKETS = [
	{ late: 0, socket: '' },
	{ late: LATE_MS, socket: ', with the socket late' },
];

type Seat = 'alice' | 'bob' | 'carol';
const SEATS: Seat[] = ['alice', 'bob', 'carol'];

async function openSlowed(
	g: { gameID: number; ctx: Record<Seat, BrowserContext> },
	socket?: Parameters<typeof slowRowState>[2],
) {
	const pages = {} as Record<Seat, Page>;
	const held = {} as Record<Seat, () => Promise<void>>;
	for (const n of SEATS) {
		pages[n] = await g.ctx[n].newPage();
		held[n] = await slowRowState(pages[n], GAP_MS, socket);
		await visitTable(pages[n], g.gameID);
	}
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
	await pages.alice.waitForTimeout(1000);
	for (const n of SEATS) await shot(pages[n], `${name}-1-before-${n}`);
	for (const n of SEATS) await recordFrames(pages[n]);
	const between = SEATS.map((n) => held[n]());
	await act();
	await Promise.all(between);
	for (const n of SEATS) await painted(pages[n]);
	await Promise.all(SEATS.map((n) => shot(pages[n], `${name}-2-between-${n}`)));
	await arrived();
	await pages.alice.waitForTimeout(1000);
	for (const n of SEATS) await shot(pages[n], `${name}-3-after-${n}`);
	const frames = {} as Record<Seat, Frame[]>;
	for (const n of SEATS) frames[n] = await framesOf(pages[n]);
	return frames;
}

/** The hand-off reads as one change: the old step, then the new one, with the heading and the title turning
 *  once at most. `loading` steps (the new step still asking the server what it offers) are the new step. */
function expectOneChange(frames: Record<Seat, Frame[]>, from: string, to: string, name: string) {
	for (const n of SEATS) {
		const who = `${name}, ${n}`;
		const steps = changes(frames[n], (f) => f.step).filter((s) => s !== `${to}(loading)`);
		expect.soft(steps, `${who}: the step on screen`).toEqual([from, to]);
		// What each step is drawn as, faded or not: no frame of a watcher's words bright in a copy's place.
		const looks = changes(
			frames[n].filter((f) => f.step !== `${to}(loading)`),
			(f) => `${f.step} ${f.faded ? 'faded' : 'bright'}`,
		);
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

for (const { late, socket } of SOCKETS) {
	test(`scene to preparing, then a refresh to the next scene: old step, then new, at every seat${socket}`, async ({
		browser,
	}) => {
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
		const table = await openSlowed(g, { late });
		const { alice, bob, carol } = table.pages;
		for (const p of [alice, bob, carol]) await expect(p.locator('.scene-details')).toBeVisible();

		await alice.getByLabel('What happened, in a line?').fill('The scene closes.');
		const ended = await handOff(
			table,
			'scene-to-prep',
			() => alice.getByRole('button', { name: 'End Scene', exact: true }).click(),
			async () => {
				for (const p of [alice, bob, carol])
					await expect(p.getByText('Refresh 0 assets', { exact: true })).toBeVisible();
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
}

/** Exchange Courtiers resolving with bob's offer in: alice accepts, the plan closes, bob sets the next scene. */
async function acceptTheTrade(browser: Browser, name: string, socket?: Parameters<typeof slowRowState>[2]) {
	const g = await seedECGame(browser, { viewport: PHONE });
	track(g.gameID);
	await runScene(g);
	const planID = await prepareEC(g);
	await resolveEC(g, planID);
	await offerTrade(g, planID);
	const table = await openSlowed(g, socket);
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
}

for (const { late, socket } of SOCKETS) {
	test(`a plan resolving into the next scene: the card, then the setup, at every seat${socket}`, async ({
		browser,
	}) => {
		await acceptTheTrade(browser, 'resolve-to-setup', { late });
	});

	// A plan whose last sub-step resolves it (Seek Answers, Spread Rumors, Spread Propaganda) tells the table the
	// plan changed and then, at once, that it resolved. The read the first sets off answers "resolved": it must not
	// take the card while the hand-off is waiting for its row state.
	test(`a plan changed just before it resolves: the refetch does not take the card early${socket}`, async ({
		browser,
	}) => {
		await acceptTheTrade(browser, 'changed-then-resolved', {
			late,
			rewrite: (msg) =>
				msg.type === 'plan.resolved'
					? [{ type: 'plan.choice_applied', payload: { plan_id: msg.payload.plan_id } }, msg]
					: [msg],
		});
	});
}

// A war's cost of battle holds the row in a panel of its own, drawn from the wars the page reads apart
// from the plans. The last vote for peace ends the war and lifts the hold.
for (const { late, socket } of SOCKETS) {
	test(`a war ending in peace: the war, then the next step, at every seat${socket}`, async ({ browser }) => {
		const g = await seedWarGame(browser, PHONE);
		track(g.gameID);
		await warAtCostRow(g, { joins: [['carol', 1]], faces: { alice: 2, bob: 3, carol: 1 } });
		const res = await g.ctx.carol.request.post(`/api/plans/${g.planID}/propose-peace`, {
			data: { opponent_id: g.ids.bob, terms: 'A white peace.' },
		});
		expect(res.ok(), await res.text()).toBeTruthy();
		const proposalID = (await warState(g)).open_proposal!.id;
		const vote = await g.ctx.bob.request.post(`/api/plans/${g.planID}/vote-peace`, {
			data: { proposal_id: proposalID, accepted: true },
		});
		expect(vote.ok(), await vote.text()).toBeTruthy();
		const table = await openSlowed(g, { late });
		const { alice, bob, carol } = table.pages;
		const accept = alice.getByRole('button', { name: 'Accept', exact: true });
		await expect(accept).toBeVisible();
		for (const p of [bob, carol]) await expect(p.locator('.plan-panel.resolving')).toBeVisible();

		const ended = await handOff(
			table,
			'peace',
			() => accept.click(),
			async () => {
				for (const p of [alice, bob, carol]) await expect(p.locator('.plan-panel.resolving')).toHaveCount(0);
			},
		);
		expectOneChange(ended, 'card', 'setup', 'peace');
	});
}

// The same for the other way a war's hold on the row ends: the last claim on a side that surrendered.
for (const { late, socket } of SOCKETS) {
	test(`the last spoils of a war taken: the war, then the next step, at every seat${socket}`, async ({ browser }) => {
		const g = await seedWarGame(browser, PHONE);
		track(g.gameID);
		await warAtCostRow(g);
		const marginalia = (await assetNamed(g, "bob's holding")).marginalia[0].id;
		const paid = await g.ctx.bob.request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
			data: { opponent_id: g.ids.alice, choice: 'break_asset', marginalia_id: marginalia, surrender: true },
		});
		expect(paid.ok(), await paid.text()).toBeTruthy();
		const table = await openSlowed(g, { late });
		const { alice, bob, carol } = table.pages;
		await alice.locator('.card', { hasText: "bob's artifact" }).getByRole('checkbox').click();
		const take = alice.getByRole('button', { name: 'Take', exact: true });
		await expect(take).toBeEnabled();
		for (const p of [bob, carol]) await expect(p.locator('.plan-panel.resolving')).toBeVisible();

		const taken = await handOff(
			table,
			'spoils',
			() => take.click(),
			async () => {
				for (const p of [alice, bob, carol]) await expect(p.locator('.plan-panel.resolving')).toHaveCount(0);
			},
		);
		expectOneChange(taken, 'card', 'setup', 'spoils');
	});
}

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
for (const { late, socket } of SOCKETS) {
	test(`a war's cost falling due: the preparing, then the whole war, at every seat${socket}`, async ({ browser }) => {
		const g = await seedWarGame(browser, PHONE);
		track(g.gameID);
		const focus = await warTurnEnd(g);
		const table = await openSlowed(g, { late });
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
}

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
		await new Promise((r) => setTimeout(r, 1200));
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
	await page.waitForTimeout(1000);
	// The step it left asks the server what it offers again on the reconnect: still that step.
	const steps = changes(await framesOf(page), (f) => `${f.step.replace('(loading)', '')}${f.war ? ` ${f.war}` : ''}`);
	expect(steps, `${away}: the step on screen`).toEqual(['prep', 'card sides']);
});

// The wars of a returning tab are read ahead, and a read that is slow or never answers holds nothing for longer than
// the cap: the table moves on without them, and they fill in when they come.
test('a tab that was away, the wars read slow: it moves on within the cap, and the war fills in when it comes', async ({
	browser,
}) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	const focus = await warTurnEnd(g);
	const away = WHO.find((n) => n !== focus)!;
	const page = await g.ctx[away].newPage();
	let down = false;
	let slow = false;
	let asked = 0;
	let live: { close: () => Promise<void> } | null = null;
	await page.routeWebSocket(/\/ws(\?.*)?$/, (socket) => {
		if (down) {
			void socket.close();
			return;
		}
		socket.connectToServer();
		live = socket;
	});
	const SLOW_MS = 6000;
	await page.route(/\/api\/tables\/\d+\/wars$/, async (route) => {
		if (slow) {
			asked ||= Date.now();
			await new Promise((r) => setTimeout(r, SLOW_MS));
		}
		await route.fallback();
	});
	await visitTable(page, g.gameID);
	await expect(page.locator('.prep-section')).toBeVisible();
	down = true;
	await live!.close();
	const pass = await g.ctx[focus].request.post(`/api/tables/${g.gameID}/refresh-assets`, { data: { asset_ids: [] } });
	expect(pass.ok(), await pass.text()).toBeTruthy();

	slow = true;
	down = false;
	const heading = page.locator('.step-heading .step-label');
	await expect(heading).toContainText('cost of battle', { timeout: 20_000 });
	const movedOn = Date.now() - asked;
	// The cap is 3s; the resync's other reads and a busy machine add to it, never the whole 6s.
	expect(movedOn, 'the old step stayed up past the cap').toBeLessThan(5000);
	await expect(page.locator('.war-area .war-sides')).toBeVisible({ timeout: 20_000 });
	const filled = Date.now() - asked;
	expect(filled, 'the late answer was thrown away and read again').toBeLessThan(SLOW_MS + 2500);
});

// The socket drops while the table waits for the wars: the resync that follows brings the row state and the wars
// itself, so the step on screen stays until it lands.
test('the socket drops while the wars are awaited: the preparing, then the whole war', async ({ browser }) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	const focus = await warTurnEnd(g);
	const away = WHO.find((n) => n !== focus)!;
	const page = await g.ctx[away].newPage();
	let armed = false;
	await page.routeWebSocket(/\/ws(\?.*)?$/, (socket) => {
		const server = socket.connectToServer();
		socket.onMessage((m) => server.send(m));
		server.onMessage((m) => {
			socket.send(m);
			if (armed && String(m).includes('"row_state.changed"')) {
				armed = false;
				setTimeout(() => void socket.close(), 50);
			}
		});
	});
	let asked = 0;
	await page.route(/\/api\/tables\/\d+\/wars$/, async (route) => {
		// Only the first read after the turn ends is slow: the one the table waits on when the socket goes.
		if (armed === false && asked++ === 0) await new Promise((r) => setTimeout(r, 4000));
		await route.fallback();
	});
	await visitTable(page, g.gameID);
	await expect(page.locator('.prep-section')).toBeVisible();
	asked = 1; // the mount's own read is over
	armed = true;
	await recordFrames(page);
	asked = 0;
	const pass = await g.ctx[focus].request.post(`/api/tables/${g.gameID}/refresh-assets`, { data: { asset_ids: [] } });
	expect(pass.ok(), await pass.text()).toBeTruthy();
	await expect(page.locator('.war-area .war-sides')).toBeVisible({ timeout: 20_000 });
	await page.waitForTimeout(1000);
	const steps = changes(await framesOf(page), (f) => `${f.step.replace('(loading)', '')}${f.war ? ` ${f.war}` : ''}`);
	expect(steps, `${away}: the step on screen`).toEqual(['prep', 'card sides']);
});

// Two resyncs out at once, finishing in the wrong order. A tab comes back to a cost of battle and its resync waits on
// a slow read; the socket drops again, both costs are paid, and the second resync lands the next step first. The
// first, landing last, must not put "Pay the cost of battle" back over it (with no war panel: nothing there
// drew it): the newest resync to land wins (lib/resyncOrder).
test('two resyncs landing in the wrong order: the newer one’s step stays', async ({ browser }) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	const focus = await warTurnEnd(g);
	const away = WHO.find((n) => n !== focus && n !== 'carol')!;
	const page = await g.ctx[away].newPage();
	let down = false;
	let live: { close: () => Promise<void> } | null = null;
	await page.routeWebSocket(/\/ws(\?.*)?$/, (socket) => {
		if (down) {
			// Refused while the table is away: nothing reaches the page and nothing it sends is heard.
			void socket.close();
			return;
		}
		const server = socket.connectToServer();
		socket.onMessage((m) => server.send(m));
		server.onMessage((m) => socket.send(m));
		live = socket;
	});
	// The first resync's read of the plans is the slow one, so it lands last.
	let slowPlans = false;
	let plansHeld = 0;
	await page.route(/\/api\/tables\/\d+\/plans$/, async (route) => {
		if (slowPlans && plansHeld++ === 0) await new Promise((r) => setTimeout(r, 7000));
		await route.fallback();
	});
	await visitTable(page, g.gameID);
	await expect(page.locator('.prep-section')).toBeVisible();

	// The turn ends while the table is away: the cost of battle is the row it comes back to.
	down = true;
	await live!.close();
	const pass = await g.ctx[focus].request.post(`/api/tables/${g.gameID}/refresh-assets`, { data: { asset_ids: [] } });
	expect(pass.ok(), await pass.text()).toBeTruthy();
	slowPlans = true;
	down = false;
	await expect.poll(() => plansHeld, { timeout: 20_000 }).toBeGreaterThan(0);

	// While the first resync waits: both costs are paid, and the socket drops again.
	await payBothCosts(g);
	await live!.close();

	// The second resync lands the next step; the first, landing last, leaves it.
	const heading = page.locator('.step-heading .step-label');
	await expect(heading).not.toContainText('cost of battle', { timeout: 20_000 });
	await page.waitForTimeout(8500);
	await expect(heading, `${away}: the step the first resync read is back`).not.toContainText('cost of battle');
	await expect(page.locator('.war-area')).toHaveCount(0);
});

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
 *  it at once, and the page is given the (older) answer `ms` later. Returns how many it has held. */
async function holdFirstAnswer(page: Page, url: RegExp, ms: number, armed: () => boolean) {
	const held = { n: 0 };
	await page.route(url, async (route) => {
		if (!armed() || held.n++ > 0) return route.fallback();
		const response = await route.fetch();
		await new Promise((r) => setTimeout(r, ms));
		await route.fulfill({ response }).catch(() => {});
	});
	return held;
}

// The page's wiring of lib/resyncOrder, each case on a real page (the rule itself is in resyncOrder.test.ts).
//
// A live row state that comes while a load waits outranks what the load read before it. A reconnect's load buffers
// the socket's events until it lands (lib/ws), so this is the load of a phase change, which does not: it reads
// the preparing step, its plans are slow, the turn ends and the socket says the cost of battle is here. The load,
// landing last, must not put the preparing step back.
test('a live row state that arrives while a phase change’s load waits is not undone when it lands', async ({
	browser,
}) => {
	const rig = await resyncRig(browser);
	const { page, g } = rig;
	let armed = false;
	let plansHeld = 0;
	await page.route(/\/api\/tables\/\d+\/plans$/, async (route) => {
		if (armed && plansHeld++ === 0) await new Promise((r) => setTimeout(r, 7000));
		await route.fallback();
	});
	await visitTable(page, g.gameID);
	await expect(page.locator('.prep-section')).toBeVisible();

	armed = true;
	rig.say('phase.changed', { phase: 'main_event' }); // the page reads the table again, unbuffered
	await expect.poll(() => plansHeld, { timeout: 20_000 }).toBeGreaterThan(0);
	// The load has read the preparing step and waits on its plans. The turn ends, and the socket says so.
	await rig.endTurn();
	const heading = page.locator('.step-heading .step-label');
	await expect(heading).toContainText('cost of battle', { timeout: 20_000 });
	await page.waitForTimeout(8500);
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
	const held = await holdFirstAnswer(page, /\/api\/tables\/\d+\/state$/, 7000, () => armed);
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
	await page.waitForTimeout(8500);
	await expect(title, `${rig.away}: the older resync's game is back`).toContainText('Row 4');
});

// A war that ends with two claims open: each claimant takes theirs, and the last take ends the war's hold. The
// second claimant can tap while the first one's row state, which names their own claim, is still on its way:
// the socket lags the requests by more than a round trip, so their own read of the war answers first.
//
// Twice. The first is #506's case: the same two takes on a page that has settled (`visitTable` waits for every
// read the table makes, the panel's first read of the war included, so that read is in before the first take).
// It once also failed for a take that came while the load's reads were still out, and no longer can. The second
// holds the panel's first read until the first take is in, so that the panel's war has lost the claim the row
// state on the page still names: it is the one that pins `warOnScreen`.
for (const afterFirstTake of [false, true]) {
	test(`two claimants taking their spoils inside one socket lag: the war, then the next step${afterFirstTake ? ', the panel’s first read after the first take' : ''}`, async ({
		browser,
	}) => {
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
		let readsHeld: (() => void) | null = null;
		if (afterFirstTake) {
			const held = new Promise<void>((resolve) => (readsHeld = resolve));
			let first = true;
			await page.route(/\/api\/plans\/\d+\/war-state$/, async (route) => {
				if (first) {
					first = false;
					await held;
				}
				await route.fallback();
			});
		}
		if (afterFirstTake) {
			// The panel's first read is held until the first take is in, so the table is not meant to finish
			// drawing yet (visitTable waits for every read); the checkbox below is what is waited for.
			// eslint-disable-next-line no-restricted-syntax -- a read held on purpose: visitTable would wait for it
			await page.goto(`/table/${g.gameID}`);
		} else {
			await visitTable(page, g.gameID);
		}
		await page.locator('.card', { hasText: "alice's artifact" }).getByRole('checkbox').click();
		const take = page.getByRole('button', { name: 'Take', exact: true });
		await expect(take).toBeEnabled();
		await painted(page);
		await recordFrames(page);

		const first = await g.ctx[firstWho].request.post(`/api/plans/${g.planID}/take-surrender-asset`, {
			data: { surrendered_id: g.ids.alice, asset_id: (await assetNamed(g, "alice's resource")).id },
		});
		expect(first.ok(), await first.text()).toBeTruthy();
		if (readsHeld) {
			// The panel's own read of the war answers now, after the first take and before that take's row state: the war
			// it holds has lost the first claimant's claim, which the row state on the page still names.
			const answered = page.waitForResponse((r) => /\/war-state$/.test(r.url()) && r.request().method() === 'GET');
			(readsHeld as () => void)();
			await answered;
			await painted(page);
		}
		await take.click();
		await expect(page.locator('.war-area')).toHaveCount(0);
		await page.waitForTimeout(2000);
		const steps = changes(await framesOf(page), (f) => `${f.step}${f.war ? ` ${f.war}` : ''}`);
		expect(steps, `${lastWho}: the step on screen`).toEqual(['card sides', 'setup']);
	});
}

/** Two wars on bob at once, carol's declared first (the older, which holds the row first) and alice's, with the
 *  row past both so that each owes its cost of battle. Returns their plan ids. */
async function twoWarsOnBob(g: WarGame) {
	const pass = async (who: (typeof WHO)[number]) => {
		const res = await g.ctx[who].request.post(`/api/tables/${g.gameID}/refresh-assets`, { data: { asset_ids: [] } });
		expect(res.ok(), await res.text()).toBeTruthy();
	};
	const scene = async (who: (typeof WHO)[number]) => {
		const open = await g.ctx[who].request.post(`/api/tables/${g.gameID}/scenes`, {
			data: {
				situation: 'A quiet moment before the storm.',
				location_custom: 'The Orangery',
				time_elapsed: 'days',
				present_peer_ids: [],
			},
		});
		expect(open.ok(), await open.text()).toBeTruthy();
		const end = await g.ctx[who].request.post(`/api/tables/${g.gameID}/end-scene`, {
			data: { record_line: 'The scene closes.' },
		});
		expect(end.ok(), await end.text()).toBeTruthy();
	};
	/** `who` declares war on bob, and both vote `face` on its delay. */
	const declare = async (who: (typeof WHO)[number], face: number) => {
		const res = await g.ctx[who].request.post(`/api/tables/${g.gameID}/prepare-plan`, {
			data: { plan_type: 'make_war', enemy_player_ids: [g.ids.bob], preparation_notes: 'Insulted once too often.' },
		});
		expect(res.ok(), await res.text()).toBeTruthy();
		const { plan } = await res.json();
		const rd = typeof plan.resolution_data === 'string' ? JSON.parse(plan.resolution_data) : plan.resolution_data;
		for (const name of [who, 'bob'] as const) {
			const r = await g.ctx[name].request.post(`/api/reveals/${rd.make_war.delay_reveal_id}/submit`, {
				data: { face },
			});
			expect(r.ok(), await r.text()).toBeTruthy();
		}
		return plan.id as number;
	};
	// A second Make War can only be declared by someone who outranks the first declarer, so carol (the lowest)
	// declares first and alice (the highest) second, with the focus passed round to each in turn.
	await scene('alice');
	await pass('alice');
	await scene('bob');
	await pass('bob');
	await scene('carol');
	const carols = await declare('carol', 3);
	await scene('alice');
	const alices = await declare('alice', 2);
	for (const planID of [carols, alices]) {
		const own = await g.ctx.alice.request.post('/api/dev/advance-row', { data: { plan_id: planID } });
		expect(own.ok(), await own.text()).toBeTruthy();
	}
	await advanceTo(g, 8);
	return { carols, alices };
}

// A surrender ends the cost of battle's form and opens the claimants' spoils: no picker was open, so the war's
// step opens at its top. With two wars at once the other war's payment form is below, and a page left where the
// payer's form was looks at that one instead of the spoils.
test('a surrender with two wars opens the spoils at their top, at every seat (375x667)', async ({ browser }) => {
	const g = await seedWarGame(browser, { width: 375, height: 667 });
	track(g.gameID);
	const { carols, alices } = await twoWarsOnBob(g);

	// The war holding the row, and whose turn it is to pay in it.
	const rowState = async () =>
		(await (await g.ctx.alice.request.get(`/api/tables/${g.gameID}/state`)).json()).row_state;
	expect((await rowState()).kind).toBe('await_battle_cost');
	const warID = (await rowState()).war_id;
	let cost = null;
	for (const planID of [carols, alices]) {
		g.planID = planID;
		const war = await warState(g);
		if (war.war_id === warID) cost = war.outstanding_costs[0];
		if (cost) break;
	}
	expect(cost, 'the war holding the row owes a cost').not.toBeNull();
	const payer = WHO.find((n) => g.ids[n] === cost!.payer_id)!;

	const pages = {} as Record<(typeof WHO)[number], Page>;
	for (const n of WHO) {
		pages[n] = await g.ctx[n].newPage();
		await visitTable(pages[n], g.gameID);
		const top = await pages[n].locator('.scene-panel').evaluate((el) => {
			el.scrollTop = el.scrollHeight;
			return Math.round(el.scrollTop);
		});
		expect(top, `${n}: the cost step is longer than the screen`).toBeGreaterThan(50);
	}

	const sur = await g.ctx[payer].request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
		data: {
			opponent_id: cost!.opponent_id,
			choice: 'break_asset',
			surrender: true,
			marginalia_id: (await assetNamed(g, `${payer}'s holding`)).marginalia[0].id,
		},
	});
	expect(sur.ok(), await sur.text()).toBeTruthy();
	expect((await rowState()).kind).toBe('await_surrender_claim');
	for (const n of WHO) {
		await expect
			.poll(() => pages[n].locator('.scene-panel').evaluate((el) => Math.round(el.scrollTop)), {
				message: `${n}: the spoils at their top`,
			})
			.toBe(0);
	}
});

// Every claimant's picker stays on screen while another claimant takes theirs: the row state then names the next
// claim, and nobody's place is thrown away. The page once counted a new claim as a new step and opened the war's
// panel at its top, from 191px down at this size.
test('a claimant choosing spoils keeps their place when the other claimant takes theirs (375x667)', async ({
	browser,
}) => {
	const g = await seedWarGame(browser, { width: 375, height: 667 });
	track(g.gameID);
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
	const { row_state: rowState } = await (await g.ctx.alice.request.get(`/api/tables/${g.gameID}/state`)).json();
	const claims = (await warState(g)).open_claims;
	const named = claims.find((c) => c.id === rowState.claim_id)!;
	const firstWho = WHO.find((n) => g.ids[n] === named.claimant_id)!;
	const lastWho = WHO.find((n) => n !== 'alice' && n !== firstWho)!;
	const page = await g.ctx[lastWho].newPage();
	await visitTable(page, g.gameID);
	await page.locator('.card', { hasText: "alice's artifact" }).getByRole('checkbox').click();
	await expect(page.getByRole('button', { name: 'Take', exact: true })).toBeEnabled();

	// The claimant has read down the picker.
	const panel = page.locator('.scene-panel');
	const scrolled = await panel.evaluate((el) => {
		el.scrollTop = Math.floor((el.scrollHeight - el.clientHeight) / 2);
		return Math.round(el.scrollTop);
	});
	expect(scrolled, 'the picker is longer than the screen').toBeGreaterThan(50);

	const first = await g.ctx[firstWho].request.post(`/api/plans/${g.planID}/take-surrender-asset`, {
		data: { surrendered_id: g.ids.alice, asset_id: (await assetNamed(g, "alice's resource")).id },
	});
	expect(first.ok(), await first.text()).toBeTruthy();
	// The other claimant's take reaches this page; their row state names this player's claim.
	await expect(page.locator('.war-area')).toBeVisible();
	await page.waitForTimeout(1500);
	await painted(page);
	expect(await panel.evaluate((el) => Math.round(el.scrollTop)), 'still where they were reading').toBe(scrolled);
});

// With two wars, the first war's last claim takes that war off the page. A claimant whose own picker is in the
// other war is still choosing, and nothing of theirs has gone.
test('a claimant choosing in the other war keeps their place when the first war ends (375x667)', async ({
	browser,
}) => {
	const g = await seedWarGame(browser, { width: 375, height: 667 });
	track(g.gameID);
	const { carols, alices } = await twoWarsOnBob(g);
	const surrender = async (planID: number, data: Record<string, unknown>) => {
		const res = await g.ctx.bob.request.post(`/api/plans/${planID}/pay-battle-cost`, {
			data: { surrender: true, ...data },
		});
		expect(res.ok(), await res.text()).toBeTruthy();
	};
	await surrender(carols, {
		opponent_id: g.ids.carol,
		choice: 'break_asset',
		marginalia_id: (await assetNamed(g, "bob's holding")).marginalia[0].id,
	});
	await surrender(alices, {
		opponent_id: g.ids.alice,
		choice: 'leverage_two',
		asset_id_1: (await assetNamed(g, "bob's resource")).id,
		asset_id_2: (await assetNamed(g, "bob's artifact")).id,
	});

	const page = await g.ctx.alice.newPage();
	await visitTable(page, g.gameID);
	const pick = page.locator('.card', { hasText: "bob's artifact" }).getByRole('checkbox');
	await pick.click();
	// Read down to the end of the step. The war that leaves is above this one, so a page left alone moves up
	// with its own picker.
	const panel = page.locator('.scene-panel');
	await panel.evaluate((el) => (el.scrollTop = el.scrollHeight));
	await painted(page);
	const at = (await pick.boundingBox())!.y;

	const take = await g.ctx.carol.request.post(`/api/plans/${carols}/take-surrender-asset`, {
		data: { surrendered_id: g.ids.bob, asset_id: (await assetNamed(g, "bob's resource")).id },
	});
	expect(take.ok(), await take.text()).toBeTruthy();
	await expect(page.locator('.war-area')).toHaveCount(1);
	await page.waitForTimeout(1500);
	await painted(page);
	expect((await pick.boundingBox())!.y, 'the card they ticked is where it was').toBeCloseTo(at, 0);
	await expect(pick).toBeChecked();
});

// The move's own frame opens the next step at its top. The war it ended is read again after that, and however
// late the answer comes, the page doesn't move a second time: by then the focus player is writing the next scene.
test('a war read that answers late leaves the focus player where they are writing (375x667)', async ({ browser }) => {
	const g = await seedWarGame(browser, { width: 375, height: 667 });
	track(g.gameID);
	await warAtCostRow(g, { faces: { alice: 2, bob: 3 } });
	const sur = await g.ctx.bob.request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
		data: {
			opponent_id: g.ids.alice,
			choice: 'break_asset',
			surrender: true,
			marginalia_id: (await assetNamed(g, "bob's holding")).marginalia[0].id,
		},
	});
	expect(sur.ok(), await sur.text()).toBeTruthy();
	const page = await g.ctx.bob.newPage();
	let holding = false;
	let answered = 0;
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route(/\/wars$/, async (route) => {
		if (!holding) return route.continue();
		const response = await route.fetch();
		await held;
		await route.fulfill({ response });
		answered++;
	});
	await visitTable(page, g.gameID);
	await expect(page.locator('.war-area')).toBeVisible();

	// Alice takes the only claim, which ends the war and lets the row's scene, bob's, be set.
	holding = true;
	const take = await g.ctx.alice.request.post(`/api/plans/${g.planID}/take-surrender-asset`, {
		data: { surrendered_id: g.ids.bob, asset_id: (await assetNamed(g, "bob's resource")).id },
	});
	expect(take.ok(), await take.text()).toBeTruthy();
	const situation = page.getByLabel('The situation');
	await situation.fill('The terms are read aloud in the long gallery.');
	const panel = page.locator('.scene-panel');
	await situation.scrollIntoViewIfNeeded();
	const writing = await panel.evaluate((el) => Math.round(el.scrollTop));
	expect(writing, 'the situation is below the top of the step').toBeGreaterThan(50);

	release();
	await expect.poll(() => answered, { message: 'the held war read is answered' }).toBeGreaterThan(0);
	await page.waitForTimeout(500);
	await painted(page);
	expect(await panel.evaluate((el) => Math.round(el.scrollTop)), 'still where they were writing').toBe(writing);
});

// A delay vote's last face closes it: the war gets its row and the turn passes on.
for (const { late, socket } of SOCKETS) {
	test(`the last face of a war's delay vote: the vote, then the next step, at every seat${socket}`, async ({
		browser,
	}) => {
		const g = await seedWarGame(browser, PHONE);
		track(g.gameID);
		await runWarScene(g);
		await declareWar(g);
		await revealFaces(g, { alice: 2 });
		const table = await openSlowed(g, { late });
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
}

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

// A delay that lands past row 13 never happens: the plan falls through and the declarer keeps the turn.
test('a war’s delay vote that falls through: the vote, then the declarer’s turn again, at every seat', async ({
	browser,
}) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	const row = await g.ctx.alice.request.post('/api/dev/advance-row', { data: { game_id: g.gameID, row: 9 } });
	expect(row.ok(), await row.text()).toBeTruthy();
	await runWarScene(g);
	await declareWar(g);
	await revealFaces(g, { alice: 6 });
	const table = await openSlowed(g);
	const { bob } = table.pages;
	for (const n of SEATS) await expect(table.pages[n].locator('.war-area .war-sides')).toBeVisible();
	await bob.getByRole('button', { name: 'Pick 6', exact: true }).click();

	const closed = await handOff(
		table,
		'delay-falls-through',
		() => bob.getByRole('button', { name: 'Submit', exact: true }).click(),
		async () => {
			for (const n of SEATS) await expect(table.pages[n].locator('.war-area')).toHaveCount(0);
		},
	);
	for (const n of SEATS) {
		const steps = changes(closed[n], (f) => `${f.step.replace('(loading)', '')}${f.war ? ` ${f.war}` : ''}`);
		expect.soft(steps, `${n}: the step on screen`).toEqual(['card vote+sides', 'prep']);
	}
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

// A post made while a move is on its way is never lost, and with the socket cut as well. Chat goes out behind
// whatever the server holds for the move, in the order it was made, so the post arrives with or after the move
// (hub/outbox.go); and a page whose socket drops in that gap reads the table afresh, the post and the step with it.
for (const cut of [false, true]) {
	test(`a post made in the middle of a slow move arrives once, and loses nothing${cut ? ', with the socket cut' : ''}`, async ({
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
		if (cut)
			await bob.evaluate(() => (window as unknown as { __sockets: WebSocket[] }).__sockets.forEach((s) => s.close()));

		await expect(said).toHaveCount(1);
		await openPane(bob, 'Play');
		await expect(bob.locator('.prep-section')).toBeVisible();
		await bob.waitForTimeout(GAP_MS * 2);
		await expect(said, 'once, not doubled by the catch-up').toHaveCount(1);
	});
}
