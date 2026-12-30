import { createHash } from 'node:crypto';
import { test, expect, type Browser, type BrowserContext, type Page } from './fixtures';
import { cleanupGameAfterEach, expectHeading, visitTable } from './helpers';
import { E2E } from './baseUrl';
import { claimTile } from './helpers/prologue_claim';
import { expectFadeSound, fadeOf, shot } from './helpers/fadeAudit';
import { pingRow, pingRowIsOneLine, pingRowLevel } from './helpers/pingRow';
import { slowRowState } from './helpers/stepFrames';
import {
	seedECGame,
	runScene,
	prepareEC,
	resolveEC,
	offerTrade,
	closeContextsAfterEach,
} from './helpers/exchange_courtiers';

// "Ping me when it's my move ›" (decisions: "Screen anatomy" > "Several players acting", the
// 2026-12-08 "Watching and handing off" block): the first line of the play area, above a watcher's
// copy, when this device won't get a push. Shown to a watcher only, in every phase's copy, never
// faded, and it follows the device's push state while it is up. Looked at 375px wide.
//
// Set SHOTS_DIR to also write the screenshots the PR shows.

const PHONE = { width: 375, height: 812 };
const track = cleanupGameAfterEach();
// The space from the row's rule to the who-line, the same in every phase (pingRowLevel).
const PHASE_GAP = 16;
// Just past HAND_OFF_MAX_MS (lib/sync/handOff.ts, 3s): the page stops waiting for the row state and takes the
// old step away, so a frame with no copy is painted, for less than the row is held (COPY_HOLD_MS).
const PAST_THE_CAP = 3120;
closeContextsAfterEach();

const ENDPOINT = 'https://push.invalid/x';

type PushStub = 'off' | 'denied' | 'on' | 'unsupported';

/** Makes this context's browser report a push state (lib/notifications/push.ts reads these three things). The test
 *  can change it later by setting `window.__push` and firing `focus`, as if the player came back from
 *  the browser's settings. */
async function stubPush(ctx: BrowserContext, initial: PushStub) {
	// The server's part, whatever the e2e server is set up with: it can push, and holds the one
	// endpoint the stub's "on" subscribes with.
	await ctx.route('**/api/accounts/me', async (route) => {
		if (route.request().method() !== 'GET') return route.fallback();
		const res = await route.fetch();
		const push_devices = [createHash('sha256').update(ENDPOINT).digest('hex')];
		await route.fulfill({
			response: res,
			json: { ...(await res.json()), vapid_public_key: 'BAAAAAAA', push_devices },
		});
	});
	await ctx.addInitScript(
		({ first, endpoint }) => {
			const w = window as unknown as { __push: string };
			w.__push = first;
			if (first === 'unsupported') {
				delete (window as unknown as { PushManager?: unknown }).PushManager; // `'PushManager' in window` is what lib/notifications/push.ts asks
				return;
			}
			Object.defineProperty(Notification, 'permission', {
				configurable: true,
				get: () => (w.__push === 'denied' ? 'denied' : w.__push === 'on' ? 'granted' : 'default'),
			});
			PushManager.prototype.getSubscription = () =>
				Promise.resolve(w.__push === 'on' ? ({ endpoint } as PushSubscription) : null);
		},
		{ first: initial, endpoint: ENDPOINT },
	);
}

async function setPush(page: Page, to: PushStub) {
	await page.evaluate((v) => {
		(window as unknown as { __push: string }).__push = v;
		window.dispatchEvent(new Event('focus'));
	}, to);
}

const row = pingRow;

