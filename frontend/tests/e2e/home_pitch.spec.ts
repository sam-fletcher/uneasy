import { test, expect } from './fixtures';
import { E2E } from './baseUrl';

// The pitch below the entry screen's form (lib/components/home/HomePitch.svelte):
// what the game is like, for someone who has never heard of it. Its button
// takes the visitor back up to the form, on Sign up.

test.use({ viewport: { width: 375, height: 667 } });

test('the pitch sits below the form, and its button brings back the form on Sign up', async ({ page }) => {
	await page.goto(`${E2E}/`);
	const form = page.locator('form.entry');
	await expect(form).toBeVisible();
	await expect(page.getByRole('tab', { name: 'Log in' })).toHaveAttribute('aria-selected', 'true');

	// Below the form: the hand of cards, described for a screen reader, and the twelve plans.
	await expect(page.getByRole('img', { name: /Queen Aveline/ })).toBeVisible();
	await expect(page.locator('.pitch li')).toHaveCount(12);
	const formBox = await form.boundingBox();
	const pitchBox = await page.locator('.pitch').boundingBox();
	expect(pitchBox!.y).toBeGreaterThan(formBox!.y + formBox!.height);

	const signUpFree = page.getByRole('button', { name: 'Sign up free' });
	await signUpFree.scrollIntoViewIfNeeded();
	await expect(form).not.toBeInViewport();
	await signUpFree.click();

	await expect(page.getByRole('tab', { name: 'Sign up' })).toHaveAttribute('aria-selected', 'true');
	await expect(page.getByRole('tab', { name: 'Sign up' })).toBeFocused();
	await expect(page.getByLabel('Player name')).toBeInViewport();
});
