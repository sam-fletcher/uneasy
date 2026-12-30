import { test, expect, type Browser, type Page } from './fixtures';
import type { Locator } from '@playwright/test';
import { afterTwoFrames, cleanupGameAfterEach, visitTable } from './helpers';
import { answerNext, dropNext, flakyAnswers, loseNext, OFFLINE } from './helpers/lost_answer';
import { closeContextsAfterEach, declareWar, runScene, seedWarGame } from './helpers/make_war';
import * as Duel from './helpers/propose_duel';

// A reveal and a duel read their own state again when a move fails, and a war's panel reads its war above its
// delay vote. With no connection those reads fail too, and they must not say the same thing twice: one line,
// beside the button that failed. A read that fails with no move behind it, or for another reason than the
// move did, still says so.
//
// "No connection" here is the move's POST failing and every read of the panel's own state failing. The rest
// of the table loads, so a resync brings the panel back once its reads are let through.

const PHONE = { width: 375, height: 812 };
const REFUSED = 'that was refused';

const track = cleanupGameAfterEach();
closeContextsAfterEach();
Duel.cleanupDuelsAfterEach();

type Reads = { __cut: string; __failed: string[]; __broken: string; __out: number };

/** Lets a test fail GETs from inside the page, as with no network. Set up before the page loads. */
const cuttableReads = (page: Page) =>
	page.addInitScript(() => {
		const w = window as unknown as Reads;
		w.__cut = '';
		w.__failed = [];
		w.__broken = '';
		w.__out = 0;
		const real = window.fetch.bind(window);
		window.fetch = (input, init) => {
			const url = input instanceof Request ? input.url : String(input);
			if ((init?.method ?? 'GET') !== 'GET') return real(input, init);
			if (w.__cut && new RegExp(w.__cut).test(url)) {
				w.__failed.push(url);
				return Promise.reject(new TypeError('Failed to fetch'));
			}
			if (w.__broken && new RegExp(w.__broken).test(url)) {
				return Promise.resolve(new Response(JSON.stringify({ error: 'that could not be read' }), { status: 500 }));
			}
			// Counted until the whole answer is here, for `allRead`.
			w.__out++;
			return real(input, init)
				.then(async (res) => {
					await res.clone().blob();
					return res;
				})
				.finally(() => void w.__out--);
		};
	});

/** From now on every GET matching `reads` fails, and no other. */
const cut = (page: Page, reads: RegExp) =>
	page.evaluate((source) => {
		const w = window as unknown as Reads;
		w.__cut = source;
		w.__failed = [];
	}, reads.source);
const restore = (page: Page) => page.evaluate(() => void ((window as unknown as Reads).__cut = ''));

/** Waits until no read is still out, and what the last one said is drawn. A good read left out would answer
 *  after a later cut, and clear the line of the read that failed after it. A line that is gone, or still up,
 *  does not say that every read is in. */
async function allRead(page: Page) {
	await expect.poll(() => page.evaluate(() => (window as unknown as Reads).__out), 'reads still out').toBe(0);
	await afterTwoFrames(page);
}

/** Waits until a read matching each of `reads` has failed since the last `cut`, and the page has drawn it. */
async function failedToRead(page: Page, ...reads: RegExp[]) {
	for (const read of reads) {
		await expect
			.poll(() => page.evaluate(() => (window as unknown as Reads).__failed), `a failed ${read.source}`)
			.toContainEqual(expect.stringMatching(read));
	}
	await afterTwoFrames(page);
}

/** The page's next POST to `pattern` is kept in the page, unsent, until `failHeld` fails it as with no network. */
const holdNext = (page: Page, pattern: RegExp) =>
	page.evaluate((p) => {
		const real = window.fetch;
		window.fetch = (input, init) => {
			const url = input instanceof Request ? input.url : String(input);
			if (init?.method !== 'POST' || !new RegExp(p).test(url)) return real.call(window, input, init);
			window.fetch = real;
			return new Promise((_, reject) => {
				(window as unknown as { __failHeld: () => void }).__failHeld = () => reject(new TypeError('Failed to fetch'));
			});
		};
	}, pattern.source);
const failHeld = (page: Page) => page.evaluate(() => (window as unknown as { __failHeld: () => void }).__failHeld());

const dispatch = (page: Page, event: string, detail?: object) =>
	page.evaluate(([e, d]) => void window.dispatchEvent(new CustomEvent(e as string, { detail: d })), [event, detail]);

