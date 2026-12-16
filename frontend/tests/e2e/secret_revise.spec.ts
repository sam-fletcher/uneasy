import { test, expect, request as pwRequest, type Browser, type Page } from './fixtures';
import { cleanupGameAfterEach, visitTable } from './helpers';
import { E2E } from './baseUrl';

// Revising a secret on your own retinue (owner, 2026-12-12): a secret you may
// still revise opens in place when tapped, and a locked one isn't tappable. Who
// may revise, and until when, is the server's rule
// (handler/secret_revision_integration_test.go).

const track = cleanupGameAfterEach();

interface Seeded {
	game_id: number;
	players: { id: number; display_name: string }[];
}

async function seed(players: string[]): Promise<Seeded> {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const res = await fixture.post('/api/dev/seed', { data: { phase: 'main_event', current_row: 3, players } });
	expect(res.ok(), 'seed failed').toBeTruthy();
	const game = (await res.json()) as Seeded;
	await fixture.dispose();
	track(game.game_id);
	return game;
}

async function playerPage(browser: Browser, name: string, gameID: number) {
	const ctx = await browser.newContext({ baseURL: E2E, viewport: { width: 375, height: 900 } });
	await ctx.request.post(`/api/dev/login?username=${name}`);
	const page = await ctx.newPage();
	await visitTable(page, gameID);
	return { ctx, page };
}

/** Opens your own retinue and its first card. */
async function openFirstCard(page: Page, name: string) {
	await page.getByRole('button', { name: new RegExp(`^View ${name}'s retinue`) }).click();
	const sheet = page.getByRole('dialog');
	await expect(sheet.locator('.sheet-title')).toBeVisible();
	const card = sheet.locator('.asset-item').first();
	await card.locator('button.header').click();
	return card;
}

test('a secret opens in place to be revised, and locks when the row moves on or someone learns it', async ({
	browser,
}) => {
	const g = await seed(['rev_alice', 'rev_bob']);
	const bob = g.players.find((p) => p.display_name === 'rev_bob')!;
	const { ctx, page } = await playerPage(browser, 'rev_alice', g.game_id);
	try {
		const card = await openFirstCard(page, 'rev_alice');

		// The write field says until when.
		await card.getByRole('button', { name: 'Write a secret' }).click();
		await expect(card).toContainText('asset learns it. You can revise it until Row 4 begins.');
		await card.getByPlaceholder('What is this asset helping you hide?').fill('The ledger is forged.');
		await card.getByRole('button', { name: 'Save' }).click();

		// Your own, on its row: the line is a button, a full touch target.
		const line = card.getByRole('button', { name: /The ledger is forged\./ });
		await expect(line).toBeVisible();
		expect((await line.boundingBox())!.height).toBeGreaterThanOrEqual(44);

		// It opens holding its words; Cancel leaves them as they were.
		await line.click();
		const field = card.getByRole('textbox', { name: 'Your secret' });
		await expect(field).toHaveValue('The ledger is forged.');
		await field.fill('thrown away');
		await card.getByRole('button', { name: 'Cancel' }).click();
		await expect(line).toBeVisible();
		await line.click();
		await expect(field).toHaveValue('The ledger is forged.');

		// Save.
		await field.fill('The ledger is half forged.');
		await card.getByRole('button', { name: 'Save' }).click();
		const revised = card.getByRole('button', { name: /half forged/ });
		await expect(revised).toBeVisible();
		await expect(field).toHaveCount(0);

		// Bob learns it while the field is open. The field stays, with the words
		// typed into it, so a save can still say why it was refused. (The refusal
		// itself is a 409 the console logs, so it isn't provoked here.) The note
		// is added first so the tear doesn't destroy the asset.
		await revised.click();
		await field.fill('Words typed too late.');
		const assetID = Number((await card.getAttribute('id'))!.replace('asset-card-', ''));
		expect((await ctx.request.post(`/api/assets/${assetID}/marginalia`, { data: { text: 'spare' } })).ok()).toBe(true);
		const refetched = page.waitForResponse(/\/secrets\/visible$/);
		const torn = await ctx.request.post('/api/dev/tear-marginalia', {
			data: { asset_id: assetID, position: 1, player_id: bob.id },
		});
		expect(torn.ok()).toBe(true);
		await refetched;
		await expect(field).toHaveValue('Words typed too late.');

		// Closed, the locked secret is words, not a button.
		await card.getByRole('button', { name: 'Cancel' }).click();
		await expect(card).toContainText('The ledger is half forged.');
		await expect(card.getByRole('button', { name: /half forged/ })).toHaveCount(0);

		// A second secret, then the row moves on under the open sheet: its line
		// stops being a button without a reload.
		await card.getByRole('button', { name: 'Write a secret' }).click();
		await card.getByPlaceholder('What is this asset helping you hide?').fill('The key is under the sill.');
		await card.getByRole('button', { name: 'Save' }).click();
		await expect(card.getByRole('button', { name: /under the sill/ })).toBeVisible();
		const advanced = await ctx.request.post('/api/dev/advance-row', {
			data: { game_id: g.game_id, advance_to: 4 },
		});
		expect(advanced.ok(), await advanced.text()).toBe(true);
		await expect(card.getByRole('button', { name: /under the sill/ })).toHaveCount(0);
		await expect(card).toContainText('The key is under the sill.');

		// And the write field's limit moves with the row.
		await card.getByRole('button', { name: 'Write a secret' }).click();
		await expect(card).toContainText('asset learns it. You can revise it until Row 5 begins.');
	} finally {
		await ctx.close();
	}
});
