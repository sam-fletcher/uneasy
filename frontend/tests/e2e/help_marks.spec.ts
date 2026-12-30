import { test, expect, request as pwRequest, type Browser, type Locator, type Page } from './fixtures';
import { E2E } from './baseUrl';
import { cleanupGameAfterEach, visitTable } from './helpers';
import { openSeededChoosing, seatPlayers, seedPrologueChoosing } from './helpers/prologue_claim';
import { shot } from './helpers/fadeAudit';
import { PLAN_SUMMARIES } from '../../src/lib/plans/planSummaries';

// The small "?" marks that open Help at the tab that explains the idea, in a real browser: where each
// one is, how big its tap box is and what it overlaps (the unit suite, helpMarks.test.ts, cannot measure),
// which tab Help opens on, and Help over another sheet: above it, closed alone by its ✕, by Back and by
// Escape, with what lies under it intact. Everything at a phone's width unless the test says otherwise.

const PHONE = { width: 375, height: 812 };
const track = cleanupGameAfterEach();

type Rect = { x: number; y: number; width: number; height: number };

/** Every "?" mark's tap box under `scope`, with what it overlaps: every other control whose box meets it
 *  (more than a hair: layout is in fractions of a pixel, and a real overlap is at least 0.05px), and every
 *  point inside it that a tap would give to something else. The second looks at what the page paints under
 *  a finger, so it also sees a tap area stretched by a pseudo-element (`.select-tap::after`, `.m-tap`), which
 *  no element's own box shows. */
async function overlaps(scope: Locator) {
	return scope.evaluate((root) => {
		const CONTROLS =
			'button, a[href], input, textarea, select, summary, [role="checkbox"], [role="button"], [tabindex]';
		const visible = (el: Element) => {
			const r = el.getBoundingClientRect();
			const s = getComputedStyle(el);
			return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
		};
		const label = (el: Element) =>
			`${el.tagName.toLowerCase()}.${el.className || ''} "${(el.textContent ?? '').trim().slice(0, 30)}"`;
		const out: { mark: string; box: { w: number; h: number }; gap: number; hits: string[]; stolen: string[] }[] = [];
		for (const mark of root.querySelectorAll('.help-mark')) {
			// Only a point on screen can be asked what is under it.
			mark.scrollIntoView({ block: 'center', behavior: 'instant' });
			const m = mark.getBoundingClientRect();
			const hits: string[] = [];
			// Only what is on the same layer: a control under the sheet the mark is in is covered by its
			// scrim, not by the mark's box.
			const layer = mark.closest('[role="dialog"]') ?? document;
			for (const other of layer.querySelectorAll(CONTROLS)) {
				if (other === mark || mark.contains(other) || other.contains(mark) || !visible(other)) continue;
				if (other.getAttribute('tabindex') === '-1' && !other.matches('button, a, input, textarea, select')) continue;
				const o = other.getBoundingClientRect();
				const w = Math.min(m.right, o.right) - Math.max(m.left, o.left);
				const h = Math.min(m.bottom, o.bottom) - Math.max(m.top, o.top);
				if (w > 0.05 && h > 0.05) hits.push(label(other));
			}
			// A 7×5 grid of points, a hair inside the box: each must land on the mark.
			const stolen = new Set<string>();
			const radius = parseFloat(getComputedStyle(mark).borderTopLeftRadius) || 0;
			for (let ix = 0; ix < 7; ix++) {
				for (let iy = 0; iy < 5; iy++) {
					const x = m.left + 0.3 + ((m.width - 0.6) * ix) / 6;
					const y = m.top + 0.3 + ((m.height - 0.6) * iy) / 4;
					// The box's rounded corners are not the mark's to hold.
					const cx = Math.min(Math.max(x, m.left + radius), m.right - radius);
					const cy = Math.min(Math.max(y, m.top + radius), m.bottom - radius);
					if (Math.hypot(x - cx, y - cy) > radius) continue;
					const top = document.elementFromPoint(x, y);
					if (!top) stolen.add('a point off screen, which nothing was asked about');
					else if (!mark.contains(top)) stolen.add(label(top.closest(CONTROLS) ?? top));
				}
			}
			// From the end of the words before the mark to its glyph.
			const words = document.createRange();
			words.selectNodeContents(mark.parentElement!.previousElementSibling!);
			const end = Math.max(...[...words.getClientRects()].map((r) => r.right));
			out.push({
				mark: mark.getAttribute('aria-label') ?? '',
				box: { w: m.width, h: m.height },
				gap: mark.querySelector('svg')!.getBoundingClientRect().left - end,
				hits,
				stolen: [...stolen],
			});
		}
		return out;
	});
}

