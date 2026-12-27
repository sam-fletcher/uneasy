import { test, expect, expectFailedRequest } from './fixtures';
import { cleanupGameAfterEach, openPane, openRecordTab, visitTable } from './helpers';
import { playShakeUpToEnd, playerContext, seedGame } from './helpers/endgame';
import { playTurnScene } from './helpers/turn_scene';

// Once a game has ended nothing in it changes (RULINGS, Turns, scenes and the
// record). The unit suite reads what a finished game's retinue and lists draw;
// this is the part it can't: a tab left open across the end, with words in it.
// The record closes sooner, at the next row, so its editor here is opened on
// Row 1, while the seeded Prologue law is still its typer's to edit.

const track = cleanupGameAfterEach();
/** The server's refusal (handler/ended.go). */
const REFUSAL = 'The game has ended, so nothing in it can change.';

test('the game ends under an open editor: the words stay and Save says why, and nothing else opens', async ({
	browser,
}) => {
	const names = ['end_alice', 'end_bob', 'end_carol'];
	const seeded = await seedGame({ phase: 'main_event', players: names });
	track(seeded.game_id);
	const ctxs = Object.fromEntries(
		await Promise.all(names.map(async (n) => [n, await playerContext(browser, n)] as const)),
	);
	try {
		const page = await ctxs.end_alice.newPage();
		// Alice has the focus, so her page asks for scene ideas, here and again when the
		// last row mounts a new form. Each is answered before the API moves on: a request
		// still out when her turn ends is refused, and the console guard fails that.
		const opened = page.waitForResponse('**/scene-ideas');
		await visitTable(page, seeded.game_id);
		await opened;

		// A law half rewritten, then a secret half written over it.
		await openRecordTab(page, 'Laws');
		const lists = page.locator('.laws-rumors');
		await lists.getByRole('button', { name: 'Edit' }).first().click();
		const lawText = lists.getByRole('textbox', { name: 'Law text' });
		await lawText.fill('Rewritten as the game ended.');

		await openPane(page, 'Play');
		await page.getByRole('button', { name: /^View end_alice's retinue/ }).click();
		const sheet = page.getByRole('dialog');
		await sheet.locator('.card button.header').first().click();
		await expect(sheet.getByRole('button', { name: 'Rename' })).not.toHaveCount(0);
		await expect(sheet.getByRole('button', { name: /^Add a marginalia/ })).not.toHaveCount(0);
		await expect(sheet).toContainText('marginalia. One break');
		await sheet.getByRole('button', { name: 'Write a secret' }).click();
		const secret = sheet.getByPlaceholder('What is this asset helping you hide?');
		await secret.fill('Written as the game ended.');

		// On to the last row, whose turn starts the Shake-Up.
		const lastRow = page.waitForResponse('**/scene-ideas');
		const moved = await ctxs.end_alice.request.post('/api/dev/advance-row', {
			data: { game_id: seeded.game_id, advance_to: 13 },
		});
		expect(moved.ok(), `advance-row failed: ${await moved.text()}`).toBeTruthy();
		await lastRow;
		await playTurnScene(ctxs.end_alice.request, seeded.game_id);
		const refreshed = await ctxs.end_alice.request.post(`/api/tables/${seeded.game_id}/refresh-assets`, {
			data: { asset_ids: [] },
		});
		expect(refreshed.ok(), `refresh failed: ${await refreshed.text()}`).toBeTruthy();

		await playShakeUpToEnd((n) => ctxs[n].request, seeded.game_id, seeded.players);

		// The page heard: the openers have gone, and the open field has not.
		await expect(sheet.getByRole('button', { name: 'Rename' })).toHaveCount(0);
		await expect(sheet.getByRole('button', { name: /^Add a marginalia/ })).toHaveCount(0);
		await expect(sheet).not.toContainText('marginalia. One break');
		await expect(secret).toHaveValue('Written as the game ended.');
		expectFailedRequest({ status: 409, path: /\/api\/assets\/\d+\/secrets$/ });
		await sheet.getByRole('button', { name: 'Save' }).click();
		await expect(sheet.getByText(REFUSAL)).toBeVisible();
		await expect(secret).toHaveValue('Written as the game ended.');
		await sheet.getByRole('button', { name: 'Cancel' }).click();
		await expect(sheet.getByRole('button', { name: 'Write a secret' })).toHaveCount(0);
		await page.keyboard.press('Escape');

		await openRecordTab(page, 'Laws');
		await expect(lawText).toHaveValue('Rewritten as the game ended.');
		expectFailedRequest({ status: 409, path: /\/api\/laws\/\d+$/ });
		await lists.getByRole('button', { name: 'Save' }).click();
		await expect(lists.getByText(REFUSAL)).toBeVisible();
		await expect(lawText).toHaveValue('Rewritten as the game ended.');
		await lists.getByRole('button', { name: 'Cancel' }).click();
		await expect(lists.getByRole('button', { name: 'Edit' })).toHaveCount(0);
	} finally {
		await Promise.all(Object.values(ctxs).map((c) => c.close()));
	}
});
