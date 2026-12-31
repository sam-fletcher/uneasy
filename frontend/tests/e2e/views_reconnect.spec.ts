import { test, expect, request as pwRequest, type BrowserContext, type Page } from './fixtures';
import { E2E } from './baseUrl';
import { afterTwoFrames, cleanupGameAfterEach, openPane, stepHeading, visitTable } from './helpers';
import { PHONE, playerContext, seedGame } from './helpers/endgame';
import {
	closeContextsAfterEach,
	declareWar,
	revealFaces,
	runScene,
	seedWarGame,
	warAtCostRow,
	warState,
	advanceTo,
	type WarGame,
} from './helpers/make_war';
import * as MD from './helpers/make_demands';
import * as EC from './helpers/exchange_courtiers';
import * as HF from './helpers/host_festivity';
import {
	addPeer,
	cleanupDuelsAfterEach,
	declare,
	duelState,
	openDuel,
	seedDuel,
	section,
	selectStakes,
} from './helpers/propose_duel';
import { playTurnScene } from './helpers/turn_scene';
import {
	bringBack,
	cutSocket,
	failableReads,
	failNext,
	holdReads,
	openSockets,
	watchSockets,
	withoutSentEligibility,
} from './helpers/sockets';

// What this spec is about comes after a roll, so the roll's sheet is closed as it gets in the way.
test.use({ passRollSheets: true });

// A phone that slept through a move must show it once the socket is back, without a reload. The socket
// replays nothing after a reconnect: the table page reads its own data again and announces it
// (lib/sync/ws.ts, TABLE_RESYNCED), and a view that holds state of its own, fetched for itself and patched by
// live events, has to read it again on that announcement. One spec per such view, each cutting a real
// socket (helpers/sockets.ts) and making the move over the API while the phone is quiet.

const track = cleanupGameAfterEach();
closeContextsAfterEach();
MD.cleanupAfterEach();
HF.closeContextsAfterEach();
cleanupDuelsAfterEach();
EC.closeContextsAfterEach();

/** A page whose socket the spec can cut: the clock is installed first, so the backoff costs no real time. */
async function sleeper(ctx: BrowserContext, gameID: number, prepare?: (page: Page) => Promise<unknown>): Promise<Page> {
	const page = await ctx.newPage();
	await page.clock.install();
	await watchSockets(page);
	await prepare?.(page);
	await visitTable(page, gameID);
	await expect.poll(() => openSockets(page)).toBe(1);
	return page;
}

test('a vote cast while the socket was down shows in the ending vote once it is back', async ({ browser }) => {
	const seeded = await seedGame({ phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: 7 });
	track(seeded.game_id);
	const id = seeded.game_id;
	const [aliceCtx, bobCtx, carolCtx] = await Promise.all(
		['alice', 'bob', 'carol'].map((n) => playerContext(browser, n)),
	);
	// Row 7 is complete once the focus player (alice) passes, after a scene: that opens the vote.
	const scene = await aliceCtx.request.post(`/api/tables/${id}/scenes`, {
		data: { situation: 'A quiet moment.', location_custom: 'The Orangery', time_elapsed: 'days', present_peer_ids: [] },
	});
	expect(scene.status(), `scene: ${await scene.text()}`).toBe(201);
	const end = await aliceCtx.request.post(`/api/tables/${id}/end-scene`, {
		data: { record_line: 'The scene closes.' },
	});
	expect(end.ok(), `end-scene: ${await end.text()}`).toBeTruthy();
	expect((await aliceCtx.request.post(`/api/tables/${id}/pass-focus`)).ok()).toBeTruthy();

	const bob = await sleeper(bobCtx, id);
	const standing = bob.locator('.endgame-vote .standing');
	await expect(standing).toContainText('0 of 3 votes in');

	await cutSocket(bob);
	const cast = await carolCtx.request.post(`/api/tables/${id}/ending-vote`, { data: { mode: 'explosive_finale' } });
	expect(cast.ok(), 'carol votes').toBeTruthy();
	await expect(standing).toContainText('0 of 3 votes in'); // nothing could reach him

	await bringBack(bob);
	await expect(standing).toContainText('1 of 3 votes in', { timeout: 15_000 });
	await expect(bob.locator('.mode', { hasText: 'Explosive Finale' })).toContainText('1 vote');

	await Promise.all([aliceCtx.close(), bobCtx.close(), carolCtx.close()]);
});

/** A read that failed is asked again a few seconds later: once the first failure has happened, run them. */
async function runRetry(page: Page, failuresLeft = 0) {
	await expect
		.poll(() => page.evaluate(() => window.__failLeft), { timeout: 15_000 })
		.toBeLessThanOrEqual(failuresLeft);
	await page.clock.runFor(4000);
}

/** A three-player table at the ending vote, and bob's page on it, whose reads of the ballot the spec can fail. */
async function endingVoteTable(browser: import('@playwright/test').Browser) {
	const seeded = await seedGame({ phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: 7 });
	track(seeded.game_id);
	const id = seeded.game_id;
	const [aliceCtx, bobCtx, carolCtx] = await Promise.all(
		['alice', 'bob', 'carol'].map((n) => playerContext(browser, n)),
	);
	const scene = await aliceCtx.request.post(`/api/tables/${id}/scenes`, {
		data: { situation: 'A quiet moment.', location_custom: 'The Orangery', time_elapsed: 'days', present_peer_ids: [] },
	});
	expect(scene.status(), `scene: ${await scene.text()}`).toBe(201);
	const end = await aliceCtx.request.post(`/api/tables/${id}/end-scene`, {
		data: { record_line: 'The scene closes.' },
	});
	expect(end.ok(), `end-scene: ${await end.text()}`).toBeTruthy();
	expect((await aliceCtx.request.post(`/api/tables/${id}/pass-focus`)).ok()).toBeTruthy();
	const bob = await bobCtx.newPage();
	await bob.clock.install();
	await watchSockets(bob);
	await failableReads(bob, /\/ending-vote$/);
	await visitTable(bob, id);
	await expect.poll(() => openSockets(bob)).toBe(1);
	const standing = bob.locator('.endgame-vote .standing');
	await expect(standing).toContainText('0 of 3 votes in');
	return { id, bob, standing, carolCtx };
}

test('a read of the ending vote that fails after a reconnect is asked again by itself', async ({ browser }) => {
	const { id, bob, standing, carolCtx } = await endingVoteTable(browser);
	await cutSocket(bob);
	const cast = await carolCtx.request.post(`/api/tables/${id}/ending-vote`, { data: { mode: 'explosive_finale' } });
	expect(cast.ok(), 'carol votes').toBeTruthy();
	await failNext(bob, 1); // the resync's read fails; the retry a few seconds on finds the vote
	await bringBack(bob);
	await runRetry(bob);
	await expect(standing).toContainText('1 of 3 votes in', { timeout: 15_000 });
});

