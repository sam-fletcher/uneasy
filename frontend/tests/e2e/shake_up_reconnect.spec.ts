import { test, expect, type Page } from './fixtures';
import { cleanupGameAfterEach, stepHeading, visitTable } from './helpers';
import { playerContext, seedGame } from './helpers/endgame';
import { bringBack, cutSocket, failableReads, failNext, openSockets, watchSockets } from './helpers/sockets';

// A phone that slept through a move in the Shake-Up must show the move once the socket is back, without
// a reload. The Shake-Up screen fetches its own snapshot (whose turn it is, the tokens, the open spend) on
// mount and on its nine events, and the socket replays nothing after a reconnect: the page's own resync
// reloads the page's data, so the screen has to be told (lib/sync/ws.ts, TABLE_RESYNCED).

const track = cleanupGameAfterEach();

/** A seeded Shake-Up at its rolling step, with the two players who are not the first roller on pages whose
 *  sockets can be cut. `failReads` also makes their Shake-Up read failable. */
async function rollingTable(browser: import('@playwright/test').Browser, failReads = false) {
	const seeded = await seedGame({ phase: 'shake_up', players: ['alice', 'bob', 'carol'] });
	track(seeded.game_id);
	const name = (id: number) => seeded.players.find((p) => p.id === id)!.display_name;
	const ctxs = Object.fromEntries(
		await Promise.all(['alice', 'bob', 'carol'].map(async (n) => [n, await playerContext(browser, n)] as const)),
	);
	const api = `/api/tables/${seeded.game_id}/shake-up`;
	const first = await (await ctxs.alice.request.get(api)).json();
	const firstRoller = name(first.current_roller_id);
	const sleepers = Object.keys(ctxs).filter((n) => n !== firstRoller);
	const pages: Record<string, Page> = {};
	for (const n of sleepers) {
		pages[n] = await ctxs[n].newPage();
		await pages[n].clock.install();
		await watchSockets(pages[n]);
		if (failReads) await failableReads(pages[n], /\/shake-up$/);
		await visitTable(pages[n], seeded.game_id);
		await expect.poll(() => openSockets(pages[n])).toBe(1);
		await expect(pages[n].getByRole('button', { name: /retinue/ }).first()).toBeVisible();
	}
	/** The first roller rolls (over the API); returns the player whose roll it is now. */
	const firstRollerRolls = async () => {
		const done = await ctxs[firstRoller].request.post(`/api/rolls/${first.open_roll_id}/ready`, {
			data: { is_ready: true },
		});
		expect(done.ok(), `roll failed: ${await done.text()}`).toBeTruthy();
		const next = name((await (await ctxs.alice.request.get(api)).json()).current_roller_id);
		expect(next).not.toBe(firstRoller);
		expect(sleepers).toContain(next);
		return next;
	};
	const onTheClock = (n: string) => new RegExp(`View ${n}'s retinue \\(you\\) — your move`);
	const close = () => Promise.all(Object.values(ctxs).map((c) => c.close()));
	return { sleepers, pages, firstRollerRolls, onTheClock, close };
}

test("a roll made while the socket was down: the next roller's screen says it is their move once it is back", async ({
	browser,
}) => {
	const t = await rollingTable(browser);
	// Both phones go quiet; the first roller rolls meanwhile, so no event reaches them.
	for (const n of t.sleepers) await cutSocket(t.pages[n]);
	const nextRoller = await t.firstRollerRolls();
	for (const n of t.sleepers) await bringBack(t.pages[n]);
	// The table's own resync reads the table again; the screen must say whose move it is now.
	await expect(t.pages[nextRoller].getByRole('button', { name: t.onTheClock(nextRoller) })).toBeVisible({
		timeout: 15_000,
	});
	await t.close();
});

test('a refresh that fails is asked again by itself, and the screen catches up without a tap', async ({ browser }) => {
	const t = await rollingTable(browser, true);
	for (const n of t.sleepers) await cutSocket(t.pages[n]);
	const nextRoller = await t.firstRollerRolls();
	const page = t.pages[nextRoller];
	// The one read the resync makes of the Shake-Up fails, as a dropped connection does.
	await failNext(page, 1);
	await bringBack(page); // the retry comes a few seconds after, on the page's own clock
	await expect(page.getByRole('button', { name: t.onTheClock(nextRoller) })).toBeVisible({ timeout: 15_000 });
	await t.close();
});

test('a reactor’s unsent move survives the refresh the reconnect brings', async ({ browser }) => {
	const seeded = await seedGame({
		phase: 'shake_up',
		players: ['alice', 'bob', 'carol'],
		shake_up_tokens: 3,
		shake_up_step: 'spending',
	});
	track(seeded.game_id);
	const ctxs = Object.fromEntries(
		await Promise.all(['alice', 'bob', 'carol'].map(async (n) => [n, await playerContext(browser, n)] as const)),
	);
	const api = `/api/tables/${seeded.game_id}/shake-up`;
	const name = (id: number) => seeded.players.find((p) => p.id === id)!.display_name;
	const st = await (await ctxs.alice.request.get(api)).json();
	const spender = name(st.current_actor);
	const [reactA, reactB] = Object.keys(ctxs).filter((n) => n !== spender);

	const page = await ctxs[reactA].newPage();
	await page.clock.install();
	await watchSockets(page);
	await visitTable(page, seeded.game_id);
	await expect.poll(() => openSockets(page)).toBe(1);

	// The spender announces (an option that needs no target); reactA hears it live and sets a move, unsent.
	const bump = (st.options as { Key: string; BumpsTrack: string }[]).find((o) => o.BumpsTrack)!;
	const spend = await ctxs[spender].request.post(`${api}/spend`, { data: { option_key: bump.Key } });
	expect(spend.ok(), `spend: ${await spend.text()}`).toBeTruthy();
	const line = page.locator('.cost-line[data-kind="round"]');
	await expect(line).toBeVisible();
	await expect(stepHeading(page)).toContainText('also');
	const more = page.getByRole('button', { name: 'Increase the move by 1' });
	await more.click();
	await more.click();
	await expect(line).toHaveAttribute('data-moves', 'solid:0..2');

	// The other reactor picks while reactA's phone is quiet: the refresh has something to bring.
	await cutSocket(page);
	const sp = (await (await ctxs.alice.request.get(api)).json()).open_spend;
	const picked = await ctxs[reactB].request.post(`${api}/pick`, {
		data: { spend_id: sp.spend.id, round: sp.round, move: 0 },
	});
	expect(picked.ok(), `pick: ${await picked.text()}`).toBeTruthy();
	await expect(stepHeading(page)).toContainText('also'); // nothing could reach it

	await bringBack(page);
	await expect(stepHeading(page)).not.toContainText('also', { timeout: 15_000 }); // the refresh landed
	await expect(line).toHaveAttribute('data-moves', 'solid:0..2'); // and kept the move that was set
	await Promise.all(Object.values(ctxs).map((c) => c.close()));
});
