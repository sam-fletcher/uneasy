import { test, expect, expectFailedRequest, request as pwRequest } from './fixtures';
import { cleanupGameAfterEach, visitTable } from './helpers';
import { withoutSentEligibility } from './helpers/sockets';
import { playTurnScene } from './helpers/turn_scene';
import { E2E } from './baseUrl';
import { PLAN_SUMMARIES, PLAN_SUMMARY_LABELS } from '../../src/lib/plans/planSummaries';

// The preparation step is twelve disclosure rows plus a Refresh row. Refresh is the
// only way to end a turn without preparing, so it is driven here through the UI:
// pick a leveraged asset, press the main button, and the asset is ready again and
// focus has moved on. A watcher sees the same rows; a failed eligibility load
// leaves Refresh alone and offers Try again. A row's form is there as it opens.

const track = cleanupGameAfterEach();
const PHONE = { width: 375, height: 812 };

async function seedAtPostScene() {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const res = await fixture.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: 1 },
	});
	expect(res.ok(), 'seed').toBeTruthy();
	const { game_id: gameID, players } = await res.json();
	await fixture.dispose();
	track(gameID);

	return { gameID: gameID as number, playerIDs: players.map((p: { id: number }) => p.id) as number[] };
}

test('Refresh is a row: pick a leveraged asset, refresh it, and focus moves on', async ({ browser }) => {
	const { gameID, playerIDs } = await seedAtPostScene();
	const aliceCtx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	const bobCtx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	await aliceCtx.request.post('/api/dev/login?username=alice');
	await bobCtx.request.post('/api/dev/login?username=bob');

	// alice's scene, then one of her assets leveraged so there is something to refresh.
	const scene = await aliceCtx.request.post(`/api/tables/${gameID}/scenes`, {
		data: {
			situation: 'A quiet moment before the storm.',
			location_custom: 'The Orangery',
			time_elapsed: 'days',
			present_peer_ids: [],
		},
	});
	expect(scene.ok()).toBeTruthy();
	expect(
		(
			await aliceCtx.request.post(`/api/tables/${gameID}/end-scene`, { data: { record_line: 'The scene closes.' } })
		).ok(),
	).toBeTruthy();
	const assets = (await (await aliceCtx.request.get(`/api/tables/${gameID}/assets`)).json()).assets as {
		id: number;
		owner_id: number;
		is_leveraged: boolean;
		is_destroyed: boolean;
	}[];
	const mine = assets.find((a) => a.owner_id === playerIDs[0] && !a.is_leveraged && !a.is_destroyed)!;
	expect((await aliceCtx.request.post(`/api/dev/assets/${mine.id}/leverage`)).ok()).toBeTruthy();

	const alice = await aliceCtx.newPage();
	const bob = await bobCtx.newPage();
	await visitTable(alice, gameID);
	await visitTable(bob, gameID);

	// The row counts the most that could be refreshed, for the focus player and a watcher alike.
	const aliceRow = alice.locator('#plan-row-refresh');
	await expect(alice.getByRole('button', { name: /^Refresh 1 asset/ })).toBeVisible();
	await expect(bob.getByRole('button', { name: /^Refresh 1 asset/ })).toBeVisible();

	// A watcher can open it: the focus player's own row, in their words, with the picker and a
	// greyed-out button (round 16: a copy is 1:1). Pressing the card does nothing.
	await bob.getByRole('button', { name: /^Refresh 1 asset/ }).click();
	await expect(bob.locator('#plan-row-refresh')).toContainText('refresh up to 1 of your leveraged assets');
	await bob.locator('#plan-row-refresh').getByRole('checkbox').first().click();
	await expect(bob.locator('#plan-row-refresh').getByRole('button', { name: 'Refresh 0 Assets' })).toBeDisabled(); // drawn greyed out, not dropped; still 0 after the press

	// The focus player picks the asset and presses the main button.
	await alice.getByRole('button', { name: /^Refresh 1 asset/ }).click();
	await expect(aliceRow.getByRole('button', { name: 'Refresh 0 Assets' })).toBeVisible();
	await aliceRow.getByRole('checkbox').first().click();
	const go = aliceRow.getByRole('button', { name: 'Refresh 1 Asset' });
	await expect(go).toBeEnabled();
	expect((await go.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	await go.click();

	await expect
		.poll(async () => {
			const now = (await (await aliceCtx.request.get(`/api/tables/${gameID}/assets`)).json()).assets as {
				id: number;
				is_leveraged: boolean;
			}[];
			return now.find((a) => a.id === mine.id)?.is_leveraged;
		})
		.toBe(false);
	await expect
		.poll(async () => {
			const state = await (await aliceCtx.request.get(`/api/tables/${gameID}/state`)).json();
			return state.game.focus_player_id;
		})
		.not.toBe(playerIDs[0]);

	await aliceCtx.close();
	await bobCtx.close();
});

test('a failed eligibility load still leaves Refresh, and Try again loads the rows', async ({ browser }) => {
	const { gameID } = await seedAtPostScene();
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	await ctx.request.post('/api/dev/login?username=alice');
	await ctx.request.post(`/api/tables/${gameID}/scenes`, {
		data: {
			situation: 'A quiet moment before the storm.',
			location_custom: 'The Orangery',
			time_elapsed: 'days',
			present_peer_ids: [],
		},
	});
	await ctx.request.post(`/api/tables/${gameID}/end-scene`, { data: { record_line: 'The scene closes.' } });

	const page = await ctx.newPage();
	await withoutSentEligibility(page);
	let fail = true;
	await page.route('**/plan-eligibility', (route) =>
		fail ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' }) : route.continue(),
	);
	expectFailedRequest({ status: 500, path: /\/api\/tables\/\d+\/plan-eligibility$/ });
	await visitTable(page, gameID);

	await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
	await expect(page.getByRole('button', { name: /^Refresh \d asset/ })).toBeVisible();
	await expect(page.getByRole('button', { name: /^Spread Rumors/ })).toHaveCount(0);

	fail = false;
	await page.getByRole('button', { name: 'Try again' }).click();
	await expect(page.getByRole('button', { name: /^Spread Rumors/ })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
	await ctx.close();
});

// Each plan's open row carries its own short summary (lib/plans/planSummaries.ts; DECISIONS "Plan
// summaries"): the fiction line in view, the rest behind "About this plan". A plan the player
// can't pick still opens on its one reason sentence alone. The words are the file's, never
// written here.
const PLAN_NAMES: Record<keyof typeof PLAN_SUMMARIES, string> = {
	make_demands: 'Make Demands',
	propose_decree: 'Propose Decree',
	exchange_courtiers: 'Exchange Courtiers',
	make_war: 'Make War',
	make_introductions: 'Make Introductions',
	seek_answers: 'Seek Answers',
	chronicle_histories: 'Chronicle Histories',
	clandestinely_liaise: 'Clandestinely Liaise',
	spread_propaganda: 'Spread Propaganda',
	spread_rumors: 'Spread Rumors',
	propose_duel: 'Propose Duel',
	host_festivity: 'Host Festivity',
};

// Rows each plan takes, as the server's plan metadata has it; null where there is no fixed number:
// Make War and Clandestinely Liaise, whose delay dice are set by vote, and Make Demands, which
// resolves just before the plan it targets. (Playwright can't load components/plans/shared.ts, which
// has the app's own table.)
const ROWS: Record<keyof typeof PLAN_SUMMARIES, number | null> = {
	make_demands: null,
	propose_decree: 4,
	exchange_courtiers: 5,
	make_war: null,
	make_introductions: 3,
	seek_answers: 4,
	chronicle_histories: 5,
	clandestinely_liaise: null,
	spread_propaganda: 3,
	spread_rumors: 4,
	propose_duel: 5,
	host_festivity: 6,
};

test('every plan’s row shows its own summary; one that can’t be picked shows none', async ({ browser }) => {
	const { gameID } = await seedAtPostScene();
	const aliceCtx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	const bobCtx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	await aliceCtx.request.post('/api/dev/login?username=alice');
	await bobCtx.request.post('/api/dev/login?username=bob');
	await aliceCtx.request.post(`/api/tables/${gameID}/scenes`, {
		data: {
			situation: 'A quiet moment before the storm.',
			location_custom: 'The Orangery',
			time_elapsed: 'days',
			present_peer_ids: [],
		},
	});
	await aliceCtx.request.post(`/api/tables/${gameID}/end-scene`, { data: { record_line: 'The scene closes.' } });
	const alice = await aliceCtx.newPage();
	const bob = await bobCtx.newPage();
	await visitTable(alice, gameID);
	await visitTable(bob, gameID);

	const head = (page: typeof alice, plan: keyof typeof PLAN_SUMMARIES) =>
		page.getByRole('button', { name: new RegExp(`^${PLAN_NAMES[plan].replaceAll(' ', '\\s+')}\\b`) });
	const about = (body: ReturnType<typeof alice.locator>) =>
		body.getByRole('button', { name: PLAN_SUMMARY_LABELS.about, exact: true });
	const expectSummary = async (page: typeof alice, plan: keyof typeof PLAN_SUMMARIES) => {
		const body = page.locator(`#plan-row-${plan}`);
		const summary = PLAN_SUMMARIES[plan];
		await expect(body.locator('p').first()).toHaveText(summary.fiction);
		// Shut until asked.
		await expect(about(body)).toHaveAttribute('aria-expanded', 'false');
		await expect(body.locator('dl')).toHaveCount(0);
		await about(body).click();
		// The delay is a line of the summary, second; the open body doesn't repeat it.
		const { involves, delay, delayRows, delayByVote } = PLAN_SUMMARY_LABELS;
		// Make Demands never reaches here: a fresh table has nothing to demand against.
		const delayText = ROWS[plan] === null ? delayByVote : `${ROWS[plan]} ${delayRows}`;
		await expect(body.locator('dt')).toHaveText([involves, delay, ...summary.outcomes.map((o) => o.label)]);
		await expect(body.locator('dd')).toHaveText([summary.involves, delayText, ...summary.outcomes.map((o) => o.text)]);
		await expect(body).not.toContainText(/\bon\s+row\s+\d/i);
	};

	// A fresh table has nothing to demand against.
	await head(alice, 'make_demands').click();
	const demands = alice.locator('#plan-row-make_demands');
	await expect(demands.locator('p')).toHaveCount(1);
	await expect(demands.locator('p')).not.toHaveText(PLAN_SUMMARIES.make_demands.fiction);
	await expect(about(demands)).toHaveCount(0);

	for (const plan of Object.keys(PLAN_SUMMARIES) as (keyof typeof PLAN_SUMMARIES)[]) {
		if (plan === 'make_demands') continue;
		await head(alice, plan).click();
		await expectSummary(alice, plan);
	}

	// A watcher's copy says the same. The focus player's open row (the last one above) is pinned
	// open in it, and its disclosure still opens; so does another row the watcher opens beside it.
	await expectSummary(bob, 'host_festivity');
	await head(bob, 'spread_rumors').click();
	await expectSummary(bob, 'spread_rumors');
	await expect(bob.locator('#plan-row-host_festivity dl')).toBeVisible();

	await aliceCtx.close();
	await bobCtx.close();
});

// The help row for the whole stage: shut above the plans while a rank update is
// ahead (rows 1 to 12), and gone from row 13 with the marks it explains. It has
// no › row of its own any more: the rankings open from the podium in the title bar.
const HELP = 'How preparing a plan works';

// Seeds a main event at row N and plays alice's scene through, so the table opens
// on the preparation step (the rows and the help row), as a player's turn does.
async function seedAtRow(row: number) {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const res = await fixture.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: row },
	});
	expect(res.ok(), 'seed').toBeTruthy();
	const { game_id: gameID } = await res.json();
	track(gameID);
	expect((await fixture.post('/api/dev/login?username=alice')).ok()).toBeTruthy();
	const scene = await fixture.post(`/api/tables/${gameID}/scenes`, {
		data: {
			situation: 'A quiet moment before the storm.',
			location_custom: 'The Orangery',
			time_elapsed: 'days',
			present_peer_ids: [],
		},
	});
	expect(scene.ok(), 'scene').toBeTruthy();
	expect(
		(await fixture.post(`/api/tables/${gameID}/end-scene`, { data: { record_line: 'The scene closes.' } })).ok(),
	).toBeTruthy();
	await fixture.dispose();
	return gameID as number;
}