test('a read of the ending vote that fails once a ballot is on screen shows no error beside the viewer’s vote', async ({
	browser,
}) => {
	const { bob, standing } = await endingVoteTable(browser);
	await failNext(bob, 4); // every read the vote asks for fails: its own, and the one its event asks for
	await bob.getByRole('button', { name: 'Explosive Finale' }).click();
	await expect(standing).toContainText('1 of 3 votes in');
	await expect(bob.locator('.mode', { hasText: 'Explosive Finale' })).toContainText('Your vote');
	await expect.poll(() => bob.evaluate(() => window.__failLeft)).toBeLessThanOrEqual(2);
	await afterTwoFrames(bob);
	await expect(bob.locator('.endgame-vote')).not.toContainText(/Could\s+not\s+reach/);
});

test('a slow read after a reconnect does not erase the votes cast while it was out', async ({ browser }) => {
	const seeded = await seedGame({ phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: 7 });
	track(seeded.game_id);
	const id = seeded.game_id;
	const [aliceCtx, bobCtx, carolCtx] = await Promise.all(
		['alice', 'bob', 'carol'].map((n) => playerContext(browser, n)),
	);
	const scene = await aliceCtx.request.post(`/api/tables/${id}/scenes`, {
		data: { situation: 'A quiet moment.', location_custom: 'The Orangery', time_elapsed: 'days', present_peer_ids: [] },
	});
	expect(scene.status(), `scene: ${await scene.text()}`).toBe(201);
	const end = await aliceCtx.request.post(`/api/tables/${id}/end-scene`, {
		data: { record_line: 'The scene closes.' },
	});
	expect(end.ok(), `end-scene: ${await end.text()}`).toBeTruthy();
	expect((await aliceCtx.request.post(`/api/tables/${id}/pass-focus`)).ok()).toBeTruthy();

	const bob = await bobCtx.newPage();
	await bob.clock.install();
	await watchSockets(bob);
	const held = await holdReads(bob, /\/ending-vote$/);
	await visitTable(bob, id);
	await expect.poll(() => openSockets(bob)).toBe(1);
	const standing = bob.locator('.endgame-vote .standing');
	await expect(standing).toContainText('0 of 3 votes in');

	// The phone wakes: the resync's read of the ballot is answered (no votes yet) and held up on the way.
	await cutSocket(bob);
	held.arm(true);
	await bringBack(bob);
	await expect.poll(() => held.held(), { timeout: 15_000 }).toBeGreaterThan(0);
	held.arm(false);

	// Meanwhile carol votes (an event, with the socket back) and bob votes (his own answer).
	const cast = await carolCtx.request.post(`/api/tables/${id}/ending-vote`, { data: { mode: 'explosive_finale' } });
	expect(cast.ok(), 'carol votes').toBeTruthy();
	await bob.getByRole('button', { name: 'Explosive Finale' }).click();
	await expect(standing).toContainText('2 of 3 votes in');

	// Every read the votes started has answered by now (a read takes milliseconds; the pause is long past that):
	// an answer still in flight would heal a wipe, and the check below would pass without latestOnly some of
	// the time. What is still out is the held answers.
	await bob.waitForTimeout(1000);
	// The old answers arrive last: they must not put the ballot back to nobody's votes. Wait for each to be
	// on the page before looking (a fixed pause there let the check run first, and it passed without latestOnly).
	let answered = 0;
	bob.on('response', (r) => void (/\/ending-vote$/.test(r.url()) && r.request().method() === 'GET' && answered++));
	const outstanding = held.held();
	while (held.held() > 0) held.release();
	await expect.poll(() => answered).toBeGreaterThanOrEqual(outstanding);
	await afterTwoFrames(bob);
	await expect(standing).toContainText('2 of 3 votes in');
	await expect(bob.locator('.mode', { hasText: 'Explosive Finale' })).toContainText('Your vote');

	await Promise.all([aliceCtx.close(), bobCtx.close(), carolCtx.close()]);
});

test('a face handed in while the socket was down shows in the delay vote once it is back', async ({ browser }) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await runScene(g);
	await declareWar(g); // alice on bob: both vote on the delay
	const bob = await sleeper(g.ctx.bob, g.gameID);
	await expect(bob.getByRole('button', { name: 'Pick 2' })).toBeVisible({ timeout: 10_000 });
	const count = bob.getByText('1 of 2 submitted.');
	await expect(count).toHaveCount(0);

	await cutSocket(bob);
	await revealFaces(g, { alice: 2 });
	await expect(count).toHaveCount(0); // nothing could reach him

	await bringBack(bob);
	await expect(count).toBeVisible({ timeout: 15_000 });
});

// ── The wars ──────────────────────────────────────────────────────────────────
// The Main Event reads the wars when the row changes and on a war event, and a reconnect that finds the row
// where it was read nothing. A peace proposed while the phones slept left all three drawing "Pay the cost of
// battle" where a fresh page says "Vote on the peace proposal".

/** alice and carol against bob, the cost of battle owed (carol pays first); every seat on a page whose socket can be cut. */
async function warTable(
	browser: import('@playwright/test').Browser,
	failReads = false,
	prepare?: (page: Page, who: 'alice' | 'bob' | 'carol') => Promise<void>,
) {
	const g: WarGame = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await warAtCostRow(g, { joins: [['carol', 1]], faces: { alice: 2, bob: 3, carol: 1 } });
	const pages: Page[] = [];
	for (const n of ['alice', 'bob', 'carol'] as const) {
		const page = await g.ctx[n].newPage();
		await page.clock.install();
		await watchSockets(page);
		if (failReads) await failableReads(page, /\/wars$/);
		await prepare?.(page, n);
		await visitTable(page, g.gameID);
		await expect.poll(() => openSockets(page)).toBe(1);
		await expect(stepHeading(page)).toContainText('Pay the cost of battle');
		pages.push(page);
	}
	/** carol, who pays first, proposes peace over the API, which no sleeping page hears. */
	const proposePeace = async () => {
		const res = await g.ctx.carol.request.post(`/api/plans/${g.planID}/propose-peace`, { data: { terms: 'A pause.' } });
		expect(res.ok(), `propose-peace: ${await res.text()}`).toBeTruthy();
	};
	return { g, pages, proposePeace };
}

test('a peace proposed while the sockets were down shows as the vote on every phone once they are back', async ({
	browser,
}) => {
	const { pages, proposePeace } = await warTable(browser);
	for (const p of pages) await cutSocket(p);
	await proposePeace();
	for (const p of pages) await expect(stepHeading(p)).toContainText('Pay the cost of battle'); // nothing could reach them
	for (const p of pages) await bringBack(p);
	for (const p of pages) {
		await expect(stepHeading(p)).toContainText('Vote on the peace proposal', { timeout: 15_000 });
		await expect(stepHeading(p)).not.toContainText('Pay the cost of battle');
	}
});

