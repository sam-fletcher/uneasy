import { test, expect, type BrowserContext, type Page } from './fixtures';
import { cleanupGameAfterEach, visitTable } from './helpers';
import { E2E } from './baseUrl';
import { answerNext } from './helpers/lost_answer';
import * as sa from './helpers/seek_answers';
import { failableReads, failNext } from './helpers/sockets';

// A page load that fails is asked again, whoever started it. Seek Answers is only the vehicle: alice's cast
// is the change a failed load must still bring to bob's page.

const track = cleanupGameAfterEach();
const opened: BrowserContext[] = [];
test.afterEach(async () => {
	for (const c of opened.splice(0)) await c.close().catch(() => {});
});

const STATE = /\/api\/tables\/\d+\/state$/;
const ROLL = /\/api\/tables\/\d+\/rolls\/active$/;

const rollStep = (p: Page) => p.getByRole('region', { name: 'Dice roll' });

async function cast(t: sa.Table) {
	const res = await t.alice.ctx.request.post(`/api/plans/${t.planID}/seek-cast-roll`, {
		data: { research: 'Account books.', learned: 'A thing.' },
	});
	expect(res.ok(), await res.text()).toBeTruthy();
}

/** The page's socket, which the test drops, refuses, deafens and speaks through. */
async function socketRig(page: Page) {
	let live: { close: () => Promise<void>; send: (m: string) => void } | null = null;
	const rig = {
		down: false,
		deaf: false,
		drop: () => live!.close(),
		say: (type: string, payload: Record<string, unknown>) => live!.send(JSON.stringify({ type, payload })),
	};
	await page.routeWebSocket(/\/ws(\?.*)?$/, (socket) => {
		if (rig.down) return void socket.close();
		const server = socket.connectToServer();
		socket.onMessage((m) => server.send(m));
		server.onMessage((m) => {
			if (!rig.deaf) socket.send(m);
		});
		live = socket;
	});
	return rig;
}

/** Holds back the answer to the first request of `url` made while armed, until released. */
async function holdFirst(page: Page, url: RegExp) {
	let release = () => {};
	const released = new Promise<void>((resolve) => (release = resolve));
	const held = { armed: false, count: 0, release };
	await page.route(url, async (route) => {
		if (!held.armed || held.count > 0) return route.fallback();
		held.count++;
		const response = await route.fetch();
		await released;
		await route.fulfill({ response }).catch(() => {});
	});
	return held;
}

/** bob's page at alice's pre-roll: a copy that draws her form, which the load after her cast replaces. */
async function openAtTheForm(page: Page, gameID: number) {
	await visitTable(page, gameID);
	await expect(sa.methodsField(page)).toBeVisible();
}

async function expectTheRoll(t: sa.Table) {
	await expect(rollStep(t.bob.page), 'bob has the roll alice cast').toBeVisible({ timeout: 15_000 });
	await expect(sa.methodsField(t.bob.page), 'and not the form it replaced').toHaveCount(0);
}

test('an older resync that took over and then fails does not leave the newer one dropped', async ({ browser }) => {
	const t = await sa.setUp(browser, track, opened);
	const page = t.bob.page;
	await failableReads(page, ROLL);
	const socket = await socketRig(page);
	const state = await holdFirst(page, STATE);
	const roll = await holdFirst(page, ROLL);
	await openAtTheForm(page, t.gameID);

	socket.down = true;
	await socket.drop();
	await cast(t); // while bob is away

	state.armed = true;
	socket.down = false; // the older resync: its first answer is held
	await expect.poll(() => state.count, { timeout: 20_000 }).toBe(1);
	roll.armed = true;
	await socket.drop(); // the newer one: its first answer lands, its roll read is held
	await expect.poll(() => roll.count, { timeout: 20_000 }).toBe(1);

	await failNext(page, 1); // the older one's roll read fails
	state.release();
	await page.waitForTimeout(500);
	roll.release();

	await expectTheRoll(t);
});

// A load whose first answer comes after a newer one's has landed goes no further: its second round would
// take the newer one's plans and roll, and here its own roll read would then fail.
test('a load that hung, then answers after a newer one, takes nothing from it', async ({ browser }) => {
	const t = await sa.setUp(browser, track, opened);
	const page = t.bob.page;
	await failableReads(page, /\/api\/tables\/\d+\/(state|rolls\/active)$/);
	const socket = await socketRig(page);
	const state = await holdFirst(page, STATE);
	const roll = await holdFirst(page, ROLL);
	await openAtTheForm(page, t.gameID);

	socket.down = true;
	await socket.drop();
	await cast(t); // while bob is away

	state.armed = true;
	socket.down = false; // the first load: it hangs
	await expect.poll(() => state.count, { timeout: 20_000 }).toBe(1);
	await failNext(page, 1); // the second: it fails, and closes its socket
	roll.armed = true;
	await socket.drop();
	await expect.poll(() => roll.count, { timeout: 30_000 }).toBe(1); // the third: its roll read is held

	await failNext(page, 1); // for the first one's roll read, if it asks for one
	state.release();
	await page.waitForTimeout(500);
	roll.release();

	await expectTheRoll(t);
});