test('row 3: the help row is shut above the plans, and the › row is gone', async ({ browser }) => {
	const gameID = await seedAtRow(3);
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	await ctx.request.post('/api/dev/login?username=alice');
	const page = await ctx.newPage();
	await visitTable(page, gameID);

	const help = page.getByRole('button', { name: HELP });
	await expect(help).toBeVisible();
	await expect(help).toHaveAttribute('aria-expanded', 'false');
	await expect(page.getByRole('button', { name: 'Projected rankings' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: /^Spread Rumors/ })).toBeVisible();

	await help.click();
	const body = page.locator('#prep-help-body');
	await expect(body.getByText('Prepare or refresh.')).toBeVisible();
	await expect(body.getByRole('img', { name: 'the Rankings button' })).toBeVisible();
	await expect(body.locator('.legend [data-mark]')).toHaveCount(3);
	await expect(body.locator('.legend')).toContainText("You'll gain a rank");
	await ctx.close();
});

test('a watcher can open the help row too', async ({ browser }) => {
	const gameID = await seedAtRow(3);
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	await ctx.request.post('/api/dev/login?username=bob');
	const page = await ctx.newPage();
	await visitTable(page, gameID);

	await page.getByRole('button', { name: HELP }).click();
	await expect(page.locator('#prep-help-body').getByText('Prepare or refresh.')).toBeVisible();
	await ctx.close();
});

