import { test, expect, type Browser, type Page } from './fixtures';
import { cleanupGameAfterEach, stepHeading, visitTable } from './helpers';
import { playerContext, seedGame } from './helpers/endgame';
import { flakyAnswers, loseNext, OFFLINE, relayNext } from './helpers/lost_answer';
import { failableReads, failNext, holdReads, mutableSocket, type Mute } from './helpers/sockets';

// A reactor's sealed pick in a Shake-Up spend, when the read after it is slow, fails, hangs or answers
// late. The controls stay shut until a read lands; only a failed one draws what the server accepted
// (lib/shakeUp/shakeUpPick.ts).

const track = cleanupGameAfterEach();

const SNAPSHOT = /\/api\/tables\/\d+\/shake-up$/;
const PICK = /\/shake-up\/pick$/;
const WITHDRAW = /\/shake-up\/withdraw$/;

/** A Shake-Up with a spend open, and the page of the first reactor. `others` are the seats that are
 *  neither the spender nor that reactor: with two players there is none, so the page's pick is the last. */
async function reacting(browser: Browser, names: string[], prepare?: (page: Page) => Promise<unknown>) {
	const seeded = await seedGame({ phase: 'shake_up', players: names, shake_up_tokens: 3, shake_up_step: 'spending' });
	track(seeded.game_id);
	const ctxs = Object.fromEntries(
		await Promise.all(names.map(async (n) => [n, await playerContext(browser, n)] as const)),
	);
	const api = `/api/tables/${seeded.game_id}/shake-up`;
	const snapshot = async () => (await ctxs.alice.request.get(api)).json();
	const post = async (who: string, path: string, data: unknown) => {
		const res = await ctxs[who].request.post(`${api}/${path}`, { data });
		expect(res.ok(), `${path} as ${who}: ${res.status()} ${await res.text()}`).toBeTruthy();
	};
	const first = await snapshot();
	const spender = seeded.players.find((p) => p.id === first.current_actor)!.display_name;
	const [me, ...others] = names.filter((n) => n !== spender);
	const bump = (first.options as { Key: string; BumpsTrack: string }[]).find((o) => o.BumpsTrack)!.Key;
	await post(spender, 'spend', { option_key: bump });
	const round = async () => {
		const sp = (await snapshot()).open_spend;
		return { spend_id: sp.spend.id, round: sp.round };
	};

	const page = await ctxs[me].newPage();
	await prepare?.(page);
	await visitTable(page, seeded.game_id);
	await expect(main(page)).toHaveText('Let it stand');
	return {
		page,
		me,
		spender,
		others,
		pick: async (who: string, move: number) => post(who, 'pick', { ...(await round()), move }),
		withdraw: async (who: string) => post(who, 'withdraw', await round()),
		close: () => Promise.all(Object.values(ctxs).map((c) => c.close())),
	};
}

const main = (p: Page) => p.locator('.react-controls .main .action-btn');
const more = (p: Page) => p.getByRole('button', { name: 'Increase the move by 1' });
const less = (p: Page) => p.getByRole('button', { name: 'Decrease the move by 1' });
const picked = (p: Page) => p.locator('.react-controls .picked');
const alerts = (p: Page) => p.locator('[role="alert"]');
const UNDO = 'Ready ✓ (tap to undo)';
const HELD = '…';

/** The words and place of the who-line and heading, and the place of the stepper row: what must not move
 *  between a tap and the next step. */
const stillness = async (p: Page) => {
	await main(p).scrollIntoViewIfNeeded(); // so that a tap's own scroll is not read as a move
	return {
		words: await stepHeading(p).innerText(),
		heading: await stepHeading(p).boundingBox(),
		row: await p.locator('.react-controls .row').boundingBox(),
	};
};

test('a pick and a take-back are drawn from the answer when every read after them fails', async ({ browser }) => {
	const t = await reacting(browser, ['alice', 'bob', 'carol'], (p) => failableReads(p, SNAPSHOT));
	await failNext(t.page, 50);
	await more(t.page).click();
	await main(t.page).click();
	await expect(main(t.page)).toHaveText(UNDO);
	await expect(picked(t.page)).toHaveText('You picked: raise by 1.');
	await expect(more(t.page)).toBeDisabled();
	await expect(stepHeading(t.page), 'the game has moved on to the other reactor').toContainText(
		`Waiting on ${t.others[0]}`,
	);

	await main(t.page).click();
	await expect(main(t.page)).toHaveText('Raise by 1');
	await expect(more(t.page)).toBeEnabled();
	await expect(stepHeading(t.page)).toContainText('Your move');
	await t.close();
});

