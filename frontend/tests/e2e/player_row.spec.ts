import { test, expect, type Browser, type Page } from './fixtures';
import { cleanupGameAfterEach } from './helpers';
import { E2E } from './baseUrl';

// The player row under the title bar (PlayerRow.svelte), checked in a real
// browser because the two things it promises are geometry: the chips sit centred
// at every width, and an overflowing row opens with your own chip in the middle,
// as far as scrolling allows (owner, 2026-12-11). A stylesheet test can't see
// either.

const PHONE = { width: 375, height: 812 };

const track = cleanupGameAfterEach();

/** Seeds a main-event table with these players and opens it as `me`, who must be
 *  one of them. Returns the page; the caller closes the context. */
async function openRow(browser: Browser, viewport: { width: number; height: number }, names: string[], me: string) {
	const ctx = await browser.newContext({ baseURL: E2E, viewport });
	const login = await ctx.request.post(`/api/dev/login?username=${me}`);
	expect(login.ok()).toBeTruthy();
	const seed = await ctx.request.post('/api/dev/seed', {
		data: { phase: 'main_event', players: names },
	});
	expect(seed.ok()).toBeTruthy();
	const { game_id: tableId } = await seed.json();
	track(tableId);
	const page = await ctx.newPage();
	await page.goto(`/table/${tableId}`);
	await expect(page.locator('nav[aria-label="Players"] [data-player-id]').first()).toBeVisible();
	return { ctx, page };
}

/** Where the chips sit inside the row's box, in CSS pixels. `leftGap` and
 *  `rightGap` are the empty space either side of the chips (equal when centred);
 *  `youOffset` is how far your chip's middle sits from the row's middle; `atStart`
 *  and `atEnd` say whether the row has scrolled as far as it can either way. */
function rowGeometry(page: Page) {
	return page.evaluate(() => {
		const row = document.querySelector<HTMLElement>('nav[aria-label="Players"]');
		if (!row) throw new Error('no player row');
		const chips = [...row.querySelectorAll<HTMLElement>('[data-player-id]')];
		const box = row.getBoundingClientRect();
		const first = chips[0].getBoundingClientRect();
		const last = chips[chips.length - 1].getBoundingClientRect();
		const you = row.querySelector<HTMLElement>('[aria-label*="(you)"]')?.getBoundingClientRect();
		return {
			leftGap: first.left - box.left,
			rightGap: box.right - last.right,
			youOffset: you ? you.left + you.width / 2 - (box.left + box.width / 2) : null,
			overflows: row.scrollWidth > row.clientWidth,
			atStart: row.scrollLeft <= 1,
			atEnd: row.scrollLeft + row.clientWidth >= row.scrollWidth - 1,
			order: chips.map((c) => c.getAttribute('title')),
		};
	});
}

test('the chips are centred on a phone, where they used to start at the left', async ({ browser }) => {
	const { ctx, page } = await openRow(browser, PHONE, ['alice', 'bob', 'carol'], 'alice');
	try {
		const g = await rowGeometry(page);
		expect(g.overflows).toBe(false);
		// Within a pixel: the chips' box is whole pixels wide, the gap is not.
		expect(Math.abs(g.leftGap - g.rightGap)).toBeLessThan(1);
	} finally {
		await ctx.close();
	}
});

test('an overflowing row opens with your own chip in the middle, in seat order', async ({ browser }) => {
	// Five chips overflow a phone. carol is the third seat, so the row scrolls
	// toward her middle; the scroll stops at the row's end, where the trailing
	// padding is, so she can sit a few pixels off centre (as far as scrolling allows).
	const names = ['alice', 'bob', 'carol', 'dan', 'eve'];
	const { ctx, page } = await openRow(browser, PHONE, names, 'carol');
	try {
		// The scroll happens after the first paint, so wait for it rather than read once.
		await expect
			.poll(
				async () => {
					const g = await rowGeometry(page);
					return g.youOffset !== null && (Math.abs(g.youOffset) < 2 || g.atEnd);
				},
				{ timeout: 5000 },
			)
			.toBe(true);

		const g = await rowGeometry(page);
		expect(g.overflows).toBe(true);
		expect(g.atStart).toBe(false);
		expect(Math.abs(g.youOffset ?? Infinity)).toBeLessThan(4);
		expect(g.order).toEqual(names);
		// Clipped on the left, so the left fade shows; the right end is in view, so none.
		await expect(page.locator('.player-row')).toHaveClass(/fade-left/);
		await expect(page.locator('.player-row')).not.toHaveClass(/fade-right/);
	} finally {
		await ctx.close();
	}
});

test('an overflowing row opens at the start when you are the first seat', async ({ browser }) => {
	// Centring is as far as scrolling allows: the first chip cannot move past the
	// start, so the row stays at its left end and the fade shows on the right only.
	const names = ['alice', 'bob', 'carol', 'dan', 'eve'];
	const { ctx, page } = await openRow(browser, PHONE, names, 'alice');
	try {
		const g = await rowGeometry(page);
		expect(g.overflows).toBe(true);
		expect(g.leftGap).toBeLessThan(12);
		await expect(page.locator('.player-row')).not.toHaveClass(/fade-left/);
		await expect(page.locator('.player-row')).toHaveClass(/fade-right/);
	} finally {
		await ctx.close();
	}
});