// The socket holds events back while its own resync is out, so a phase change's load is only ever the older
// of the two: it starts first, and its first answer is what comes late.
test("an older phase change's load that took over and then fails does not leave the resync dropped", async ({
	browser,
}) => {
	const t = await sa.setUp(browser, track, opened);
	const page = t.bob.page;
	await failableReads(page, ROLL);
	const socket = await socketRig(page);
	const state = await holdFirst(page, STATE);
	const roll = await holdFirst(page, ROLL);
	await openAtTheForm(page, t.gameID);

	state.armed = true;
	socket.say('phase.changed', { phase: 'main_event' }); // the load: its first answer is held
	await expect.poll(() => state.count, { timeout: 20_000 }).toBe(1);

	socket.down = true;
	await socket.drop();
	await cast(t); // while bob is away
	roll.armed = true;
	socket.down = false; // the newer resync: its first answer lands, its roll read is held
	await expect.poll(() => roll.count, { timeout: 20_000 }).toBe(1);

	await failNext(page, 1); // the older load's roll read fails
	state.release();
	await page.waitForTimeout(500);
	roll.release();

	await expectTheRoll(t);
});

test("a phase change's load that fails is asked again", async ({ browser }) => {
	const t = await sa.setUp(browser, track, opened);
	const page = t.bob.page;
	await failableReads(page, STATE);
	const socket = await socketRig(page);
	await openAtTheForm(page, t.gameID);

	socket.deaf = true; // the cast reaches bob only through the load below
	await cast(t);
	await failNext(page, 1);
	socket.say('phase.changed', { phase: 'main_event' });

	await expectTheRoll(t);
});

// Presence comes only when someone joins or leaves, so a load on a socket that stays open must keep it.
test('a load on an open socket keeps who is here, and a reconnect still hears who left', async ({ browser }) => {
	const t = await sa.setUp(browser, track, opened);
	const page = t.bob.page;
	const socket = await socketRig(page);
	await openAtTheForm(page, t.gameID);
	await visitTable(t.alice.page, t.gameID);
	const alices = page.getByRole('button', { name: "View alice's retinue" });
	const here = page.getByText('here now');
	await alices.click();
	await expect(here).toBeVisible();
	await page.keyboard.press('Escape');

	socket.deaf = true; // the cast reaches bob only through the load below
	await cast(t);
	socket.say('phase.changed', { phase: 'main_event' });
	await expectTheRoll(t);
	await alices.click();
	await expect(here).toBeVisible();
	await page.keyboard.press('Escape');

	socket.down = true;
	await socket.drop();
	await t.alice.page.close();
	socket.deaf = false;
	socket.down = false;
	await alices.click();
	await expect(page.getByText(/^last\s+here\s+/)).toBeVisible({ timeout: 20_000 });
});

// A read or a move of the page's own that fails, with nothing else coming to say what is true.
for (const [what, url] of [
	['assets', /\/assets$/],
	['plans', /\/plans$/],
] as const) {
	test(`a failed read of the ${what} after your own move loads the table`, async ({ browser }) => {
		const t = await sa.setUp(browser, track, opened);
		const page = t.alice.page;
		await failableReads(page, url);
		const socket = await socketRig(page);
		await visitTable(page, t.gameID);
		await sa.methodsField(page).fill('Account books.');
		await sa.learnedField(page).fill('A thing.');

		socket.deaf = true;
		await failNext(page, 1);
		const reread = page.waitForResponse(STATE);
		await page.getByRole('button', { name: 'Post & open the roll', exact: true }).click();
		await reread;
	});
}

test('a move the closing has refused loads the table', async ({ browser }) => {
	const ctx = await browser.newContext({ baseURL: E2E, viewport: { width: 375, height: 812 } });
	opened.push(ctx);
	expect((await ctx.request.post('/api/dev/login?username=alice')).ok()).toBeTruthy();
	const players = ['alice', 'bob', 'carol', 'dave'];
	const res = await ctx.request.post('/api/dev/seed', { data: { phase: 'prologue_closing', players } });
	expect(res.ok(), await res.text()).toBeTruthy();
	const { game_id: gameID } = await res.json();
	track(gameID);
	const page = await ctx.newPage();
	await visitTable(page, gameID);

	await answerNext(page, /closing-ready/, 409, 'Not yet.');
	const reread = page.waitForResponse(STATE);
	await page.getByRole('button', { name: "I'm ready" }).click();
	await reread;
});
