import {
	test,
	expect,
	expectFailedRequest,
	request as pwRequest,
	type Browser,
	type BrowserContext,
	type Page,
} from './fixtures';
import { E2E } from './baseUrl';
import { cleanupGameAfterEach, expectWaitingOn, reloadTable, visitTable } from './helpers';
import { holdReads } from './helpers/sockets';
import {
	answerNext,
	dropNext,
	dropSockets,
	flakyAnswers,
	holdNext,
	loseNext,
	OFFLINE,
	relayedStatus,
	relayNext,
	releaseLost,
} from './helpers/lost_answer';
import { playTurnScene } from './helpers/turn_scene';
import * as SA from './helpers/seek_answers';
import * as CH from './helpers/chronicle_histories';
import * as EC from './helpers/exchange_courtiers';
import * as CL from './helpers/clandestinely_liaise';
import * as Duel from './helpers/propose_duel';
import * as HF from './helpers/host_festivity';
import * as War from './helpers/make_war';
import * as MD from './helpers/make_demands';

// What this spec is about comes after a roll, so the roll's sheet is closed as it gets in the way.
test.use({ passRollSheets: true });

// A move's answer is lost, or slow. Lost, on a page whose socket brings nothing: the form must load the table
// itself and move on with it (heading, player row and form, no error left over), and a refusal that leaves
// the step in front keeps its line, words and picks. Slow, on a page that hears the table: what is typed or
// picked for the next move stays when the answer lands. Not every form is driven here; the tests say which
// are. (The war's payments are in make_war.spec.ts.)

const track = cleanupGameAfterEach();
CH.closeContextsAfterEach();
EC.closeContextsAfterEach();
CL.closeContextsAfterEach();
HF.closeContextsAfterEach();
War.closeContextsAfterEach();
Duel.cleanupDuelsAfterEach();
MD.cleanupAfterEach();

const PHONE = { width: 375, height: 812 };
const opened: BrowserContext[] = [];
test.afterEach(async () => {
	await Promise.all(opened.splice(0).map((c) => c.close().catch(() => {})));
});

/** A page of `ctx` at the table that hears no live event. */
async function deafPage(ctx: BrowserContext, gameID: number): Promise<Page> {
	const page = await ctx.newPage();
	await flakyAnswers(page, '.');
	await visitTable(page, gameID);
	return page;
}

/** Nothing on the page speaks of the lost answer. Call once what the load brings is on screen. */
const expectNoOfflineLine = (page: Page) => expect(page.getByText(OFFLINE)).toHaveCount(0);

async function post(ctx: BrowserContext, url: string, data: object = {}) {
	const res = await ctx.request.post(url, { data });
	expect(res.ok(), `POST ${url}: ${await res.text()}`).toBeTruthy();
	return res.json();
}

/** Alice's Seek Answers, made with `option` owed twice. */
async function twoTruthsOwed(browser: Browser, option = 'declare_truth') {
	const t = await SA.setUp(browser, track, opened, [0, 1, 2]);
	await post(t.alice.ctx, `/api/plans/${t.planID}/seek-cast-roll`, { research: 'The ledgers.', learned: 'A debt.' });
	const roll = await SA.activeRoll(t.alice.ctx.request, t.gameID);
	await SA.forceRoll(t.alice.ctx.request, roll.id, { outcome: 'make', result: 2 });
	await post(t.alice.ctx, `/api/plans/${t.planID}/make-choice`, {
		result: 'make',
		choices: [option, option],
	});
	return t;
}

/** A page of `ctx` at the table that hears everything, and can have its answers held. */
async function livePage(ctx: BrowserContext, gameID: number): Promise<Page> {
	const page = await ctx.newPage();
	await flakyAnswers(page, '(?!)');
	await visitTable(page, gameID);
	return page;
}

const truthBox = (page: Page) => page.getByRole('textbox', { name: 'The truth you declare' });
const declare = (page: Page) => page.getByRole('button', { name: 'Declare truth' });

test('a truth that landed with its answer lost is not left in the box to be declared again', async ({ browser }) => {
	const t = await twoTruthsOwed(browser);
	const alice = await deafPage(t.alice.ctx, t.gameID);
	await truthBox(alice).fill('The wells are salted.');
	await loseNext(alice, /declare-truth/);
	await declare(alice).click();

	await expect(alice.getByText('1 remaining.')).toBeVisible();
	await expect(truthBox(alice)).toHaveValue('');
	await expectNoOfflineLine(alice);
});

