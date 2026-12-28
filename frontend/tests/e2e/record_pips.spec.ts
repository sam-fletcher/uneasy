import { test, expect, type Page } from './fixtures';
import { cleanupGameAfterEach, openPane, visitTable } from './helpers';
import { openSeededChoosing } from './helpers/prologue_claim';
import { playerContext, playShakeUpToEnd, seedGame } from './helpers/endgame';
import { expectLanded } from './helpers/feed';
import { holdAnchors, talkPastTheWindow } from './helpers/record';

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
	// The post was loaded, so the chat keeps its live window.
	await expect(page.getByRole('button', { name: 'Return to now' })).toHaveCount(0);

	await openPane(page, 'Public Record');
	await row.getByRole('button', { name: 'Round 1, done. Open in Chat' }).click();
	await expect(panes.locator('[aria-current="page"]')).toContainText('Chat');
	await expectLanded(feed, feed.locator('[data-code="asset.created"]').first());

	for (const seat of [alice, bob, carol]) await seat.ctx.close();
});

// A round whose post isn't loaded waits on the server (owner, 2026-12-27): the pip says "…", a tap on
// another takes the "…" with it, and each tap asks the server once.
test('phone: a pip says "…" while its round is fetched, and the last one tapped wins', async ({ browser }) => {
	const { gameID, seats } = await openSeededChoosing(browser, track, PHONE, { round: 3, claims: 1 });
	const { alice, bob, carol } = seats;
	await talkPastTheWindow(gameID, bob.ctx.request, alice.ctx.request);
	const page = alice.page;
	const asked: string[] = [];
	page.on('request', (r) => {
		const url = new URL(r.url());
		if (url.pathname.startsWith(`/api/tables/${gameID}/posts`)) asked.push(url.search);
	});
	await visitTable(page, gameID);
	await openPane(page, 'Public Record');
	const row = record(page).locator('.prologue-row');
	const one = row.getByRole('button', { name: 'Round 1, done. Open in Chat' });
	const two = row.getByRole('button', { name: 'Round 2, done. Open in Chat' });
	const panes = page.getByRole('navigation', { name: 'Panes' }).locator('[aria-current="page"]');
	const held = await holdAnchors(page);
	asked.length = 0;

	await one.click();
	await expect(one).toHaveText('…');
	await expect(one).toHaveAttribute('aria-busy', 'true');
	await expect(one).toBeFocused();
	await expect(panes).toContainText('Public Record');

	// The second tap takes over, and the first tap's request is cancelled.
	const cancelled = page.waitForEvent('requestfailed', (r) => r.url().includes('prologue_round=1'));
	await two.click();
	await cancelled;
	await expect(two).toHaveText('…');
	await expect(one).toHaveText('1');
	await expect(one).not.toHaveAttribute('aria-busy');
	await expect(panes).toContainText('Public Record');

	await held.release(1);
	await expect(panes).toContainText('Chat');
	const feed = feedOf(page);
	await expectLanded(feed, feed.locator('[data-code="prologue.round_started"]', { hasText: 'Round 2' }));
	expect(asked).toEqual(['?prologue_round=1&window=1', '?prologue_round=2&window=1']);
	await openPane(page, 'Public Record');
	await expect(two).toHaveText('2');

	for (const seat of [alice, bob, carol]) await seat.ctx.close();
});

test('phone: a pip whose answer is lost stops waiting, and a tap asks again', async ({ browser }) => {
	const { gameID, seats } = await openSeededChoosing(browser, track, PHONE, { round: 3, claims: 1 });
	const { alice, bob, carol } = seats;
	await talkPastTheWindow(gameID, bob.ctx.request, alice.ctx.request);
	const page = alice.page;
	// Installed before the page loads, so the wait's timer is one the spec can run out.
	await page.clock.install();
	await visitTable(page, gameID);
	await openPane(page, 'Public Record');
	const two = record(page).locator('.prologue-row').getByRole('button', { name: 'Round 2, done. Open in Chat' });
	const held = await holdAnchors(page);
	const cancelled = page.waitForEvent('requestfailed', (r) => r.url().includes('/posts/anchor'));

	await two.click();
	await expect(two).toHaveText('…');
	await page.clock.runFor(10_000);
	await cancelled;
	await expect(two).toHaveText('2');
	await expect(record(page).getByRole('alert')).toContainText('Could not reach the server');

	await two.click();
	await held.release(1);
	const panes = page.getByRole('navigation', { name: 'Panes' }).locator('[aria-current="page"]');
	await expect(panes).toContainText('Chat');
	const feed = feedOf(page);
	await expectLanded(feed, feed.locator('[data-code="prologue.round_started"]', { hasText: 'Round 2' }));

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
