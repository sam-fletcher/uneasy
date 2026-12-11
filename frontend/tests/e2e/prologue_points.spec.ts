import { test, expect } from './fixtures';
import { cleanupGameAfterEach } from './helpers';
import { openSeededChoosing } from './helpers/prologue_claim';
import { POINTS_VALUES as V } from '../../src/lib/prologue/pointsValues';

// The points on the Prologue screen, read live at a phone's width (DECISIONS, "Points replace ANY:
// the screens"). The values are pinned by the case table (game/testdata/prologue_slot_points_cases.json);
// this checks that the screen draws them.

const track = cleanupGameAfterEach();

test.describe('the points on the Prologue screen', () => {
	test('Titles carries its own asset on EST, and an opened tile writes each slot as its number and track', async ({
		browser,
	}) => {
		test.setTimeout(120000);
		const { gameID, seats } = await openSeededChoosing(
			browser,
			track,
			{ width: 375, height: 812 },
			{ round: 2, claims: 0 },
		);
		const page = seats.bob.page;
		await page.setViewportSize({ width: 375, height: 812 });
		await page.goto(`/table/${gameID}`);

		const titles = page.locator('.sheet-header').nth(0);
		await expect(titles.locator('.sheet-own')).toHaveText(`+${V.ownAsset} EST`);
		await titles.click();

		// The Claimant: a take of the diamond king from alice (the king's face on Knowledge), and a make of the club
		// ace (the ace's face on Power). A card asset scores its face on its own track.
		const claimant = page.locator('.sheet-panel').nth(0).locator('.choice-btn', { hasText: 'The Claimant' });
		await claimant.click();
		const detail = page.locator('.choice-detail');
		await expect(detail).toBeVisible();
		await expect(detail.locator('.detail-track', { hasText: `+${V.cardFace.K} KNOWLEDGE` })).toHaveCount(1);
		await expect(detail.locator('.detail-track', { hasText: `+${V.cardFace.A} POWER` })).toHaveCount(1);
		await expect(detail).not.toContainText('↑');
	});
});