test('a refused truth keeps its words; one that landed is cleared however late the load', async ({ browser }) => {
	const t = await twoTruthsOwed(browser);
	const page = await t.alice.ctx.newPage();
	await flakyAnswers(page, '.');
	const state = await holdReads(page, /\/api\/tables\/\d+\/state/);
	await visitTable(page, t.gameID);
	const words = 'The wells are salted.';
	await truthBox(page).fill(words);

	// Refused, and the step is still in front: everything stays through the load.
	await answerNext(page, /declare-truth/, 409, 'that was refused');
	await declare(page).click();
	await expect(page.getByText('that was refused')).toBeVisible();
	await expect(declare(page)).toBeEnabled();
	await expect(truthBox(page)).toHaveValue(words);
	await expect(page.getByText('2 remaining.')).toBeVisible();

	// Lost, and the table's load is held past the longest wait: the button frees over the old form, which
	// moves on when the load does land.
	state.arm(true);
	await loseNext(page, /declare-truth/);
	await declare(page).click();
	await expect.poll(() => state.held()).toBeGreaterThan(0);
	await expect(declare(page)).toBeEnabled({ timeout: 10_000 });
	await expect(page.getByText(OFFLINE)).toBeVisible();
	await expect(truthBox(page)).toHaveValue(words);
	state.arm(false);
	while (state.held() > 0) state.release();

	await expect(page.getByText('1 remaining.')).toBeVisible();
	await expect(truthBox(page)).toHaveValue('');
	await expectNoOfflineLine(page);
});

test('a second truth that never arrived keeps its words when the first turns out to have landed', async ({
	browser,
}) => {
	const t = await twoTruthsOwed(browser);
	const page = await t.alice.ctx.newPage();
	await flakyAnswers(page, '.');
	const state = await holdReads(page, /\/api\/tables\/\d+\/state/);
	await visitTable(page, t.gameID);
	await truthBox(page).fill('The wells are salted.');
	state.arm(true);
	await loseNext(page, /declare-truth/);
	await declare(page).click();
	await expect.poll(() => state.held()).toBeGreaterThan(0);
	await expect(declare(page)).toBeEnabled({ timeout: 10_000 });

	const second = 'The bridge at Orrin is down.';
	await truthBox(page).fill(second);
	await dropNext(page, /declare-truth/);
	await declare(page).click();
	await expect(declare(page)).toBeEnabled({ timeout: 10_000 });
	state.arm(false);
	while (state.held() > 0) state.release();

	await expect(page.getByText('1 remaining.')).toBeVisible();
	await expect(truthBox(page)).toHaveValue(second);
});

test('a truth tapped again before the load is declared once, and can still be declared twice on purpose', async ({
	browser,
}) => {
	const t = await twoTruthsOwed(browser);
	const page = await t.alice.ctx.newPage();
	await flakyAnswers(page, '.');
	const state = await holdReads(page, /\/api\/tables\/\d+\/state/);
	await visitTable(page, t.gameID);
	const words = 'The wells are salted.';
	const declared = async () =>
		(await SA.getPlan(t.alice.ctx.request, t.planID)).resolution_data?.seek_answers?.declared_truths;
	await truthBox(page).fill(words);
	state.arm(true);
	await loseNext(page, /declare-truth/);
	await declare(page).click();
	await expect.poll(() => state.held()).toBeGreaterThan(0);
	await expect(declare(page)).toBeEnabled({ timeout: 10_000 });

	// The same tap again, over the old form: answered as the first was, so the box clears.
	await declare(page).click();
	await expect(truthBox(page)).toHaveValue('');
	expect(await declared()).toEqual([words]);
	state.arm(false);
	while (state.held() > 0) state.release();
	await expect(page.getByText('1 remaining.')).toBeVisible();

	// The player has seen the first land: the same words again are a second truth.
	await truthBox(page).fill(words);
	await declare(page).click();
	await expect.poll(declared).toEqual([words, words]);
});

