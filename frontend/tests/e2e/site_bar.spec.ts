import { test, expect } from './fixtures';
import { setTextSize } from './helpers/textSize';

// The site's top bar (routes/+layout.svelte). The Profile is the one page where it has a title as
// well as its links, so the fullest it gets; `/locked-out` stands for the pages without one.

test('nothing in the top bar is past the edge of a 320px screen, at the usual text size or twice it', async ({
	page,
}) => {
	const res = await page.context().request.post(`/api/dev/login?username=sb${Math.random().toString(36).slice(2, 6)}`);
	expect(res.ok(), 'dev-login failed').toBeTruthy();
	await page.setViewportSize({ width: 320, height: 812 });

	for (const size of [16, 32]) {
		await setTextSize(page, size);
		await page.goto('/profile');
		const bar = page.locator('.site-header');
		await expect(bar).toBeVisible();
		expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(`${size}px`);

		const controls = [...(await bar.getByRole('link').all()), bar.getByRole('button', { name: /How to play/ })];
		expect(controls).toHaveLength(3);
		for (const item of [bar.getByRole('heading'), ...controls]) {
			const box = (await item.boundingBox())!;
			expect(box.x).toBeGreaterThanOrEqual(0);
			expect(box.x + box.width).toBeLessThanOrEqual(320);
		}
		for (const control of controls) {
			const box = (await control.boundingBox())!;
			expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
		}
		// Large text moves a link down rather than breaking its words in two.
		if (size === 32) {
			for (const link of controls.slice(0, 2)) expect((await link.boundingBox())!.height).toBeLessThan(50);
		}
		// One line, the table bar's height, at the usual size.
		if (size === 16) expect((await bar.boundingBox())!.height).toBe(52);
	}
});

test('a page without a title draws no empty line above the links', async ({ page }) => {
	const res = await page.context().request.post(`/api/dev/login?username=sb${Math.random().toString(36).slice(2, 6)}`);
	expect(res.ok(), 'dev-login failed').toBeTruthy();
	await page.setViewportSize({ width: 320, height: 812 });
	await setTextSize(page, 32);
	await page.goto('/locked-out');
	const bar = page.locator('.site-header');
	await expect(bar).toBeVisible();

	await expect(bar.getByRole('heading')).toHaveCount(0);
	const first = (await bar.getByRole('link').first().boundingBox())!;
	expect(first.y - (await bar.boundingBox())!.y).toBeLessThan(1);
});