test('a read of the wars that fails after a reconnect leaves the band as it was', async ({ browser }) => {
	const { pages } = await warTable(browser, true);
	const bob = pages[1];
	const band = bob.getByRole('button', { name: /war on/ });
	await expect(band.first()).toBeVisible();
	await cutSocket(bob);
	// The resync's read of the wars fails, and so does the retry that follows it.
	await failNext(bob, 2);
	await bringBack(bob);
	await runRetry(bob, 1);
	await expect.poll(() => bob.evaluate(() => window.__failLeft)).toBe(0);
	await expect(band.first()).toBeVisible();
});

test('a war event’s read that fails leaves the band and its open sheet, and its retry lands', async ({ browser }) => {
	const { pages, proposePeace } = await warTable(browser, true);
	const bob = pages[1];
	const band = bob.getByRole('button', { name: /war on/ });
	await band.first().click();
	await expect(bob.getByRole('dialog')).toBeVisible();
	await failNext(bob, 1); // the read the peace proposal's event asks for fails
	await proposePeace();
	await expect.poll(() => bob.evaluate(() => window.__failLeft)).toBe(0);
	await afterTwoFrames(bob);
	await expect(band.first(), 'a failed read took the band').toBeVisible();
	await expect(bob.getByRole('dialog'), 'a failed read closed the sheet').toBeVisible();
	await bob.clock.runFor(4000); // the retry reads the proposal
	await expect(stepHeading(bob)).toContainText('Vote on the peace proposal', { timeout: 15_000 });
	await expect(bob.getByRole('dialog')).toBeVisible();
});

test('a war event’s read and its retry that both fail leave the band and its open sheet as they were', async ({
	browser,
}) => {
	const { pages, proposePeace } = await warTable(browser, true);
	const bob = pages[1];
	await bob
		.getByRole('button', { name: /war on/ })
		.first()
		.click();
	await expect(bob.getByRole('dialog')).toBeVisible();
	await failNext(bob, 2);
	await proposePeace();
	await bob.clock.runFor(4000);
	await expect.poll(() => bob.evaluate(() => window.__failLeft)).toBe(0);
	await afterTwoFrames(bob);
	await expect(bob.getByRole('button', { name: /war on/ }).first()).toBeVisible();
	await expect(bob.getByRole('dialog')).toBeVisible();
});

test('a resync read that fails slowly, after an event’s read has landed, leaves the band and sheet and asks nothing more', async ({
	browser,
}) => {
	const { pages, proposePeace } = await warTable(browser, false, async (page, who) => {
		if (who !== 'bob') return;
		await page.addInitScript(() => {
			const w = window as unknown as { __warsArmed: boolean; __warsCalls: number; __failFirst?: () => void };
			w.__warsArmed = false;
			w.__warsCalls = 0;
			const real = window.fetch.bind(window);
			window.fetch = (input, init) => {
				const url = input instanceof Request ? input.url : String(input);
				if (w.__warsArmed && /\/wars$/.test(url)) {
					const n = ++w.__warsCalls;
					// The resync reads ahead of its row state (the first), then as any view does: that second read is
					// answered late, and with a failure. The event's two go through (ahead of its frame, and after);
					// any later one fails.
					if (n === 2)
						return new Promise((_, reject) => void (w.__failFirst = () => reject(new TypeError('Failed to fetch'))));
					if (n >= 5) return Promise.reject(new TypeError('Failed to fetch'));
				}
				return real(input, init);
			};
		});
	});
	const bob = pages[1];
	const band = bob.getByRole('button', { name: /war on/ });
	await band.first().click();
	await expect(bob.getByRole('dialog')).toBeVisible();

	await cutSocket(bob);
	await bob.evaluate(() => {
		(window as unknown as { __warsArmed: boolean }).__warsArmed = true;
	});
	await bringBack(bob);
	await expect.poll(() => bob.evaluate(() => (window as unknown as { __warsCalls: number }).__warsCalls)).toBe(2);
	await expect.poll(() => openSockets(bob)).toBe(1);
	await proposePeace(); // an event: its read goes through and lands
	await expect(stepHeading(bob)).toContainText('Vote on the peace proposal', { timeout: 15_000 });

	await bob.evaluate(() => (window as unknown as { __failFirst: () => void }).__failFirst()); // the slow one fails now
	await bob.clock.runFor(4000); // a retry would fall due here, and fail
	await afterTwoFrames(bob);
	// The newest read (the event's) succeeded, so the older one's failure owes nothing: no retry was asked.
	expect(await bob.evaluate(() => (window as unknown as { __warsCalls: number }).__warsCalls)).toBe(4);
	await expect(band.first(), 'the older failed read took the band').toBeVisible();
	await expect(bob.getByRole('dialog'), 'the older failed read closed the sheet').toBeVisible();
});

test('a read of the wars that fails after a reconnect is asked again by itself', async ({ browser }) => {
	const { pages, proposePeace } = await warTable(browser, true);
	const bob = pages[1];
	await cutSocket(bob);
	await proposePeace();
	await failNext(bob, 1); // the resync's read fails; the retry a few seconds on finds the proposal
	await bringBack(bob);
	await runRetry(bob);
	await expect(stepHeading(bob)).toContainText('Vote on the peace proposal', { timeout: 15_000 });
});

test('a read of the delay vote that fails after a reconnect is asked again, and its message goes once one succeeds', async ({
	browser,
}) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await runScene(g);
	await declareWar(g);
	const page = await g.ctx.bob.newPage();
	await page.clock.install();
	await watchSockets(page);
	await failableReads(page, /\/reveals\/\d+$/);
	const reads = await holdReads(page, /\/reveals\/\d+$/);
	await visitTable(page, g.gameID);
	await expect.poll(() => openSockets(page)).toBe(1);
	await expect(page.getByRole('button', { name: 'Pick 2' })).toBeVisible({ timeout: 10_000 });

	await cutSocket(page);
	await revealFaces(g, { alice: 2 });
	await failNext(page, 1); // the resync's read fails; the retry a few seconds on finds alice's face
	reads.arm(true); // ...and is held, so that the failure's message is seen while nothing has answered
	await bringBack(page);
	await runRetry(page);
	await expect.poll(() => reads.held()).toBeGreaterThan(0);
	const message = page.getByText(/Could\s+not\s+reach\s+the\s+server/);
	await expect(message).toBeVisible();
	reads.arm(false);
	while (reads.held() > 0) reads.release();
	await expect(page.getByText('1 of 2 submitted.')).toBeVisible({ timeout: 15_000 });
	await expect(message).toHaveCount(0);
});

