import { test, expect, request as pwRequest, type APIRequestContext, type Locator, type Page } from './fixtures';
import {
	cleanupGameAfterEach,
	expectHeading,
	expectWaitingOn,
	openPane,
	reloadTable,
	stepHeading,
	visitTable,
	tableTitle,
} from './helpers';
import { expectRollOpen } from './helpers/roll_open';
import { E2E } from './baseUrl';
import { playTurnScene } from './helpers/turn_scene';
import { flakyAnswers, goDeaf, relayNext } from './helpers/lost_answer';

// What this spec is about comes after a roll, so the roll's sheet is closed as it gets in the way.
test.use({ passRollSheets: true });

// Regression specs for what the 12-plan UX audit fixed in Make Introductions:
//
//  - before the dice, every player sees the difficulty meter (2 + peers) and the
//    "What can happen" buffet;
//  - the preparer — and only the preparer — names the peers before the roll,
//    even when a Make Demands perform_steps winner exists (the win is post-roll);
//  - the make's arrival form: name pre-filled, a marginalia required, the last
//    arrival ends the plan;
//  - the mar fates: each peer gets a *different* outcome, used chips are
//    greyed with a reason, and the people who owe marginalia are asked for it;
//  - a perform_steps winner drives the post-roll steps while the preparer sees
//    a wait line.
//
// Setup (seeding, preparing, reaching the row, forcing dice) goes over the
// API; every assertion about what a player sees is made in a real page.

const PLAYERS = ['alice', 'bob', 'carol'] as const;
type Name = (typeof PLAYERS)[number];

interface Fixture {
	gameID: number;
	ctx: Record<Name, APIRequestContext>;
	ids: Record<Name, number>;
	planID: number;
}

const track = cleanupGameAfterEach();

// Everything a test opens is closed afterwards, pass or fail.
const opened: { dispose(): Promise<void> }[] = [];
test.afterEach(async () => {
	for (const o of opened.splice(0)) await o.dispose().catch(() => {});
});
const closer = (c: { close(): Promise<void> }) => ({ dispose: () => c.close() });

async function ok(res: { ok(): boolean; text(): Promise<string>; status(): number }, what: string) {
	expect(res.ok(), `${what} failed (${res.status()}): ${await res.text()}`).toBeTruthy();
}

async function api(ctx: APIRequestContext, method: 'get' | 'post', path: string, data?: object) {
	const res = await ctx[method](path, data ? { data } : undefined);
	await ok(res, `${method.toUpperCase()} ${path}`);
	return res.json();
}

/**
 * Seeds a main-event game and has alice prepare Make Introductions. With
 * `performSteps`, bob also prepares a Make Demands against it and wins the
 * perform_steps option; either way the record is advanced to the plan's row so
 * the plan is resolving and alice is at the pre-roll naming step.
 */
async function setup(peerCount: number, performSteps = false): Promise<Fixture> {
	const seeder = await pwRequest.newContext({ baseURL: E2E });
	opened.push(seeder);
	const seed = await api(seeder, 'post', '/api/dev/seed', { phase: 'main_event', players: [...PLAYERS] });
	const gameID: number = seed.game_id;
	track(gameID);

	const ctx = {} as Record<Name, APIRequestContext>;
	const ids = {} as Record<Name, number>;
	for (const [i, n] of PLAYERS.entries()) {
		ctx[n] = await pwRequest.newContext({ baseURL: E2E });
		opened.push(ctx[n]);
		await ctx[n].post(`/api/dev/login?username=${n}`);
		ids[n] = seed.players[i].id;
	}

	await playTurnScene(ctx.alice, gameID);
	const mi = await api(ctx.alice, 'post', `/api/tables/${gameID}/prepare-plan`, {
		plan_type: 'make_introductions',
		peer_count: peerCount,
		preparation_notes: 'Two useful people.',
	});
	const planID: number = mi.plan.id;
	const row: number = mi.plan.row_number;

	let demandID = 0;
	if (performSteps) {
		await playTurnScene(ctx.bob, gameID);
		const md = await api(ctx.bob, 'post', `/api/tables/${gameID}/prepare-plan`, {
			plan_type: 'make_demands',
			target_plan_id: planID,
			preparation_notes: 'A demand.',
		});
		demandID = md.plan.id;
	}

	await api(ctx.alice, 'post', '/api/dev/advance-row', { game_id: gameID, advance_to: row });
	if (performSteps) {
		await winPerformSteps(ctx, gameID, demandID);
		// A turn sits between two plans on a row: the focus player (carol, after the
		// two prepares) sets a scene and passes, refreshing nothing, and only then does
		// the table start the next plan.
		await api(ctx.carol, 'post', `/api/tables/${gameID}/scenes`, {
			situation: 'A quiet moment before the storm.',
			location_custom: 'The Orangery',
			time_elapsed: 'days',
			present_peer_ids: [],
		});
		await api(ctx.carol, 'post', `/api/tables/${gameID}/end-scene`, { record_line: 'The scene closes.' });
		await api(ctx.carol, 'post', `/api/tables/${gameID}/refresh-assets`, { asset_ids: [] });
	}

	// Advancing onto the row kicks the plan off itself; the explicit resolve is only
	// the retry route, which the server accepts for no plan but the one next to start.
	// Tolerate it having nothing left to do.
	const res = await ctx.alice.post(`/api/plans/${planID}/resolve`);
	if (!res.ok()) expect(await res.text()).toContain('not in pending status');
	return { gameID, ctx, ids, planID };
}

