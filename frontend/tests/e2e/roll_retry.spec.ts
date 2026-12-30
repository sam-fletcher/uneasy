import { test, expect, type BrowserContext, type Page } from './fixtures';
import { cleanupGameAfterEach } from './helpers';
import * as sa from './helpers/seek_answers';

// The button is drawn by DiceRollPanel.svelte and decided by lib/roll/rollRetry.ts; the player with no dice left
// keeps their own screen because lib/roll/rollFooter.ts's rollCopyOf gives no copy once everyone is ready.
//
// A roll whose last "ready" saved and whose settling then failed is left open with everyone ready:
// nobody is waited on, so it would sit there. Each participant's screen then offers "Try the roll
// again", which sends the ready again; the server settles the roll on it. The stuck state is staged
// with POST /api/dev/stick-roll (a spec can't make a real server fail mid-settle). Seek Answers is only
// the vehicle: its roll has everyone in it.
//
// Set SHOT_DIR to also write 375px screenshots of the stuck screen (the PR's evidence).

const track = cleanupGameAfterEach();
const opened: BrowserContext[] = [];
test.afterEach(async () => {
	for (const c of opened.splice(0)) await c.close().catch(() => {});
});

const RETRY = 'Try the roll again';
const region = (p: Page) => p.getByRole('region', { name: 'Dice roll' });
const retry = (p: Page) => region(p).getByRole('button', { name: RETRY });

async function shot(page: Page, name: string) {
	const dir = process.env.SHOT_DIR;
	if (dir)
		await region(page)
			.scrollIntoViewIfNeeded()
			.then(() => page.screenshot({ path: `${dir}/${name}.png` }));
}

/** The roll has an outcome. (The button's own label turns to "…" while its tap is in flight, so a
 *  count of zero right after the click proves nothing: ask the server.) */
async function expectSettled(t: sa.Table, rollID: number) {
	await expect
		.poll(
			async () => {
				const res = await t.alice.ctx.request.get(`/api/rolls/${rollID}`);
				return res.ok() ? ((await res.json()).roll?.outcome ?? null) : null;
			},
			{ timeout: 10_000 },
		)
		.not.toBeNull();
}

/** Record whether the button is ever in the page, on every screen, from now on. */
async function watchForRetry(pages: Page[]) {
	for (const page of pages) {
		await page.evaluate((label) => {
			const w = window as unknown as { __retrySeen: boolean };
			w.__retrySeen = false;
			new MutationObserver(() => {
				if (document.body.innerText.includes(label)) w.__retrySeen = true;
			}).observe(document.body, { subtree: true, childList: true, characterData: true });
		}, RETRY);
	}
}
const retrySeen = (page: Page) => page.evaluate(() => (window as unknown as { __retrySeen: boolean }).__retrySeen);

/** carol interferes with every asset she holds, so she has no dice left (and is readied for it). */
async function carolSpendsEverything(t: sa.Table, rollID: number) {
	const mine = (await sa.listAssets(t.carol.ctx.request, t.gameID)).filter(
		(a) => a.owner_id === t.ids.carol && !a.is_destroyed,
	);
	expect(mine.length).toBeGreaterThan(0);
	await t.carol.ctx.request.post(`/api/rolls/${rollID}/intent`, { data: { intent: 'interfere' } });
	for (const a of mine) {
		const res = await t.carol.ctx.request.post(`/api/rolls/${rollID}/leverage`, { data: { asset_id: a.id } });
		expect(res.ok(), await res.text()).toBeTruthy();
	}
}