// ── Views that are current after a reconnect, pinned ─────────────────────────────
// Each reads again after a reconnect by something other than a listener of its own (the page's resync
// reassigns what they draw from). A change that leaves the row, the step and the plan as they were is
// the one that would show a gap, so these make that change over the API while the phone is quiet.

test("a leverage die added to another player's roll while the socket was down is on the sleeper's roll once it is back", async ({
	browser,
}) => {
	const seeded = await seedGame({ phase: 'shake_up', players: ['alice', 'bob', 'carol'] });
	track(seeded.game_id);
	const name = (id: number) => seeded.players.find((p) => p.id === id)!.display_name;
	const ctxs = Object.fromEntries(
		await Promise.all(['alice', 'bob', 'carol'].map(async (n) => [n, await playerContext(browser, n)] as const)),
	);
	const st = await (await ctxs.alice.request.get(`/api/tables/${seeded.game_id}/shake-up`)).json();
	const roller = name(st.current_roller_id);
	const watcher = Object.keys(ctxs).find((n) => n !== roller)!;
	const page = await sleeper(ctxs[watcher], seeded.game_id);
	const roll = page.getByRole('region', { name: 'Dice roll' });
	await expect(roll).toBeVisible({ timeout: 10_000 });
	await afterTwoFrames(page);
	const dice = roll.locator('.die-tile');
	const before = await dice.count(); // the roller's dice on the open roll

	await cutSocket(page);
	// The roller spends an asset's leverage on the open roll: a die is added, and no step or plan moves.
	const assets = (await (await ctxs[roller].request.get(`/api/tables/${seeded.game_id}/assets`)).json()).assets as {
		id: number;
		owner_id: number;
		is_leveraged: boolean;
		is_destroyed: boolean;
	}[];
	const mine = assets.find((a) => a.owner_id === st.current_roller_id && !a.is_leveraged && !a.is_destroyed)!;
	const lev = await ctxs[roller].request.post(`/api/rolls/${st.open_roll_id}/leverage`, {
		data: { asset_id: mine.id },
	});
	expect(lev.ok(), `leverage: ${await lev.text()}`).toBeTruthy();

	await bringBack(page);
	// A page loaded fresh now is the standard: the woken one must come to draw the same dice.
	const freshPage = await ctxs[watcher].newPage();
	await visitTable(freshPage, seeded.game_id);
	const freshDice = freshPage.getByRole('region', { name: 'Dice roll' }).locator('.die-tile');
	await expect(freshDice).toHaveCount(before + 1, { timeout: 10_000 }); // the leverage die is on the roll
	await expect(dice).toHaveCount(before + 1, { timeout: 15_000 });
	await Promise.all(Object.values(ctxs).map((c) => c.close()));
});

test('a chat message sent while the socket was down is in the sleeper’s chat once it is back', async ({ browser }) => {
	const seeded = await seedGame({ phase: 'shake_up', players: ['alice', 'bob', 'carol'] });
	track(seeded.game_id);
	const [aliceCtx, bobCtx] = await Promise.all(['alice', 'bob'].map((n) => playerContext(browser, n)));
	const bob = await sleeper(bobCtx, seeded.game_id);
	await cutSocket(bob);
	const sent = await aliceCtx.request.post(`/api/tables/${seeded.game_id}/posts`, {
		data: { body: 'While you were away, the carriage turned back.' },
	});
	expect(sent.ok(), `post: ${await sent.text()}`).toBeTruthy();
	await bringBack(bob);
	await openPane(bob, 'Chat');
	await expect(bob.getByText('While you were away, the carriage turned back.')).toBeVisible({ timeout: 15_000 });
	await Promise.all([aliceCtx.close(), bobCtx.close()]);
});

test('an older read that answers after the ending’s failed reads does not cancel the retry that is owed', async ({
	browser,
}) => {
	// alice accepts peace and the read that event asks for is answered late. bob accepts last: the war ends,
	// and the reads that asks for fail. Then the older answer lands (the war, with one vote in): its success
	// must not settle a debt the newest reads left, or the ended war stays on screen until something else reads.
	let held!: Awaited<ReturnType<typeof holdReads>>;
	const { g, pages, proposePeace } = await warTable(browser, true, async (page, who) => {
		if (who === 'bob') held = await holdReads(page, /\/wars$/);
	});
	const bob = pages[1];
	const band = bob.getByRole('button', { name: /war on/ });
	await band.first().click();
	await expect(bob.getByRole('dialog')).toBeVisible();
	await proposePeace();
	await expect(stepHeading(bob)).toContainText('Vote on the peace proposal', { timeout: 15_000 });
	const proposalID = (await warState(g)).open_proposal!.id;
	const vote = async (who: 'alice' | 'bob') => {
		const res = await g.ctx[who].request.post(`/api/plans/${g.planID}/vote-peace`, {
			data: { proposal_id: proposalID, accepted: true },
		});
		expect(res.ok(), `${who} accepts: ${await res.text()}`).toBeTruthy();
	};

	held.arm(true);
	await vote('alice');
	await expect.poll(() => held.held(), { timeout: 15_000 }).toBeGreaterThan(0);
	held.arm(false);
	await failNext(bob, 50); // every read the ending asks for fails
	await vote('bob');
	await expect.poll(() => bob.evaluate(() => window.__failLeft), { timeout: 15_000 }).toBeLessThan(50);
	await afterTwoFrames(bob);
	while (held.held() > 0) held.release(); // the older answer lands: the war, as it stood with one vote in
	await afterTwoFrames(bob);
	await failNext(bob, 0); // the server is back
	await bob.clock.runFor(4000); // the retry
	await expect(band, 'the ended war stayed on screen').toHaveCount(0, { timeout: 15_000 });
	await expect(bob.getByRole('dialog')).toHaveCount(0);
});