/** One mark's box must be this size and cover no other control. */
async function expectBox(scope: Locator, size: { w: number; h: number }) {
	const found = await overlaps(scope);
	expect(found.length, 'a mark is drawn').toBeGreaterThan(0);
	for (const f of found) {
		expect(f.box.w).toBeCloseTo(size.w, 0);
		expect(f.box.h).toBeCloseTo(size.h, 0);
		expect(f.box.w, 'at least 44 wide').toBeGreaterThanOrEqual(44);
		expect(f.box.h, 'never under 24 tall').toBeGreaterThanOrEqual(24);
		expect(f.gap, `${f.mark}: from the words to the glyph`).toBeCloseTo(18, 0);
		expect(f.hits, `${f.mark} covers another control`).toEqual([]);
		expect(f.stolen, `a tap inside ${f.mark}'s box goes to something else`).toEqual([]);
	}
}

const height = async (el: Locator) => (await el.boundingBox())!.height;

const helpSheet = (page: Page) =>
	page.getByRole('dialog').filter({ has: page.getByText('How to play', { exact: true }) });
/** The Help tab that is selected. */
const helpTab = (page: Page) => helpSheet(page).locator('nav.tabs [aria-pressed="true"]');

async function settle(sheet: Locator) {
	await sheet.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
}

/** Escape, Back and the sheet's ✕: each must close Help alone. `reopen` puts Help up again. */
async function closeHelpEachWay(page: Page, reopen: () => Promise<void>, stillThere: () => Promise<void>) {
	await reopen();
	await helpSheet(page).getByRole('button', { name: 'Close' }).click();
	await expect(helpSheet(page)).toHaveCount(0);
	await stillThere();

	await reopen();
	await page.keyboard.press('Escape');
	await expect(helpSheet(page)).toHaveCount(0);
	await stillThere();

	await reopen();
	await page.goBack();
	await expect(helpSheet(page)).toHaveCount(0);
	await stillThere();
}

async function seedMainEvent(players: string[]) {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const res = await fixture.post('/api/dev/seed', { data: { phase: 'main_event', current_row: 3, players } });
	expect(res.ok(), 'seed failed').toBeTruthy();
	const game = (await res.json()) as { game_id: number; players: { id: number; display_name: string }[] };
	await fixture.dispose();
	track(game.game_id);
	return game;
}

async function playerPage(browser: Browser, name: string, gameID: number, viewport = PHONE) {
	const ctx = await browser.newContext({ baseURL: E2E, viewport });
	await ctx.request.post(`/api/dev/login?username=${name}`);
	const page = await ctx.newPage();
	await visitTable(page, gameID);
	return { ctx, page };
}

async function openRetinue(page: Page, name: string) {
	await page.getByRole('button', { name: new RegExp(`^View ${name}'s retinue`) }).click();
	const sheet = page.getByRole('dialog').filter({ has: page.locator('.sheet-title', { hasText: /Retinue/ }) });
	await expect(sheet).toBeVisible();
	await settle(sheet);
	return sheet;
}

