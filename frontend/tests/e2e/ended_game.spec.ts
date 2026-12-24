import { test, expect } from './fixtures';
import { cleanupGameAfterEach, openPane, openRecordTab, visitTable } from './helpers';
import { playShakeUpToEnd, playerContext, seedGame } from './helpers/endgame';

// Once a game has ended nothing in it changes (RULINGS, Turns, scenes and the
// record). The unit suite reads what a finished game's retinue and lists draw;
// this is the part it can't: a tab left open across the end, with words in it.

const track = cleanupGameAfterEach();
/** The server's refusal (handler/ended.go). */
const REFUSAL = 'The game has ended, so nothing in it can change.';

test('the game ends under an open editor: the words stay and Save says why, and nothing else opens', async ({
	browser,
}) => {
	const names = ['end_alice', 'end_bob', 'end_carol'];
	const seeded = await seedGame({ phase: 'shake_up', players: names, shake_up_tokens: 0, shake_up_step: 'rolling' });
	track(seeded.game_id);
	const ctxs = Object.fromEntries(
		await Promise.all(names.map(async (n) => [n, await playerContext(browser, n)] as const)),
	);
	try {
		const page = await ctxs.end_alice.newPage();
		await visitTable(page, seeded.game_id);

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
		await sheet.getByRole('button', { name: 'Write a secret' }).click();
		const secret = sheet.getByPlaceholder('What is this asset helping you hide?');
		await secret.fill('Written as the game ended.');

		await playShakeUpToEnd((n) => ctxs[n].request, seeded.game_id, seeded.players);

		// The page heard: the openers have gone, and the open field has not.
		await expect(sheet.getByRole('button', { name: 'Rename' })).toHaveCount(0);
		await expect(sheet.getByRole('button', { name: /^Add a marginalia/ })).toHaveCount(0);
		await expect(sheet).not.toContainText('marginalia. One break');
		await expect(secret).toHaveValue('Written as the game ended.');
		await sheet.getByRole('button', { name: 'Save' }).click();
		await expect(sheet.getByText(REFUSAL)).toBeVisible();
		await expect(secret).toHaveValue('Written as the game ended.');
		await sheet.getByRole('button', { name: 'Cancel' }).click();
		await expect(sheet.getByRole('button', { name: 'Write a secret' })).toHaveCount(0);
		await page.keyboard.press('Escape');

		await openRecordTab(page, 'Laws');
		await expect(lawText).toHaveValue('Rewritten as the game ended.');
		await lists.getByRole('button', { name: 'Save' }).click();
		await expect(lists.getByText(REFUSAL)).toBeVisible();
		await expect(lawText).toHaveValue('Rewritten as the game ended.');
		await lists.getByRole('button', { name: 'Cancel' }).click();
		await expect(lists.getByRole('button', { name: 'Edit' })).toHaveCount(0);
	} finally {
		await Promise.all(Object.values(ctxs).map((c) => c.close()));
	}
});
