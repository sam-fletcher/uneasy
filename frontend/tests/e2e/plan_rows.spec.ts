import { test, expect, request as pwRequest } from './fixtures';
import { cleanupGameAfterEach } from './helpers';
import { E2E } from './baseUrl';

// The preparation step is twelve disclosure rows plus a Refresh row. Refresh is the
// only way to end a turn without preparing, so it is driven here through the UI:
// pick a leveraged asset, press the main button, and the asset is ready again and
// focus has moved on. A watcher sees the same rows; a failed eligibility load
// leaves Refresh alone and offers Try again.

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
	await alice.goto(`/table/${gameID}`);
	await bob.goto(`/table/${gameID}`);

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
	let fail = true;
	await page.route('**/plan-eligibility', (route) =>
		fail ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' }) : route.continue(),
	);
	await page.goto(`/table/${gameID}`);

	await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
	await expect(page.getByRole('button', { name: /^Refresh \d asset/ })).toBeVisible();
	await expect(page.getByRole('button', { name: /^Spread Rumors/ })).toHaveCount(0);

	fail = false;
	await page.getByRole('button', { name: 'Try again' }).click();
	await expect(page.getByRole('button', { name: /^Spread Rumors/ })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
	await ctx.close();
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
	await page.goto(`/table/${gameID}`);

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
	await page.goto(`/table/${gameID}`);

	await page.getByRole('button', { name: HELP }).click();
	await expect(page.locator('#prep-help-body').getByText('Prepare or refresh.')).toBeVisible();
	await ctx.close();
});

test('row 13: no help row', async ({ browser }) => {
	const gameID = await seedAtRow(13);
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	await ctx.request.post('/api/dev/login?username=alice');
	const page = await ctx.newPage();
	await page.goto(`/table/${gameID}`);

	await expect(page.getByRole('button', { name: /^Spread Rumors/ })).toBeVisible();
	await expect(page.getByRole('button', { name: HELP })).toHaveCount(0);
	await ctx.close();
});
