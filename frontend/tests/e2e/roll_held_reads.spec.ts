import { test, expect, type BrowserContext, type Page } from './fixtures';
import { cleanupGameAfterEach } from './helpers';
import * as sa from './helpers/seek_answers';

// Answers that reach the roller's page late, in the wrong order. The roll's pages learn things two
// ways that don't keep order with each other: the socket's events, and the answers to the page's own
// requests. Playwright's `route` holds an answer back (the server has already answered it, so it is as
// the board stood then) until the spec lets it through, after the events that came later. The
// "carol · interfere · no dice left" line of roll_footer.spec.ts is the symptom to watch: it needs
// carol's assets leveraged and her ready and side known on the roller's page.
//
// Found by roll_footer.spec.ts missing that line once on a busy machine (2026-12-15).

const track = cleanupGameAfterEach();
const opened: BrowserContext[] = [];
test.afterEach(async () => {
	for (const c of opened.splice(0)) await c.close().catch(() => {});
});

const ASSETS = /\/api\/tables\/\d+\/assets$/;
const LINE = 'carol · interfere · no dice left';
const region = (p: Page) => p.getByRole('region', { name: 'Dice roll' });
const words = (text: string) => text.replace(/\s+/g, ' ');
const flush = (p: Page) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

/** Holds the answers to requests matching `url` on `page` while `held` is true; `release()` lets them through
 *  and resolves once the page has them. */
async function holdAnswers(page: Page, url: RegExp) {
	const state = { held: false, count: 0 };
	let open!: () => void;
	const gate = new Promise<void>((r) => (open = r));
	await page.route(url, async (route) => {
		if (!state.held) return route.continue();
		const answer = await route.fetch(); // the server has answered; the page hasn't heard
		state.count++;
		await gate;
		await route.fulfill({ response: answer });
	});
	return {
		state,
		async release() {
			const landed = page.waitForResponse((r) => url.test(r.url()));
			open();
			await landed;
			await flush(page);
		},
	};
}

/** Carol interferes with everything she holds, so nothing is left to add. */
async function carolLeveragesEverything(t: sa.Table, rollID: number) {
	expect((await t.alice.ctx.request.post(`/api/rolls/${rollID}/skip-vote`)).ok()).toBeTruthy();
	const mine = (await sa.listAssets(t.carol.ctx.request, t.gameID)).filter(
		(a) => a.owner_id === t.ids.carol && !a.is_destroyed,
	);
	expect(mine.length).toBeGreaterThan(0);
	expect(
		(await t.carol.ctx.request.post(`/api/rolls/${rollID}/intent`, { data: { intent: 'interfere' } })).ok(),
	).toBeTruthy();
	for (const a of mine) {
		const res = await t.carol.ctx.request.post(`/api/rolls/${rollID}/leverage`, { data: { asset_id: a.id } });
		expect(res.ok(), await res.text()).toBeTruthy();
	}
}

test("a read of the assets that the roller's page gets after carol's leverage events does not undo them", async ({
	browser,
}) => {
	const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
	const { alice } = t;
	// Alice's cast makes her page read the assets again (refreshPlans), and carol's leverage follows at once.
	const assets = await holdAnswers(alice.page, ASSETS);
	await sa.openTables(t);
	await expect(sa.methodsField(alice.page)).toBeVisible({ timeout: 10_000 });
	assets.state.held = true;
	const roll = await sa.castFromUI(t, 'I have learned the holdfast sits on an old smugglers road.');
	assets.state.held = false;
	expect(assets.state.count, 'the cast read the assets, and that read is held').toBeGreaterThan(0);
	await carolLeveragesEverything(t, roll.id);
	await expect(region(alice.page)).toContainText(LINE); // from the events alone

	await assets.release();
	// Read once, not retried: a page that put the old list back and fixed it later would still be wrong.
	expect(words(await region(alice.page).innerText())).toContain(LINE);
});

// The page applies the assets answer in the tick it assigns it, after its other reads: the plans, the
// plan tokens, the secrets. An event that comes between the answer landing and that assignment still
// counts. Each order: the assets answer lands, carol's leverage runs, then ONE other read is let through.
for (const [name, url] of [
	['plan tokens', /\/plan-tokens$/],
	['plans', /\/api\/tables\/\d+\/plans$/],
] as const) {
	test(`refreshPlans: the assets answer lands, then carol's leverage, then the ${name} read does not undo it`, async ({
		browser,
	}) => {
		const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
		const { alice } = t;
		const other = await holdAnswers(alice.page, url);
		await sa.openTables(t);
		await expect(sa.methodsField(alice.page)).toBeVisible({ timeout: 10_000 });
		await sa.methodsField(alice.page).fill('I have been through the account books.');
		await sa.learnedField(alice.page).fill('I have learned the holdfast sits on an old smugglers road.');
		other.state.held = true;
		const assetsIn = alice.page.waitForResponse((r) => ASSETS.test(r.url()));
		await alice.page.getByRole('button', { name: 'Post & open the roll', exact: true }).click();
		await assetsIn;
		await expect(region(alice.page)).toBeVisible({ timeout: 10_000 });
		await flush(alice.page);
		const roll = await sa.activeRoll(alice.ctx.request, t.gameID);
		other.state.held = false;
		expect(other.state.count, 'refreshPlans read it, and that read is held').toBeGreaterThan(0);
		await carolLeveragesEverything(t, roll.id);
		await expect(region(alice.page)).toContainText(LINE);

		await other.release();
		expect(words(await region(alice.page).innerText())).toContain(LINE);
	});
}