test('a roll left open with everyone ready offers each participant "Try the roll again", and a tap settles it', async ({
	browser,
}) => {
	const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
	await sa.openTables(t);
	const { alice, bob, carol } = t;
	const roll = await sa.castFromUI(t, 'I have learned the holdfast sits on an old smugglers road.');
	expect((await alice.ctx.request.post(`/api/rolls/${roll.id}/skip-vote`)).ok()).toBeTruthy();
	await carolSpendsEverything(t, roll.id);
	// carol has no dice left: she watches a grey copy of the first waitee, not a screen of her own.
	await expect(region(carol.page).locator('xpath=..')).toHaveAttribute('data-watching', 'true', { timeout: 10_000 });
	await expect(retry(carol.page)).toHaveCount(0);

	// ── the server stops mid-settle: everyone ready, the roll open ─────────────────────────────────
	const stuck = await alice.ctx.request.post('/api/dev/stick-roll', { data: { roll_id: roll.id } });
	expect(stuck.ok(), await stuck.text()).toBeTruthy();

	// Every participant is offered it (after the wait), the player
	// with no dice left included: she keeps her own screen now, no copy of anyone.
	for (const p of [alice, bob, carol]) await expect(retry(p.page)).toBeVisible({ timeout: 10_000 });
	await expect(region(carol.page).locator('xpath=..')).toHaveAttribute('data-watching', 'false');
	await expect(retry(carol.page)).toBeEnabled();
	await shot(carol.page, 'stuck-no-dice-left');
	await shot(bob.page, 'stuck-with-dice-left');

	// ── one tap settles it for everyone; the button goes ──────────────────────────────────────────
	await retry(bob.page).click();
	await expectSettled(t, roll.id);
	// Each page has the settled roll before its button is judged: bob's reads "…" from the tap.
	for (const p of [alice, bob, carol]) await expect(region(p.page)).toHaveCount(0, { timeout: 10_000 });
	for (const p of [alice, bob, carol]) await expect(retry(p.page)).toHaveCount(0);
});

test('an ordinary roll never shows it, even while it waits longer than the delay for the last ready', async ({
	browser,
}) => {
	const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
	await sa.openTables(t);
	const { alice, bob, carol } = t;
	const roll = await sa.castFromUI(t, 'I have learned the holdfast sits on an old smugglers road.');
	expect((await alice.ctx.request.post(`/api/rolls/${roll.id}/skip-vote`)).ok()).toBeTruthy();
	await watchForRetry([alice.page, bob.page, carol.page]);
	await alice.page.clock.install(); // the button's delay is a timer
	await bob.page.getByRole('button', { name: 'Pass', exact: true }).click();
	await carol.page.getByRole('button', { name: 'Pass', exact: true }).click();
	// everyone but the roller is ready, for longer than the wait
	await expect(alice.page.getByRole('button', { name: 'Roll', exact: true })).toBeEnabled();
	await alice.page.clock.runFor(3_500);
	await alice.page.getByRole('button', { name: 'Roll', exact: true }).click();
	for (const p of [alice, bob, carol]) await expect(region(p.page)).toHaveCount(0, { timeout: 10_000 });
	for (const p of [alice, bob, carol]) expect(await retrySeen(p.page)).toBe(false);
});

// A tap that reached the server whose answer never came back (a phone in a tunnel) is a failed tap on
// the page. The roll then settles at once, as everyone else readies; the page must not take the failed
// tap for a stuck roll. (The button once showed for the length of the settling, found at #525's review.)
test('a ready whose answer was lost does not flash the button when the roll settles as usual', async ({ browser }) => {
	const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
	await sa.openTables(t);
	const { alice, bob, carol } = t;
	const roll = await sa.castFromUI(t, 'I have learned the holdfast sits on an old smugglers road.');
	expect((await alice.ctx.request.post(`/api/rolls/${roll.id}/skip-vote`)).ok()).toBeTruthy();
	await watchForRetry([alice.page, bob.page, carol.page]);

	// bob's Pass lands on the server; the answer is lost on its way back. It is lost inside the page (the
	// request really runs, then fetch throws, as repeat_tap.spec.ts does), so the browser logs no network
	// error and nothing needs allowing.
	await bob.page.evaluate(() => {
		const w = window as unknown as { __answerLost: boolean };
		w.__answerLost = false;
		const real = window.fetch.bind(window);
		window.fetch = async (input, init) => {
			const res = await real(input, init);
			if (
				init?.method === 'POST' &&
				/\/api\/rolls\/\d+\/ready$/.test(input instanceof Request ? input.url : String(input))
			) {
				await res.text();
				w.__answerLost = true;
				throw new TypeError('Failed to fetch');
			}
			return res;
		};
	});
	await bob.page.getByRole('button', { name: 'Pass', exact: true }).click();
	await expect
		.poll(() => bob.page.evaluate(() => (window as unknown as { __answerLost: boolean }).__answerLost))
		.toBe(true);
	// the others ready as usual: the roll settles
	await carol.page.getByRole('button', { name: 'Pass', exact: true }).click();
	await alice.page.getByRole('button', { name: 'Roll', exact: true }).click();
	for (const p of [alice, bob, carol]) await expect(region(p.page)).toHaveCount(0, { timeout: 10_000 });
	for (const p of [alice, bob, carol]) expect(await retrySeen(p.page)).toBe(false);
});