/** Resolve bob's demand as a make and draft so bob holds perform_steps. */
async function winPerformSteps(ctx: Record<Name, APIRequestContext>, gameID: number, demandID: number) {
	// The demand's own narration comes before its roll.
	await api(ctx.bob, 'post', `/api/plans/${demandID}/demand-narrate`, { narration: 'Hand it over.' });
	const { roll } = await api(ctx.alice, 'get', `/api/tables/${gameID}/rolls/active`);
	await api(ctx.bob, 'post', `/api/rolls/${roll.id}/skip-vote`);
	// The demand's difficulty outruns the two base dice; leverage enough assets.
	const assets = await api(ctx.bob, 'get', `/api/tables/${gameID}/assets`);
	const mine = (assets.assets as { id: number; owner_id: number }[]).filter((a) => a.owner_id === roll.actor_id);
	for (const a of mine.slice(0, 3)) {
		await api(ctx.bob, 'post', `/api/rolls/${roll.id}/leverage`, { asset_id: a.id });
	}
	await api(ctx.alice, 'post', '/api/dev/force-roll', { roll_id: roll.id, outcome: 'make' });

	// The draft alternates by power rank; whoever's turn it is picks. Bob wants
	// perform_steps (and keep_assets); alice takes whatever is left.
	const bobWants = ['perform_steps', 'keep_assets'];
	const aliceWants = ['control_leverage', 'keep_or_change_target'];
	for (let picks = 0; picks < 4; picks++) {
		let done = false;
		for (const [who, wants] of [
			['bob', bobWants],
			['alice', aliceWants],
		] as const) {
			const opt = wants[0];
			if (!opt) continue;
			const res = await ctx[who].post(`/api/plans/${demandID}/draft-choice`, { data: { option: opt } });
			if (res.ok()) {
				wants.shift();
				done = true;
				break;
			}
		}
		expect(done, 'no player could take the next draft pick').toBeTruthy();
	}
	// The last pick may complete the demand itself.
	const done = await ctx.bob.post(`/api/plans/${demandID}/complete`);
	if (!done.ok()) expect(await done.text()).toContain('not in resolving status');
}

async function openPages(browser: import('@playwright/test').Browser, f: Fixture, height = 812) {
	const pages = {} as Record<Name, Page>;
	for (const n of PLAYERS) {
		const c = await browser.newContext({ baseURL: E2E, viewport: { width: 375, height } });
		opened.push(closer(c));
		await c.request.post(`/api/dev/login?username=${n}`);
		pages[n] = await c.newPage();
		await visitTable(pages[n], f.gameID);
	}
	return pages;
}

/** The preparer names the peers through the UI; returns after the roll opens. */
async function nameAndRoll(alice: Page, names: string[]) {
	const inputs = alice.getByPlaceholder('Name, title, role…');
	await expect(inputs).toHaveCount(names.length, { timeout: 10_000 });
	for (const [i, n] of names.entries()) await inputs.nth(i).fill(n);
	await alice.getByRole('button', { name: 'Name peers & roll' }).click();
	await expectRollOpen(alice);
}

async function forceRoll(f: Fixture, outcome: 'make' | 'mar') {
	const { roll } = await api(f.ctx.alice, 'get', `/api/tables/${f.gameID}/rolls/active`);
	// A one-die-per-peer difficulty still needs dice: skip the vote and leverage
	// nothing; force-roll writes every die's face itself.
	await f.ctx.alice.post(`/api/rolls/${roll.id}/skip-vote`);
	const assets = await api(f.ctx.alice, 'get', `/api/tables/${f.gameID}/assets`);
	const mine = (assets.assets as { id: number; owner_id: number }[]).filter((a) => a.owner_id === f.ids.alice);
	const need = Math.max(0, roll.difficulty - 2);
	for (const a of mine.slice(0, need)) {
		await api(f.ctx.alice, 'post', `/api/rolls/${roll.id}/leverage`, { asset_id: a.id });
	}
	await api(f.ctx.alice, 'post', '/api/dev/force-roll', { roll_id: roll.id, outcome });
}

/** The page's next POST to a URL ending `path` is answered `status` without reaching the server. Faked
 *  inside the page, so Chrome logs no console.error for it. */
async function answerNextPost(page: Page, path: string, status: number, error: string) {
	await page.evaluate(
		({ path, status, error }) => {
			const real = window.fetch.bind(window);
			window.fetch = (input, init) => {
				const url = input instanceof Request ? input.url : String(input);
				if (init?.method !== 'POST' || !url.endsWith(path)) return real(input, init);
				window.fetch = real;
				return Promise.resolve(Response.json({ error }, { status }));
			};
		},
		{ path, status, error },
	);
}

/** `name`'s page, and a switch from which on it misses what the server sends, as one behind a stalled
 *  socket does. */
async function openDeafable(browser: import('@playwright/test').Browser, f: Fixture, name: Name) {
	const c = await browser.newContext({ baseURL: E2E, viewport: { width: 375, height: 812 } });
	opened.push(closer(c));
	await c.request.post(`/api/dev/login?username=${name}`);
	const page = await c.newPage();
	let deaf = false;
	await page.routeWebSocket(/\/ws\b/, (ws) => {
		const server = ws.connectToServer();
		server.onMessage((m) => {
			if (!deaf) ws.send(m);
		});
	});
	await visitTable(page, f.gameID);
	return { page, deafen: () => (deaf = true) };
}

/** A tap on `button` that the server refuses, and the page's reread of the plans after it. */
async function tapRefused(page: Page, f: Fixture, button: Locator, path: string, error: string) {
	await answerNextPost(page, path, 409, error);
	const reread = page.waitForResponse((r) => r.url().endsWith(`/api/tables/${f.gameID}/plans`), { timeout: 5_000 });
	await button.click();
	await reread;
}

/** The plan's drafts, in naming order. */
async function draftsOf(f: Fixture): Promise<{ id: string; name: string }[]> {
	const { plans } = await api(f.ctx.alice, 'get', `/api/tables/${f.gameID}/plans`);
	const plan = plans.find((p: { id: number }) => p.id === f.planID);
	return JSON.parse(plan.resolution_data).make_introductions.drafts;
}

/** The click-to-agree gates the audit removed must not come back. */
async function expectNoGates(page: Page) {
	for (const name of ['Apply choices', 'Begin resolving', 'Complete plan']) {
		await expect(page.getByRole('button', { name })).toHaveCount(0);
	}
}