/** Taps `button` with the move held, and checks that no line is left up while it is out. Then fails it. */
async function triedAgain(page: Page, post: RegExp, button: Locator) {
	await holdNext(page, post);
	await button.click();
	await expect(button, 'the move is out').toHaveCount(0);
	await expect(page.getByText(OFFLINE), 'the line goes when the player tries again').toHaveCount(0);
	await failHeld(page);
	await expect(button).toBeEnabled({ timeout: 10_000 });
}

// ── The reveal ─────────────────────────────────────────────────────────────

/** Bob's page at a war's delay vote. */
async function atTheVote(browser: Browser) {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await runScene(g);
	await declareWar(g);
	const page = await g.ctx.bob.newPage();
	await flakyAnswers(page, '.');
	await cuttableReads(page);
	await visitTable(page, g.gameID);
	const vote = page.locator('.war-area');
	const pick = vote.getByRole('button', { name: 'Pick 2', exact: true });
	const submit = vote.getByRole('button', { name: 'Submit', exact: true });
	await pick.click();
	await allRead(page);
	return { page, vote, pick, submit };
}

const SUBMIT = /\/reveals\/\d+\/submit/;
const REVEAL = /\/reveals\/\d+$/;
const WAR = /\/war-state$/;
const BOTH = /\/(war-state|reveals\/\d+)$/;

test('a face that fails with no connection says so once, until it is tried again or turns out to be in', async ({
	browser,
}) => {
	const { page, vote, pick, submit } = await atTheVote(browser);
	const offline = page.getByText(OFFLINE);
	const beside = vote.locator('.choices-section').getByText(OFFLINE);

	await cut(page, BOTH);
	await dropNext(page, SUBMIT);
	await submit.click();
	await failedToRead(page, WAR, REVEAL);
	await expect(submit).toBeEnabled({ timeout: 10_000 });
	await expect(offline).toHaveCount(1);
	await expect(beside, 'beside the button').toHaveCount(1);
	await expect(pick).toHaveAttribute('aria-pressed', 'true');

	await triedAgain(page, SUBMIT, submit);
	await expect(offline).toHaveCount(1);

	// This one lands, and only its answer is lost. The line goes once the page has read that the face is in:
	// bob, who owes nothing now, then sees alice's ballot with his own told beside it.
	await loseNext(page, SUBMIT);
	await submit.click();
	await expect(offline).toHaveCount(1);
	await restore(page);
	await dispatch(page, 'uneasy:table.resynced');
	await expect(vote.getByRole('group', { name: 'Your locked ballot' })).toBeVisible({ timeout: 10_000 });
	await expect(offline).toHaveCount(0);
});

test("a delay vote's reads that fail on their own say so once, and beside a refusal", async ({ browser }) => {
	const { page, vote, pick, submit } = await atTheVote(browser);
	const offline = page.getByText(OFFLINE);
	const readAgain = () => dispatch(page, 'uneasy:table.resynced');
	const readBack = async () => {
		await restore(page);
		await readAgain();
		await allRead(page);
	};

	// Both of the panel's reads, then each alone.
	for (const [pattern, ...reads] of [
		[BOTH, WAR, REVEAL],
		[REVEAL, REVEAL],
		[WAR, WAR],
	]) {
		await cut(page, pattern);
		await readAgain();
		await failedToRead(page, ...reads);
		await expect(offline, pattern.source).toHaveCount(1);
		await readBack();
		await expect(offline, pattern.source).toHaveCount(0);
	}

	// The war's read failing alone: its line waits while a face is out, and gives way to the button's.
	await cut(page, WAR);
	await readAgain();
	await expect(offline).toHaveCount(1);
	await triedAgain(page, SUBMIT, submit);
	await expect(offline).toHaveCount(1);
	await expect(vote.locator('.choices-section').getByText(OFFLINE), 'beside the button').toHaveCount(1);

	// Other words than the read's: both are said, whichever read is down.
	for (const pattern of [WAR, REVEAL]) {
		await readBack();
		await cut(page, pattern);
		await answerNext(page, SUBMIT, 409, REFUSED);
		await submit.click();
		await failedToRead(page, pattern);
		await expect(submit).toBeEnabled({ timeout: 10_000 });
		await expect(page.getByText(REFUSED), pattern.source).toHaveCount(1);
		await expect(offline, pattern.source).toHaveCount(1);
	}

	// Two reads failing in different words: both are said.
	await readBack();
	await cut(page, REVEAL);
	await page.evaluate((source) => void ((window as unknown as Reads).__broken = source), WAR.source);
	await readAgain();
	await failedToRead(page, REVEAL);
	await expect(page.getByText('that could not be read')).toHaveCount(1);
	await expect(offline).toHaveCount(1);
	await expect(pick).toHaveAttribute('aria-pressed', 'true');
});