test("a truth's late load is not taken for the next one, which never arrived", async ({ browser }) => {
	const t = await twoTruthsOwed(browser);
	const page = await t.alice.ctx.newPage();
	await flakyAnswers(page, '.');
	const reads = await holdReads(page, /\/api\/(tables|plans)\//);
	await visitTable(page, t.gameID);
	await truthBox(page).fill('The wells are salted.');
	reads.arm(true);
	await declare(page).click(); // answered, but the page has not loaded what it did
	await expect(truthBox(page)).toHaveValue('');
	await expect(page.getByText('2 remaining.')).toBeVisible();

	const second = 'The bridge at Orrin is down.';
	await truthBox(page).fill(second);
	await dropNext(page, /declare-truth/);
	await declare(page).click();
	await expect(declare(page)).toBeEnabled({ timeout: 10_000 });
	reads.arm(false);
	while (reads.held() > 0) reads.release();

	await expect(page.getByText('1 remaining.')).toBeVisible();
	await expect(truthBox(page)).toHaveValue(second);
});

test('a preparation that landed with its answer lost leaves no form behind', async ({ browser }) => {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const seeded = await (
		await fixture.post('/api/dev/seed', {
			data: { phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: 1 },
		})
	).json();
	await fixture.dispose();
	track(seeded.game_id);
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	opened.push(ctx);
	await ctx.request.post('/api/dev/login?username=alice');
	await playTurnScene(ctx.request, seeded.game_id);
	const alice = await deafPage(ctx, seeded.game_id);

	await alice.getByRole('button', { name: /^Host Festivity\b/ }).click();
	await alice.getByRole('textbox', { name: 'The event' }).fill('A masque at the Orangery.');
	await loseNext(alice, /prepare-plan/);
	await alice.getByRole('button', { name: 'Prepare to Host Festivity' }).click();

	await expectWaitingOn(alice, ['bob'], 'alice');
	// The field, not the button: the button reads '…' while busy, which would pass for gone.
	await expect(alice.getByRole('textbox', { name: 'The event' })).toHaveCount(0);
	await expectNoOfflineLine(alice);
});

test('a Complete that landed with its answer lost takes the plan off the screen', async ({ browser }) => {
	const g = await CH.seedCHGame(browser, PHONE);
	track(g.gameID);
	const { planID, roll } = await CH.rolledCH(g, [], 'make');
	for (let step = 0; step < roll.result; step++) {
		await post(g.ctx.alice, `/api/plans/${planID}/make-step`, { option: 'echo_present', step });
	}
	const alice = await deafPage(g.ctx.alice, g.gameID);
	const wrap = alice.getByRole('button', { name: 'Wrap the scene' });
	await loseNext(alice, /complete/);
	await wrap.click();

	// The whole plan's card goes: the button alone reads '…' for a moment, which would pass for gone.
	await expect(alice.locator('.plan-panel.resolving')).toHaveCount(0);
	await expectNoOfflineLine(alice);
	expect(await CH.planStatus(g, planID)).toBe('resolved');
});

test("a lost make/mar pick moves on to the next player's step with no line", async ({ browser }) => {
	const g = await EC.seedECGame(browser, { viewport: PHONE });
	track(g.gameID);
	await EC.runScene(g);
	const planID = await EC.prepareEC(g);
	await EC.resolveEC(g, planID);
	await EC.offerTrade(g, planID);
	await EC.declineAndForce(g, planID, 1);
	const bob = await deafPage(g.ctx.bob, g.gameID);
	await bob.getByText('Riposte').click();
	await loseNext(bob, /make-choice/);
	await bob.getByRole('button', { name: 'Apply choices' }).click();

	await expectWaitingOn(bob, ['alice'], 'bob');
	await expect(bob.getByText(`Riposte: bob takes alice's ${EC.PEER.alice}`)).toBeVisible();
	await expectNoOfflineLine(bob);
});

test('a liaison secret: a refusal keeps the line and the words, a lost answer moves on', async ({ browser }) => {
	const g = await CL.seedLiaise(browser, 'keep');
	track(g.gameID);
	const alice = await deafPage(g.ctx.alice, g.gameID);
	const sec = CL.section(alice, 'Secrets we keep');
	await CL.pickCard(sec, 'Alice Confidant');
	await CL.meetingBox(sec).fill(CL.ALICE_SECRET);
	const keep = sec.getByRole('button', { name: 'Keep this secret' });

	await answerNext(alice, /keep-secret/, 409, 'that was refused');
	await keep.click();
	await expect(alice.getByText('that was refused')).toBeVisible();
	await expect(keep).toBeEnabled();
	await expect(CL.meetingBox(sec)).toHaveValue(CL.ALICE_SECRET);

	await loseNext(alice, /keep-secret/);
	await keep.click();
	await expect(alice.getByText("You've committed a secret.")).toBeVisible();
	await expectWaitingOn(alice, ['bob'], 'alice');
	await expectNoOfflineLine(alice);
});

test('duel stakes that landed with their answer lost are shown as staked', async ({ browser }) => {
	const g = await Duel.seedDuel(browser, { viewport: PHONE });
	await Duel.addPeer(g, 'alice', 'Ser Ott');
	await Duel.addPeer(g, 'bob', 'Dame Orr');
	await Duel.openDuel(g);
	const alice = await deafPage(g.ctx.alice, g.gameID);
	await alice.locator('.card', { hasText: 'Ser Ott' }).getByRole('checkbox').click();
	await loseNext(alice, /stake/);
	await alice.getByRole('button', { name: 'Commit 1 stake' }).click();

	await expect(alice.getByText("You've staked 1 asset.")).toBeVisible();
	// The picker, not the button, which reads '…' while busy.
	await expect(alice.locator('.card', { hasText: 'Ser Ott' }).getByRole('checkbox')).toHaveCount(0);
	await expectNoOfflineLine(alice);
});

test("a host's Make that landed with its answer lost is not left picked to be taken again", async ({ browser }) => {
	const g = await HF.seedHFGame(browser);
	track(g.gameID);
	const planID = await HF.startFestivity(g);
	await HF.optOut(g, 'bob', planID);
	const alice = await deafPage(g.ctx.alice, g.gameID);
	await alice.getByRole('button', { name: 'Spread a new rumor' }).click();
	const words = alice.getByRole('textbox', { name: 'Rumor text' });
	await words.fill('The host waters the wine.');
	await loseNext(alice, /host-choice/);
	await alice.getByRole('button', { name: 'Take this Make (2 left)' }).click();

	await expect(alice.getByText('1 of 2 taken')).toBeVisible();
	await expect(alice.getByRole('button', { name: 'Spread a new rumor' })).toHaveAttribute('aria-pressed', 'false');
	await expect(words).toHaveCount(0);
	await expect(alice.getByRole('button', { name: 'Take this Make (1 left)' })).toBeDisabled();
	await expectNoOfflineLine(alice);
});

test("a host's Make tapped again before the load is taken once", async ({ browser }) => {
	const g = await HF.seedHFGame(browser);
	track(g.gameID);
	const planID = await HF.startFestivity(g);
	await HF.optOut(g, 'bob', planID);
	const alice = await g.ctx.alice.newPage();
	await flakyAnswers(alice, '.');
	const state = await holdReads(alice, /\/api\/tables\/\d+\/state/);
	await visitTable(alice, g.gameID);
	const chip = alice.getByRole('button', { name: 'Spread a new rumor' });
	const words = alice.getByRole('textbox', { name: 'Rumor text' });
	const take = alice.getByRole('button', { name: 'Take this Make (2 left)' });
	await chip.click();
	await words.fill('The host waters the wine.');
	state.arm(true);
	await loseNext(alice, /host-choice/);
	await take.click();
	await expect.poll(() => state.held()).toBeGreaterThan(0);
	await expect(take).toBeEnabled({ timeout: 10_000 });

	// The server doesn't keep a Make's words, so it can only say that one is recorded.
	await relayNext(alice, /host-choice/);
	await take.click();
	await expect.poll(() => relayedStatus(alice)).toBe(409);
	const refusal = alice.getByText('that choice is already recorded');
	await expect(refusal).toBeVisible();
	state.arm(false);
	while (state.held() > 0) state.release();

	await expect(alice.getByText('1 of 2 taken')).toBeVisible();
	await expect(chip).toHaveAttribute('aria-pressed', 'false');
	await expect(words).toHaveCount(0);
	await expect(refusal).toHaveCount(0);
	expect((await HF.festivity(g, planID)).host_makes_taken).toEqual(['spread_rumor']);
});

test("a host's second rumor that never arrived keeps its words when the first turns out to have landed", async ({
	browser,
}) => {
	const g = await HF.seedHFGame(browser);
	track(g.gameID);
	const planID = await HF.startFestivity(g);
	await HF.optOut(g, 'bob', planID);
	const alice = await g.ctx.alice.newPage();
	await flakyAnswers(alice, '.');
	const state = await holdReads(alice, /\/api\/tables\/\d+\/state/);
	await visitTable(alice, g.gameID);
	const chip = alice.getByRole('button', { name: 'Spread a new rumor' });
	const words = alice.getByRole('textbox', { name: 'Rumor text' });
	const take = alice.getByRole('button', { name: 'Take this Make (2 left)' });
	await chip.click();
	await words.fill('The host waters the wine.');
	state.arm(true);
	await loseNext(alice, /host-choice/);
	await take.click();
	await expect.poll(() => state.held()).toBeGreaterThan(0);
	await expect(take).toBeEnabled({ timeout: 10_000 });

	const second = 'The band has not been paid.';
	await words.fill(second);
	await dropNext(alice, /host-choice/);
	await take.click();
	await expect(take).toBeEnabled({ timeout: 10_000 });
	state.arm(false);
	while (state.held() > 0) state.release();

	await expect(alice.getByText('1 of 2 taken')).toBeVisible();
	await expect(words).toHaveValue(second);
	await expect(chip).toHaveAttribute('aria-pressed', 'true');
});

// The first Make landed with its answer lost, the words changed and that send never arrived. After a reload
// the page knows of neither send, so the count's rise must not be taken for the second.
test("a host's words that never arrived are not wiped by a refusal after a reload", async ({ browser }) => {
	const g = await HF.seedHFGame(browser);
	track(g.gameID);
	const planID = await HF.startFestivity(g);
	await HF.optOut(g, 'bob', planID);
	const alice = await g.ctx.alice.newPage();
	await flakyAnswers(alice, '.');
	const state = await holdReads(alice, /\/api\/tables\/\d+\/state/);
	await visitTable(alice, g.gameID);
	const chip = alice.getByRole('button', { name: 'Spread a new rumor' });
	const words = alice.getByRole('textbox', { name: 'Rumor text' });
	const take = alice.getByRole('button', { name: 'Take this Make (2 left)' });
	await chip.click();
	await words.fill('The host waters the wine.');
	state.arm(true);
	await loseNext(alice, /host-choice/);
	await take.click();
	await expect.poll(() => state.held()).toBeGreaterThan(0);
	await expect(take).toBeEnabled({ timeout: 10_000 });
	const second = 'The band has not been paid.';
	await words.fill(second);
	await dropNext(alice, /host-choice/);
	await take.click();
	await expect(take).toBeEnabled({ timeout: 10_000 });
	state.arm(false);
	while (state.held() > 0) state.release();

	await reloadTable(alice);
	await expect(alice.getByText('1 of 2 taken')).toBeVisible();
	if ((await chip.getAttribute('aria-pressed')) !== 'true') await chip.click();
	await expect(words).toHaveValue(second);
	const next = alice.getByRole('button', { name: 'Take this Make (1 left)' });
	await relayNext(alice, /host-choice/);
	await next.click();
	await expect.poll(() => relayedStatus(alice)).toBe(409);
	await expect(alice.getByText('that choice is already recorded')).toBeVisible();
	await expect(next).toBeEnabled({ timeout: 10_000 });
	await expect(words).toHaveValue(second);

	// The next tap is a Make of its own.
	await next.click();
	await expect.poll(async () => (await HF.festivity(g, planID)).host_makes_taken?.length).toBe(2);
});

test('a refused line is not brought back when its step comes round again', async ({ browser }) => {
	const g = await HF.seedHFGame(browser);
	track(g.gameID);
	const planID = await HF.startFestivity(g);
	await HF.optOut(g, 'bob', planID);
	await HF.optOut(g, 'carol', planID);
	await HF.optOut(g, 'dave', planID);
	const alice = await g.ctx.alice.newPage();
	await flakyAnswers(alice, '(?!)'); // hears everything
	await visitTable(alice, g.gameID);
	const end = alice.getByRole('button', { name: 'End the event' });
	await answerNext(alice, /end-event/, 409, 'that was refused');
	await end.click();
	await expect(alice.getByText('that was refused')).toBeVisible();

	// A challenge takes the End button away, and declining it brings the button back.
	const challenge = await HF.act(g, 'alice', planID, 'host-choice', {
		choice: 'challenge_duel',
		target_player_id: g.ids.bob,
		duel_type: 'arms',
		preparation_notes: 'The lawn.',
	});
	expect(challenge.ok(), await challenge.text()).toBeTruthy();
	await expectWaitingOn(alice, ['bob'], 'alice');
	const declined = await HF.act(g, 'bob', planID, 'respond-challenge', { accept: false });
	expect(declined.ok(), await declined.text()).toBeTruthy();

	await expect(end).toBeEnabled();
	await expect(alice.getByText('that was refused')).toHaveCount(0);
});

test('a delay face that landed with its answer lost is shown as handed in, with no line', async ({ browser }) => {
	const g = await CL.seedLiaise(browser, 'prepared');
	track(g.gameID);
	const alice = await deafPage(g.ctx.alice, g.gameID);
	await alice.getByRole('button', { name: 'Pick 3' }).click();
	await loseNext(alice, /submit/);
	await alice.getByRole('button', { name: 'Submit', exact: true }).click();

	// With alice's face in, the game waits on bob, and alice's own locked ballot sits beside the copy.
	await expectWaitingOn(alice, ['bob'], 'alice');
	const ballot = alice.getByRole('group', { name: 'Your locked ballot' });
	await expect(ballot.getByRole('button', { name: 'Your pick 3' })).toHaveAttribute('aria-pressed', 'true');
	await expectNoOfflineLine(alice);
});

/** A liaison at its parting, where bob is the partner and has also won alice's seat by Make Demands. */
async function bothSeatsAtTheParting(upTo: 'keep' | 'parting' = 'parting') {
	const f: MD.MDFixture = { ...(await MD.seedTable()), targetID: 0, demandID: 0, row: 0 };
	const peerOf = async (who: MD.Name) =>
		(
			await MD.call(f.api[who], 'post', `/api/dev/tables/${f.gameID}/assets`, {
				asset_type: 'peer',
				name: `${who}'s confidant`,
				is_main_character: false,
				marginalia: ['trusted go-between'],
			})
		).asset.id as number;
	const [alices, bobs] = [await peerOf('alice'), await peerOf('bob')];

	await MD.runScene(f, 'alice');
	const { plan } = await MD.call(f.api.alice, 'post', `/api/tables/${f.gameID}/prepare-plan`, {
		plan_type: 'clandestinely_liaise',
		target_player_id: f.ids.bob,
		preparer_peer_id: alices,
		partner_peer_id: bobs,
		preparation_notes: 'A quiet word.',
	});
	const delay = (await MD.resolutionOf(f, plan.id)).liaise.delay_reveal_id;
	for (const who of ['alice', 'bob'] as const) {
		await MD.call(f.api[who], 'post', `/api/reveals/${delay}/submit`, { face: 6 });
	}
	f.targetID = plan.id;
	f.row = (await MD.planOf(f, plan.id)).row_number;

	await MD.prepareDemand(f);
	await MD.reachRow(f);
	await MD.rollDemand(f, 'make');
	await MD.draftWants(f, {
		bob: ['perform_steps', 'keep_assets'],
		alice: ['control_leverage', 'keep_or_change_target'],
	});
	await MD.completeDemand(f);
	await MD.startTarget(f);
	const bob = (path: string, data: object = {}) => MD.call(f.api.bob, 'post', `/api/plans/${plan.id}/${path}`, data);
	await MD.call(f.api.alice, 'post', `/api/plans/${plan.id}/demand-retarget`, { keep: true });
	await bob('advance-liaise');
	if (upTo === 'keep') return f;
	for (const asset_id of [bobs, alices]) await bob('keep-secret', { asset_id, text: 'We met by the lake.' });
	for (const target_asset_id of [alices, bobs]) {
		await bob('share-choice', { choice: 'look_at_secret', target_asset_id });
	}
	return f;
}

test('one player at both seats: a parting face that landed unanswered is not carried to the other seat', async ({
	browser,
}) => {
	const f = await bothSeatsAtTheParting();
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	opened.push(ctx);
	await ctx.request.post('/api/dev/login?username=bob');
	const bob = await deafPage(ctx, f.gameID);
	const face = bob.getByRole('button', { name: 'Pick 3' });
	const submit = bob.getByRole('button', { name: 'Submit', exact: true });
	await face.click();
	await loseNext(bob, /redelay-reveal/);
	await submit.click();

	await expect(bob.getByText('1 of 2 submitted.')).toBeVisible();
	await expect(face).toHaveAttribute('aria-pressed', 'false');
	await expect(submit).toBeDisabled();
	await expectNoOfflineLine(bob);
});

// One face never arrived and the next landed with its answer lost. The count has risen, but by which of
// the two the page can't tell, so the pick stays. Tapped again, it is that face for the same seat.
test('one player at both seats: a face left picked after it landed is not sent to the other seat', async ({
	browser,
}) => {
	const f = await bothSeatsAtTheParting();
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	opened.push(ctx);
	await ctx.request.post('/api/dev/login?username=bob');
	const bob = await deafPage(ctx, f.gameID);
	const submit = bob.getByRole('button', { name: 'Submit', exact: true });
	await bob.getByRole('button', { name: 'Pick 3' }).click();
	await dropNext(bob, /redelay-reveal/);
	await submit.click();
	await expect(submit).toBeEnabled({ timeout: 10_000 });
	const four = bob.getByRole('button', { name: 'Pick 4' });
	await four.click();
	await loseNext(bob, /redelay-reveal/);
	await submit.click();
	await expect(bob.getByText('1 of 2 submitted.')).toBeVisible();
	await expect(four).toHaveAttribute('aria-pressed', 'true');
	await expect(submit).toBeEnabled({ timeout: 10_000 });

	// Answered as the first copy was, and the form clears for the second seat.
	await submit.click();
	await expect(four).toHaveAttribute('aria-pressed', 'false');
	await expect(bob.getByText('1 of 2 submitted.')).toBeVisible();
});

test("a lost battle cost's line does not stand over the same player's next payment", async ({ browser }) => {
	const g = await War.seedWarGame(browser, PHONE);
	track(g.gameID);
	// alice alone against bob and carol, so she owes two costs; the others pay what comes before them.
	await War.warAtCostRow(g, { joins: [['carol', 2]], faces: { alice: 2, bob: 3, carol: 1 } });
	const spare = ['holding', 'resource', 'artifact'];
	for (let guard = 0; guard < 6 && (await War.frontPayer(g)) !== 'alice'; guard++) {
		const cost = (await War.warState(g)).outstanding_costs[0];
		const who = War.WHO.find((w) => g.ids[w] === cost.payer_id)!;
		const against = War.WHO.find((w) => g.ids[w] === cost.opponent_id)!;
		const asset = await War.assetNamed(g, `${who}'s ${spare.shift()}`);
		await post(g.ctx[who], `/api/plans/${g.planID}/pay-battle-cost`, {
			opponent_id: g.ids[against],
			choice: 'break_asset',
			marginalia_id: asset.marginalia[0].id,
		});
	}
	const alice = await deafPage(g.ctx.alice, g.gameID);
	const form = alice.getByRole('group', { name: 'Your cost of battle' });
	await form.getByRole('button', { name: 'bob', exact: true }).click();
	await form.locator('.card', { hasText: "alice's holding" }).locator('.m-tap').click();
	await loseNext(alice, /pay-battle-cost/);
	await form.getByRole('button', { name: 'Pay cost' }).click();

	await expect(form.getByRole('button', { name: 'carol', exact: true })).toBeVisible();
	await expect(form.getByRole('button', { name: 'bob', exact: true })).toHaveCount(0);
	await expectNoOfflineLine(alice);
});

// Slow answers. The table shows a move before the move's own answer is in, the form empties, and the player
// starts the next one.

test('a truth answered late leaves the next one being typed, and its saved copy', async ({ browser }) => {
	const t = await twoTruthsOwed(browser);
	const page = await livePage(t.alice.ctx, t.gameID);
	await truthBox(page).fill('The wells are salted.');
	await holdNext(page, /declare-truth/);
	await declare(page).click();
	await expect(page.getByText('1 remaining.')).toBeVisible();
	await expect(truthBox(page)).toHaveValue('');
	const next = 'The bridge at Orrin is down.';
	await truthBox(page).fill(next);
	await releaseLost(page);

	await expect(declare(page)).toBeEnabled();
	await expect(truthBox(page)).toHaveValue(next);
	await reloadTable(page);
	await expect(truthBox(page)).toHaveValue(next);
});

test('a break answered late leaves the next one picked', async ({ browser }) => {
	const t = await twoTruthsOwed(browser, 'break_resource');
	const page = await livePage(t.alice.ctx, t.gameID);
	const tick = (who: string) => page.locator('.card', { hasText: `${who}'s resource` }).getByRole('checkbox');
	const button = page.locator('.plan-form').getByRole('button', { name: /Break resource|…/ });
	await tick('bob').click();
	await holdNext(page, /break-resource/);
	await button.click();
	await expect(page.getByText('1 remaining.')).toBeVisible();
	await tick('carol').click();
	await releaseLost(page);

	await expect(button).toHaveText('Break resource');
	await expect(tick('carol')).toBeChecked();
	await expect(button).toBeEnabled();
});

// The summary is retyped while the answer is out, so the picks stay with it; the note they name is torn by
// the move just taken, so it is no longer a pick.
test('a Chronicle choice answered late keeps the retyped summary and drops the torn note', async ({ browser }) => {
	const g = await CH.seedCHGame(browser, PHONE);
	track(g.gameID);
	await CH.rolledCH(g, ['carol', 'bob'], 'make');
	const alice = await deafPage(g.ctx.alice, g.gameID);
	const option = alice.getByRole('button', { name: 'Break an invoked artifact', exact: true });
	const summary = alice.getByPlaceholder('Describe this beat of the scene');
	const submit = alice.locator('.plan-form').getByRole('button', { name: /Submit choice|…/ });
	await option.click();
	await alice.locator('.card', { hasText: "carol's artifact" }).getByRole('checkbox').click();
	await summary.fill('Her relic crumbles.');
	await holdNext(alice, /\/make-step$/);
	await submit.click();
	await summary.fill('And the hall goes quiet.');
	await releaseLost(alice);

	await expect(alice.getByText('1 of 2 choices remaining')).toBeVisible();
	await expect(submit).toHaveText('Submit choice');
	await expect(summary).toHaveValue('And the hall goes quiet.');
	await expect(option).toHaveAttribute('aria-pressed', 'true');
	await expect(submit).toBeDisabled();
});

test("a secret answered late leaves the other seat's asset picked", async ({ browser }) => {
	const f = await bothSeatsAtTheParting('keep');
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	opened.push(ctx);
	await ctx.addCookies((await f.api.bob.storageState()).cookies);
	const page = await livePage(ctx, f.gameID);
	const step = CL.section(page, 'Secrets we keep');
	const pick = step.locator('.card').first().getByRole('checkbox');
	const button = step.locator('button.primary');
	await pick.click();
	await CL.meetingBox(step).fill('We met by the lake.');
	await holdNext(page, /keep-secret/);
	await button.click();
	// The other seat's turn: its own assets, and an empty box.
	await expect(CL.meetingBox(step)).toHaveValue('');
	await pick.click();
	await CL.meetingBox(step).fill('And again by the mill.');
	await releaseLost(page);

	await expect(button).toHaveText('Keep this secret');
	await expect(pick).toBeChecked();
	await expect(button).toBeEnabled();
});

// Host Festivity draws the host's Makes under the waiting guest's screen, and rebuilds them when the game
// moves to the next guest.

async function hostOwedTwo(browser: Browser) {
	const g = await HF.seedHFGame(browser);
	track(g.gameID);
	const planID = await HF.startFestivity(g);
	await HF.optOut(g, 'bob', planID);
	return { g, planID };
}

const rumor = (page: Page) => ({
	chip: page.getByRole('button', { name: 'Spread a new rumor' }),
	words: page.getByRole('textbox', { name: 'Rumor text' }),
	take: page.getByRole('button', { name: /^Take this Make/ }),
});

test("a host's Make that never arrived keeps its line when the next guest's turn comes up", async ({ browser }) => {
	const { g, planID } = await hostOwedTwo(browser);
	const alice = await deafPage(g.ctx.alice, g.gameID);
	const { chip, words, take } = rumor(alice);
	await chip.click();
	await words.fill('The host waters the wine.');
	await HF.optOut(g, 'carol', planID);
	await dropNext(alice, /host-choice/);
	await take.click();

	await expectWaitingOn(alice, ['dave'], 'alice');
	await expect(alice.getByText(OFFLINE)).toBeVisible();
	await expect(words).toHaveValue('The host waters the wine.');
	await expect(take).toBeEnabled();
});

test("a host's Make still out stays busy across the next guest's turn, and leaves the next pick", async ({
	browser,
}) => {
	const { g, planID } = await hostOwedTwo(browser);
	const alice = await livePage(g.ctx.alice, g.gameID);
	const { chip, words, take } = rumor(alice);
	await chip.click();
	await words.fill('The host waters the wine.');
	await holdNext(alice, /host-choice/);
	await take.click();
	await expect(alice.getByText('1 of 2 taken')).toBeVisible();
	await chip.click();
	const next = 'The band has not been paid.';
	await words.fill(next);
	await HF.optOut(g, 'carol', planID);
	await expect(alice.getByText('1 of 3 taken')).toBeVisible();
	// Dave's card is up too now, with its own Roll: this is the host's button, by its words.
	const button = alice.locator('.choices-section button.primary:not([data-copy-inert])');
	await expect(button).toHaveText('…');
	await expect(button).toBeDisabled();
	await releaseLost(alice);

	await expect(button).toHaveText('Take this Make (2 left)');
	await expect(words).toHaveValue(next);
	await expect(chip).toHaveAttribute('aria-pressed', 'true');
	await expect(button).toBeEnabled();
});

test("a host's line for the Make that failed stands when the one before it shows", async ({ browser }) => {
	const { g } = await hostOwedTwo(browser);
	const alice = await g.ctx.alice.newPage();
	await flakyAnswers(alice, '.');
	const reads = await holdReads(alice, /\/api\/tables\/\d+\/(state|plans)/);
	await visitTable(alice, g.gameID);
	const { chip, words, take } = rumor(alice);
	await chip.click();
	await words.fill('The host waters the wine.');
	reads.arm(true);
	await take.click();
	await expect(words).toHaveCount(0);
	await chip.click();
	await words.fill('The band has not been paid.');
	// The second is sent before the page has seen the first.
	await expect(alice.getByText('0 of 2 taken')).toBeVisible();
	await dropNext(alice, /host-choice/, true);
	await take.click();
	reads.arm(false);
	while (reads.held() > 0) reads.release();
	await expect(alice.getByText('1 of 2 taken')).toBeVisible();
	await releaseLost(alice);

	await expect(alice.getByText(OFFLINE)).toBeVisible();
	await expect(words).toHaveValue('The band has not been paid.');
});

test("a host's refused Make says so, and not once the roll it spoke of is over", async ({ browser }) => {
	const { g, planID } = await hostOwedTwo(browser);
	const alice = await deafPage(g.ctx.alice, g.gameID);
	const { chip, words, take } = rumor(alice);
	await chip.click();
	await words.fill('The host waters the wine.');
	// A refusal that leaves the table as it was keeps its line through the load that follows.
	await answerNext(alice, /host-choice/, 409, 'Not that one.');
	await take.click();
	await expect(take).toBeEnabled();
	await expect(alice.getByText('Not that one.')).toBeVisible();
	// And loses it once a Make lands, here one from another tab.
	const elsewhere = { choice: 'spread_rumor', rumor_text: 'The candles gutter.', step: 0 };
	await post(g.ctx.alice, `/api/plans/${planID}/host-choice`, elsewhere);
	await dropSockets(alice);
	await expect(alice.getByText('1 of 2 taken')).toBeVisible();
	await expect(alice.getByText('Not that one.')).toHaveCount(0);

	// Carol's roll, unheard by the host's page: the server turns the Make down, and the load shows why.
	const rollID = await HF.startRoll(g, 'carol', planID);
	expectFailedRequest({ status: 409, path: /\/api\/plans\/\d+\/host-choice$/ });
	await take.click();
	await expect(alice.getByText('to finish their roll')).toBeVisible();
	await HF.forceRoll(g, rollID, 'make');
	await HF.choose(g, 'carol', planID, { choice: 'spread_rumor', rumor_text: 'The band is unpaid.' });
	await dropSockets(alice);

	await expect(take).toBeEnabled();
	await expect(words).toHaveValue('The host waters the wine.');
	await expect(alice.getByText('a dice roll is in progress')).toHaveCount(0);
});

test("a host's Make that shows before its answer is lost leaves no line over the next", async ({ browser }) => {
	const { g } = await hostOwedTwo(browser);
	const alice = await livePage(g.ctx.alice, g.gameID);
	const { chip, words, take } = rumor(alice);
	await chip.click();
	await words.fill('The host waters the wine.');
	await loseNext(alice, /host-choice/, true);
	await take.click();
	await expect(alice.getByText('1 of 2 taken')).toBeVisible();
	await releaseLost(alice);

	// The button's words come back once the lost answer has been heard.
	await expect(alice.getByRole('button', { name: 'Take this Make (1 left)' })).toBeVisible();
	await expect(alice.getByText(OFFLINE)).toHaveCount(0);
});

test("a guest's opt-out still out stays busy past another guest's choice, and keeps its line", async ({ browser }) => {
	const g = await HF.seedHFGame(browser);
	track(g.gameID);
	const planID = await HF.startFestivity(g);
	const bob = await livePage(g.ctx.bob, g.gameID);
	const optOut = bob.getByRole('button', { name: 'Opt out' });
	await dropNext(bob, /guest-roll/, true);
	await optOut.click();
	// While carol chooses, bob's screen is a copy of hers; then it is his own again.
	await HF.forceRoll(g, await HF.startRoll(g, 'carol', planID), 'make');
	await expectWaitingOn(bob, ['carol'], 'bob');
	await HF.choose(g, 'carol', planID, { choice: 'spread_rumor', rumor_text: 'The band is unpaid.' });
	await expectWaitingOn(bob, ['bob', 'carol', 'dave'], 'bob');
	await expect(optOut).toBeDisabled();
	await releaseLost(bob);

	await expect(bob.getByText(OFFLINE)).toBeVisible();
	await expect(optOut).toBeEnabled();
});

test("a guest's insist still out stays busy past another guest's turn, and keeps its line", async ({ browser }) => {
	const g = await HF.seedHFGame(browser);
	track(g.gameID);
	const planID = await HF.startFestivity(g);
	await HF.forceRoll(g, await HF.startRoll(g, 'bob', planID), 'make');
	await HF.choose(g, 'bob', planID, { choice: 'spread_rumor', rumor_text: 'The host owes money.' });
	const bob = await livePage(g.ctx.bob, g.gameID);
	const insist = bob.locator('.insist-flow button');
	await dropNext(bob, /insist-host-mar/, true);
	await insist.click();
	// Carol's turn takes bob's hold off the screen, and brings it back once she has chosen.
	const rollID = await HF.startRoll(g, 'carol', planID);
	await expect(insist).toHaveCount(0);
	await HF.forceRoll(g, rollID, 'make');
	await HF.choose(g, 'carol', planID, { choice: 'spread_rumor', rumor_text: 'The band is unpaid.' });
	await expect(insist).toBeDisabled();
	await releaseLost(bob);

	await expect(bob.getByText(OFFLINE)).toBeVisible();
	await expect(insist).toBeEnabled();
});
