import { test, expect, type Browser, type Page } from './fixtures';
import { cleanupGameAfterEach, visitTable } from './helpers';
import { playShakeUpToEnd, playerContext, seedGame } from './helpers/endgame';
import { bringBack, cutSocket, failableReads, failNext, holdReads, openSockets, watchSockets } from './helpers/sockets';

// What the Shake-Up screen does once the step it was drawn for is over. The server refuses every wrong
// tap here, so each of these was a screen that misled: a pick still live in a later act, a pay screen
// whose buttons stayed on after the answer was accepted, a refusal left on screen after its spend closed.

const track = cleanupGameAfterEach();

const SNAPSHOT = /\/api\/tables\/\d+\/shake-up$/;

/** A two-player Shake-Up in the spending step: the page of whoever announces first, and both seats' API. */
async function table(browser: Browser, tokens: number, prepare?: (page: Page) => Promise<unknown>) {
	const seeded = await seedGame({
		phase: 'shake_up',
		players: ['alice', 'bob'],
		shake_up_tokens: tokens,
		shake_up_step: 'spending',
	});
	track(seeded.game_id);
	const ctxs = Object.fromEntries(
		await Promise.all(['alice', 'bob'].map(async (n) => [n, await playerContext(browser, n)] as const)),
	);
	const api = `/api/tables/${seeded.game_id}/shake-up`;
	const snapshot = async () => (await ctxs.alice.request.get(api)).json();
	const first = await snapshot();
	const spender = seeded.players.find((p) => p.id === first.current_actor)!.display_name;
	const other = seeded.players.map((p) => p.display_name).find((n) => n !== spender)!;
	const page = await ctxs[spender].newPage();
	await prepare?.(page);
	await visitTable(page, seeded.game_id);
	const post = async (who: string, path: string, data: unknown) => {
		const res = await ctxs[who].request.post(`${api}/${path}`, { data });
		expect(res.ok(), `${path} as ${who}: ${res.status()} ${await res.text()}`).toBeTruthy();
	};
	/** This act's option that needs no target. */
	const bump = (first.options as { Key: string; BumpsTrack: string }[]).find((o) => o.BumpsTrack)!.Key;
	/** The spender announces it, the other raises by `raise`: the cost is then settled. */
	const announceAndRaise = async (raise: number) => {
		await post(spender, 'spend', { option_key: bump });
		const sp = (await snapshot()).open_spend;
		await post(other, 'pick', { spend_id: sp.spend.id, round: sp.round, move: raise });
	};
	const close = () => Promise.all(Object.values(ctxs).map((c) => c.close()));
	return { id: seeded.game_id, seeded, ctxs, page, spender, other, post, snapshot, bump, announceAndRaise, close };
}

/** A socket that can be made to bring nothing while it stays open. Install before the page loads. */
async function mutableSocket(page: Page) {
	let muted = false;
	await page.routeWebSocket(/\/ws(\?.*)?$/, (ws) => {
		const server = ws.connectToServer();
		server.onMessage((m) => {
			if (!muted) ws.send(m);
		});
		ws.onMessage((m) => server.send(m));
	});
	return (on: boolean) => {
		muted = on;
	};
}
type Mute = Awaited<ReturnType<typeof mutableSocket>>;

const announceButton = (p: Page) => p.getByRole('button', { name: /^Announce/ });
const lit = (p: Page) => p.getByRole('group', { name: 'Option to spend a token on' }).locator('[aria-pressed="true"]');

test('a pick not yet sent survives a refresh, and is dropped once the act has moved on', async ({ browser }) => {
	const t = await table(browser, 1, async (p) => {
		await p.clock.install();
		await watchSockets(p);
	});
	await expect.poll(() => openSockets(t.page)).toBe(1);
	await t.page.getByRole('button', { name: 'Take a peer asset' }).click();
	await t.page.getByRole('checkbox').first().click();
	await expect(announceButton(t.page)).toBeEnabled();

	// A reconnect with nothing moved: the screen reads again, and keeps the half-made pick.
	const read = t.page.waitForResponse((r) => SNAPSHOT.test(r.url()) && r.request().method() === 'GET');
	await cutSocket(t.page);
	await bringBack(t.page);
	await read;
	await expect(lit(t.page)).toHaveCount(1);
	await expect(announceButton(t.page)).toBeEnabled();

	// The phone sleeps while the Esteem act is played out, up to the same player's turn in Knowledge.
	await cutSocket(t.page);
	const spenderID = t.seeded.players.find((p) => p.display_name === t.spender)!.id;
	await playShakeUpToEnd(
		(n) => t.ctxs[n].request,
		t.id,
		t.seeded.players,
		(game, st) => game.shake_up_category === 'knowledge' && st.current_actor === spenderID,
	);
	await bringBack(t.page);
	await expect(t.page.getByRole('heading', { name: /^Tokens for Knowledge$/i })).toBeVisible();
	await expect(lit(t.page), 'no chip is lit').toHaveCount(0);
	await expect(announceButton(t.page), 'and nothing is ready to announce').toBeDisabled();
	await t.close();
});

