import { test, expect, type Browser } from './fixtures';
import { cleanupGameAfterEach, visitTable } from './helpers';
import { E2E } from './baseUrl';

// The column group (owner, 2026-12-11): the title bar and the player row are as
// wide as the columns below them, centred, and Home, Help and the chips keep the
// 8px gutter inside that box, so their icons line up with the columns' content.
// Measured in a real browser, because the claim is about boxes. Each width is one
// layout: a phone, one column capped and centred, two columns filling the window,
// two columns capped (888), three columns capped (1336).

const track = cleanupGameAfterEach();

const GUTTER = 8;

/** One width's expected group: the window, or the layout's cap when it is narrower
 *  than the window. */
const CASES = [
	{ name: 'phone', width: 375, cap: 440 },
	{ name: 'one column, capped', width: 600, cap: 440 },
	{ name: 'two columns, filling the window', width: 820, cap: 888 },
	{ name: 'two columns, capped', width: 1024, cap: 888 },
	{ name: 'three columns, capped', width: 1440, cap: 1336 },
];

async function openTable(browser: Browser, width: number) {
	const ctx = await browser.newContext({ baseURL: E2E, viewport: { width, height: 900 } });
	const login = await ctx.request.post('/api/dev/login?username=alice');
	expect(login.ok()).toBeTruthy();
	const seed = await ctx.request.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob', 'carol'] },
	});
	expect(seed.ok()).toBeTruthy();
	const { game_id: tableId } = await seed.json();
	track(tableId);
	const page = await ctx.newPage();
	await visitTable(page, tableId);
	await expect(page.locator('.title-bar .home')).toBeVisible();
	return { ctx, page };
}

/** The boxes that must agree, in CSS pixels. */
function boxes(page: import('./fixtures').Page) {
	return page.evaluate(() => {
		const box = (el: Element | null) => {
			if (!el) throw new Error('missing element');
			const r = el.getBoundingClientRect();
			return { left: r.left, right: r.right, width: r.width };
		};
		const panes = document.querySelector('.panes');
		return {
			vw: window.innerWidth,
			panes: box(panes),
			title: box(document.querySelector('.title-bar')),
			players: box(document.querySelector('nav[aria-label="Players"]')),
			home: box(document.querySelector('.title-bar .home svg')),
			help: box(document.querySelector('.title-bar .help-button svg')),
			firstColumn: box(panes?.querySelector('.shell-column[data-shown="true"]') ?? null),
		};
	});
}

for (const c of CASES) {
	test(`${c.name} (${c.width}px): the header and the row are the column group, and their icons sit in the gutter`, async ({
		browser,
	}) => {
		const { ctx, page } = await openTable(browser, c.width);
		try {
			const b = await boxes(page);
			const expectedWidth = Math.min(c.width, c.cap);

			// The group is the window, or the layout's cap centred in it.
			expect(b.panes.width).toBeCloseTo(expectedWidth, 0);
			expect(b.panes.left).toBeCloseTo((c.width - expectedWidth) / 2, 0);

			// The title bar and the row are that box, not the window.
			expect(b.title.left).toBeCloseTo(b.panes.left, 0);
			expect(b.title.right).toBeCloseTo(b.panes.right, 0);
			expect(b.players.left).toBeCloseTo(b.panes.left, 0);
			expect(b.players.right).toBeCloseTo(b.panes.right, 0);

			// Home and Help keep the gutter inside the box, so the icons sit where the
			// columns' content starts (the column itself has no padding outside it).
			expect(b.firstColumn.left).toBeCloseTo(b.panes.left, 0);
			expect(b.home.left).toBeCloseTo(b.panes.left + GUTTER, 0);
			expect(b.help.right).toBeCloseTo(b.panes.right - GUTTER, 0);
		} finally {
			await ctx.close();
		}
	});
}