test('a failed resync read does not discard the row read that answers after it', async ({ browser }) => {
	// Two reads of the wars go out when the phone wakes: the row effect's (the row moved while it was away),
	// then the resync's. The first is answered late; every read after it fails, the retry too, so the late
	// answer is the only good one and it says the war is over: a failed read that took a place in the send
	// order made it a stale answer, and nothing else could take the band down.
	let held!: Awaited<ReturnType<typeof holdReads>>;
	const { g, pages, proposePeace } = await warTable(browser, false, async (page, who) => {
		if (who !== 'bob') return; // bob is the phone that sleeps
		held = await holdReads(page, /\/wars$/);
		await page.addInitScript(() => {
			const w = window as unknown as { __warsArmed: boolean; __warsAsked: number };
			w.__warsArmed = false;
			w.__warsAsked = 0;
			const real = window.fetch.bind(window);
			window.fetch = (input, init) => {
				const url = input instanceof Request ? input.url : String(input);
				if (w.__warsArmed && /\/wars$/.test(url) && ++w.__warsAsked >= 2) {
					return Promise.reject(new TypeError('Failed to fetch'));
				}
				return real(input, init);
			};
		});
	});
	const bob = pages[1];
	const band = bob.getByRole('button', { name: /war on/ });
	await expect(band.first()).toBeVisible();

	// The war ends in peace, and the row moves on, while bob's phone is quiet.
	await cutSocket(bob);
	await proposePeace();
	const proposalID = (await warState(g)).open_proposal!.id;
	for (const who of ['alice', 'bob'] as const) {
		const voted = await g.ctx[who].request.post(`/api/plans/${g.planID}/vote-peace`, {
			data: { proposal_id: proposalID, accepted: true },
		});
		expect(voted.ok(), `${who} accepts: ${await voted.text()}`).toBeTruthy();
	}
	await advanceTo(g, 6);

	await bob.evaluate(() => {
		(window as unknown as { __warsArmed: boolean }).__warsArmed = true;
	});
	held.arm(true);
	await bringBack(bob);
	await expect.poll(() => held.held(), { timeout: 15_000 }).toBe(1); // the row effect's read, answered and held
	await expect
		.poll(() => bob.evaluate(() => (window as unknown as { __warsAsked: number }).__warsAsked), { timeout: 15_000 })
		.toBeGreaterThanOrEqual(2); // the resync's read, failed
	held.arm(false);
	held.release();
	await expect(band).toHaveCount(0, { timeout: 15_000 }); // the ended war goes with the late answer
});

// ── Also current without a listener of their own ─────────────────────────────
// Each reads or draws again because of what a resync reassigns. A change to what one of them keys on would
// lose that without a word. The Liaise marks' spec is beside its setup, in clandestinely_liaise.spec.ts.

/** carol's asset with a secret on it, which alice does not read yet. */
async function vaultWithSecret(f: MD.MDFixture): Promise<number> {
	const made = await MD.call(f.api.carol, 'post', `/api/dev/tables/${f.gameID}/assets`, {
		asset_type: 'holding',
		name: 'Carol Vault',
		is_main_character: false,
		marginalia: ['a quiet corner'],
	});
	const id: number = made.asset.id;
	await MD.call(f.api.carol, 'post', `/api/assets/${id}/secrets`, { text: 'The vault key is under the third stair.' });
	return id;
}

test("a grant made while the socket was down marks the asset in a stand-in's reveal list once it is back", async ({
	browser,
}) => {
	const f = await MD.seedMD({ target: 'seek_answers' });
	await MD.prepareDemand(f);
	await MD.reachRow(f);
	await MD.rollDemand(f, 'make');
	await MD.draftWants(f, {
		bob: ['perform_steps', 'keep_assets'],
		alice: ['control_leverage', 'keep_or_change_target'],
	});
	await MD.completeDemand(f);
	await MD.startTarget(f);
	const vault = await vaultWithSecret(f);
	const { roll } = await MD.call(f.api.alice, 'post', `/api/plans/${f.targetID}/seek-cast-roll`, {
		research: 'By candlelight.',
		learned: 'I read the ledgers.',
	});
	await MD.call(f.api.alice, 'post', `/api/rolls/${roll.id}/skip-vote`);
	await MD.call(f.api.alice, 'post', '/api/dev/force-roll', { roll_id: roll.id, result: 2 });
	await MD.call(f.api.bob, 'post', `/api/plans/${f.targetID}/make-choice`, {
		result: 'make',
		choices: ['reveal_secret', 'reveal_secret'],
	});

	const bobCtx = await playerContext(browser, 'bob');
	const bob = await sleeper(bobCtx, f.gameID);
	const card = bob.locator('.card', { hasText: 'Carol Vault' });
	const mark = 'alice already reads every secret here';
	await card.getByRole('checkbox').click();
	await expect(card).not.toContainText(mark);

	await cutSocket(bob);
	// The vault is taken to alice and back, as a plan's take would: alice now reads its secret.
	for (const to of [f.ids.alice, f.ids.carol]) {
		await MD.call(f.api.carol, 'post', '/api/dev/take-asset', { asset_id: vault, player_id: to });
	}
	await expect(card).not.toContainText(mark);

	await bringBack(bob);
	await expect(card).toContainText(mark, { timeout: 15_000 });
	await expect(card.getByRole('checkbox'), 'the pick is left alone').toBeChecked();
	await bobCtx.close();
});

test('a bout declared while the socket was down is in front of the responder once it is back', async ({ browser }) => {
	const g = await seedDuel(browser, { viewport: PHONE });
	const aIDs = [await addPeer(g, 'alice', 'Alice Peer 1')];
	const bIDs = [await addPeer(g, 'bob', 'Bob Peer 1')];
	await openDuel(g);
	expect((await selectStakes(g, 'alice', aIDs)).ok()).toBeTruthy();
	expect((await selectStakes(g, 'bob', bIDs)).ok()).toBeTruthy();
	const bob = await sleeper(g.ctx.bob, g.gameID);
	const bout = section(bob, 'Bout');
	await expect(bout.locator('.stake-line')).toHaveCount(2, { timeout: 10_000 });
	const call = bout.getByText('alice calls lower with Alice Peer 1.');

	await cutSocket(bob);
	const [stake] = (await duelState(g, 'alice')).stakes.filter((s) => s.player_id === g.ids.alice);
	expect((await declare(g, 'alice', stake.id, 'low')).ok()).toBeTruthy();
	await expect(call).toHaveCount(0); // nothing could reach him

	await bringBack(bob);
	await expect(call).toBeVisible({ timeout: 15_000 });
});

test("a guest's opt-out made while the socket was down is on the host's scorecard once it is back", async ({
	browser,
}) => {
	const g = await HF.seedHFGame(browser);
	track(g.gameID);
	const planID = await HF.startFestivity(g);
	const alice = await sleeper(g.ctx.alice, g.gameID);
	const carol = HF.scoreRow(alice, 'carol');
	await expect(carol).toBeVisible({ timeout: 10_000 });
	await expect(carol).not.toContainText('Kept to themselves');

	await cutSocket(alice);
	await HF.optOut(g, 'carol', planID);
	await expect(carol).not.toContainText('Kept to themselves');

	await bringBack(alice);
	await expect(carol).toContainText('Kept to themselves', { timeout: 15_000 });
});