test('the choosing screen: the mark is beside the instruction, 44×44, and opens Rankings', async ({ browser }) => {
	const { gameID, seats } = await openSeededChoosing(browser, track, PHONE, { round: 2, claims: 1 });
	const { alice, bob } = seats;
	await Promise.all([visitTable(alice.page, gameID), visitTable(bob.page, gameID)]);
	const status = bob.page.locator('.choice-status');
	await expect(status).toContainText('Claim one tile from any category.');

	// Bob's move: the mark is there. Alice has claimed and is shown the faded copy of the first player still
	// to claim, which draws the same line, so the same mark: it only reads, so it works there too, and the
	// copy's row is the same height.
	const mark = status.getByRole('button', { name: 'Help: the tracks' });
	await expect(mark).toBeVisible();
	await expect(alice.page.locator('.choice-status').getByRole('button', { name: 'Help: the tracks' })).toBeVisible();
	expect(await height(status)).toBe(await height(alice.page.locator('.choice-status')));
	await expectBox(bob.page.locator('.choice-status'), { w: 44, h: 44 });
	await shot(bob.page, 'help-marks-choosing');

	await mark.click();
	await expect(helpSheet(bob.page)).toBeVisible();
	await expect(helpTab(bob.page)).toHaveText('Rankings');
	await shot(bob.page, 'help-marks-choosing-help');

	for (const s of Object.values(seats)) await s.ctx.close();
});

test('the Public Record: each tab’s heading has a 44px "?" that covers nothing and opens Help on its Public Record tab', async ({
	browser,
}) => {
	const game = await seedMainEvent(['alice', 'bob']);
	const { ctx, page } = await playerPage(browser, 'alice', game.game_id);
	await page
		.getByRole('navigation', { name: 'Panes' })
		.getByRole('button', { name: /Public Record/ })
		.click();
	const column = page.getByRole('complementary', { name: 'Public Record' });
	for (const tab of ['Events', 'Laws', 'Rumors']) {
		await page
			.getByRole('navigation', { name: 'Public Record' })
			.getByRole('button', { name: new RegExp(tab) })
			.click();
		const heading = column.locator('.record-heading');
		await expect(heading.getByRole('heading', { name: tab })).toBeVisible();
		await expectBox(heading, { w: 44, h: 44 });
		await heading.getByRole('button', { name: 'Help: the Public Record' }).click();
		await expect(helpSheet(page)).toBeVisible();
		await expect(helpTab(page)).toHaveText('Public Record');
		await shot(page, `help-marks-record-${tab.toLowerCase()}`);
		await helpSheet(page).getByRole('button', { name: 'Close' }).click();
		await expect(helpSheet(page)).toHaveCount(0);
	}
	await ctx.close();
});

/** Opens the claim sheet of the first free tile of Hailing From, whose claim makes an asset: its form
 *  has the marginalia field. */
async function openClaimSheet(page: Page) {
	await page.getByRole('button', { name: /^Hailing From/ }).click();
	await page.locator('[data-tile-key]:not(.claimed)').first().click();
	await page.getByRole('button', { name: 'Claim this tile' }).click();
	const claim = page.locator('.modal-sheet');
	await expect(claim).toBeVisible();
	return claim;
}

