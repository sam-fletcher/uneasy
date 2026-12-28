import { test, expect, type Page } from './fixtures';
import { cleanupGameAfterEach, openPane, visitTable } from './helpers';
import { openSeededChoosing } from './helpers/prologue_claim';
import { playerContext, playShakeUpToEnd, seedGame } from './helpers/endgame';
import { expectLanded } from './helpers/feed';

// The Public Record's pips: the Prologue's 1, 2, 3 and the Shake-Up's E, K, P
// each open Chat where their round or act began (DECISIONS, "The Prologue's
// chat"). Which post that is, and who may ask, is handler/posts_anchor_integration_test.go.

const PHONE = { width: 375, height: 812 };
const THREE = { width: 1280, height: 800 };

const track = cleanupGameAfterEach();

const record = (page: Page) => page.locator('[data-pane="record"]');
const feedOf = (page: Page) => page.locator('[data-pane="chat"] .feed');

test('phone: a round pip switches to Chat and lands where its round began', async ({ browser }) => {
	// A seeded table says no "Prologue begins", as a table from before the round lines has none
	// for a round: round 1's pip lands on the round's first claim.
	const { gameID, seats } = await openSeededChoosing(browser, track, PHONE, { round: 3, claims: 1 });
	const { alice, bob, carol } = seats;
	// Enough talk after the last round began that neither target is on screen at the foot.
	for (let i = 0; i < 30; i++) {
		const res = await bob.ctx.request.post(`/api/tables/${gameID}/posts`, { data: { body: `talk ${i}` } });
		expect(res.ok()).toBeTruthy();
	}
	const page = alice.page;
	await visitTable(page, gameID);
	await openPane(page, 'Public Record');

	// Three 44px squares side by side, and the row no taller for them.
	const row = record(page).locator('.prologue-row');
	const slots = row.locator('.pip-slot');
	await expect(slots).toHaveCount(3);
	for (const slot of await slots.all()) {
		const box = (await slot.boundingBox())!;
		expect([box.width, box.height]).toEqual([44, 44]);
	}
	expect((await row.boundingBox())!.height).toBe(44);
	await expect(row.getByRole('button', { name: 'Round 3, being played. Open in Chat' })).toBeVisible();

	const panes = page.getByRole('navigation', { name: 'Panes' });
	await row.getByRole('button', { name: 'Round 2, done. Open in Chat' }).click();
	await expect(panes.locator('[aria-current="page"]')).toContainText('Chat');
	const feed = feedOf(page);
	await expectLanded(feed, feed.locator('[data-code="prologue.round_started"]', { hasText: 'Round 2' }));

	await openPane(page, 'Public Record');
	await row.getByRole('button', { name: 'Round 1, done. Open in Chat' }).click();
	await expect(panes.locator('[aria-current="page"]')).toContainText('Chat');
	await expectLanded(feed, feed.locator('[data-code="asset.created"]').first());

	for (const seat of [alice, bob, carol]) await seat.ctx.close();
});

test('three columns: an act pip scrolls the chat to its act, and an act not begun is a picture', async ({
	browser,
}) => {
	const names = ['pip_alice', 'pip_bob', 'pip_carol'];
	const seeded = await seedGame({ phase: 'shake_up', players: names });
	track(seeded.game_id);
	const ctxs = await Promise.all(names.map((n) => playerContext(browser, n, { viewport: THREE })));
	await playShakeUpToEnd(
		(n) => ctxs[names.indexOf(n)].request,
		seeded.game_id,
		seeded.players,
		(game) => game.shake_up_category === 'knowledge',
	);
	// Talk after the act began, so its line is up out of sight.
	for (let i = 0; i < 30; i++) {
		const res = await ctxs[1].request.post(`/api/tables/${seeded.game_id}/posts`, { data: { body: `talk ${i}` } });
		expect(res.ok()).toBeTruthy();
	}
	const page = await ctxs[0].newPage();
	await visitTable(page, seeded.game_id);

	const row = record(page).locator('.shakeup-row');
	await expect(row.getByRole('button', { name: 'Esteem, done. Open in Chat' })).toBeVisible();
	await expect(row.getByRole('img', { name: 'Power, not begun' })).toBeVisible();

	await row.getByRole('button', { name: 'Knowledge, being played. Open in Chat' }).click();
	const feed = feedOf(page);
	await expectLanded(feed, feed.locator('[data-code="shake_up.category"]', { hasText: 'Knowledge' }));

	for (const ctx of ctxs) await ctx.close();
});