interface Asset {
	id: number;
	name: string;
	owner_id: number;
	marginalia: { text: string; is_torn: boolean }[];
}
async function assetNamed(f: Fixture, name: string): Promise<Asset | undefined> {
	const { assets } = await api(f.ctx.alice, 'get', `/api/tables/${f.gameID}/assets`);
	return (assets as Asset[]).find((a) => a.name === name);
}
const marginaliaOf = (a: Asset | undefined) => (a?.marginalia ?? []).map((m) => m.text);

async function planStatus(f: Fixture, id = f.planID): Promise<string> {
	const { plans } = await api(f.ctx.alice, 'get', `/api/tables/${f.gameID}/plans`);
	return plans.find((p: { id: number }) => p.id === id).status;
}

test('pre-roll: everyone sees the difficulty meter and the buffet; only the preparer names the peers', async ({
	browser,
}) => {
	const f = await setup(2);
	const pages = await openPages(browser, f);
	const { alice, bob, carol } = pages;

	// The meter (2 + 2 peers = 4) and its reason are public.
	for (const p of [alice, bob, carol]) {
		// No rank sets it: the DIFFICULTY row alone, its base 2 ringed and the two peers the bracket.
		await expect(p.locator('.piece')).toHaveAttribute('data-value', '4', { timeout: 10_000 });
		await expect(p.locator('.piece')).toHaveAttribute('data-base', '2');
		await expect(p.locator('.piece')).toHaveAttribute('data-pushes', 'peers:2');
		await expect(p.locator('.piece')).not.toHaveAttribute('data-from', /.+/);
	}

	// The buffet is collapsed until tapped, then previews the make and the mar.
	await bob.getByRole('button', { name: 'What can happen' }).click();
	await expect(
		bob.getByText('Every named peer arrives, and the newcomer is described with a marginalia.'),
	).toBeVisible();
	await bob.getByRole('tab', { name: 'Mar' }).click();
	await expect(bob.getByText('Each peer gets a different one of these:')).toBeVisible();
	await expect(bob.getByText('Broken journey', { exact: false }).first()).toBeVisible();

	// Only alice can name; the others see her own naming form as a copy, its button greyed out.
	await expect(alice.getByRole('button', { name: 'Name peers & roll' })).toBeVisible();
	for (const p of [bob, carol]) {
		await expectHeading(p, 'Waiting on alice. Name the new peers');
		await expect(p.getByRole('button', { name: 'Name peers & roll' })).toBeDisabled();
	}
	// ...and the server agrees: a non-preparer cannot name the peers (which would open the roll).
	const res = await f.ctx.bob.post(`/api/plans/${f.planID}/finalize-peers`, {
		data: { names: ['Interloper', 'Gatecrasher'] },
	});
	expect(res.status()).toBe(403);

	// The wait names the preparer while the peers are being named: it is alice's move,
	// and the others are told whose it is.
	await expectWaitingOn(alice, ['alice'], 'alice');
	await expectWaitingOn(bob, ['alice'], 'bob');
	await expectWaitingOn(carol, ['alice'], 'carol');
	await expectNoGates(alice);

	await nameAndRoll(alice, ['Lady Ashby', 'Sir Oswin']);
	await expectNoGates(alice);
});

test('make: the preparer describes each arrival; the last arrival ends the plan', async ({ browser }) => {
	const f = await setup(2);
	const pages = await openPages(browser, f);
	const { alice, bob } = pages;

	await nameAndRoll(alice, ['Lady Ashby', 'Sir Oswin']);
	await forceRoll(f, 'make');

	// Name pre-filled from the pre-roll; the button stays off until a marginalia is written.
	await expect(alice.getByText('Describe each newcomer', { exact: false })).toBeVisible({ timeout: 10_000 });
	// The name is decided by the pre-roll: text under the sub-heading, not a field.
	await expect(alice.locator('.acf-fixed-name')).toHaveText('Lady Ashby');
	await expect(alice.locator('.acf input')).toHaveCount(0);
	const arrive = alice.getByRole('button', { name: 'They arrive', exact: true });
	await expect(arrive).toBeDisabled();
	await expectHeading(bob, 'Waiting on alice. Describe each arrival');

	await expectNoGates(alice);
	await alice.locator('.acf textarea').first().fill('Holds the northern road.');
	await expect(arrive).toBeEnabled();
	await arrive.click();

	// Second (last) peer: the button says the plan resolves.
	await expect(alice.locator('.acf-fixed-name')).toHaveText('Sir Oswin', { timeout: 10_000 });
	await alice.locator('.acf textarea').first().fill('Owes everyone money.');
	await alice.getByRole('button', { name: 'They arrive — the plan resolves' }).click();

	await expect.poll(() => planStatus(f), { timeout: 10_000 }).toBe('resolved');
	const ashby = await assetNamed(f, 'Lady Ashby');
	const oswin = await assetNamed(f, 'Sir Oswin');
	expect(ashby?.owner_id).toBe(f.ids.alice);
	expect(oswin?.owner_id).toBe(f.ids.alice);
	expect(marginaliaOf(ashby)).toEqual(['Holds the northern road.']);
	expect(marginaliaOf(oswin)).toEqual(['Owes everyone money.']);
});

