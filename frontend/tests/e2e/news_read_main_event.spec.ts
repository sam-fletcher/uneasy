import { test, expect, type Page } from './fixtures';
import { cleanupGameAfterEach, tableTitle, visitTable } from './helpers';
import { E2E } from './baseUrl';

// The asset-news read (the blue dot, GET /seen/assets) is skipped in the Prologue,
// where the server records no news (assetNewsState.svelte.ts, recordsAssetNews).
// The Prologue's last step, the closing, ends on a live phase change into the Main
// Event, and the page must ask on that change: its first row's news is read then,
// not only on a later page load.

const track = cleanupGameAfterEach();

const ASSET_NEWS_READ = /\/seen\/assets$/;

/** The news reads a page makes from now on, under the table's API prefix. */
function countNewsReads(page: Page, gameID: number) {
	const reads: string[] = [];
	page.on('request', (req) => {
		if (req.method() !== 'GET' || !req.url().includes(`/api/tables/${gameID}/`)) return;
		const path = new URL(req.url()).pathname;
		if (ASSET_NEWS_READ.test(path)) reads.push(path);
	});
	return () => reads;
}

test('the first Main Event row reads the news on the live phase change, not the Prologue', async ({ browser }) => {
	const aliceCtx = await browser.newContext({ baseURL: E2E });
	const bobCtx = await browser.newContext({ baseURL: E2E });
	const carolCtx = await browser.newContext({ baseURL: E2E });
	const daveCtx = await browser.newContext({ baseURL: E2E });
	await aliceCtx.request.post('/api/dev/login?username=alice');
	await bobCtx.request.post('/api/dev/login?username=bob');
	await carolCtx.request.post('/api/dev/login?username=carol');
	await daveCtx.request.post('/api/dev/login?username=dave');

	const res = await aliceCtx.request.post('/api/dev/seed', {
		data: { phase: 'prologue_closing', players: ['alice', 'bob', 'carol', 'dave'] },
	});
	expect(res.ok()).toBeTruthy();
	const { game_id: gameID } = await res.json();
	track(gameID);

	const alicePage = await aliceCtx.newPage();
	// Listen before the first load, so the page-load read is counted too.
	const newsReads = countNewsReads(alicePage, gameID);
	await visitTable(alicePage, gameID);
	await expect(tableTitle(alicePage)).toHaveText('Prologue · Closing');
	// Let the page settle: its load and any resync must not have asked.
	await alicePage.waitForTimeout(500);
	expect(newsReads(), 'the Prologue read the news').toEqual([]);

	// Everyone readies (four players: at three, the closing also wants an extra
	// peer made first). The last ready moves the game into the Main Event live.
	for (const ctx of [aliceCtx, bobCtx, carolCtx, daveCtx]) {
		const ready = await ctx.request.post(`/api/tables/${gameID}/prologue/closing-ready`, { data: { ready: true } });
		expect(ready.ok(), 'closing-ready').toBeTruthy();
	}
	await expect(tableTitle(alicePage)).toHaveText(/^Row\s+\d+/);

	// The page asked on the change: its first row's news is read.
	await expect
		.poll(() => newsReads().length, { message: 'no news read on the Main Event transition' })
		.toBeGreaterThanOrEqual(1);

	await aliceCtx.close();
	await bobCtx.close();
	await carolCtx.close();
	await daveCtx.close();
});