test('the claim sheet: Help opens over it, on Assets, and closing Help leaves the claim as it was', async ({
	browser,
}) => {
	const { gameID, seats } = await openSeededChoosing(browser, track, PHONE, { round: 2, claims: 1 });
	const { bob } = seats;
	const page = bob.page;
	await visitTable(page, gameID);
	await expect(page.locator('.choice-status')).toContainText('Claim one tile from any category.');

	const claim = await openClaimSheet(page);

	const marginalia = claim.locator('textarea').first();
	await expect(marginalia).toBeVisible();
	await marginalia.fill('Keeps the ledgers, and the secrets in them.');
	const label = claim.locator('.acf-label-row').first();
	await expect(label).toContainText(/marginalia/i);
	await expectBox(claim, { w: 56, h: 28 });
	// The row is one label tall: the mark hangs out of it.
	const nameLabel = claim.locator('.acf-label').first();
	expect(await height(label)).toBeCloseTo(await height(nameLabel), 0);
	await shot(page, 'help-marks-claim-form');

	const typed = async () => {
		await expect(claim).toBeVisible();
		await expect(claim.locator('textarea').first()).toHaveValue('Keeps the ledgers, and the secrets in them.');
	};
	const openHelpOver = async () => {
		await claim.getByRole('button', { name: 'Help: assets' }).first().click();
		await expect(helpSheet(page)).toBeVisible();
		await settle(helpSheet(page));
		await expect(helpTab(page)).toHaveText('Assets');
	};

	// Two taps before the page has drawn Help (both land in one task): one Help, not two.
	await claim
		.getByRole('button', { name: 'Help: assets' })
		.first()
		.evaluate((el) => {
			(el as HTMLElement).click();
			(el as HTMLElement).click();
		});
	await expect(helpSheet(page)).toHaveCount(1);
	await settle(helpSheet(page));
	// Above the claim sheet, scrim included: the point at the claim sheet's top-left is Help's scrim.
	const onTop = await page.evaluate(() => {
		const el = document.elementFromPoint(20, 20);
		return !!el?.closest('.scope');
	});
	expect(onTop, 'Help covers the claim sheet').toBe(true);
	await shot(page, 'help-marks-over-claim');
	// One Back takes that one Help away and leaves the claim sheet, so the history held one entry for it.
	await page.goBack();
	await expect(helpSheet(page)).toHaveCount(0);
	await typed();

	await closeHelpEachWay(page, openHelpOver, typed);

	// The history stack is as it was: one Back takes the claim sheet itself, and we are still on the table.
	await page.goBack();
	await expect(claim).toHaveCount(0);
	await expect(page).toHaveURL(new RegExp(`/table/${gameID}$`));

	for (const s of Object.values(seats)) await s.ctx.close();
});

test('a real double tap on a mark is never two Helps, and leaves the history level with what is open', async ({
	browser,
}) => {
	const { gameID, seats } = await openSeededChoosing(browser, track, PHONE, { round: 2, claims: 1 });
	const page = seats.bob.page;
	await visitTable(page, gameID);
	const claim = await openClaimSheet(page);

	// The second tap may land on Help's scrim and close it, or before it is drawn: which is not the point.
	await claim.getByRole('button', { name: 'Help: assets' }).first().dblclick();
	await page.waitForTimeout(500);
	if (await helpSheet(page).count()) await page.keyboard.press('Escape');
	await expect(helpSheet(page)).toHaveCount(0);
	await expect(claim).toBeVisible();
	// One Back takes the claim sheet, not a ghost Help, and we are still on the table.
	await page.goBack();
	await expect(claim).toHaveCount(0);
	await expect(page).toHaveURL(new RegExp(`/table/${gameID}$`));

	for (const s of Object.values(seats)) await s.ctx.close();
});

test('on two columns, Help over the claim sheet covers the whole screen, as the claim sheet does', async ({
	browser,
}) => {
	const { gameID, players } = await seedPrologueChoosing(['alice', 'bob', 'carol'], { round: 2, claims: 1 });
	track(gameID);
	const seats = await seatPlayers(browser, players, { width: 900, height: 800 });
	const page = seats.bob.page;
	await visitTable(page, gameID);
	const claim = await openClaimSheet(page);
	await claim.getByRole('button', { name: 'Help: assets' }).first().click();
	await expect(helpSheet(page)).toBeVisible();
	await settle(helpSheet(page));
	// The claim sheet is a dialog over the whole window, so Help's scope is the whole window, not a column.
	const scope = await helpSheet(page).evaluate((el) => el.closest('.scope')!.getBoundingClientRect().toJSON() as Rect);
	expect(scope).toMatchObject({ x: 0, y: 0, width: 900, height: 800 });
	await shot(page, 'help-marks-two-columns-claim');
	await page.keyboard.press('Escape');
	await expect(helpSheet(page)).toHaveCount(0);
	await expect(claim).toBeVisible();

	for (const s of Object.values(seats)) await s.ctx.close();
});