// The last arrival's frame opens with asset.created (the newcomer), as Propose Decree's and others do: the next
// step still opens at its top, for everyone, however far down the one that has just ended had been read. The page
// once decided a new step by the frame's first message, and landed 335 to 426px down at this size.
test('make: the last arrival opens the next step at its top, for every player (375x420)', async ({ browser }) => {
	const f = await setup(2);
	const pages = await openPages(browser, f, 420);
	const { alice, bob, carol } = pages;
	await nameAndRoll(alice, ['Lady Ashby', 'Sir Oswin']);
	await forceRoll(f, 'make');
	await expect(alice.getByText('Describe each newcomer', { exact: false })).toBeVisible({ timeout: 10_000 });
	await alice.locator('.acf textarea').first().fill('Holds the northern road.');
	await alice.getByRole('button', { name: 'They arrive', exact: true }).click();
	await expect(alice.locator('.acf-fixed-name')).toHaveText('Sir Oswin', { timeout: 10_000 });
	await alice.locator('.acf textarea').first().fill('Owes everyone money.');

	// Everyone has read to the foot of the step.
	const scroller = (p: Page) => p.locator('.scene-panel');
	for (const p of [alice, bob, carol]) {
		await scroller(p).evaluate((el) => (el.scrollTop = el.scrollHeight));
		expect(await scroller(p).evaluate((el) => el.scrollTop), 'the step is longer than the screen').toBeGreaterThan(50);
	}
	await alice.getByRole('button', { name: 'They arrive — the plan resolves' }).click();
	await expectHeading(bob, 'Your move. Set the scene');
	await expectHeading(carol, 'Waiting on bob. Set the scene');
	for (const [name, p] of Object.entries(pages)) {
		await expect
			.poll(() => scroller(p).evaluate((el) => el.scrollTop), { message: `${name}: the new step's top` })
			.toBe(0);
	}
});

test('naming: a cast that fails keeps the form and what was typed, and the same tap finishes it', async ({
	browser,
}) => {
	const f = await setup(2);
	const { alice } = await openPages(browser, f);
	const inputs = alice.getByPlaceholder('Name, title, role…');
	await expect(inputs).toHaveCount(2, { timeout: 10_000 });
	await inputs.nth(0).fill('Lady Ashby');
	await inputs.nth(1).fill('Sir Oswin');

	await answerNextPost(alice, '/finalize-peers', 500, 'the dice are lost');
	await alice.getByRole('button', { name: 'Name peers & roll' }).click();
	await expect(alice.getByText('the dice are lost')).toBeVisible();
	await expect(inputs.nth(0)).toHaveValue('Lady Ashby');
	await expect(inputs.nth(1)).toHaveValue('Sir Oswin');
	await expect(stepHeading(alice)).toHaveText('Your move. Name the new peers');

	// A refusal is the server's word that this page may be behind: it rereads, and here nothing moved.
	const name = alice.getByRole('button', { name: 'Name peers & roll' });
	await tapRefused(alice, f, name, '/finalize-peers', 'not just now');
	await expect(alice.getByText('not just now')).toBeVisible();
	await expect(inputs.nth(0)).toHaveValue('Lady Ashby');

	await name.click();
	await expectRollOpen(alice);
});

test('naming: the dice show on a page that misses the message of its own cast', async ({ browser }) => {
	const f = await setup(1);
	const { page: alice, deafen } = await openDeafable(browser, f, 'alice');
	await expect(alice.getByPlaceholder('Name, title, role…')).toHaveCount(1, { timeout: 10_000 });
	deafen();
	await nameAndRoll(alice, ['Lady Ashby']);
});

test('arrival: a refusal rereads the plan, and its line goes only if the step moved on', async ({ browser }) => {
	const f = await setup(2);
	const { page: alice, deafen } = await openDeafable(browser, f, 'alice');
	await nameAndRoll(alice, ['Lady Ashby', 'Sir Oswin']);
	await forceRoll(f, 'make');
	await expect(alice.locator('.acf-fixed-name')).toHaveText('Lady Ashby', { timeout: 10_000 });
	await alice.locator('.acf textarea').first().fill('Holds the northern road.');
	const arrive = alice.getByRole('button', { name: 'They arrive', exact: true });

	// Refused with nothing changed: the reread finds the same newcomer, and the line stays.
	await tapRefused(alice, f, arrive, '/introductions-arrival', 'not just now');
	await expect(arrive).toBeEnabled(); // busy until the table is read
	await expect(alice.getByText('not just now')).toBeVisible();
	await expect(alice.locator('.acf-fixed-name')).toHaveText('Lady Ashby');

	// Refused because another tab already brought them: the reread moves on, and no line is left.
	deafen();
	const [draft] = await draftsOf(f);
	await api(f.ctx.alice, 'post', `/api/plans/${f.planID}/introductions-arrival`, {
		draft_id: draft.id,
		name: draft.name,
		marginalia: 'Came by another road.',
	});
	await expect(alice.locator('.acf-fixed-name')).toHaveText('Lady Ashby'); // still behind
	await tapRefused(alice, f, arrive, '/introductions-arrival', 'that peer has already arrived');
	await expect(alice.locator('.acf-fixed-name')).toHaveText('Sir Oswin', { timeout: 10_000 });
	await expect(alice.getByText('that peer has already arrived')).toHaveCount(0);
	await expect(alice.getByText('not just now')).toHaveCount(0);
});

test('mar: a fate refused because another tab settled it moves the page on', async ({ browser }) => {
	const f = await setup(2);
	const { page: alice, deafen } = await openDeafable(browser, f, 'alice');
	await nameAndRoll(alice, ['Lady Ashby', 'Sir Oswin']);
	await forceRoll(f, 'mar');
	await alice.getByRole('button', { name: 'Another retinue', exact: true }).click();
	await alice.getByRole('button', { name: 'bob', exact: true }).click();
	const resolve = alice.getByRole('button', { name: 'Resolve peer' });

	// Refused with nothing changed: the picks are still this newcomer's.
	await tapRefused(alice, f, resolve, '/introductions-mar', 'not just now');
	await expect(resolve).toBeEnabled();

	deafen();
	const [first] = await draftsOf(f);
	await api(f.ctx.alice, 'post', `/api/plans/${f.planID}/introductions-mar`, {
		draft_id: first.id,
		outcome: 'other_retinue',
		target_player_id: f.ids.bob,
	});
	await expect(alice.getByText('(2 remaining):')).toBeVisible(); // still behind
	await tapRefused(alice, f, resolve, '/introductions-mar', 'that peer has already been resolved');
	await expect(alice.getByText('(1 remaining):')).toBeVisible({ timeout: 10_000 });
	await expect(alice.getByText('that peer has already been resolved')).toHaveCount(0);
	// What was picked for the first newcomer is not picked for the second.
	await expect(resolve).toBeDisabled();
	await expect(alice.getByRole('button', { name: 'bob', exact: true })).toHaveAttribute('aria-pressed', 'false');
});

