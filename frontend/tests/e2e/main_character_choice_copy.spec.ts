import { test, expect } from './fixtures';
import { cleanupGameAfterEach, stepHeading, visitTable } from './helpers';
import { playerContext, seedGame } from './helpers/endgame';
import { expectFadeSound, fadeOf, shot } from './helpers/fadeAudit';

// A player who has lost their main character must choose a new one before play goes on, and the game waits
// on them alone (MainEventView's `mcCopy`). Everyone else sees a copy of their choice, muted as a whole
// (app.css, [data-watching]). No other spec reaches this copy, so this one holds the fade audit for it:
// its root must be a real box that takes the fade, and the who-line beside it must not.

const track = cleanupGameAfterEach();

test('a main-character choice is a faded copy for everyone but the player who must choose', async ({ browser }) => {
	const seeded = await seedGame({ phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: 3 });
	track(seeded.game_id);
	const ctx = Object.fromEntries(
		await Promise.all(['alice', 'bob', 'carol'].map(async (n) => [n, await playerContext(browser, n)] as const)),
	);
	const idOf = (n: string) => seeded.players.find((p) => p.display_name === n)!.id;

	// alice holds a peer to choose from, then bob takes her main character, so she must pick a new one.
	const made = await ctx.alice.request.post(`/api/dev/tables/${seeded.game_id}/assets`, {
		data: { name: 'Captain Vell', asset_type: 'peer', marginalia: ['Keeps the harbour ledgers.'] },
	});
	expect(made.ok(), await made.text()).toBeTruthy();
	const listed = (await (await ctx.alice.request.get(`/api/tables/${seeded.game_id}/assets`)).json()) as {
		assets: { id: number; owner_id: number; is_main_character: boolean }[];
	};
	const mc = listed.assets.find((a) => a.owner_id === idOf('alice') && a.is_main_character)!;
	const taken = await ctx.alice.request.post('/api/dev/take-asset', {
		data: { asset_id: mc.id, player_id: idOf('bob') },
	});
	expect(taken.ok(), await taken.text()).toBeTruthy();

	const pages = Object.fromEntries(
		await Promise.all(Object.entries(ctx).map(async ([n, c]) => [n, await c.newPage()] as const)),
	);
	await Promise.all(Object.values(pages).map((p) => visitTable(p, seeded.game_id)));

	await expect(stepHeading(pages.alice)).toContainText('Your move');
	await expect(stepHeading(pages.bob)).toContainText('Waiting on alice');
	await expect(pages.alice.locator('[data-watching="true"]')).toHaveCount(0);
	for (const watcher of ['bob', 'carol']) {
		const page = pages[watcher];
		await expect(page.locator('.mc-choice')).toBeVisible();
		await expect(page.locator('[data-watching="true"] .mc-choice')).toHaveCount(1);
		// A copy says whose character is lost by name, never "your" (design principle 10).
		await expect(page.locator('.mc-choice')).toContainText('alice has lost their main character');
		expect((await fadeOf(page.locator('.mc-choice'))).filter, `${watcher}'s copy is faded`).toBe('grayscale(0.3)');
		expect(await fadeOf(stepHeading(page).locator('[data-own]')), 'the who-line is theirs').toEqual({
			filter: 'none',
			opacity: '1',
		});
		await shot(page, `mc-choice-watcher-${watcher}`);
		await expectFadeSound(page);
	}
	expect((await fadeOf(pages.alice.locator('.mc-choice'))).filter, "the chooser's own screen is live").toBe('none');
	await expect(pages.alice.locator('.mc-choice')).toContainText('Your main character is no longer yours');
	await shot(pages.alice, 'mc-choice-actor');

	for (const c of Object.values(ctx)) await c.close();
});