// The answer arrives between the taps and the read is still out: the second and third taps find the button shut.
test('two more quick taps after a pick send nothing while its read is out', async ({ browser }) => {
	const t = await reacting(browser, ['alice', 'bob', 'carol']);
	const sent: string[] = [];
	t.page.on('request', (r) => r.method() === 'POST' && sent.push(r.url().split('/').pop()!));
	const after = (ms: number) => new Promise((done) => setTimeout(done, ms));
	await t.page.route(PICK, async (route) => {
		await after(60);
		await route.continue();
	});
	await t.page.route(SNAPSHOT, async (route) => {
		const answer = await route.fetch();
		await after(1000);
		await route.fulfill({ response: answer });
	});
	await main(t.page).scrollIntoViewIfNeeded(); // a tap at a place, not on an element, scrolls nothing
	const box = (await main(t.page).boundingBox())!;
	const tap = () => t.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
	await tap();
	await after(120);
	await tap();
	await after(60);
	await tap();
	await expect(main(t.page)).toHaveText(UNDO);
	expect(sent).toEqual(['pick']);
	await t.close();
});

test('a read sent before a tap was accepted lands after it and changes nothing', async ({ browser }) => {
	let mute!: Mute;
	let reads!: Awaited<ReturnType<typeof holdReads>>;
	// Four players, so that with one other pick in, mine is still not the last.
	const t = await reacting(browser, ['alice', 'bob', 'carol', 'dan'], async (p) => {
		reads = await holdReads(p, SNAPSHOT);
		mute = await mutableSocket(p);
	});
	const stale = async () => {
		reads.release();
		await t.page.waitForTimeout(300);
	};

	// The other reactor's pick sends this page reading; that answer is from before my pick.
	reads.arm(true);
	await t.pick(t.others[0], 0);
	await expect.poll(reads.held).toBe(1);
	mute(true);
	await main(t.page).click();
	await expect.poll(reads.held).toBe(2);
	await stale();
	await expect(main(t.page)).toHaveText(HELD);
	reads.release();
	await expect(main(t.page)).toHaveText(UNDO);

	// And the same for a take-back: the read still out from before it says I have picked.
	mute(false);
	await t.withdraw(t.others[0]);
	await expect.poll(reads.held).toBe(1);
	mute(true);
	await main(t.page).click();
	await expect.poll(reads.held).toBe(2);
	await stale();
	await expect(main(t.page)).toHaveText(HELD);
	reads.release();
	await expect(main(t.page)).toHaveText('Let it stand');
	await expect(more(t.page)).toBeEnabled();
	await t.close();
});

for (const into of ['the pay step', 'the next round'] as const) {
	test(`nothing moves between the last pick and ${into}`, async ({ browser }) => {
		let reads!: Awaited<ReturnType<typeof holdReads>>;
		const names = into === 'the pay step' ? ['alice', 'bob'] : ['alice', 'bob', 'carol'];
		const t = await reacting(browser, names, async (p) => (reads = await holdReads(p, SNAPSHOT)));
		// Another round opens when both sides spend: a raise already in, then my counteract.
		if (into === 'the next round') {
			await expect(stepHeading(t.page)).toContainText('also');
			await t.pick(t.others[0], 1);
			await expect(stepHeading(t.page)).not.toContainText('also');
		}
		await (into === 'the pay step' ? more(t.page) : less(t.page)).click();
		const before = await stillness(t.page);
		reads.arm(true);
		await main(t.page).click();
		await expect.poll(reads.held).toBeGreaterThan(0);
		await t.page.waitForTimeout(300);
		await expect(main(t.page)).toHaveText(HELD);
		await expect(main(t.page)).toBeDisabled();
		expect(await stillness(t.page)).toEqual(before);

		reads.arm(false);
		while (reads.held() > 0) reads.release();
		if (into === 'the pay step') {
			await expect(t.page.locator('.spend-panel[data-screen="pay"]')).toBeVisible();
		} else {
			await expect(t.page.getByText('Round 2')).toBeVisible();
			await expect(main(t.page)).toHaveText('Let it stand');
			await expect(main(t.page)).toBeEnabled();
		}
		await expect(alerts(t.page)).toHaveCount(0);
		await t.close();
	});
}