test('mar: a marginalia refused because another tab wrote it moves the page on', async ({ browser }) => {
	const f = await setup(2);
	const { page: bob, deafen } = await openDeafable(browser, f, 'bob');
	const cast = await api(f.ctx.alice, 'post', `/api/plans/${f.planID}/finalize-peers`, {
		names: ['Lady Ashby', 'Sir Oswin'],
	});
	expect(cast.roll.id).toBeTruthy();
	await forceRoll(f, 'mar');
	const [first, second] = await draftsOf(f);
	for (const [draft, outcome] of [
		[first, 'other_retinue'],
		[second, 'broken_arrival'],
	] as const) {
		await api(f.ctx.alice, 'post', `/api/plans/${f.planID}/introductions-mar`, {
			draft_id: draft.id,
			outcome,
			target_player_id: f.ids.bob,
		});
	}
	const writes = bob.getByRole('button', { name: 'Write marginalia' });
	await expect(writes).toHaveCount(2, { timeout: 10_000 });
	const boxes = bob.locator('.acf textarea');
	await boxes.first().fill('A cousin with debts.');
	await expect(boxes.nth(1)).toHaveValue(''); // each newcomer has their own words

	// Refused with nothing changed: what was written stays, and so does the line.
	await tapRefused(bob, f, writes.first(), '/introductions-marginalia', 'not just now');
	await expect(writes.first()).toBeEnabled(); // busy until the table is read
	await expect(bob.getByText('not just now')).toBeVisible();
	await expect(boxes.first()).toHaveValue('A cousin with debts.');

	deafen();
	await api(f.ctx.bob, 'post', `/api/plans/${f.planID}/introductions-marginalia`, {
		draft_id: first.id,
		text: 'Written in another tab.',
	});
	await expect(writes).toHaveCount(2); // still behind
	await tapRefused(bob, f, writes.first(), '/introductions-marginalia', 'that marginalia is already written');
	await expect(writes).toHaveCount(1, { timeout: 10_000 });
	await expect(bob.getByText('that marginalia is already written')).toHaveCount(0);
	await expect(boxes).toHaveValue('');
	await expect(writes).toBeDisabled();
});