for (const [name, url] of [
	['visible secrets', /\/secrets\/visible$/],
	['assets', ASSETS],
] as const) {
	test(`a resync while a phase change is heard: the ${name} read landing after carol's leverage does not undo it`, async ({
		browser,
	}) => {
		const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
		const { alice } = t;
		// A phase.changed frame fed to alice's socket makes her page run loadGameState('live') with events live.
		let push: ((message: string) => void) | null = null;
		await alice.page.routeWebSocket(/\/ws(\?.*)?$/, (ws) => {
			ws.connectToServer();
			push = (m) => ws.send(m);
		});
		const read = await holdAnswers(alice.page, url);
		await sa.openTables(t);
		const roll = await sa.castFromUI(t, 'I have learned the holdfast sits on an old smugglers road.');
		await flush(alice.page);
		read.state.held = true;
		const stateIn = alice.page.waitForResponse((r) => /\/state$/.test(r.url()));
		push!(JSON.stringify({ type: 'phase.changed', payload: { phase: 'main_event' } }));
		await stateIn;
		await expect.poll(() => read.state.count).toBeGreaterThan(0);
		read.state.held = false;
		await carolLeveragesEverything(t, roll.id);
		await expect(region(alice.page)).toContainText(LINE);

		await read.release();
		expect(words(await region(alice.page).innerText())).toContain(LINE);
	});
}

/** Holds each answer to requests matching `url` while armed, in a queue; `releaseNext` lets the oldest through and waits for the page to have it. */
async function holdQueue(page: Page, url: RegExp) {
	const waiting: (() => void)[] = [];
	let armed = false;
	await page.route(url, async (route) => {
		if (!armed) return route.continue();
		const answer = await route.fetch(); // the server has answered; the page hasn't heard
		await new Promise<void>((open) => waiting.push(open));
		await route.fulfill({ response: answer });
	});
	return {
		arm: (on: boolean) => (armed = on),
		held: () => waiting.length,
		async releaseNext(page: Page) {
			const landed = page.waitForResponse((r) => url.test(r.url()));
			waiting.shift()!();
			await landed;
			await flush(page);
		},
	};
}

// Two overlapping loads of the page, landing in order, the newer one holding a change that no event told the
// page of (the socket missed it: this is what a resync is for). The older answer's own assignment must not
// count as a change, or the newer answer keeps the older one's copies of every asset.
test("two overlapping resyncs landing in order: the newer one's change that no event sent is on screen", async ({
	browser,
}) => {
	const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
	const { alice } = t;
	let push: ((message: string) => void) | null = null;
	let hear = true;
	await alice.page.routeWebSocket(/\/ws(\?.*)?$/, (ws) => {
		const server = ws.connectToServer();
		server.onMessage((m) => {
			if (hear) ws.send(m);
		});
		push = (m) => ws.send(m);
	});
	const assets = await holdQueue(alice.page, ASSETS);
	await sa.openTables(t);
	const roll = await sa.castFromUI(t, 'I have learned the holdfast sits on an old smugglers road.');
	await flush(alice.page);
	const phase = JSON.stringify({ type: 'phase.changed', payload: { phase: 'main_event' } });

	assets.arm(true);
	push!(phase); // load A: its assets are answered as they stand now, and held
	await expect.poll(() => assets.held()).toBe(1);
	hear = false; // from here the page hears no event
	await carolLeveragesEverything(t, roll.id);
	push!(phase); // load B: its assets are answered after carol's leverage, and held
	await expect.poll(() => assets.held()).toBe(2);
	assets.arm(false);

	await assets.releaseNext(alice.page); // A lands
	await assets.releaseNext(alice.page); // B lands
	await expect(region(alice.page)).toContainText(LINE);
});

test("the answer to alice's cast, reaching her page after the roll's events, does not put the roll back as it was cast", async ({
	browser,
}) => {
	const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
	const { alice } = t;
	// The socket announces the roll and her page fetches it; carol's moves follow; only then does the cast's own answer arrive.
	const cast = await holdAnswers(alice.page, /\/api\/plans\/\d+\/seek-cast-roll$/);
	await sa.openTables(t);
	await expect(sa.methodsField(alice.page)).toBeVisible({ timeout: 10_000 });
	cast.state.held = true;
	await sa.methodsField(alice.page).fill('I have been through the account books.');
	await sa.learnedField(alice.page).fill('I have learned the holdfast sits on an old smugglers road.');
	await alice.page.getByRole('button', { name: 'Post & open the roll', exact: true }).click();
	await expect(region(alice.page)).toBeVisible({ timeout: 10_000 }); // from the socket and its fetch
	const roll = await sa.activeRoll(alice.ctx.request, t.gameID);
	await carolLeveragesEverything(t, roll.id);
	await expect(region(alice.page)).toContainText(LINE);

	await cast.release();
	expect(words(await region(alice.page).innerText())).toContain(LINE);
});

test('a cast whose roll fetch is slow still shows the caster their roll at once, from the answer', async ({
	browser,
}) => {
	const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
	const { alice } = t;
	// roll.created reaches her page first and starts the fetch; the fetch is held, and the cast's own answer comes through.
	const fetchRoll = await holdAnswers(alice.page, /\/api\/rolls\/\d+$/);
	await sa.openTables(t);
	await expect(sa.methodsField(alice.page)).toBeVisible({ timeout: 10_000 });
	fetchRoll.state.held = true;
	await sa.methodsField(alice.page).fill('I have been through the account books.');
	await sa.learnedField(alice.page).fill('I have learned the holdfast sits on an old smugglers road.');
	await alice.page.getByRole('button', { name: 'Post & open the roll', exact: true }).click();
	await expect.poll(() => fetchRoll.state.count).toBeGreaterThan(0);
	// Not on the fetch, which is still held: the answer to her own cast puts the roll up.
	await expect(region(alice.page)).toBeVisible({ timeout: 5_000 });

	await fetchRoll.release();
	await expect(region(alice.page)).toContainText('alice');
});
