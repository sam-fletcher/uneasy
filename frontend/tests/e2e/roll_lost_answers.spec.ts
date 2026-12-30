import { test, expect, type BrowserContext, type Page } from './fixtures';
import { afterTwoFrames, cleanupGameAfterEach, visitTable } from './helpers';
import * as ec from './helpers/exchange_courtiers';
import * as sa from './helpers/seek_answers';
import { answerNext, flakyAnswers, loseNext, relayNext, relayedStatus, releaseLost } from './helpers/lost_answer';
import * as duel from './helpers/propose_duel';
import { failableReads, failNext } from './helpers/sockets';

// A roll the page couldn't read, and a move that may cast the dice, lost or refused. Seek Answers and
// Exchange Courtiers are only the vehicles.

// ws/rollReads.ts's ROLL_FETCH_TRIES: how many asks fail before the page stops asking for the roll itself.
const ROLL_FETCH_TRIES = 3;

const track = cleanupGameAfterEach();
const opened: BrowserContext[] = [];
test.afterEach(async () => {
	for (const c of opened.splice(0)) await c.close().catch(() => {});
});
ec.closeContextsAfterEach();
duel.cleanupDuelsAfterEach();

const rollStep = (p: Page) => p.getByRole('region', { name: 'Dice roll' });

test("a roll whose every fetch failed fills in by itself, with its roller's dice", async ({ browser }) => {
	const t = await sa.setUp(browser, track, opened);
	await failableReads(t.bob.page, /\/api\/rolls\/\d+$/);
	await sa.openTables(t);
	await failNext(t.bob.page, ROLL_FETCH_TRIES);
	const res = await t.alice.ctx.request.post(`/api/plans/${t.planID}/seek-cast-roll`, {
		data: { research: 'Account books.', learned: 'A thing.' },
	});
	expect(res.ok(), await res.text()).toBeTruthy();

	await expect(rollStep(t.bob.page)).toContainText('rolls two dice', { timeout: 15_000 });
});

test('a cast whose answer is lost on a silent socket gives way to its roll', async ({ browser }) => {
	const t = await sa.setUp(browser, track, opened);
	const page = t.alice.page;
	await flakyAnswers(page, '.'); // the page hears nothing on its socket
	await sa.openTables(t);
	await sa.methodsField(page).fill('Account books.');
	await sa.learnedField(page).fill('A thing.');
	await loseNext(page, /seek-cast-roll/);
	await page.getByRole('button', { name: 'Post & open the roll', exact: true }).click();

	// Well inside the 45 s the silence watch takes to notice a dead socket.
	await expect(rollStep(page)).toContainText('rolls two dice', { timeout: 15_000 });
	await expect(sa.methodsField(page)).toHaveCount(0);
	await expect(page.getByText('Could not reach the server')).toHaveCount(0);
});

// The other order: the socket brings the roll while the cast's answer is still out, and the form is gone by
// the time the call fails.
test('a cast that fails after its roll arrived leaves no line over it', async ({ browser }) => {
	const t = await sa.setUp(browser, track, opened);
	const page = t.alice.page;
	await flakyAnswers(page, '');
	await sa.openTables(t);
	await sa.methodsField(page).fill('Account books.');
	await sa.learnedField(page).fill('A thing.');
	await loseNext(page, /seek-cast-roll/, true);
	await page.getByRole('button', { name: 'Post & open the roll', exact: true }).click();
	await expect(rollStep(page)).toContainText('rolls two dice', { timeout: 15_000 });
	await expect(sa.methodsField(page)).toHaveCount(0);

	const reread = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith(`/tables/${t.gameID}/state`));
	await releaseLost(page);
	await reread; // the failure has reached the page
	await expect(page.getByText('Could not reach the server')).toHaveCount(0);
});