test('the Closing\'s title form, "The title, in your words", has the mark too', async ({ browser }) => {
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	expect((await ctx.request.post('/api/dev/login?username=alice')).ok()).toBeTruthy();
	const res = await ctx.request.post('/api/dev/seed', {
		data: { phase: 'prologue_closing', players: ['alice', 'bob', 'carol'] },
	});
	expect(res.ok()).toBeTruthy();
	const { game_id: gameID } = await res.json();
	track(gameID);
	const page = await ctx.newPage();
	await visitTable(page, gameID);

	await page.locator('.title-chip').first().click();
	const label = page.locator('.acf-label-row', { hasText: 'The title, in your words' });
	await expect(label).toBeVisible();
	await expectBox(page.locator('.acf-label-row').locator('xpath=..'), { w: 56, h: 28 });
	expect(await height(label)).toBeCloseTo(await height(page.locator('.acf-label', { hasText: /^Name$/ })), 0);
	await label.scrollIntoViewIfNeeded();
	await shot(page, 'help-marks-closing-title');

	await label.getByRole('button', { name: 'Help: assets' }).click();
	await expect(helpTab(page)).toHaveText('Assets');
	await ctx.close();
});

test('the retinue: a mark on your own title, one on an open card with its count, and Help over it', async ({
	browser,
}) => {
	const g = await seedMainEvent(['hm_alice', 'hm_bob']);
	const { ctx, page } = await playerPage(browser, 'hm_alice', g.game_id);
	try {
		// Your own retinue.
		const own = await openRetinue(page, 'hm_alice');
		await expect(own.locator('.sheet-title')).toContainText('Your Retinue');
		const title = own.getByRole('button', { name: 'Help: assets' }).first();
		await expect(title).toBeVisible();
		await expectBox(own.locator('.title-line'), { w: 44, h: 44 });
		expect(await height(own.locator('.title-line'))).toBeCloseTo(44, 0);
		await shot(page, 'help-marks-retinue-own');

		// An open card: MARGINALIA with its count, and the 56×24 mark, in the row's own height.
		await own.locator('.card button.header').first().click();
		const row = own.locator('.sub-heading-row').first();
		await expect(row).toContainText(/Marginalia\s+\d\/4/i);
		await expectBox(own.locator('.card .body'), { w: 56, h: 24 });
		expect(await height(row)).toBeCloseTo(await height(row.locator('.sub-heading')), 0);
		await shot(page, 'help-marks-retinue-card');

		// Help over the retinue: one Escape and one Back each close Help alone.
		const reopen = async () => {
			await own.locator('.title-line').getByRole('button', { name: 'Help: assets' }).click();
			await expect(helpSheet(page)).toBeVisible();
			await settle(helpSheet(page));
			await expect(helpTab(page)).toHaveText('Assets');
		};
		await reopen();
		await shot(page, 'help-marks-over-retinue');
		await page.keyboard.press('Escape');
		await expect(helpSheet(page)).toHaveCount(0);
		await expect(own).toBeVisible();
		await reopen();
		await helpSheet(page).getByRole('button', { name: 'Close' }).click();
		await expect(helpSheet(page)).toHaveCount(0);
		await expect(own).toBeVisible();
		await reopen();
		await page.goBack();
		await expect(helpSheet(page)).toHaveCount(0);
		await expect(own).toBeVisible();
		// The retinue's own Back and Escape still work, alone.
		await page.keyboard.press('Escape');
		await expect(own).toHaveCount(0);

		// Someone else's retinue gets the same marks, and the count.
		const theirs = await openRetinue(page, 'hm_bob');
		await expect(theirs.locator('.sheet-title')).toContainText("hm_bob's Retinue");
		// No mark on the title: the presence stays on the title's own line.
		await expect(theirs.locator('.title-row .help-mark')).toHaveCount(0);
		const lineOf = async (el: Locator) => (await el.boundingBox())!;
		const [t, p] = [await lineOf(theirs.locator('.title-text')), await lineOf(theirs.locator('.presence'))];
		expect(p.y + p.height / 2).toBeGreaterThan(t.y);
		expect(p.y + p.height / 2).toBeLessThan(t.y + t.height);
		await shot(page, 'help-marks-retinue-theirs-title');
		await theirs.locator('.card button.header').first().click();
		await expect(theirs.locator('.sub-heading-row').first()).toContainText(/Marginalia\s+\d\/4/i);
		await expectBox(theirs.locator('.card .body'), { w: 56, h: 24 });
		await shot(page, 'help-marks-retinue-theirs');
	} finally {
		await ctx.close();
	}
});