// ── The duel ───────────────────────────────────────────────────────────────

/** A duel open at its stakes, alice with two peers and bob with one, and alice's page at it. */
async function atTheDuel(browser: Browser, stake = false) {
	const g = await Duel.seedDuel(browser, { viewport: PHONE });
	const first = await Duel.addPeer(g, 'alice', 'Alice Peer');
	await Duel.addPeer(g, 'alice', 'Alice Second');
	const theirs = await Duel.addPeer(g, 'bob', 'Bob Peer');
	await Duel.openDuel(g);
	if (stake) {
		expect((await Duel.selectStakes(g, 'alice', [first])).ok()).toBeTruthy();
		expect((await Duel.selectStakes(g, 'bob', [theirs])).ok()).toBeTruthy();
	}
	const page = await g.ctx.alice.newPage();
	await flakyAnswers(page, '.');
	await cuttableReads(page);
	await visitTable(page, g.gameID);
	return { g, page };
}

const STAKE = /\/select-stakes/;
const DUEL = /\/duel-state$/;

/** A move refused for a reason of its own while the duel can't be read: both are said. */
async function refusedToo(page: Page, post: RegExp, button: Locator) {
	await answerNext(page, post, 409, REFUSED);
	await button.click();
	await expect(page.getByText(REFUSED)).toHaveCount(1);
	await expect(button).toBeEnabled({ timeout: 10_000 });
	await expect(page.getByText(OFFLINE), "the read's line, beside the refusal").toHaveCount(1);
}