// The step has moved on under the refusal: the load finds the roll, and the form's words go with the form.
test('a cast refused because another device made it gives way to the roll, its refusal with it', async ({
	browser,
}) => {
	const t = await sa.setUp(browser, track, opened);
	const page = t.alice.page;
	await flakyAnswers(page, '.');
	await sa.openTables(t);
	await sa.methodsField(page).fill('Account books.');
	await sa.learnedField(page).fill('A thing.');
	await relayNext(page, /seek-cast-roll/, async () => {
		const res = await t.alice.ctx.request.post(`/api/plans/${t.planID}/seek-cast-roll`, {
			data: { research: 'Elsewhere.', learned: 'Another thing.' },
		});
		expect(res.ok(), await res.text()).toBeTruthy();
	});
	await page.getByRole('button', { name: 'Post & open the roll', exact: true }).click();

	await expect(rollStep(page)).toContainText('rolls two dice', { timeout: 15_000 });
	expect(relayedStatus(page)).toBe(409);
	await expect(page.getByText('the dice have already been cast')).toHaveCount(0);
});

/** Presses `button` with its request failing as `status`, and returns once the page has loaded the table
 *  again, the failure's words still up. */
async function pressAndFail(page: Page, gameID: number, button: string, pattern: RegExp, status: number) {
	const reread = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith(`/tables/${gameID}/state`));
	const error = `Turned away (${status}).`;
	await answerNext(page, pattern, status, error);
	await page.getByRole('button', { name: button }).click();
	await expect(page.getByText(error)).toBeVisible();
	await reread;
	// Nothing on screen marks the end of a load that changes nothing.
	await page.waitForTimeout(500);
	await expect(page.getByText(error)).toBeVisible();
}

const card = (page: Page, name: string) => page.locator('.card', { hasText: name }).getByRole('checkbox');
const PHONE = { viewport: { width: 375, height: 900 } };

test("a fair trade offer that fails keeps the target's pick", async ({ browser }) => {
	const g = await ec.seedECGame(browser, PHONE);
	track(g.gameID);
	await ec.runScene(g);
	await ec.resolveEC(g, await ec.prepareEC(g));
	const page = await g.ctx.bob.newPage();
	await visitTable(page, g.gameID);
	await card(page, ec.PEER.alice).click();

	for (const status of [409, 500]) {
		await pressAndFail(page, g.gameID, 'Propose trade', /fair-trade/, status);
		await expect(card(page, ec.PEER.alice)).toBeChecked();
	}
	await page.getByRole('button', { name: 'Propose trade' }).click();
	// The offer's own button reads "…" while it is out, so wait for the screen after it.
	await expect(page.getByRole('button', { name: /^Accept/ })).toBeDisabled();
	await expect(page.getByRole('button', { name: 'Propose trade' })).toHaveCount(0);
});

// The offer and the answer to it are different players' moves (ExchangeCourtiersPanel's `step`).
test('a trade offer whose answer is lost after it landed leaves no line over the next step', async ({ browser }) => {
	const g = await ec.seedECGame(browser, PHONE);
	track(g.gameID);
	await ec.runScene(g);
	await ec.resolveEC(g, await ec.prepareEC(g));
	const page = await g.ctx.bob.newPage();
	await flakyAnswers(page, '.'); // the reload is how bob learns that the offer landed
	await visitTable(page, g.gameID);
	await card(page, ec.PEER.alice).click();
	await loseNext(page, /fair-trade/);
	await page.getByRole('button', { name: 'Propose trade' }).click();

	// Now a copy of alice's decision.
	await expect(page.getByRole('button', { name: /^Accept/ })).toBeDisabled();
	await expect(page.getByText('Could not reach the server')).toHaveCount(0);
});

test('an answer to an offer that has since changed says so over the new offer', async ({ browser }) => {
	const g = await ec.seedECGame(browser, PHONE);
	track(g.gameID);
	await ec.runScene(g);
	const planID = await ec.prepareEC(g);
	await ec.resolveEC(g, planID);
	await ec.offerTrade(g, planID);
	const { assets } = await (await g.ctx.alice.request.get(`/api/tables/${g.gameID}/assets`)).json();
	const other = (assets as { id: number; owner_id: number; is_main_character: boolean }[]).find(
		(a) => a.owner_id === g.ids.alice && a.is_main_character,
	)!;
	const page = await g.ctx.alice.newPage();
	await flakyAnswers(page, '');
	await visitTable(page, g.gameID);
	await relayNext(page, /fair-trade/, async () => {
		const res = await g.ctx.bob.request.post(`/api/plans/${planID}/fair-trade`, {
			data: { action: 'offer', offered_asset_id: other.id },
		});
		expect(res.ok(), await res.text()).toBeTruthy();
	});
	const reread = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith(`/tables/${g.gameID}/state`));
	await page.getByRole('button', { name: /^Accept/ }).click();

	await reread;
	expect(relayedStatus(page)).toBe(409);
	// Nothing on screen marks the end of the load.
	await page.waitForTimeout(500);
	await expect(page.getByText('the fair trade offer has changed')).toBeVisible();
});

