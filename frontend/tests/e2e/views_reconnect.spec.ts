import { test, expect, type BrowserContext, type Page } from './fixtures';
import { cleanupGameAfterEach } from './helpers';
import { PHONE, playerContext, seedGame } from './helpers/endgame';
import { closeContextsAfterEach, declareWar, revealFaces, runScene, seedWarGame } from './helpers/make_war';
import { bringBack, cutSocket, openSockets, watchSockets } from './helpers/sockets';

// A phone that slept through a move must show it once the socket is back, without a reload. The socket
// replays nothing after a reconnect: the table page reads its own data again and announces it
// (lib/ws.ts, TABLE_RESYNCED), and a view that holds state of its own, fetched for itself and patched by
// live events, has to read it again on that announcement. One spec per such view, each cutting a real
// socket (helpers/sockets.ts) and making the move over the API while the phone is quiet.

const track = cleanupGameAfterEach();
closeContextsAfterEach();

/** A page whose socket the spec can cut: the clock is installed first, so the backoff costs no real time. */
async function sleeper(ctx: BrowserContext, gameID: number): Promise<Page> {
	const page = await ctx.newPage();
	await page.clock.install();
	await watchSockets(page);
	await page.goto(`/table/${gameID}`);
	await expect.poll(() => openSockets(page)).toBe(1);
	return page;
}

test('a vote cast while the socket was down shows in the ending vote once it is back', async ({ browser }) => {
	const seeded = await seedGame({ phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: 7 });
	track(seeded.game_id);
	const id = seeded.game_id;
	const [aliceCtx, bobCtx, carolCtx] = await Promise.all(
		['alice', 'bob', 'carol'].map((n) => playerContext(browser, n)),
	);
	// Row 7 is complete once the focus player (alice) passes, after a scene: that opens the vote.
	const scene = await aliceCtx.request.post(`/api/tables/${id}/scenes`, {
		data: { situation: 'A quiet moment.', location_custom: 'The Orangery', time_elapsed: 'days', present_peer_ids: [] },
	});
	expect(scene.status(), `scene: ${await scene.text()}`).toBe(201);
	const end = await aliceCtx.request.post(`/api/tables/${id}/end-scene`, {
		data: { record_line: 'The scene closes.' },
	});
	expect(end.ok(), `end-scene: ${await end.text()}`).toBeTruthy();
	expect((await aliceCtx.request.post(`/api/tables/${id}/pass-focus`)).ok()).toBeTruthy();

	const bob = await sleeper(bobCtx, id);
	const standing = bob.locator('.endgame-vote .standing');
	await expect(standing).toContainText('0 of 3 votes in');

	await cutSocket(bob);
	const cast = await carolCtx.request.post(`/api/tables/${id}/ending-vote`, { data: { mode: 'explosive_finale' } });
	expect(cast.ok(), 'carol votes').toBeTruthy();
	await expect(standing).toContainText('0 of 3 votes in'); // nothing could reach him

	await bringBack(bob);
	await expect(standing).toContainText('1 of 3 votes in', { timeout: 15_000 });
	await expect(bob.locator('.mode', { hasText: 'Explosive Finale' })).toContainText('1 vote');

	await Promise.all([aliceCtx.close(), bobCtx.close(), carolCtx.close()]);
});

test('a face handed in while the socket was down shows in the delay vote once it is back', async ({ browser }) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await runScene(g);
	await declareWar(g); // alice on bob: both vote on the delay
	const bob = await sleeper(g.ctx.bob, g.gameID);
	await expect(bob.getByRole('button', { name: 'Pick 2' })).toBeVisible({ timeout: 10_000 });
	const count = bob.getByText('1 of 2 submitted.');
	await expect(count).toHaveCount(0);

	await cutSocket(bob);
	await revealFaces(g, { alice: 2 });
	await expect(count).toHaveCount(0); // nothing could reach him

	await bringBack(bob);
	await expect(count).toBeVisible({ timeout: 15_000 });
});