test('the Rankings sheet: a mark beside its title, 44×44, and Help over it on Rankings', async ({ browser }) => {
	const g = await seedMainEvent(['hm_erin', 'hm_finn']);
	const { ctx, page } = await playerPage(browser, 'hm_erin', g.game_id);
	try {
		await page.getByRole('button', { name: /^Rankings/ }).click();
		const sheet = page.getByRole('dialog').filter({ has: page.locator('.rankings-sheet') });
		await expect(sheet).toBeVisible();
		await settle(sheet);
		// Beside the title, the full 44×44, clear of the close button, and the line no taller than the title.
		await expectBox(sheet.locator('.title-line'), { w: 44, h: 44 });
		expect(await height(sheet.locator('.title-line'))).toBeCloseTo(44, 0);
		await shot(page, 'help-marks-rankings-sheet');

		const reopen = async () => {
			await sheet.locator('.title-line').getByRole('button', { name: 'Help: the rankings' }).click();
			await expect(helpSheet(page)).toBeVisible();
			await settle(helpSheet(page));
			await expect(helpTab(page)).toHaveText('Rankings');
		};
		await reopen();
		await shot(page, 'help-marks-over-rankings');
		await page.keyboard.press('Escape');
		await expect(helpSheet(page)).toHaveCount(0);
		await closeHelpEachWay(page, reopen, async () => expect(sheet).toBeVisible());
		// The sheet's own Escape still works, alone.
		await page.keyboard.press('Escape');
		await expect(sheet).toHaveCount(0);
	} finally {
		await ctx.close();
	}
});

test("on two columns, Help over a retinue covers the retinue's column", async ({ browser }) => {
	const g = await seedMainEvent(['hm_cara', 'hm_dan']);
	const { ctx, page } = await playerPage(browser, 'hm_cara', g.game_id, { width: 900, height: 800 });
	try {
		const retinue = await openRetinue(page, 'hm_cara');
		const scopeOf = (sheet: Locator) =>
			sheet.evaluate((el) => el.closest('.scope')!.getBoundingClientRect().toJSON() as Rect);
		const under = await scopeOf(retinue);
		await retinue.getByRole('button', { name: 'Help: assets' }).first().click();
		await expect(helpSheet(page)).toBeVisible();
		await settle(helpSheet(page));
		const over = await scopeOf(helpSheet(page));
		expect(over).toEqual(under);
		await shot(page, 'help-marks-two-columns');
		await page.keyboard.press('Escape');
		await expect(helpSheet(page)).toHaveCount(0);
		await expect(retinue).toBeVisible();
	} finally {
		await ctx.close();
	}
});

test('the lobby\'s "Skim the basic rules" row opens Help on its first tab, not an empty sheet', async ({ browser }) => {
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	expect((await ctx.request.post('/api/dev/login?username=hm_lobby')).ok()).toBeTruthy();
	const { game } = await (await ctx.request.post('/api/tables')).json();
	track(game.id);
	const page = await ctx.newPage();
	await visitTable(page, game.id);
	await page.getByRole('button', { name: /Skim the basic rules/ }).click();
	await expect(helpSheet(page)).toBeVisible();
	await expect(helpTab(page)).toHaveText('Goal');
	await expect(helpSheet(page).locator('.body')).not.toBeEmpty();
	await ctx.close();
});