for (const intent of ['Pay 1 more', 'Abandon']) {
	test(`after an accepted ${intent === 'Abandon' ? 'abandon' : 'Pay'} the pay screen is done, though its refresh is slow`, async ({
		browser,
	}) => {
		let reads!: Awaited<ReturnType<typeof holdReads>>;
		const t = await table(browser, 3, async (p) => (reads = await holdReads(p, SNAPSHOT)));
		await t.announceAndRaise(1);
		const pay = t.page.getByRole('button', { name: 'Pay 1 more' });
		const abandon = t.page.getByRole('button', { name: 'Abandon' });
		await expect(pay).toBeEnabled();
		const sent: string[] = [];
		t.page.on('request', (r) => r.url().endsWith('/shake-up/commit') && sent.push(r.postData() ?? ''));

		reads.arm(true);
		const answered = t.page.waitForResponse(/\/shake-up\/commit$/);
		await t.page.getByRole('button', { name: intent }).click();
		await answered;
		await t.page.waitForTimeout(300);
		await expect(pay, 'Pay is off').toBeDisabled();
		await expect(abandon, 'and so is Abandon').toBeDisabled();
		expect(sent).toHaveLength(1);

		reads.arm(false);
		while (reads.held() > 0) reads.release();
		await expect(t.page.locator('.spend-panel')).toHaveCount(0);
		await expect(t.page.locator('[role="alert"]')).toHaveCount(0);
		await t.close();
	});
}

test('a Pay refused because another device settled the spend: usable while it is open, and gone with it', async ({
	browser,
}) => {
	let reads!: Awaited<ReturnType<typeof holdReads>>;
	const t = await table(browser, 3, async (p) => (reads = await holdReads(p, SNAPSHOT)));
	await t.announceAndRaise(1);
	const pay = t.page.getByRole('button', { name: 'Pay 1 more' });
	await expect(pay).toBeEnabled();

	// The same player abandons on another device while this one has not heard.
	reads.arm(true);
	const sp = (await t.snapshot()).open_spend;
	await t.post(t.spender, 'commit', { spend_id: sp.spend.id, intent: 'abandon' });
	await pay.click();
	// A refusal leaves the screen usable: it is still drawing this spend.
	await expect(t.page.locator('[role="alert"]')).toContainText('not open');
	await expect(pay).toBeEnabled();

	reads.arm(false);
	while (reads.held() > 0) reads.release();
	await expect(t.page.locator('.spend-panel')).toHaveCount(0);
	await expect(t.page.locator('[role="alert"]'), 'the refusal went with its spend').toHaveCount(0);
	await t.close();
});

test('an accepted Pay on a socket that brings no news: the screen reads for itself and moves on', async ({
	browser,
}) => {
	let mute!: Mute;
	const t = await table(browser, 3, async (p) => {
		await p.clock.install();
		await failableReads(p, SNAPSHOT);
		mute = await mutableSocket(p);
	});
	await t.announceAndRaise(1);
	const pay = t.page.getByRole('button', { name: 'Pay 1 more' });
	await expect(pay).toBeEnabled();

	// The connection is half dead from here, and the first read after the answer fails too.
	mute(true);
	await failNext(t.page, 1);
	await pay.click();
	// The failed read is the one thing said: the payment did not fail, and can't be made again.
	await expect(t.page.locator('[role="alert"]')).toHaveCount(1);
	await expect(pay).toBeDisabled();
	await t.page.clock.runFor(3000); // the read is asked once more
	await expect(t.page.locator('.spend-panel')).toHaveCount(0);
	await expect(t.page.locator('[role="alert"]')).toHaveCount(0);
	await t.close();
});

// `busy` is every control's, so an accepted move must not wait on its own read: if that read hangs while a
// later event's read draws the next step, that step's controls have to work. The socket is muted over the
// move, so the one read held for good is the move's own.
test('a commit whose own read hangs does not hold the next step', async ({ browser }) => {
	let mute!: Mute;
	let reads!: Awaited<ReturnType<typeof holdReads>>;
	const t = await table(browser, 3, async (p) => {
		reads = await holdReads(p, SNAPSHOT);
		mute = await mutableSocket(p);
	});
	await t.announceAndRaise(0);
	const commit = t.page.getByRole('button', { name: 'Commit' });
	await expect(commit).toBeEnabled();

	mute(true);
	reads.arm(true);
	await commit.click();
	await expect.poll(() => reads.held()).toBe(1);
	reads.arm(false);
	mute(false);
	// The other player announces: this screen's next step is to react.
	await t.post(t.other, 'spend', { option_key: t.bump });
	const main = t.page.locator('.react-controls .main .action-btn');
	await expect(main).toHaveText('Let it stand');
	await expect(main).toBeEnabled();
	reads.release();
	await t.close();
});

test('an announce whose own read hangs does not hold the pay screen after it', async ({ browser }) => {
	let mute!: Mute;
	let reads!: Awaited<ReturnType<typeof holdReads>>;
	const t = await table(browser, 3, async (p) => {
		reads = await holdReads(p, SNAPSHOT);
		mute = await mutableSocket(p);
	});
	await t.page.getByRole('button', { name: /^Bump up a rank/ }).click();

	mute(true);
	reads.arm(true);
	await announceButton(t.page).click();
	await expect.poll(() => reads.held()).toBe(1);
	reads.arm(false);
	mute(false);
	// The other player lets it stand: the cost is this player's to settle.
	const sp = (await t.snapshot()).open_spend;
	await t.post(t.other, 'pick', { spend_id: sp.spend.id, round: sp.round, move: 0 });
	await expect(t.page.getByRole('button', { name: 'Commit' })).toBeEnabled();
	reads.release();
	await t.close();
});

test('after an accepted announce whose refresh fails, nothing can be announced again', async ({ browser }) => {
	const t = await table(browser, 3, (p) => failableReads(p, SNAPSHOT));
	await t.page.getByRole('button', { name: /^Bump up a rank/ }).click();
	await failNext(t.page, 50);
	const answered = t.page.waitForResponse(/\/shake-up\/spend$/);
	await announceButton(t.page).click();
	await answered;
	await t.page.waitForTimeout(300);
	await expect(t.page.locator('.announce-form'), 'the screen has not heard').toHaveCount(1);
	await expect(t.page.locator('.announce-form')).toHaveAttribute('inert', '');
	await expect(announceButton(t.page)).toBeDisabled();
	await t.close();
});
