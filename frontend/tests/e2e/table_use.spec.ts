import { test, expect } from './fixtures';
import { E2E } from './baseUrl';
import { cleanupGameAfterEach, tableTitle, visitTable } from './helpers';

// Opening a table counts as using it, and a skip of turn reminders reads it
// ("last here" too). That needs the tab on screen: a browser restoring its tabs
// at launch loads the background ones, and nobody has seen them.

const track = cleanupGameAfterEach();

test('a table loaded in a hidden tab records nothing until it is shown', async ({ browser }) => {
	const ctx = await browser.newContext({ baseURL: E2E });
	expect((await ctx.request.post('/api/dev/login?username=alice')).ok()).toBeTruthy();
	const seed = await ctx.request.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob'] },
	});
	expect(seed.ok()).toBeTruthy();
	const { game_id: tableId } = await seed.json();
	track(tableId);

	const page = await ctx.newPage();
	await page.addInitScript(() => {
		let state = 'hidden';
		Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
		(window as unknown as { show: () => void }).show = () => {
			state = 'visible';
			document.dispatchEvent(new Event('visibilitychange'));
		};
	});

	// Each report, marked with whether the tab had been shown when it went.
	let shown = false;
	const visits: boolean[] = [];
	const used: boolean[] = [];
	page.on('request', (req) => {
		if (req.method() === 'POST' && req.url().endsWith(`/api/tables/${tableId}/activity`)) {
			visits.push(shown);
		}
	});
	page.on('websocket', (ws) =>
		ws.on('framesent', (f) => {
			if (String(f.payload).includes('"table.used"')) used.push(shown);
		}),
	);

	await visitTable(page, tableId);
	// The page draws once its first load is over, past where it would report.
	await expect(tableTitle(page)).toHaveText(/^Row\s+\d+/);
	await page.waitForLoadState('networkidle');

	shown = true;
	await page.evaluate(() => (window as unknown as { show: () => void }).show());

	await expect.poll(() => visits.length).toBeGreaterThan(0);
	await expect.poll(() => used.length).toBeGreaterThan(0);
	expect(visits, 'the activity posts, by whether the tab had been shown').toEqual([true]);
	expect(used, 'the table.used frames, by whether the tab had been shown').toEqual([true]);
	await ctx.close();
});