// ── Help's plan names ─────────────────────────────────────────────────────────
// Each name in the Plans tab opens its plan's summary (DECISIONS "Plan summaries"). The card is
// a peek over the Help sheet, so it closes alone. The words are lib/plans/planSummaries.ts's.

/** The plan types with the names Help prints, in the words file's order (the grid's columns). */
const PLAN_NAMES: [keyof typeof PLAN_SUMMARIES, string][] = [
	['make_demands', 'Make Demands'],
	['propose_decree', 'Propose Decree'],
	['exchange_courtiers', 'Exchange Courtiers'],
	['make_war', 'Make War'],
	['make_introductions', 'Make Introductions'],
	['seek_answers', 'Seek Answers'],
	['chronicle_histories', 'Chronicle Histories'],
	['clandestinely_liaise', 'Clandestinely Liaise'],
	['spread_propaganda', 'Spread Propaganda'],
	['spread_rumors', 'Spread Rumors'],
	['propose_duel', 'Propose Duel'],
	['host_festivity', 'Host Festivity'],
];

const planName = (page: Page, name: string) => helpSheet(page).getByRole('button', { name, exact: true });
const planCard = (page: Page) => page.locator('.asset-peek');

async function openPlansTab(page: Page) {
	await page.getByRole('button', { name: 'How to play & feedback' }).click();
	await expect(helpSheet(page)).toBeVisible();
	await settle(helpSheet(page));
	await helpSheet(page).getByRole('button', { name: 'Plans', exact: true }).click();
}

/** What a finger gets at each name: the tallest run of points over its cell's middle that the name
 *  takes, and whether its cell's own corners go to it. */
function tapBoxes(page: Page) {
	return helpSheet(page).evaluate((sheet) => {
		return [...sheet.querySelectorAll<HTMLElement>('[data-plan-peek]')].map((link) => {
			const cell = link.closest('.plan-item')!.getBoundingClientRect();
			const x = cell.left + cell.width / 2;
			const hits = (px: number, py: number) => document.elementFromPoint(px, py) === link;
			let top = cell.top + cell.height / 2;
			let bottom = top;
			while (hits(x, top - 0.25)) top -= 0.25;
			while (hits(x, bottom + 0.25)) bottom += 0.25;
			const corners = [
				[cell.left + 0.5, cell.top + 0.5],
				[cell.right - 0.5, cell.top + 0.5],
				[cell.left + 0.5, cell.bottom - 0.5],
				[cell.right - 0.5, cell.bottom - 0.5],
			];
			return {
				name: link.textContent!.trim(),
				height: bottom - top,
				wholeCell: corners.every(([px, py]) => hits(px, py)),
			};
		});
	});
}

/** Every pair of name boxes that overlap, and every name box that covers a column's heading. The
 *  boxes are worked out from the `::after` that draws them: a hit test only sees the one on top, so
 *  it can't tell an overlap from a neighbour. */
function tapBoxOverlaps(page: Page) {
	return helpSheet(page).evaluate((sheet) => {
		const boxes = [...sheet.querySelectorAll<HTMLElement>('[data-plan-peek]')].map((link) => {
			const cell = link.closest('.plan-item')!.getBoundingClientRect();
			const after = getComputedStyle(link, '::after');
			const left = cell.left + parseFloat(after.left);
			const top = cell.top + parseFloat(after.top);
			return {
				name: link.textContent!.trim(),
				left,
				top,
				right: left + parseFloat(after.width),
				bottom: top + parseFloat(after.height),
			};
		});
		const headings = [...sheet.querySelectorAll('.plan-cat')].map((h) => {
			const r = h.getBoundingClientRect();
			return { name: h.textContent!.trim(), left: r.left, top: r.top, right: r.right, bottom: r.bottom };
		});
		const meet = (a: (typeof boxes)[number], b: (typeof boxes)[number]) =>
			Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.05 &&
			Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.05;
		return boxes.flatMap((a, i) =>
			[...boxes.slice(i + 1), ...headings].filter((b) => meet(a, b)).map((b) => `${a.name} / ${b.name}`),
		);
	});
}

