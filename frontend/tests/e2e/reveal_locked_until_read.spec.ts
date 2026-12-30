import { test, expect, type Page } from './fixtures';
import type { Locator } from '@playwright/test';
import { animationsDone, cleanupGameAfterEach, visitTable } from './helpers';
import { shot } from './helpers/fadeAudit';
import { failableReads, holdReads } from './helpers/sockets';
import * as liaise from './helpers/clandestinely_liaise';
import { section } from './helpers/clandestinely_liaise';
import { closeContextsAfterEach, declareWar, revealFaces, runScene, seedWarGame } from './helpers/make_war';

// A reveal's form (the delay vote, the parting) is drawn at once, from the page's first load, and it
// answers for nothing it has not yet read: while the first GET /api/reveals/:id is out it is the same
// form, every tile and Submit disabled, with no count, no ballot and no "Submitted". When the read
// answers, the same elements unlock in place (or light up, for someone who has submitted already).
//
// The read is held back with `holdReads` (helpers/sockets.ts): the form is looked at while it is
// held, so a page that draws nothing until the answer, or that draws a claim from nothing, fails here.

const PHONE = { width: 375, height: 812 };
/** The widget's read of its reveal. POSTs (a submit) end in /submit, so they are not held. */
const READ = /\/reveals\/\d+$/;

const track = cleanupGameAfterEach();
closeContextsAfterEach();
liaise.closeContextsAfterEach();

/**
 * The form is drawn and locked: every tile, "Part ways" where asked, and Submit are disabled, nothing is
 * picked, and no count, waiting note or "Submitted" is told. Asserted while the read is held.
 */
async function expectLocked(page: Page, form: Locator, partWays: boolean) {
	for (let face = 1; face <= 6; face++) {
		await expect(form.getByRole('button', { name: `Pick ${face}`, exact: true }), `tile ${face}`).toBeDisabled();
	}
	if (partWays) {
		await expect(form.getByRole('button', { name: 'Part ways', exact: true })).toBeDisabled();
	}
	await expect(form.getByRole('button', { name: 'Submit', exact: true })).toBeDisabled();
	await expect(form.locator('.face-row [aria-pressed="true"]'), 'nothing picked').toHaveCount(0);
	await expect(form.getByRole('button', { name: /Submitted/ }), 'no "Submitted"').toHaveCount(0);
	await expect(
		form.getByText(/submitted\.|submissions\s+in|Your\s+locked\s+ballot/),
		'no count, no ballot',
	).toHaveCount(0);
	await expect(page.getByText('Loading reveal'), 'no loading line').toHaveCount(0);
}

/**
 * Opens a table whose first reveal read is held. `visitTable` waits for every read to answer, and a held read
 * never does, so this goes to the page and waits for the table to draw, not for its reads.
 */
async function openTableWithHeldRead(page: Page, gameID: number): Promise<void> {
	// eslint-disable-next-line no-restricted-syntax -- a read held on purpose never answers, so tableDrawn would wait for it
	await page.goto(`/table/${gameID}`);
	await expect(page.getByRole('navigation', { name: 'Players' }).getByRole('button').first()).toBeVisible();
	await expect(page.locator('.center-message', { hasText: 'Loading…' })).toHaveCount(0);
}

test("a delay vote's form is drawn at once, locked, and unlocks in place when its first read answers", async ({
	browser,
}) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await runScene(g);
	await declareWar(g);
	const bob = await g.ctx.bob.newPage();
	const reads = await holdReads(bob, READ);
	reads.arm(true);
	await openTableWithHeldRead(bob, g.gameID);

	const vote = bob.locator('.war-area');
	const pick = vote.getByRole('button', { name: 'Pick 2', exact: true });
	await expect.poll(() => reads.held(), 'the first read is out and held').toBeGreaterThan(0);
	await animationsDone(bob);
	await shot(bob, 'war-vote-first-read-held');
	await expectLocked(bob, vote, false);

	// A tap, and a keyboard press, before the read answers: neither picks a face.
	await pick.click({ force: true });
	await pick.focus();
	await bob.keyboard.press('Enter');

	reads.arm(false);
	while (reads.held() > 0) reads.release();
	await expect(pick, 'the tiles unlock').toBeEnabled();
	await expect(vote.locator('.face-row [aria-pressed="true"]'), 'the early tap picked nothing').toHaveCount(0);
	await expect(vote.getByRole('button', { name: 'Submit', exact: true })).toBeDisabled();

	await pick.click();
	await expect(pick).toHaveAttribute('aria-pressed', 'true');
	const posted = bob.waitForResponse(
		(r) => r.request().method() === 'POST' && /\/api\/reveals\/\d+\/submit$/.test(new URL(r.url()).pathname),
	);
	await vote.getByRole('button', { name: 'Submit', exact: true }).click();
	expect((await posted).status(), 'the vote is sent').toBe(200);
	// Once bob is in, the page draws the first waiting seat's ballot, empty, with bob's own locked ballot beside it.
	const own = vote.getByRole('group', { name: 'Your locked ballot' });
	await expect(own.getByRole('button', { name: 'Your pick 2' })).toHaveAttribute('aria-pressed', 'true');
	await animationsDone(bob);
	await shot(bob, 'war-vote-answered');
});