test("a re-aim that fails keeps the preparer's picks", async ({ browser }) => {
	const g = await ec.seedECGame(browser, PHONE);
	track(g.gameID);
	await ec.runScene(g);
	const planID = await ec.prepareEC(g);
	const tear = await g.ctx.bob.request.post('/api/dev/tear-marginalia', {
		data: { asset_id: g.peers.bob, position: 1, player_id: g.ids.bob },
	});
	expect(tear.ok(), await tear.text()).toBeTruthy();
	await ec.resolveEC(g, planID);
	const page = await g.ctx.alice.newPage();
	await visitTable(page, g.gameID);
	await page.getByRole('button', { name: 'carol', exact: true }).click();
	await card(page, ec.PEER.carol).click();

	for (const status of [409, 500]) {
		await pressAndFail(page, g.gameID, 'Re-aim this plan', /reaim/, status);
		await expect(card(page, ec.PEER.carol)).toBeChecked();
	}
	await page.getByRole('button', { name: 'Re-aim this plan' }).click();
	// The button reads "…" while the re-aim is out, so wait for the panel that holds it to go.
	await expect(page.locator('.reaim')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Re-aim this plan' })).toHaveCount(0);
});

// A re-aim's 400 is a pick that is no longer offered, which reloads nothing by itself (tableBehind.ts).
test('a re-aim turned down as a bad pick reads the plans and assets again', async ({ browser }) => {
	const g = await ec.seedECGame(browser, PHONE);
	track(g.gameID);
	await ec.runScene(g);
	const planID = await ec.prepareEC(g);
	const tear = await g.ctx.bob.request.post('/api/dev/tear-marginalia', {
		data: { asset_id: g.peers.bob, position: 1, player_id: g.ids.bob },
	});
	expect(tear.ok(), await tear.text()).toBeTruthy();
	await ec.resolveEC(g, planID);
	const page = await g.ctx.alice.newPage();
	await visitTable(page, g.gameID);
	await page.getByRole('button', { name: 'carol', exact: true }).click();
	await card(page, ec.PEER.carol).click();

	await answerNext(page, /reaim/, 400, 'That is not one of the choices.');
	const reads = ['plans', 'assets'].map((what) =>
		page.waitForResponse((r) => new URL(r.url()).pathname.endsWith(`/tables/${g.gameID}/${what}`)),
	);
	// The panel reads its own choices again too, and the line has to outlast that.
	const reread = page.waitForResponse((r) => /\/reaim$/.test(r.url()) && r.request().method() === 'GET');
	await page.getByRole('button', { name: 'Re-aim this plan' }).click();
	await Promise.all([...reads, reread]);
	await afterTwoFrames(page);
	await expect(page.getByText('That is not one of the choices.')).toBeVisible();
});

// The answer to bob's respond is lost after it landed: the page is on the next bout, which is his to open,
// with nothing of the old one left on it.
test('a bout answer lost after it landed leaves no line and no pick on the next bout', async ({ browser }) => {
	const g = await duel.duelWithDice(browser, 'bobWins', { alice: 2, bob: 2 }, PHONE);
	const opened = await duel.declare(g, 'alice', g.aliceStake, duel.aliceCall(g, false));
	expect(opened.ok(), await opened.text()).toBeTruthy();
	const page = await g.ctx.bob.newPage();
	await flakyAnswers(page, '');
	await visitTable(page, g.gameID);
	await duel.section(page, 'Bout 1 of 2').locator('.stake-line.pick', { hasText: 'Bob Peer 1' }).click();
	await loseNext(page, /bout-respond/, true);
	await page.getByRole('button', { name: 'Respond' }).click();
	const next = duel.section(page, 'Bout 2 of 2');
	await expect(next).toBeVisible({ timeout: 15_000 });

	await releaseLost(page);
	// Named for what it does again, so the call is over.
	const declare = next.getByRole('button', { name: 'Declare' });
	await expect(declare).toBeDisabled();
	await expect(page.getByText('Could not reach the server')).toHaveCount(0);
});