test('Help on the landing page: every plan’s name opens its own card, and its whole cell presses', async ({
	browser,
}) => {
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	const page = await ctx.newPage();
	await page.goto('/');
	await openPlansTab(page);

	for (const [plan, name] of PLAN_NAMES) {
		await planName(page, name).click();
		await expect(planCard(page)).toHaveCount(1);
		await expect(page.getByRole('group', { name, exact: true })).toBeVisible();
		await expect(planCard(page)).toContainText(PLAN_SUMMARIES[plan].fiction);
		await expect(planCard(page)).toContainText(PLAN_SUMMARIES[plan].involves);
		for (const line of PLAN_SUMMARIES[plan].outcomes) await expect(planCard(page)).toContainText(line.text);
		// The same name again closes it (and leaves the next one uncovered).
		await planName(page, name).click();
		await expect(planCard(page)).toHaveCount(0);
	}

	// Overlaps first: two boxes that meet also take each other's corners, and this names them.
	expect(await tapBoxOverlaps(page), 'no name’s box meets another’s, or a heading').toEqual([]);
	const boxes = await tapBoxes(page);
	expect(boxes).toHaveLength(12);
	for (const box of boxes) {
		expect(box.wholeCell, `${box.name}: the cell’s corners press it`).toBe(true);
		expect(box.height, `${box.name}: tap box height`).toBeGreaterThanOrEqual(44);
	}
	await ctx.close();
});

test('a plan’s card opens over Help: Escape, Back and a tap outside close the card alone', async ({ browser }) => {
	const { game_id: gameID } = await seedMainEvent(['alice', 'bob', 'carol']);
	const { ctx, page } = await playerPage(browser, 'alice', gameID);
	await openPlansTab(page);
	const name = planName(page, 'Spread Rumors');

	const openCard = async () => {
		await name.click();
		await expect(planCard(page)).toBeVisible();
		await expect(name).toHaveAttribute('aria-expanded', 'true');
	};
	const onlyTheCardGone = async () => {
		await expect(planCard(page)).toHaveCount(0);
		await expect(name).toHaveAttribute('aria-expanded', 'false');
		await expect(helpSheet(page)).toBeVisible();
	};

	await openCard();
	await page.keyboard.press('Escape');
	await onlyTheCardGone();

	await openCard();
	await page.goBack();
	await onlyTheCardGone();

	await openCard();
	await helpSheet(page).getByRole('heading', { name: 'How to play' }).click();
	await onlyTheCardGone();

	// Another name moves the card: one peek at a time.
	await openCard();
	await planName(page, 'Make War').click();
	await expect(page.getByRole('group', { name: 'Make War', exact: true })).toBeVisible();
	await expect(planCard(page)).toHaveCount(1);
	await expect(name).toHaveAttribute('aria-expanded', 'false');

	// Another tab takes its name away, and the card with it.
	await helpSheet(page).getByRole('button', { name: 'Dice', exact: true }).click();
	await expect(planCard(page)).toHaveCount(0);
	await expect(helpSheet(page)).toBeVisible();
	await ctx.close();
});

test('a plan’s card stays on a short screen, its name in view', async ({ browser }) => {
	const ctx = await browser.newContext({ baseURL: E2E, viewport: { width: 375, height: 667 } });
	const page = await ctx.newPage();
	await page.goto('/');
	await openPlansTab(page);
	for (const [, name] of PLAN_NAMES) {
		await planName(page, name).scrollIntoViewIfNeeded();
		await planName(page, name).click();
		await expect(planCard(page)).toBeVisible();
		const box = (await planCard(page).boundingBox())!;
		expect(box.y, `${name}: top`).toBeGreaterThanOrEqual(0);
		expect(box.y + box.height, `${name}: bottom`).toBeLessThanOrEqual(667);
		await expect(planCard(page).locator('[data-peek-title]')).toBeInViewport();
		await page.keyboard.press('Escape');
		await expect(planCard(page)).toHaveCount(0);
	}
	await ctx.close();
});