test('mar: each peer gets a different fate, and the people who owe marginalia are asked', async ({ browser }) => {
	const f = await setup(2);
	const pages = await openPages(browser, f);
	const { alice, bob, carol } = pages;

	await nameAndRoll(alice, ['Lady Ashby', 'Sir Oswin']);
	await forceRoll(f, 'mar');

	await expect(alice.getByText('(2 remaining):')).toBeVisible({ timeout: 10_000 });
	for (const p of [bob, carol]) {
		await expectHeading(p, 'Waiting on alice. Settle each newcomer');
		// ...and sees her own form as a copy: the four fates, nothing picked, a press picks nothing.
		await expect(p.getByText('(2 remaining):')).toBeVisible();
		const fate = p.getByRole('button', { name: 'Another retinue', exact: true });
		await fate.click({ force: true });
		await expect(p.getByRole('button', { name: 'Resolve peer' })).toBeDisabled(); // drawn greyed out, not dropped (round 16)
	}
	// The mar commits with no picks, so the panel knows it is committed from the
	// auto-apply marker alone — and nobody is left looking at the dice wait or
	// the pre-roll difficulty meter.
	{
		const { plans: landed } = await api(f.ctx.alice, 'get', `/api/tables/${f.gameID}/plans`);
		const committed = JSON.parse(landed.find((p: { id: number }) => p.id === f.planID).resolution_data);
		expect(committed.choice_auto_applied).toBe(true);
		expect(committed.make_mar_choices ?? []).toHaveLength(0);
	}
	for (const p of [alice, bob, carol]) {
		await expect(p.locator('.piece')).toHaveCount(0);
	}

	// First peer: another retinue — bob's. Needs a target before it can go.
	await alice.getByRole('button', { name: 'Another retinue', exact: true }).click();
	const resolve = alice.getByRole('button', { name: 'Resolve peer' });
	await expect(resolve).toBeDisabled();
	await alice.getByRole('button', { name: 'bob', exact: true }).click();
	await resolve.click();

	// Second peer: the outcome already handed out is greyed, with a reason on tap.
	await expect(alice.getByText('(1 remaining):')).toBeVisible({ timeout: 10_000 });
	// One step at a time (owner, 2026-12-02): alice still has a fate to settle, so the table waits
	// on her alone, even though bob is already named to write the first peer. Bob has no form yet.
	await expectHeading(alice, /^Your\s+move\.\s+Settle\s+each\s+newcomer$/);
	await expectHeading(bob, 'Waiting on alice. Settle each newcomer');
	await expectHeading(carol, 'Waiting on alice. Settle each newcomer');
	await expect(bob.getByPlaceholder('A description, a function, a fun fact, or something more poetic…')).toHaveCount(0);
	// The server holds him to it: the writing is refused until every fate is settled.
	{
		const { plans: parked } = await api(f.ctx.alice, 'get', `/api/tables/${f.gameID}/plans`);
		const first = JSON.parse(parked.find((p: { id: number }) => p.id === f.planID).resolution_data).make_introductions
			.mar_outcomes[0];
		const early = await f.ctx.bob.post(`/api/plans/${f.planID}/introductions-marginalia`, {
			data: { draft_id: first.draft_id, text: 'Too early.' },
		});
		expect(early.status()).toBe(409);
	}
	// A fate already given is greyed and names the peer it went to: "Another retinue · <name>".
	const taken = alice.getByRole('button', { name: /^Another retinue · / });
	await expect(taken).toHaveAttribute('aria-disabled', 'true');
	await expect(taken).toHaveText(/^Another\s+retinue\s+·\s+\S/);
	await expect(taken).not.toHaveCSS('text-decoration-line', 'line-through');
	await taken.click({ force: true }); // aria-disabled reads as not actionable to Playwright
	await expect(
		alice.getByText('Another retinue is already taken by another peer — each new peer gets a different outcome.'),
	).toBeVisible();
	// The server refuses a repeat, too.
	const { plans } = await api(f.ctx.alice, 'get', `/api/tables/${f.gameID}/plans`);
	const rd = JSON.parse(plans.find((p: { id: number }) => p.id === f.planID).resolution_data);
	const second = rd.make_introductions.drafts.find(
		(d: { id: string }) => !rd.make_introductions.mar_outcomes.some((o: { draft_id: string }) => o.draft_id === d.id),
	);
	const dup = await f.ctx.alice.post(`/api/plans/${f.planID}/introductions-mar`, {
		data: { draft_id: second.id, outcome: 'other_retinue', target_player_id: f.ids.bob },
	});
	expect(dup.ok()).toBeFalsy();

	// Carol writes the second peer's real identity.
	await alice.getByRole('button', { name: 'Not who you thought', exact: true }).click();
	await alice.getByRole('button', { name: 'carol', exact: true }).click();
	await alice.getByRole('button', { name: 'Resolve peer' }).click();

	// The wait moves from the preparer to the two authors (alice no longer owes a step).
	await expectWaitingOn(alice, ['bob', 'carol'], 'alice');
	await expectHeading(alice, 'Waiting on bob and carol. Describe a newcomer');
	await expectHeading(bob, /^Your\s+move(?:\s+·\s+also\s+.+)?\.\s+Describe\s+a\s+newcomer$/);
	await expectNoGates(alice);

	// Bob and carol are each asked for the marginalia they owe; alice is not.
	// (Both arrive live, with no reload.)
	await expect(bob.locator('.ft-prompt', { hasText: 'is joining your retinue' })).toBeVisible({ timeout: 10_000 });
	await expect(carol.locator('.ft-prompt', { hasText: "isn't who alice thought they were" })).toBeVisible({
		timeout: 10_000,
	});
	// alice is not owed one: she sees the first player who is, as a copy.
	await expect(alice.locator('.ft-prompt', { hasText: 'Write the marginalia' }).first()).toBeVisible();

	await bob
		.getByPlaceholder('A description, a function, a fun fact, or something more poetic…')
		.fill('A cousin with debts.');
	await bob.getByRole('button', { name: 'Write marginalia' }).click();
	await carol
		.getByPlaceholder('A description, a function, a fun fact, or something more poetic…')
		.fill('Really a tax assessor.');
	await carol.getByRole('button', { name: 'Write marginalia' }).click();

	await expect.poll(() => planStatus(f), { timeout: 10_000 }).toBe('resolved');

	// Each text landed on the right asset, in the right retinue: the
	// other_retinue peer is bob's; the "not who you thought" peer stays with alice.
	const ashby = await assetNamed(f, 'Lady Ashby');
	const oswin = await assetNamed(f, 'Sir Oswin');
	expect(ashby?.owner_id).toBe(f.ids.bob);
	expect(marginaliaOf(ashby)).toEqual(['A cousin with debts.']);
	expect(oswin?.owner_id).toBe(f.ids.alice);
	expect(marginaliaOf(oswin)).toEqual(['Really a tax assessor.']);
});

test('perform_steps winner drives the post-roll steps; the preparer still names and waits', async ({ browser }) => {
	const f = await setup(1, true);
	const pages = await openPages(browser, f);
	const { alice, bob } = pages;

	// Pre-roll the winner is just a bystander: alice names, bob waits.
	await expect(stepHeading(bob)).toHaveText('Waiting on alice. Name the new peers', { timeout: 10_000 });
	await expect(bob.getByRole('button', { name: 'Name peers & roll' })).toBeDisabled(); // her screen, as a copy
	const res = await f.ctx.bob.post(`/api/plans/${f.planID}/finalize-peers`, { data: { names: ['Demander pick'] } });
	expect(res.status()).toBe(403);

	// Bob really holds perform_steps (and keep_assets) on the resolved demand.
	const { plans } = await api(f.ctx.alice, 'get', `/api/tables/${f.gameID}/plans`);
	const demand = plans.find((p: { plan_type: string }) => p.plan_type === 'make_demands');
	// The winners column is raw JSON bytes, so the API serializes it as base64.
	const winners = JSON.parse(Buffer.from(demand.demand_option_winners, 'base64').toString());
	expect(winners.perform_steps).toBe(f.ids.bob);
	expect(winners.keep_assets).toBe(f.ids.bob);
	await expectWaitingOn(bob, ['alice'], 'bob');

	await nameAndRoll(alice, ['Lady Ashby']);
	await forceRoll(f, 'make');

	// Post-roll the winner gets the arrival form and the preparer sees the wait.
	await expect(bob.getByText('Describe each newcomer', { exact: false })).toBeVisible({ timeout: 10_000 });
	await expectHeading(alice, 'Waiting on bob demanded from you. Describe each arrival');
	await expect(alice.getByText('Describe each newcomer', { exact: false })).toBeVisible(); // bob's form, as a copy

	await bob.locator('.acf textarea').first().fill('Bob vouches for them.');
	await expectWaitingOn(alice, ['bob'], 'alice');
	await bob.getByRole('button', { name: 'They arrive — the plan resolves' }).click();
	await expect.poll(() => planStatus(f), { timeout: 10_000 }).toBe('resolved');
	// keep_assets: the arrived peer is bob's, with the text bob wrote.
	const ashby = await assetNamed(f, 'Lady Ashby');
	expect(ashby?.owner_id).toBe(f.ids.bob);
	expect(marginaliaOf(ashby)).toEqual(['Bob vouches for them.']);
});