test('a reload by someone who has already submitted: locked and claiming nothing, then their own pick lit in their locked ballot', async ({
	browser,
}) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await runScene(g);
	await declareWar(g);
	await revealFaces(g, { bob: 2 });
	const bob = await g.ctx.bob.newPage();
	const reads = await holdReads(bob, READ);
	reads.arm(true);
	await openTableWithHeldRead(bob, g.gameID);

	const vote = bob.locator('.war-area');
	await expect.poll(() => reads.held(), 'the first read is out and held').toBeGreaterThan(0);
	// The server already holds bob's face, but the page has not read it yet: it says nothing of it.
	await expectLocked(bob, vote, false);

	reads.arm(false);
	while (reads.held() > 0) reads.release();
	// Bob is done, so the page draws the first waiting seat's ballot (empty), and his own pick is lit in his locked ballot.
	const own = vote.getByRole('group', { name: 'Your locked ballot' });
	await expect(own.getByRole('button', { name: 'Your pick 2' })).toHaveAttribute('aria-pressed', 'true');
	await expect(vote.locator('[aria-pressed="true"]'), 'only the locked ballot shows a pick').toHaveCount(1);
});

test('a first read that fails leaves the form locked with the error line, and unlocks when the retry succeeds', async ({
	browser,
}) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await runScene(g);
	await declareWar(g);
	const bob = await g.ctx.bob.newPage();
	// The retry is a timer: the page's clock is the test's, so the retry's few seconds cost no real time.
	await bob.clock.install();
	await failableReads(bob, READ);
	// The first read of the reveal fails; every later one is served.
	await bob.addInitScript(() => {
		(window as unknown as { __failLeft: number }).__failLeft = 1;
	});
	await visitTable(bob, g.gameID);

	const vote = bob.locator('.war-area');
	const pick = vote.getByRole('button', { name: 'Pick 2', exact: true });
	await expect(vote.getByText(/Could\s+not\s+reach\s+the\s+server/), 'the failed read is said').toBeVisible({
		timeout: 10_000,
	});
	await expectLocked(bob, vote, false);

	await bob.clock.runFor(4000); // the retry falls due, and this time it answers
	await expect(pick, 'the retry unlocks the tiles').toBeEnabled({ timeout: 15_000 });
	await expect(vote.getByText(/Could\s+not\s+reach\s+the\s+server/), 'the error goes with the retry').toHaveCount(0);
});

test("a parting's form is drawn at once, locked, and offers 'Part ways' once its first read answers", async ({
	browser,
}) => {
	const g = await liaise.seedLiaise(browser, 'redelay');
	track(g.gameID);
	const bob = await g.ctx.bob.newPage();
	const reads = await holdReads(bob, READ);
	reads.arm(true);
	await openTableWithHeldRead(bob, g.gameID);

	const parting = section(bob, 'When will I see you again?');
	const partWays = parting.getByRole('button', { name: 'Part ways', exact: true });
	await expect.poll(() => reads.held(), 'the first read is out and held').toBeGreaterThan(0);
	await animationsDone(bob);
	await shot(bob, 'parting-first-read-held');
	await expectLocked(bob, parting, true);

	await partWays.click({ force: true });

	reads.arm(false);
	while (reads.held() > 0) reads.release();
	await expect(partWays, 'the chip unlocks').toBeEnabled();
	await expect(parting.locator('[aria-pressed="true"]'), 'the early tap picked nothing').toHaveCount(0);

	await partWays.click();
	await expect(partWays).toHaveAttribute('aria-pressed', 'true');
	const posted = bob.waitForResponse(
		(r) => r.request().method() === 'POST' && /\/api\/plans\/\d+\/redelay-reveal$/.test(new URL(r.url()).pathname),
	);
	await parting.getByRole('button', { name: 'Submit', exact: true }).click();
	expect((await posted).status(), 'the parting is sent').toBe(200);
	const own = parting.getByRole('group', { name: 'Your locked ballot' });
	await expect(own.getByRole('button', { name: 'Your pick: part ways' })).toHaveAttribute('aria-pressed', 'true');
	await animationsDone(bob);
	await shot(bob, 'parting-answered');
});

// The same two screens once the read has answered at once, for the before-and-after pictures: nothing about
// them may change. Not held, so the form unlocks on its own.
test('the delay vote, drawn once its read has answered', async ({ browser }) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await runScene(g);
	await declareWar(g);
	const bob = await g.ctx.bob.newPage();
	await visitTable(bob, g.gameID);
	const pick = bob.locator('.war-area').getByRole('button', { name: 'Pick 2', exact: true });
	await expect(pick).toBeEnabled({ timeout: 10_000 });
	await animationsDone(bob);
	await shot(bob, 'war-vote-read-answered');
});

test('the parting, drawn once its read has answered', async ({ browser }) => {
	const g = await liaise.seedLiaise(browser, 'redelay');
	track(g.gameID);
	const bob = await g.ctx.bob.newPage();
	await visitTable(bob, g.gameID);
	const partWays = section(bob, 'When will I see you again?').getByRole('button', { name: 'Part ways', exact: true });
	await expect(partWays).toBeEnabled({ timeout: 10_000 });
	await animationsDone(bob);
	await shot(bob, 'parting-read-answered');
});