async function openPrologue(browser: Browser, push: Record<string, PushStub>) {
	const names = ['alice', 'bob', 'carol'];
	const ctxs = await Promise.all(names.map(() => browser.newContext({ baseURL: E2E, viewport: PHONE })));
	for (const [i, n] of names.entries()) {
		await stubPush(ctxs[i], push[n]);
		expect((await ctxs[i].request.post(`/api/dev/login?username=${n}`)).ok()).toBeTruthy();
	}
	const { game } = await (await ctxs[0].request.post('/api/tables')).json();
	track(game.id);
	for (const ctx of ctxs.slice(1)) {
		await ctx.request.post('/api/tables/join', { data: { join_code: game.join_code } });
	}
	await ctxs[0].request.post(`/api/tables/${game.id}/start-prologue`);
	const pages = await Promise.all(ctxs.map((c) => c.newPage()));
	return { gameID: game.id as number, ctxs, pages };
}

test("the Prologue's choosing copy: a watcher with push off or blocked gets the row, the chooser never", async ({
	browser,
}) => {
	const { gameID, ctxs, pages } = await openPrologue(browser, { alice: 'off', bob: 'denied', carol: 'on' });
	const [alice, bob, carol] = pages;
	// The choosing is rounds in which everyone claims at once, so with nobody having claimed all three are
	// choosers and none watches. alice and carol claim; bob is the one the game still waits on in round 1.
	const sheetData = await (await ctxs[0].request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const hailing = sheetData.sheets.find((x: { type: string }) => x.type === 'hailing_from');
	const seated = (await (await ctxs[0].request.get(`/api/tables/${gameID}`)).json()).players;
	for (const [ctx, who, tile] of [
		[ctxs[0], seated[0].id, hailing.choices[0]],
		[ctxs[2], seated[2].id, hailing.choices[1]],
	] as const) {
		await claimTile(ctx.request, gameID, who, 'hailing_from', tile.name, tile.id);
	}
	await Promise.all(pages.map((p) => visitTable(p, gameID)));

	// Whoever the game waits on is the chooser; the two who have claimed watch.
	const sheets = await (await ctxs[0].request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const { players } = await (await ctxs[0].request.get(`/api/tables/${gameID}`)).json();
	const chooserName = players.find((p: { id: number }) => p.id === sheets.current_player_id).display_name as string;
	const chooser = pages[['alice', 'bob', 'carol'].indexOf(chooserName)];
	await expectHeading(chooser, 'Your move. Choose a tile');

	const byName: Record<string, Page> = { alice, bob, carol };
	const push: Record<string, PushStub> = { alice: 'off', bob: 'denied', carol: 'on' };
	for (const n of ['alice', 'bob', 'carol']) {
		const p = byName[n];
		if (n === chooserName) {
			await expect(row(p), 'the actor never sees it').toHaveCount(0);
		} else if (push[n] === 'on') {
			await expect(p.locator('[data-watching="true"]').first()).toBeAttached();
			await expect(row(p), 'push on: nothing to offer').toHaveCount(0);
		} else {
			await expect(row(p)).toBeVisible();
		}
	}

	// One row, linking to the Profile's Notifications section, never the permission prompt.
	const watcher = byName[['alice', 'bob'].find((n) => n !== chooserName)!];
	await expect(row(watcher)).toHaveCount(1);
	await expect(row(watcher)).toHaveAttribute('href', '/profile#notifications');
	// First line of the play area: above the step heading, whose who-line is the watcher's own.
	const rowY = (await row(watcher).boundingBox())!.y;
	const headingY = (await watcher.locator('.phase-heading').boundingBox())!.y;
	expect(rowY, 'the row sits above the who-line').toBeLessThan(headingY);
	// Level with the step under it: its words start where the who-line does, 16px above it (the phase heading's
	// own inset). The main event's row is held to the same below.
	expect(await pingRowLevel(watcher)).toEqual({ dx: 0, gap: PHASE_GAP });
	expect(await pingRowIsOneLine(watcher), 'the bell and the words fit on one line at 375px').toBe(true);
	await expect(row(watcher).locator('.ping-glyph')).toHaveAttribute('aria-hidden', 'true');
	// Never faded, and the copy under it still is, exactly once.
	expect(await fadeOf(row(watcher))).toEqual({ filter: 'none', opacity: '1' });
	await expectFadeSound(watcher);
	expect(await row(watcher).evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);

	await shot(watcher, 'ping-row-prologue-watcher');
	await shot(chooser, 'ping-row-prologue-chooser');

	// It follows the device: push turned on elsewhere and the player comes back, the row goes; and blocked again, it returns.
	await setPush(watcher, 'on');
	await expect(row(watcher)).toHaveCount(0);
	await setPush(watcher, 'denied');
	await expect(row(watcher)).toBeVisible();
	await shot(watcher, 'ping-row-prologue-denied');

	for (const c of ctxs) await c.close();
});

test('where the browser can do no push at all the row shows too: the Profile says which can', async ({ browser }) => {
	const { gameID, ctxs, pages } = await openPrologue(browser, {
		alice: 'unsupported',
		bob: 'unsupported',
		carol: 'unsupported',
	});
	await Promise.all(pages.map((p) => visitTable(p, gameID)));
	// Everyone claims at once, so all three are choosers until someone has claimed.
	const sheetData = await (await ctxs[0].request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const { players } = await (await ctxs[0].request.get(`/api/tables/${gameID}`)).json();
	const hailing = sheetData.sheets.find((x: { type: string }) => x.type === 'hailing_from');
	await claimTile(
		ctxs[0].request,
		gameID,
		players[0].id,
		'hailing_from',
		hailing.choices[0].name,
		hailing.choices[0].id,
	);
	await expect(row(pages[0])).toBeVisible();
	await row(pages[0]).click();
	await expect(pages[0].getByText("This browser can't show notifications.")).toBeVisible();
	for (const c of ctxs) await c.close();
});

test('a main-event copy: bob watches alice prepare a plan; alice, the actor, gets no row', async ({ browser }) => {
	const g = await seedECGame(browser, { viewport: PHONE });
	track(g.gameID);
	await stubPush(g.ctx.alice, 'off');
	await stubPush(g.ctx.bob, 'off');
	await stubPush(g.ctx.carol, 'on');
	await runScene(g);
	const alice = await g.ctx.alice.newPage();
	const bob = await g.ctx.bob.newPage();
	const carol = await g.ctx.carol.newPage();
	for (const p of [alice, bob, carol]) await visitTable(p, g.gameID);

	await alice.getByText('Exchange Courtiers', { exact: true }).click();
	const bobsCopy = bob.getByRole('button', { name: /Exchange Courtiers/ }).first();
	await bobsCopy.waitFor();
	await expect(bob.locator('[data-watching="true"]').first()).toBeAttached();

	await expect(row(bob), 'a watcher of the preparation').toBeVisible();
	await expect(row(alice), 'the preparer').toHaveCount(0);
	await expect(row(carol), 'push is on').toHaveCount(0);
	expect(await pingRowLevel(bob), 'level with the step, and the same gap as every other phase').toEqual({
		dx: 0,
		gap: PHASE_GAP,
	});
	expect(await fadeOf(row(bob))).toEqual({ filter: 'none', opacity: '1' });
	await expectFadeSound(bob);
	await shot(bob, 'ping-row-prep-watcher');
	await shot(alice, 'ping-row-prep-actor');
});

/** `own`: the viewer's own live setup form is drawn. Told by the screen, not by the words "Your move": the
 *  who-line turns over, and keeps its old words in the page while it does. */
type Frame = { row: boolean; copy: boolean; own: boolean };

/** Records, for every painted frame from now on, whether the row, a copy and the viewer's own setup were on screen. */
async function recordFrames(page: Page) {
	await page.evaluate(() => {
		const w = window as unknown as { __frames: Frame[]; __recording?: number };
		const frames: Frame[] = (w.__frames = []);
		const mine = (w.__recording = (w.__recording ?? 0) + 1);
		const tick = () => {
			if (w.__recording !== mine) return;
			const column = document.querySelector('.phase-column')!;
			frames.push({
				row: column.querySelector('a[href="/profile#notifications"]') !== null,
				copy: column.querySelector('[data-watching="true"]') !== null,
				own: column.querySelector('[data-watching="false"] .scene-setup') !== null,
			});
			requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	});
}

const framesOf = (page: Page) => page.evaluate(() => (window as unknown as { __frames: Frame[] }).__frames);

/** A watcher through a hand-off: the row was in every frame the watcher saw of it, and frames were painted. */
async function expectRowHeld(page: Page, who: string) {
	const frames = await framesOf(page);
	expect(frames.length, `${who}: frames were painted`).toBeGreaterThan(0);
	expect(frames.filter((f) => !f.own && !f.row).length, `${who}: frames without the row`).toBe(0);
}

// A move arrives as one frame and is drawn together (ADR-010, lib/sync/handOff.ts, step_handoff.spec.ts), so the screen
// is never between a hand-off's two messages. This test used to hold the row state past the page's wait, which left
// a frame with no copy to prove the row stayed through it; there is no such frame now. What it still proves is the
// row's: a slow server leaves it on screen throughout, and it goes at once when the move is the watcher's own.
test('the row stays through a hand-off too slow to draw as one, and leaves at once when it is your move', async ({
	browser,
}) => {
	const g = await seedECGame(browser, { viewport: PHONE });
	track(g.gameID);
	for (const n of ['alice', 'bob', 'carol'] as const) await stubPush(g.ctx[n], 'off');
	const bob = await g.ctx.bob.newPage();
	const carol = await g.ctx.carol.newPage();
	let gap = 0;
	for (const p of [bob, carol]) {
		await slowRowState(p, () => gap);
		await visitTable(p, g.gameID);
	}
	const post = async (path: string, data: unknown) => {
		const res = await g.ctx.alice.request.post(path, { data });
		expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
	};
	// Longer than the row is held, so a row that should go has gone.
	const settle = () => bob.waitForTimeout(600);

	await post(`/api/tables/${g.gameID}/scenes`, {
		situation: 'A quiet moment before the storm.',
		location_custom: 'The Orangery',
		time_elapsed: 'days',
		present_peer_ids: [],
	});
	for (const p of [bob, carol]) await expect(p.locator('.scene-details')).toBeVisible();
	await settle();

	// The scene ends: `scene.ended` takes the scene away, the row state brings the preparation.
	for (const p of [bob, carol]) await recordFrames(p);
	gap = PAST_THE_CAP;
	await post(`/api/tables/${g.gameID}/end-scene`, { record_line: 'The scene closes.' });
	for (const p of [bob, carol]) await expect(p.locator('.prep-section')).toBeVisible();
	await settle();
	await expectRowHeld(bob, 'bob, scene to preparing');
	await expectRowHeld(carol, 'carol, scene to preparing');

	// A plan resolves: `plan.resolved` takes its card away, the row state opens bob's turn.
	gap = 0;
	const planID = await prepareEC(g);
	await resolveEC(g, planID);
	await offerTrade(g, planID);
	for (const p of [bob, carol]) await expect(row(p)).toBeVisible();
	await settle();
	for (const p of [bob, carol]) await recordFrames(p);
	gap = PAST_THE_CAP;
	await post(`/api/plans/${planID}/fair-trade`, { action: 'accept' });
	await expectHeading(bob, 'Your move. Set the scene');
	await expectHeading(carol, 'Waiting on bob. Set the scene');
	await settle();
	await expectRowHeld(carol, 'carol, plan resolved');
	// bob goes from watching to acting: the row is never painted over their own screen.
	await expect(row(bob)).toHaveCount(0);
	const mine = (await framesOf(bob)).filter((f) => f.own);
	expect(mine.length, 'bob: their own setup was painted').toBeGreaterThan(0);
	expect(mine.filter((f) => f.row).length, 'bob: the row over your own move').toBe(0);
});
