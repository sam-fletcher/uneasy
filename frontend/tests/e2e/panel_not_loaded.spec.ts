import { test, expect, expectFailedRequest } from './fixtures';
import { cleanupGameAfterEach, visitTable } from './helpers';
import { closeContextsAfterEach, declareWar, runScene, seedWarGame } from './helpers/make_war';

// A plan panel is code of its own, fetched when a plan needs it (plans/registry.ts). When it can't be
// fetched, its place offers to reload the page (plans/LazyPlanPanel.svelte). A war's delay vote is a
// takeover, so one player has their own screen there and another has a copy of it, whose controls are
// switched off: the button has to work on both.

const track = cleanupGameAfterEach();
closeContextsAfterEach();

// Words only the war's delay vote draws, to find its chunk among names that are hashes.
const VOTE = 'The row delay is the average of each participant';

for (const [who, whose] of [
	['bob', 'on the voter’s own screen'],
	['carol', 'on a watcher’s copy'],
] as const) {
	test(`a panel whose code can't be fetched offers a reload that brings it, ${whose}`, async ({ browser }) => {
		const g = await seedWarGame(browser, { width: 375, height: 812 });
		track(g.gameID);
		await runScene(g);
		await declareWar(g);

		const page = await g.ctx[who].newPage();
		let down = true;
		await page.route(/\/_app\/immutable\/chunks\/[\w-]+\.js$/, async (route) => {
			const response = await route.fetch();
			if (down && (await response.text()).includes(VOTE)) {
				const path = new URL(route.request().url()).pathname;
				expectFailedRequest({ status: 'aborted', path: new RegExp(`^${path.replace(/[/.]/g, '\\$&')}$`) });
				return route.abort();
			}
			await route.fulfill({ response });
		});
		await visitTable(page, g.gameID);

		const reload = page.getByRole('button', { name: 'Reload the page' });
		await expect(page.getByText("This plan's panel could not be loaded.")).toBeVisible();
		await expect(page.locator('[data-watching="true"]').filter({ has: reload })).toHaveCount(who === 'carol' ? 1 : 0);
		expect((await reload.boundingBox())!.height).toBeGreaterThanOrEqual(44);
		await expect(page.getByText(VOTE)).toHaveCount(0);

		down = false;
		await reload.click();
		await expect(page.getByText(VOTE)).toBeVisible();
	});
}