test('a war that fell through while the socket was down shows as attempted on the preparer’s open row', async ({
	browser,
}) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await advanceTo(g, 12); // late enough that a long delay runs past the end of the record
	await runScene(g);
	const alice = await sleeper(g.ctx.alice, g.gameID);
	const war = alice.getByRole('button', { name: /^Make War/ });
	await war.click();
	const declare = alice.getByRole('button', { name: 'Prepare to Make War' });
	await alice.locator('.plan-form').getByRole('button', { name: 'bob', exact: true }).click();
	await expect(declare).toBeVisible();
	await expect(war).not.toContainText('Attempted');

	// Declared and voted past row 13 with her phone asleep: the plan is cancelled, the turn stays hers, and
	// the row is where it was. The row state she comes back to brings the new answers.
	await cutSocket(alice);
	await declareWar(g);
	await revealFaces(g, { alice: 6, bob: 6 });
	await expect(war).not.toContainText('Attempted');

	await bringBack(alice);
	await expect(war).toContainText('Attempted', { timeout: 15_000 });
	await expect(war).toHaveAttribute('aria-expanded', 'true'); // still the row she had open, now with its reason
	await expect(alice.getByText('fell through on this row')).toBeVisible();
	await expect(declare).toHaveCount(0);
});

// ── Preparing a plan ──────────────────────────────────────────────────────────
// A resync hands the page a new game and row state with the same row and focus player in them. Nothing
// about the step has changed, so the open row and the picks in its form stay; the row state brings the
// eligibility answers again behind them.

/** Counts the reads of the table, which bring the eligibility answers, and every time the panel says it is
 *  checking once the spec starts counting. */
async function watchEligibility(page: Page) {
	const seen = { reads: 0 };
	page.on('response', (r) => void (/\/api\/tables\/\d+\/state$/.test(r.url()) && seen.reads++));
	await page.addInitScript(() => {
		const w = window as unknown as { __checkingSeen: number };
		w.__checkingSeen = 0;
		new MutationObserver(() => {
			if (document.querySelector('.prep-section')?.textContent?.includes('Checking eligibility')) w.__checkingSeen++;
		}).observe(document, { subtree: true, childList: true, characterData: true });
	});
	const zero = () => page.evaluate(() => ((window as unknown as { __checkingSeen: number }).__checkingSeen = 0));
	const checking = () => page.evaluate(() => (window as unknown as { __checkingSeen: number }).__checkingSeen);
	return { seen, zero, checking };
}

/** The phone sleeps and wakes with nothing changed; returns once the answers have been read again. */
async function napAndWake(page: Page, seen: { reads: number }) {
	const before = seen.reads;
	await cutSocket(page);
	await bringBack(page);
	await expect.poll(() => seen.reads, { timeout: 15_000 }).toBeGreaterThan(before);
	await afterTwoFrames(page);
}

/** alice's preparation step on a phone whose socket can be cut, Make War's row open with bob picked. */
async function warFormOnAPhone(
	browser: import('@playwright/test').Browser,
	prepare?: (page: Page) => Promise<unknown>,
) {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await runScene(g);
	let eligibility!: Awaited<ReturnType<typeof watchEligibility>>;
	const alice = await sleeper(g.ctx.alice, g.gameID, async (page) => {
		eligibility = await watchEligibility(page);
		await prepare?.(page);
	});
	const war = alice.getByRole('button', { name: /^Make War/ });
	const enemy = alice.locator('.plan-form').getByRole('button', { name: 'bob', exact: true });
	const motive = alice.locator('.plan-form textarea');
	await war.click();
	await enemy.click();
	await motive.fill('The border.');
	await expect(enemy).toHaveAttribute('aria-pressed', 'true');
	await eligibility.zero();
	return { g, alice, war, enemy, motive, eligibility };
}

test('a phone that wakes mid-preparation keeps the open row and the war’s enemy pick', async ({ browser }) => {
	const t = await warFormOnAPhone(browser);
	await napAndWake(t.alice, t.eligibility.seen);
	await expect(t.war).toHaveAttribute('aria-expanded', 'true');
	await expect(t.enemy).toHaveAttribute('aria-pressed', 'true');
	await expect(t.motive).toHaveValue('The border.');
	expect(await t.eligibility.checking()).toBe(0);
});

test('a phone that wakes mid-preparation keeps a courtiers form’s target', async ({ browser }) => {
	const g = await EC.seedECGame(browser, { viewport: { width: 375, height: 812 } });
	track(g.gameID);
	await EC.runScene(g);
	let eligibility!: Awaited<ReturnType<typeof watchEligibility>>;
	const alice = await sleeper(g.ctx.alice, g.gameID, async (page) => {
		eligibility = await watchEligibility(page);
	});
	const row = alice.getByRole('button', { name: /^Exchange Courtiers/ });
	await row.click();
	const player = alice.locator('.plan-form').getByRole('button', { name: /^carol/ });
	await player.click();
	const peer = alice.locator('.card', { hasText: EC.PEER.carol }).getByRole('checkbox');
	await peer.click();
	await expect(peer).toBeChecked();
	await eligibility.zero();

	await napAndWake(alice, eligibility.seen);
	await expect(row).toHaveAttribute('aria-expanded', 'true');
	await expect(player).toHaveAttribute('aria-pressed', 'true');
	await expect(peer).toBeChecked();
	expect(await eligibility.checking()).toBe(0);
});

test('an eligibility read that fails on waking leaves the rows and the open form', async ({ browser }) => {
	const t = await warFormOnAPhone(browser, async (page) => {
		await withoutSentEligibility(page);
		await failableReads(page, /\/plan-eligibility$/);
	});
	await cutSocket(t.alice);
	await failNext(t.alice, 1);
	await bringBack(t.alice);
	await expect.poll(() => t.alice.evaluate(() => window.__failLeft), { timeout: 15_000 }).toBe(0);
	await afterTwoFrames(t.alice);
	await expect(t.war).toHaveAttribute('aria-expanded', 'true');
	await expect(t.enemy).toHaveAttribute('aria-pressed', 'true');
	await expect(t.alice.getByText(/Could\s+not\s+reach/)).toHaveCount(0);
	await expect(t.alice.getByRole('button', { name: 'Try again' })).toHaveCount(0);
});

// The step brought its answers, and the read on waking comes back without them: the server's eligibility
// queries failed and the rest of /state did not.
test('a wake whose row state has no answers keeps the rows and the open form', async ({ browser }) => {
	let stripped = false;
	const t = await warFormOnAPhone(browser, async (page) => {
		await withoutSentEligibility(page, () => stripped);
		await failableReads(page, /\/plan-eligibility$/);
	});
	stripped = true;
	// Every one of its own asks fails too, as the server that left them off would refuse them: the wake
	// makes more than one, and a later success would tidy the first one's failure away.
	await failNext(t.alice, 99);
	await napAndWake(t.alice, t.eligibility.seen);
	await expect.poll(() => t.alice.evaluate(() => window.__failLeft), { timeout: 15_000 }).toBeLessThan(99);
	await afterTwoFrames(t.alice);
	await expect(t.war).toHaveAttribute('aria-expanded', 'true');
	await expect(t.enemy).toHaveAttribute('aria-pressed', 'true');
	await expect(t.motive).toHaveValue('The border.');
	await expect(t.alice.getByRole('button', { name: 'Try again' })).toHaveCount(0);
	expect(await t.eligibility.checking()).toBe(0);
});