test('mar: a broken journey arrives torn and a delayed peer is rescheduled', async ({ browser }) => {
	const f = await setup(2);
	const pages = await openPages(browser, f);
	const { alice } = pages;

	await nameAndRoll(alice, ['Lady Ashby', 'Sir Oswin']);
	await forceRoll(f, 'mar');
	await expect(alice.getByText('(2 remaining):')).toBeVisible({ timeout: 10_000 });

	await alice.getByRole('button', { name: 'Broken journey', exact: true }).click();
	const resolve = alice.getByRole('button', { name: 'Resolve peer' });
	await expect(resolve).toBeDisabled();
	await alice
		.getByPlaceholder('A description, a function, a fun fact, or something more poetic…')
		.fill('A herald of the old court.');
	await alice.getByPlaceholder('The mark of an arduous journey…').fill('Lamed by a fall on the road.');
	await resolve.click();

	await expect(alice.getByText('(1 remaining):')).toBeVisible({ timeout: 10_000 });
	await alice.getByRole('button', { name: 'Delayed', exact: true }).click();
	await alice.getByRole('button', { name: 'Resolve peer' }).click();

	// The journeyer is in alice's retinue with a torn mark; the delayed one has not
	// arrived, and is on the record for a later row.
	await expect.poll(async () => (await assetNamed(f, 'Lady Ashby'))?.owner_id).toBe(f.ids.alice);
	const ashby = await assetNamed(f, 'Lady Ashby');
	expect(marginaliaOf(ashby)).toContain('A herald of the old court.');
	expect(ashby!.marginalia.some((m) => m.is_torn && m.text === 'Lamed by a fall on the road.')).toBeTruthy();
	type Row = { row_number: number; arrivals: { asset_id: number | null }[] };
	const due = async () =>
		((await api(f.ctx.alice, 'get', `/api/tables/${f.gameID}/record`)).rows as Row[]).find((r) => r.arrivals.length);
	// Polled: the "Delayed" request may still be in flight when the reads above have passed, since
	// they are all true from the first fate.
	await expect.poll(due, { message: 'the delayed newcomer is not on the record' }).toBeTruthy();
	expect(await assetNamed(f, 'Sir Oswin')).toBeUndefined();
	await expectNoGates(alice);

	await tapArrivalLine(alice, 'Sir Oswin arrives', 'was delayed and will arrive on row');
});

/** Taps the delayed newcomer's line on the Public Record. The jump must land on the one log line that says
 *  `landing`: the line it flashes, since one near it would be in view too. */
async function tapArrivalLine(page: Page, line: string, landing: string) {
	await page.evaluate(() => {
		const w = window as unknown as { __flashed: string[] };
		w.__flashed = [];
		new MutationObserver((changes) => {
			for (const { target } of changes) {
				if (target instanceof Element && target.hasAttribute('data-jump-pulse')) {
					w.__flashed.push(target.textContent ?? '');
				}
			}
		}).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-jump-pulse'] });
	});
	await openPane(page, 'Public Record');
	await page.getByRole('button', { name: new RegExp(`^${line}, by alice`) }).click();
	const flashed = () => page.evaluate(() => (window as unknown as { __flashed: string[] }).__flashed.at(-1) ?? '');
	await expect.poll(flashed).toContain(landing);
	await expect(page.getByText(landing)).toBeInViewport();
}

test('a delayed newcomer: their row opens on them, and their player brings them to court', async ({ browser }) => {
	const f = await setup(1);
	const pages = await openPages(browser, f);
	const { alice, bob } = pages;
	await nameAndRoll(alice, ['Sir Oswin']);
	await forceRoll(f, 'mar');
	const [draft] = await draftsOf(f);
	await api(f.ctx.alice, 'post', `/api/plans/${f.planID}/introductions-mar`, {
		draft_id: draft.id,
		outcome: 'delayed',
	});
	const table = `/api/tables/${f.gameID}`;
	const plansBefore = (await api(f.ctx.alice, 'get', `${table}/plans`)).plans.length;
	const { rows } = await api(f.ctx.alice, 'get', `${table}/record`);
	const { row_number: row } = rows.find((r: { arrivals: unknown[] }) => r.arrivals.length);
	await api(f.ctx.alice, 'post', '/api/dev/advance-row', { game_id: f.gameID, row });

	// Alice's page, with a way to hand it a row state of the test's own.
	let tell = (_msg: unknown) => {};
	await alice.routeWebSocket(/\/ws\b/, (ws) => {
		ws.connectToServer();
		tell = (msg) => ws.send(JSON.stringify(msg));
	});
	await reloadTable(alice);
	await expect(tableTitle(alice)).toHaveText(`Row ${row} · Late Arrival`);
	const profile = await alice.context().newPage();
	await profile.goto('/profile');
	const onProfile = profile.locator(`a[href="/table/${f.gameID}"]`);
	await expect(onProfile).toContainText(`Row ${row} · Late Arrival`);
	await profile.close();

	// Alice's to write, a copy for bob, and what she has typed outlives a reload and a refusal.
	const text = alice.locator('.acf textarea').first();
	const arrive = alice.getByRole('button', { name: 'They arrive' });
	await text.fill('Road-worn but willing.');
	await reloadTable(alice);
	await expect(text).toHaveValue('Road-worn but willing.');
	await reloadTable(bob);
	await expect(bob.locator('.acf textarea').first()).toHaveValue('');
	await expectWaitingOn(bob, ['alice'], 'bob');
	await expect(bob.getByRole('button', { name: 'They arrive' })).toBeVisible();
	await answerNextPost(alice, '/arrive', 409, 'not just now');
	await arrive.click();
	await expect(alice.getByText('not just now')).toBeVisible();
	await expect(text).toHaveValue('Road-worn but willing.');

	// A second newcomer due on the row is a step of its own: nothing of the first one's stays on it. One
	// introduction delays one, so the second is stood in for, and then the real one put back.
	const { row_state: real } = await api(f.ctx.alice, 'get', `${table}/state`);
	const next = { ...real.late_arrival, id: real.late_arrival.id + 100_000, name: 'Lady Vane' };
	tell({ type: 'row_state.changed', payload: { row_state: { ...real, late_arrival: next } } });
	await expect(alice.locator('.acf-fixed-name')).toHaveText('Lady Vane');
	await expect(alice.getByText('not just now')).toHaveCount(0);
	await expect(text).toHaveValue('');
	tell({ type: 'row_state.changed', payload: { row_state: real } });
	await expect(alice.locator('.acf-fixed-name')).toHaveText('Sir Oswin');
	await expect(text).toHaveValue('Road-worn but willing.');

	// Two taps before the page can redraw send one request, and only an answered one lets the words go.
	let sent = 0;
	await alice.route('**/api/late-arrivals/*/arrive', async (route) => {
		sent++;
		await new Promise((r) => setTimeout(r, 300));
		await route.continue();
	});
	await arrive.evaluate((el: HTMLElement) => {
		el.click();
		el.click();
	});
	await expect.poll(async () => (await assetNamed(f, 'Sir Oswin'))?.owner_id).toBe(f.ids.alice);
	expect(sent).toBe(1);
	expect(marginaliaOf(await assetNamed(f, 'Sir Oswin'))).toEqual(['Road-worn but willing.']);
	const saved = () => alice.evaluate(() => Object.keys(localStorage).filter((k) => k.includes(':arrival:')));
	await expect.poll(saved).toEqual([]);

	// The row goes on, with no plan made of them.
	await expect(bob.getByRole('button', { name: 'They arrive' })).toHaveCount(0);
	expect((await api(f.ctx.alice, 'get', `${table}/plans`)).plans).toHaveLength(plansBefore);
	await tapArrivalLine(alice, 'Sir Oswin arrived', 'finally arrived at court.');
});

