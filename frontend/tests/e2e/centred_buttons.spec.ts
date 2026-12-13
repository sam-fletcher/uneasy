import { test, expect, request as pwRequest, type BrowserContext, type Locator } from './fixtures';
import { cleanupGameAfterEach } from './helpers';
import { playerContext } from './helpers/endgame';
import { closeContextsAfterEach, openAll, seedWarGame, warAtCostRow } from './helpers/make_war';
import * as sa from './helpers/seek_answers';
import { E2E } from './baseUrl';

// A Play step's final main button is centred (owner, 2026-12-12). One rule on
// the Play pane's container does it (shared/actionButton.css), so what is pinned
// here is where buttons end up on screen, at a phone's width: a lone one in the
// middle; a row (a main button and its way out) where it was; and, when parts of
// one step stack, only the last in the middle.

const track = cleanupGameAfterEach();
closeContextsAfterEach();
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

async function expectCentred(button: Locator) {
	await expect(button).toBeVisible();
	await expect
		.poll(async () => {
			const g = await gaps(button);
			return Math.abs(g.left - g.right);
		})
		.toBeLessThanOrEqual(1);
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
	await page.goto(`/table/${gameID}`);

	await expectCentred(page.getByRole('button', { name: 'Begin Scene' }));

	const started = await ctx.request.post(`/api/tables/${gameID}/scenes`, {
		data: { location_custom: 'The Orangery', time_elapsed: 'days', situation: 'The court waits.', peer_ids: [] },
	});
	expect(started.ok(), `start scene: ${await started.text()}`).toBeTruthy();
	await expectCentred(page.getByRole('button', { name: 'End Scene' }));
});

test('a lone step button is centred, a row stays, and of two stacked picks only the last moves', async ({
	browser,
}) => {
	// Alice ranked first on knowledge keeps the difficulty low enough for a make.
	const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
	await sa.openTables(t);
	const { page } = t.alice;
	const button = (name: string) => page.getByRole('button', { name, exact: true });

	await expectCentred(button('Post & open the roll'));
	const roll = await sa.castFromUI(t, 'The holdfast sits on an old smugglers road.');
	// The main button with its way out beside it: a row, left as it was.
	await expectAtTheLeft(button('Call difficulty vote'));

	await sa.forceRoll(t.alice.ctx.request, roll.id, { outcome: 'make', result: 2 });
	await expectCentred(button('Apply choices'));
	await sa.more(page, sa.OPT.breakResource).click();
	await sa.more(page, sa.OPT.declareTruth).click();
	await button('Apply choices').click();

	// Two parts of one step, one above the other.
	await expectAtTheLeft(button('Break resource'));
	await expectCentred(button('Declare truth'));
});

test('the lobby: Start stays beside Invite, and is centred once the table is full', async ({ browser }) => {
	const aliceCtx = await playerContext(browser, 'alice');
	opened.push(aliceCtx);
	const { game } = await (await aliceCtx.request.post('/api/tables')).json();
	track(game.id);
	const join = async (name: string) => {
		const ctx = await playerContext(browser, name);
		expect((await ctx.request.post('/api/tables/join', { data: { join_code: game.join_code } })).ok()).toBeTruthy();
		await ctx.close();
	};
	await join('bob');
	const page = await aliceCtx.newPage();
	await page.goto(`/table/${game.id}`);
	const start = page.getByRole('button', { name: 'Start Prologue' });

	// A hand-made row: the main button with a second one beside it.
	await expectAtTheLeft(start);
	for (const name of ['carol', 'dave', 'erin']) await join(name);
	await expectCentred(start);
});

// A watcher's own move sits under their copy of the waiting player's screen. It
// is not a further part of the copied step, so the copy's button stays where its
// actor sees it.
test('a copied button stays centred with the watcher’s own move below it', async ({ browser }) => {
	const g = await seedWarGame(browser, { width: 375, height: 812 });
	track(g.gameID);
	await warAtCostRow(g); // alice v bob; carol is outside and may still join
	const { carol } = await openAll(g);

	await expect(carol.getByRole('button', { name: 'Choose an option' })).toBeVisible();
	const copy = carol.getByRole('group', { name: 'Your cost of battle' });
	await expectCentred(copy.getByRole('button', { name: 'Pay cost', exact: true }));
});

// The claim sheet is drawn inside the Play pane, not on <body>, so the rule
// leaves it out by name. Its "Claim" shares a row with "Close", which holds it
// anyway; a lone main button would not be held, so the test puts one there.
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
	await page.goto(`/table/${game.id}`);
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