test('the answers one player’s step came with are not shown on the next player’s', async ({ browser }) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await runScene(g);
	let stripped = false;
	const carol = await sleeper(g.ctx.carol, g.gameID, async (page) => {
		await withoutSentEligibility(page, () => stripped);
		// Held, so the rows can only be ones the page already had.
		await page.route(/\/plan-eligibility$/, () => {});
	});
	const rows = carol.locator('.prep-rows');
	await expect(rows).toBeVisible();

	stripped = true;
	const passed = await g.ctx.alice.request.post(`/api/tables/${g.gameID}/refresh-assets`, { data: { asset_ids: [] } });
	expect(passed.ok(), await passed.text()).toBeTruthy();
	await expect(rows).toHaveCount(0, { timeout: 15_000 });
	await playTurnScene(g.ctx.bob.request, g.gameID);
	await expect(carol.getByText('Checking eligibility…')).toBeVisible({ timeout: 15_000 });
	await expect(rows).toHaveCount(0);
	await carol.unrouteAll({ behavior: 'ignoreErrors' });
});

test('an eligibility read that failed is tried again when the phone wakes', async ({ browser }) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await runScene(g);
	const alice = await sleeper(g.ctx.alice, g.gameID, async (page) => {
		await withoutSentEligibility(page);
		await failableReads(page, /\/plan-eligibility$/);
		await page.addInitScript(() => void (window.__failLeft = 1));
	});
	const retry = alice.getByRole('button', { name: 'Try again' });
	await expect(retry).toBeVisible({ timeout: 10_000 });

	await cutSocket(alice);
	await bringBack(alice);
	await expect(alice.getByRole('button', { name: /^Make War/ })).toBeVisible({ timeout: 15_000 });
	await expect(retry).toHaveCount(0);
});

test('the turn passing still shuts a row a watcher had opened', async ({ browser }) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await runScene(g);
	const carol = await sleeper(g.ctx.carol, g.gameID);
	// The row's own header, not any button that says "Make War": the open form's "Prepare to Make War" does
	// too, and a row's accessible name can start with the rank its plan would climb.
	const war = carol.locator('.row-head', { hasText: 'Make War' });
	await war.click();
	await expect(war).toHaveAttribute('aria-expanded', 'true');

	// A new focus player with the record still on the same row, which happens when something holds the row
	// (another plan due on it, unpaid battles). Sent by hand, as the server sends it ahead of any row change.
	await carol.evaluate((bob) => {
		const data = JSON.stringify({ type: 'focus.changed', payload: { player_id: bob, display_name: 'bob' } });
		window.__sockets.sockets.at(-1)!.dispatchEvent(new MessageEvent('message', { data }));
	}, g.ids.bob);
	await expect(war).toHaveAttribute('aria-expanded', 'false');
	await war.click();
	await expect(war).toHaveAttribute('aria-expanded', 'true');

	// Then a whole turn for real: alice refreshes, and bob's scene brings his own step on the next row.
	const passed = await g.ctx.alice.request.post(`/api/tables/${g.gameID}/refresh-assets`, { data: { asset_ids: [] } });
	expect(passed.ok(), await passed.text()).toBeTruthy();
	await expect(war).toHaveCount(0, { timeout: 15_000 });
	const scene = await g.ctx.bob.request.post(`/api/tables/${g.gameID}/scenes`, {
		data: {
			situation: 'Another quiet moment.',
			location_custom: 'The stair',
			time_elapsed: 'days',
			present_peer_ids: [],
		},
	});
	expect(scene.status(), await scene.text()).toBe(201);
	const ended = await g.ctx.bob.request.post(`/api/tables/${g.gameID}/end-scene`, {
		data: { record_line: 'That closes too.' },
	});
	expect(ended.ok(), await ended.text()).toBeTruthy();
	await expect(war).toHaveAttribute('aria-expanded', 'false', { timeout: 15_000 });
});

// ── Re-aim ────────────────────────────────────────────────────────────────────
// The panel reads what a paused plan may be aimed at instead. It reads again for each new plan object, and
// keeps what is on screen until the answer lands.

/** A Spread Rumors paused because its subject was destroyed, and alice's sleeping phone on the re-aim step. */
async function pausedRumor(
	browser: import('@playwright/test').Browser,
	prepare?: (page: Page) => Promise<unknown>,
	onLoad?: (page: Page) => Promise<unknown>,
) {
	const seeder = await pwRequest.newContext({ baseURL: E2E });
	const seed = await MD.call(seeder, 'post', '/api/dev/seed', {
		phase: 'main_event',
		players: ['alice', 'bob', 'carol'],
		current_row: 1,
	});
	const id: number = seed.game_id;
	track(id);
	const [, bobID, carolID] = seed.players.map((p: { id: number }) => p.id);
	const carolCtx = await playerContext(browser, 'carol');
	const aliceCtx = await playerContext(browser, 'alice');
	const api = aliceCtx.request;
	const { assets } = (await (await api.get(`/api/tables/${id}/assets`)).json()) as {
		assets: { id: number; owner_id: number; asset_type: string }[];
	};
	const idOf = (owner: number, type: string) => assets.find((a) => a.owner_id === owner && a.asset_type === type)!.id;
	const destroy = (asset: number, owner: number) =>
		MD.call(seeder, 'post', '/api/dev/tear-marginalia', { asset_id: asset, position: 1, player_id: owner });
	const create = (name: string) =>
		MD.call(carolCtx.request, 'post', `/api/dev/tables/${id}/assets`, {
			asset_type: 'artifact',
			name,
			is_main_character: false,
			marginalia: ['sealed'],
		});
	const subject = idOf(bobID, 'artifact');
	await playTurnScene(api, id);
	const { plan } = await MD.call(api, 'post', `/api/tables/${id}/prepare-plan`, {
		plan_type: 'spread_rumors',
		target_asset_id: subject,
		preparation_notes: 'A debt was never paid.',
	});
	await destroy(subject, bobID);
	await MD.call(api, 'post', '/api/dev/advance-row', { game_id: id, advance_to: plan.row_number });
	const kick = await api.post(`/api/plans/${plan.id}/resolve`);
	if (!kick.ok()) expect(await kick.text()).toMatch(/not in pending status|target is gone/);

	// Every time the panel says it is loading, after the spec starts counting.
	const page = await sleeper(aliceCtx, id, async (p) => {
		await p.addInitScript(() => {
			const w = window as unknown as { __loadingSeen: number };
			w.__loadingSeen = 0;
			new MutationObserver(() => {
				if (document.querySelector('.reaim')?.textContent?.includes('Loading the choices')) w.__loadingSeen++;
			}).observe(document, { subtree: true, childList: true, characterData: true });
		});
		await prepare?.(p);
	});
	const card = (name: string) => page.locator('.reaim .card', { hasText: name });
	await onLoad?.(page);
	await expect(card("carol's artifact")).toBeVisible({ timeout: 10_000 });
	await page.evaluate(() => ((window as unknown as { __loadingSeen: number }).__loadingSeen = 0));
	return {
		page,
		card,
		create,
		planID: plan.id as number,
		close: () => Promise.all([seeder.dispose(), aliceCtx.close(), carolCtx.close()]),
		carolArtifact: idOf(carolID, 'artifact'),
		carolHolding: idOf(carolID, 'holding'),
		destroyCarols: (asset: number) => destroy(asset, carolID),
		button: page.getByRole('button', { name: 'Re-aim this plan' }),
		loadingSeen: () => page.evaluate(() => (window as unknown as { __loadingSeen: number }).__loadingSeen),
	};
}