// The dice apply a make/mar server-side (applyAutoChoiceOnRoll); the save is
// announced like any other, so the preparer's panel moves on with no reload.
test('make: the arrival form appears live when the dice land, without a reload', async ({ browser }) => {
	const f = await setup(1);
	const pages = await openPages(browser, f);
	await nameAndRoll(pages.alice, ['Lady Ashby']);
	await forceRoll(f, 'make');
	await expect(pages.alice.getByText('Describe each newcomer', { exact: false })).toBeVisible({ timeout: 10_000 });
});

// The same on the mar side: introductions-mar saves the fate and moves the
// wait to the people who owe marginalia; their form arrives live.
test('mar: a named marginalia author sees their form live, without a reload', async ({ browser }) => {
	const f = await setup(1);
	const pages = await openPages(browser, f);
	await nameAndRoll(pages.alice, ['Lady Ashby']);
	await forceRoll(f, 'mar');
	await pages.alice.getByRole('button', { name: 'Not who you thought', exact: true }).click();
	await pages.alice.getByRole('button', { name: 'bob', exact: true }).click();
	await pages.alice.getByRole('button', { name: 'Resolve peer' }).click();
	await expect(
		pages.bob.getByPlaceholder('A description, a function, a fun fact, or something more poetic…'),
	).toBeVisible({ timeout: 10_000 });
});

// The mar's last fate hands the table from the fates to the writing; a bystander's copy follows it live.
test('mar: a bystander sees the fates hand over to the writing live, without a reload', async ({ browser }) => {
	const f = await setup(1);
	const pages = await openPages(browser, f);
	await nameAndRoll(pages.alice, ['Lady Ashby']);
	await forceRoll(f, 'mar');
	await pages.alice.getByRole('button', { name: 'Another retinue', exact: true }).click();
	await pages.alice.getByRole('button', { name: 'bob', exact: true }).click();
	await pages.alice.getByRole('button', { name: 'Resolve peer' }).click();
	await expect(pages.carol.getByText('Waiting on bob. Describe a newcomer')).toBeVisible({ timeout: 10_000 });
});

test('mar: a marginalia refused after the last one owed was written elsewhere moves the heading on', async ({
	browser,
}) => {
	const f = await setup(2);
	const c = await browser.newContext({ baseURL: E2E, viewport: { width: 375, height: 812 } });
	opened.push(closer(c));
	await c.request.post('/api/dev/login?username=bob');
	const bob = await c.newPage();
	await flakyAnswers(bob, '(?!)'); // heard until deafened
	await visitTable(bob, f.gameID);
	await api(f.ctx.alice, 'post', `/api/plans/${f.planID}/finalize-peers`, { names: ['Lady Ashby', 'Sir Oswin'] });
	await forceRoll(f, 'mar');
	const [first, second] = await draftsOf(f);
	for (const [draft, outcome, target] of [
		[first, 'other_retinue', f.ids.bob],
		[second, 'broken_arrival', f.ids.carol],
	] as const) {
		await api(f.ctx.alice, 'post', `/api/plans/${f.planID}/introductions-mar`, {
			draft_id: draft.id,
			outcome,
			target_player_id: target,
		});
	}
	const write = bob.getByRole('button', { name: 'Write marginalia' });
	await expect(write).toBeVisible({ timeout: 10_000 });
	await bob.locator('.acf textarea').first().fill('A cousin with debts.');

	// bob writes his on another device; this page misses it, and its tap is one too late.
	await goDeaf(bob);
	await api(f.ctx.bob, 'post', `/api/plans/${f.planID}/introductions-marginalia`, {
		draft_id: first.id,
		text: 'Written in another tab.',
	});
	await relayNext(bob, /introductions-marginalia/);
	await write.click();

	await expectWaitingOn(bob, ['carol'], 'bob');
	await expect(bob.locator('.acf textarea')).toHaveValue(''); // carol's form, as a copy
});