test('a last pick whose read fails stays shut until a read lands, then opens the step clean', async ({ browser }) => {
	const t = await reacting(browser, ['alice', 'bob'], async (p) => {
		await p.clock.install();
		await failableReads(p, SNAPSHOT);
	});
	await failNext(t.page, 50);
	await main(t.page).click();
	await expect(alerts(t.page)).toContainText(OFFLINE);
	await expect(main(t.page)).toHaveText(HELD);
	await expect(main(t.page)).toBeDisabled();
	await failNext(t.page, 0);
	await t.page.clock.runFor(3000); // the read is asked once more
	await expect(t.page.locator('.spend-panel[data-screen="pay"]')).toBeVisible();
	await expect(alerts(t.page)).toHaveCount(0);
	await t.close();
});

// The other reactor takes their pick back and I pick before the page has read it: it still lists them as picked.
test('a pick made on an out-of-date list, its reads failing, keeps the heading', async ({ browser }) => {
	const t = await reacting(browser, ['alice', 'bob', 'carol'], (p) => failableReads(p, SNAPSHOT));
	await expect(stepHeading(t.page)).toContainText('also');
	await t.pick(t.others[0], 0);
	await expect(stepHeading(t.page)).not.toContainText('also');
	await failNext(t.page, 50);
	await t.withdraw(t.others[0]);
	await expect(alerts(t.page)).toContainText(OFFLINE);
	const before = await stillness(t.page);
	await main(t.page).click();
	await expect(main(t.page)).toHaveText(UNDO);
	expect(await stillness(t.page)).toEqual(before);
	await t.close();
});

// `busy` is every control's, so neither it nor the hold may outlast the round (as for a commit, shake_up_stale).
test('a pick whose own read hangs does not hold the next round', async ({ browser }) => {
	let mute!: Mute;
	let reads!: Awaited<ReturnType<typeof holdReads>>;
	const t = await reacting(browser, ['alice', 'bob', 'carol'], async (p) => {
		reads = await holdReads(p, SNAPSHOT);
		mute = await mutableSocket(p);
	});
	mute(true);
	reads.arm(true);
	await less(t.page).click(); // a counteract, so the other's raise spends on both sides
	await main(t.page).click();
	await expect.poll(reads.held).toBe(1);
	reads.arm(false);
	mute(false);
	await t.pick(t.others[0], 1);
	await expect(t.page.getByText('Round 2')).toBeVisible();
	await expect(main(t.page)).toHaveText('Let it stand');
	await expect(main(t.page)).toBeEnabled();
	await expect(more(t.page)).toBeEnabled();
	reads.release();
	await t.close();
});

test('a lost answer’s line goes once a read shows the move landed; a refusal’s stays', async ({ browser }) => {
	let reads!: Awaited<ReturnType<typeof holdReads>>;
	const t = await reacting(browser, ['alice', 'bob', 'carol'], async (p) => {
		reads = await holdReads(p, SNAPSHOT);
		await flakyAnswers(p, 'shake_up');
	});
	const land = async () => {
		reads.arm(false);
		while (reads.held() > 0) reads.release();
	};
	for (const [path, drawnBefore, drawnAfter] of [
		[PICK, 'Let it stand', UNDO],
		[WITHDRAW, UNDO, 'Let it stand'],
	] as const) {
		reads.arm(true);
		await loseNext(t.page, path);
		await main(t.page).click();
		await expect(alerts(t.page)).toContainText(OFFLINE);
		await expect(main(t.page), 'the page does not know the move was taken').toHaveText(drawnBefore);
		await land();
		await expect(main(t.page)).toHaveText(drawnAfter);
		await expect(alerts(t.page)).toHaveCount(0);
	}

	// The same player picks on another device, and this one has not heard.
	await t.pick(t.me, 0);
	await relayNext(t.page, PICK);
	await main(t.page).click();
	await expect(main(t.page)).toHaveText(UNDO);
	await expect(alerts(t.page)).toContainText('already picked');
	await t.close();
});