test('a phone back on the re-aim step shows what can be picked now, with no Loading flash', async ({ browser }) => {
	// Takes an asset out of the offers without destroying it, as a re-aim list can (a peer taken): the server's
	// own answer, less whatever the spec is hiding.
	const hidden = new Set<number>();
	const t = await pausedRumor(browser, (page) =>
		page.route(/\/reaim$/, async (route) => {
			const res = await route.fetch();
			const body = (await res.json()) as { options: { target_asset_id: number }[] };
			body.options = body.options.filter((o) => !hidden.has(o.target_asset_id));
			await route.fulfill({ response: res, json: body });
		}),
	);
	await t.card("carol's artifact").getByRole('checkbox').click();
	await expect(t.button).toBeEnabled();

	await cutSocket(t.page);
	await t.destroyCarols(t.carolArtifact);
	await t.create('Carol Letter');
	await bringBack(t.page);
	await expect(t.card('Carol Letter'), 'the offers were read again').toBeVisible({ timeout: 15_000 });
	await expect(t.card("carol's artifact")).toHaveCount(0);
	await expect(t.button, 'the pick is gone').toBeDisabled();
	await expect(t.card("carol's holding")).toBeVisible();

	// A pick the offers drop is let go: offered again, it does not come back ticked.
	await t.card("carol's holding").getByRole('checkbox').click();
	await expect(t.button).toBeEnabled();
	hidden.add(t.carolHolding);
	await cutSocket(t.page);
	await bringBack(t.page);
	await expect(t.card("carol's holding")).toHaveCount(0, { timeout: 15_000 });
	await expect(t.button).toBeDisabled();
	hidden.clear();
	await cutSocket(t.page);
	await bringBack(t.page);
	await expect(t.card("carol's holding")).toBeVisible({ timeout: 15_000 });
	await expect(t.card("carol's holding").getByRole('checkbox')).not.toBeChecked();
	await expect(t.button).toBeDisabled();
	expect(await t.loadingSeen()).toBe(0);
	await t.close();
});

test('a re-aim read that fails on waking leaves the choices, drops a destroyed pick, and asks again', async ({
	browser,
}) => {
	const t = await pausedRumor(browser, (page) => failableReads(page, /\/reaim$/));
	await t.card("carol's holding").getByRole('checkbox').click();
	await expect(t.button).toBeEnabled();

	await cutSocket(t.page);
	await t.create('Carol Letter');
	await failNext(t.page, 1);
	await bringBack(t.page);
	await expect.poll(() => t.page.evaluate(() => window.__failLeft), { timeout: 15_000 }).toBe(0);
	await afterTwoFrames(t.page);
	await expect(t.card("carol's holding").getByRole('checkbox'), 'the choices and the pick stay').toBeChecked();
	await expect(t.button).toBeEnabled();
	await expect(t.page.locator('.reaim').getByText('Choose a new target.')).toBeVisible();
	await expect(t.page.getByText(/Failed\s+to\s+fetch|Could\s+not/)).toHaveCount(0);
	await t.page.clock.runFor(4000); // the retry
	await expect(t.card('Carol Letter')).toBeVisible({ timeout: 15_000 });
	await expect(t.card("carol's holding").getByRole('checkbox')).toBeChecked();

	// The pick is destroyed and the reads that would say so fail: its card goes with the assets, so the button does too.
	await cutSocket(t.page);
	await t.destroyCarols(t.carolHolding);
	await failNext(t.page, 2);
	await bringBack(t.page);
	await expect(t.card("carol's holding")).toHaveCount(0, { timeout: 15_000 });
	await t.page.clock.runFor(4000);
	await expect.poll(() => t.page.evaluate(() => window.__failLeft)).toBe(0);
	await expect(t.card('Carol Letter')).toBeVisible();
	await expect(t.button).toBeDisabled();
	await t.close();
});

test('a reload of the plans with nothing changed leaves the choices and the pick on screen', async ({ browser }) => {
	let reads = 0;
	const t = await pausedRumor(browser, async (page) => {
		page.on('response', (r) => void (/\/reaim$/.test(r.url()) && reads++));
	});
	await t.card("carol's artifact").getByRole('checkbox').click();
	const before = reads;

	// The server's "this plan changed", for a plan that did not: the page fetches it and hands down a new object.
	await t.page.evaluate((planID) => {
		const data = JSON.stringify({ type: 'plan.choice_applied', payload: { plan_id: planID } });
		window.__sockets.sockets.at(-1)!.dispatchEvent(new MessageEvent('message', { data }));
	}, t.planID);
	await expect.poll(() => reads).toBeGreaterThan(before);
	await afterTwoFrames(t.page);
	await expect(t.card("carol's artifact").getByRole('checkbox')).toBeChecked();
	await expect(t.button).toBeEnabled();
	expect(await t.loadingSeen()).toBe(0);
	await t.close();
});

test('a first read of the re-aim choices that fails says so, and the retry that works takes the line away', async ({
	browser,
}) => {
	const line = /Could\s+not\s+reach\s+the\s+server/;
	const t = await pausedRumor(
		browser,
		async (page) => {
			await failableReads(page, /\/reaim$/);
			await page.addInitScript(() => void (window.__failLeft = 1));
		},
		async (page) => {
			await expect(page.getByText(line)).toBeVisible({ timeout: 10_000 });
			await page.clock.runFor(4000); // the retry
		},
	);
	await expect(t.page.getByText(line)).toHaveCount(0);
	await t.close();
});