test('row 13: no help row', async ({ browser }) => {
	const gameID = await seedAtRow(13);
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	await ctx.request.post('/api/dev/login?username=alice');
	const page = await ctx.newPage();
	await visitTable(page, gameID);

	await expect(page.getByRole('button', { name: /^Spread Rumors/ })).toBeVisible();
	await expect(page.getByRole('button', { name: HELP })).toHaveCount(0);
	await ctx.close();
});

// The twelve forms are part of the table page (plans/registry.ts), so a tapped row draws its form with its
// code held back. The tap also asks for that plan's panel, behind the form (plans/ReadPanelAhead.svelte),
// and for no other: had an earlier tap, or the page itself, fetched a plan's panel, its own row would have
// nothing left to ask for. The page is told all twelve plans may be prepared, so that a form that became a
// download of its own again fails here, whichever plan's it is.
test('a plan row draws its form with code held back, and asks for that plan’s panel', async ({ browser }) => {
	const { gameID } = await seedAtPostScene();
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	await ctx.request.post('/api/dev/login?username=alice');
	await playTurnScene(ctx.request, gameID);
	const page = await ctx.newPage();
	await page.route(/\/api\/tables\/\d+\/state$/, async (route) => {
		const response = await route.fetch();
		const body = await response.json();
		const answers = body.row_state.plan_eligibility;
		for (const { plan_type, category } of answers.ineligible) {
			answers.eligible.push({ plan_type, category, delay: 1, target_row: 2, finale_bonus: false, rank_mark: '' });
		}
		answers.ineligible = [];
		await route.fulfill({ response, json: body });
	});
	await visitTable(page, gameID);
	const rows = page.locator('.prep-rows .plan-row');
	await expect(rows).toHaveCount(12);
	await page.waitForLoadState('networkidle');

	let release!: () => void;
	const held = new Promise<void>((done) => (release = done));
	const asked: string[] = [];
	await page.route(/\/_app\/immutable\/.+\.js$/, async (route) => {
		const response = await route.fetch();
		const body = await response.text();
		asked.push(body);
		await held;
		await route.fulfill({ response, body });
	});
	// A tap's requests arrive together; wait for them all, so none is counted as the next row's.
	const settled = () => {
		let last = -1;
		const unchanged = () => last === (last = asked.length);
		return expect.poll(unchanged, { intervals: [300] }).toBe(true);
	};
	let seekRows = 0;
	for (let i = 0; i < 12; i++) {
		// The row's own head: an open row has more inside it (About this plan).
		const head = rows.nth(i).locator('.row-head').first();
		const before = asked.length;
		await head.click();
		await expect(rows.nth(i).locator('.plan-form')).toBeVisible();
		await settled();
		const fetched = asked.slice(before);
		const name = await head.innerText();
		expect(fetched.length, `${name}: its panel asked for`).toBeGreaterThan(0);
		if (/Seek Answers/i.test(name)) {
			seekRows++;
			// Words of Seek Answers' panel, to find it among chunk names that are hashes.
			expect(fetched.some((code) => code.includes('Restate your methods of research'))).toBe(true);
		}
	}
	expect(seekRows).toBe(1);
	release();
	await page.unrouteAll({ behavior: 'ignoreErrors' });
	await ctx.close();
});