test('a stake that fails with no connection says so once, beside its button', async ({ browser }) => {
	const { page } = await atTheDuel(browser);
	const offline = page.getByText(OFFLINE);
	const stakes = Duel.section(page, 'The stakes');
	const card = stakes.locator('.card', { hasText: 'Alice Peer' }).getByRole('checkbox');
	const commit = stakes.getByRole('button', { name: 'Commit 1 stake' });
	await card.click();

	await cut(page, DUEL);
	await dropNext(page, STAKE);
	await commit.click();
	await failedToRead(page, DUEL);
	await expect(commit).toBeEnabled({ timeout: 10_000 });
	await expect(offline).toHaveCount(1);
	await expect(stakes.getByText(OFFLINE), 'beside the button').toHaveCount(1);
	await expect(card).toBeChecked();

	await triedAgain(page, STAKE, commit);
	await expect(stakes.getByText(OFFLINE)).toHaveCount(1);

	// Lands, answer lost: gone once the stake is read, and alice then sees bob's side of the step.
	await loseNext(page, STAKE);
	await commit.click();
	await expect(offline).toHaveCount(1);
	await restore(page);
	await dispatch(page, 'uneasy:table_behind');
	await expect(page.getByText(/You've\s+staked\s+1\s+asset\./)).toBeVisible({ timeout: 10_000 });
	await expect(offline).toHaveCount(0);
});

test('a stake seen to be in leaves a later failed read its own line', async ({ browser }) => {
	const { g, page } = await atTheDuel(browser);
	const offline = page.getByText(OFFLINE);
	const stakes = Duel.section(page, 'The stakes');
	await stakes.locator('.card', { hasText: 'Alice Peer' }).getByRole('checkbox').click();

	// The stake lands with its answer lost. The duel can be read and the table can't, so the step is not drawn
	// afresh: the failed move's line is still held, unshown, with the stake now in.
	const tables = /\/api\/tables\//;
	const inNow = stakes.getByText(/You've\s+staked\s+1\s+asset\./);
	await cut(page, tables);
	await loseNext(page, STAKE);
	await stakes.getByRole('button', { name: 'Commit 1 stake' }).click();
	await expect(inNow).toBeVisible({ timeout: 10_000 });
	await expect(offline).toHaveCount(0);

	// The table stays down: a load would rebuild the step, and the held line with it.
	await cut(page, new RegExp(`${tables.source}|${DUEL.source}`));
	await dispatch(page, 'uneasy:duel.stakes_selected', { plan_id: g.planID });
	await failedToRead(page, DUEL);
	await expect(offline).toHaveCount(1);
	await expect(inNow).toBeVisible();
});

test('a duel read that fails on its own says so, and beside a refusal', async ({ browser }) => {
	const { g, page } = await atTheDuel(browser);
	const offline = page.getByText(OFFLINE);
	const stakes = Duel.section(page, 'The stakes');
	const readAgain = () => dispatch(page, 'uneasy:duel.stakes_selected', { plan_id: g.planID });

	await cut(page, DUEL);
	await readAgain();
	await expect(offline).toHaveCount(1);
	await restore(page);
	await readAgain();
	await expect(offline).toHaveCount(0);

	await stakes.locator('.card', { hasText: 'Alice Peer' }).getByRole('checkbox').click();
	const commit = stakes.getByRole('button', { name: 'Commit 1 stake' });
	await cut(page, DUEL);
	await answerNext(page, STAKE, 409, REFUSED);
	await commit.click();
	await failedToRead(page, DUEL);
	await expect(commit).toBeEnabled({ timeout: 10_000 });
	await expect(stakes.getByText(REFUSED)).toHaveCount(1);
	await expect(offline).toHaveCount(1);
});

test('a duellist pick that fails with no connection says so once, and the read still speaks after Cancel', async ({
	browser,
}) => {
	const { page } = await atTheDuel(browser);
	const offline = page.getByText(OFFLINE);
	await page.getByRole('button', { name: 'Send someone else' }).click();
	await Duel.section(page, 'Who fights').locator('.card', { hasText: 'Alice Second' }).getByRole('checkbox').click();
	const confirm = page.getByRole('button', { name: 'Confirm' });

	const post = /\/elect-champion/;
	await cut(page, DUEL);
	await dropNext(page, post);
	await confirm.click();
	await failedToRead(page, DUEL);
	await expect(confirm).toBeEnabled({ timeout: 10_000 });
	await expect(offline).toHaveCount(1);
	await triedAgain(page, post, confirm);
	await expect(offline).toHaveCount(1);
	await refusedToo(page, post, confirm);
	await dropNext(page, post);
	await confirm.click();
	await expect(page.getByText(REFUSED)).toHaveCount(0);
	await expect(confirm).toBeEnabled({ timeout: 10_000 });

	await page.getByRole('button', { name: 'Cancel' }).click();
	await expect(offline).toHaveCount(1);
});

test('a bout opened with no connection says so once, and keeps the stake and call picked', async ({ browser }) => {
	const { page } = await atTheDuel(browser, true);
	const offline = page.getByText(OFFLINE);
	const bout = Duel.section(page, 'Bout');
	const stake = bout.locator('.stake-line.pick', { hasText: 'Alice Peer' });
	const lower = bout.getByRole('button', { name: 'Lower' });
	const declare = bout.getByRole('button', { name: 'Declare' });
	await stake.click();
	await lower.click();

	const post = /\/bout-declare/;
	await cut(page, DUEL);
	await dropNext(page, post);
	await declare.click();
	await failedToRead(page, DUEL);
	await expect(declare).toBeEnabled({ timeout: 10_000 });
	await expect(offline).toHaveCount(1);
	await expect(bout.getByText(OFFLINE), 'beside the button').toHaveCount(1);
	await expect(lower).toHaveAttribute('aria-pressed', 'true');
	await expect(stake).toHaveAttribute('aria-pressed', 'true');

	await triedAgain(page, post, declare);
	await expect(offline).toHaveCount(1);
	await refusedToo(page, post, declare);
});

test.describe('after the dice', () => {
	// The duel's roll comes first, and its sheet is closed as it gets in the way.
	test.use({ passRollSheets: true });

	test('a take that fails with no connection says so once', async ({ browser }) => {
		const g = await Duel.duelWithDice(browser, 'bobWins', { alice: 1, bob: 1 }, { viewport: PHONE });
		expect((await Duel.declare(g, 'alice', g.aliceStake, Duel.aliceCall(g, false))).ok()).toBeTruthy();
		expect((await Duel.respond(g, 'bob', g.bobStake)).ok()).toBeTruthy();
		const page = await g.ctx.bob.newPage();
		await flakyAnswers(page, '.');
		await cuttableReads(page);
		await visitTable(page, g.gameID);
		const offline = page.getByText(OFFLINE);
		const spare = page.getByRole('button', { name: 'Spare alice' });
		const post = /\/make-choice/;

		await cut(page, DUEL);
		await dropNext(page, post);
		await spare.click();
		await failedToRead(page, DUEL);
		await expect(spare).toBeEnabled({ timeout: 10_000 });
		await expect(offline).toHaveCount(1);
		await triedAgain(page, post, spare);
		await expect(offline).toHaveCount(1);
		await refusedToo(page, post, spare);
	});
});
