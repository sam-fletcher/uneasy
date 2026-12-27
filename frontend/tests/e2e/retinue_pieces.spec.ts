import { test, expect, request as pwRequest, type Page, type Locator } from './fixtures';
import { cleanupGameAfterEach, visitTable, reloadTable } from './helpers';
import { E2E } from './baseUrl';

// The retinue and the game pieces, in a real browser.
//
// The unit suite (src/lib/components/retinuePieces.test.ts) checks what the
// components emit and what their stylesheets say. This reads what the engine
// actually painted on a seeded table: the warm border and piece corner on a
// card, the bright gold selected state, the orange "Leveraged" word, the
// at-risk count in the retinue, and the 44px touch floor on its controls.

const track = cleanupGameAfterEach();
const PHONE_SHEET = { width: 375, height: 812 };

/** What `var(token)` resolves to, as the browser's own colour string. */
async function resolve(page: Page, token: string): Promise<string> {
	return page.evaluate((t) => {
		const probe = document.createElement('div');
		probe.style.color = `var(${t})`;
		document.body.appendChild(probe);
		const value = getComputedStyle(probe).color;
		probe.remove();
		return value;
	}, token);
}

const paint = (el: Locator) =>
	el.evaluate((node) => {
		const s = getComputedStyle(node);
		return {
			border: s.borderTopColor,
			borderWidth: s.borderTopWidth,
			radius: s.borderTopLeftRadius,
			background: s.backgroundColor,
			color: s.color,
			shadow: s.boxShadow,
		};
	});

async function seed(players: string[], extra: Record<string, unknown> = {}) {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	// The middle-of-the-Prologue seeds take the players and nothing else.
	const body = extra.phase === 'prologue_choosing' ? { players } : { current_row: 3, players };
	const res = await fixture.post('/api/dev/seed', { data: { phase: 'main_event', ...body, ...extra } });
	expect(res.ok(), 'seed failed').toBeTruthy();
	const game = await res.json();
	await fixture.dispose();
	track(game.game_id);
	return game as { game_id: number; players: { id: number; display_name: string }[] };
}

async function playerPage(browser: import('@playwright/test').Browser, name: string, gameID: number) {
	const ctx = await browser.newContext({ baseURL: E2E, viewport: { width: 375, height: 1400 } });
	await ctx.request.post(`/api/dev/login?username=${name}`);
	const page = await ctx.newPage();
	await visitTable(page, gameID);
	return { ctx, page };
}

async function openRetinue(page: Page, name: string) {
	await page.getByRole('button', { name: new RegExp(`^View ${name}'s retinue`) }).click();
	const sheet = page.getByRole('dialog');
	await expect(sheet.locator('.sheet-title')).toBeVisible();
	// The sheet slides up over 200ms (RetinueSheet.svelte). Measure it mid-slide
	// and a 44px control reads 43.99994: the box comes out of a transformed
	// float32 matrix, so it is a hair short even though the CSS says 44px. That
	// failed the nightly on 2026-11-26. Wait for the entrance to finish first.
	await sheet.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
	return sheet;
}

test("your retinue: one shut card per asset, the die for 'Leveraged', X/Y, the at-risk count, 44px lines", async ({
	browser,
}) => {
	const g = await seed(['ret_alice', 'ret_bob']);
	const { ctx, page } = await playerPage(browser, 'ret_alice', g.game_id);
	try {
		// Leverage alice's holding so one card carries the die.
		const assets = (await (await ctx.request.get(`/api/tables/${g.game_id}/assets`)).json()) as {
			assets?: { id: number; asset_type: string; owner_id: number }[];
		};
		const list = assets.assets ?? (assets as unknown as { id: number; asset_type: string; owner_id: number }[]);
		const mine = g.players.find((p) => p.display_name === 'ret_alice')!.id;
		const holding = list.find((a) => a.owner_id === mine && a.asset_type === 'holding')!;
		expect((await ctx.request.post(`/api/dev/assets/${holding.id}/leverage`)).ok()).toBeTruthy();

		const sheet = await openRetinue(page, 'ret_alice');
		await expect(sheet.locator('.sheet-title')).toContainText('Your Retinue');

		// The owner's shape (seat 1: the diamond) sits beside the title, once; the
		// cards wear none. The rank strip's three chips carry the shape too, by design
		// (round 20): they are the one rank mark, so they are counted apart.
		await expect(sheet.locator('.sheet-title svg[data-shape="diamond"]')).toBeVisible();
		await expect(sheet.locator('.rank-strip [data-shape]')).toHaveCount(3);
		await expect(sheet.locator('[data-shape]:not(.rank-strip [data-shape])')).toHaveCount(1);
		await expect(sheet.locator('.presence')).toHaveCount(0);

		// One status line: X/Y leveraged assets, orange from 1.
		const status = sheet.locator('.header-status');
		await expect(status).toContainText('1/4 leveraged assets');
		expect((await paint(status.locator('.lev-word'))).color).toBe(await resolve(page, '--color-leveraged'));

		// A seeded asset carries one note, so all four are one tear from
		// destruction with a slot free: the count is here, in words.
		await expect(sheet).toContainText('4 assets need marginalia. One break could destroy them.');

		// An asset is a game piece: the warm border and the piece corner, on the
		// raised surface, shut to one row.
		const card = sheet.locator('.card').first();
		const p = await paint(card);
		expect(p.border).toBe(await resolve(page, '--color-border-piece'));
		expect(p.borderWidth).toBe('1px');
		expect(p.radius).toBe('4px');
		expect(p.background).toBe(await resolve(page, '--color-surface'));
		await expect(card.locator('button.header')).toHaveAttribute('aria-expanded', 'false');

		// "Leveraged" is the orange die alone, labelled; the type is a glyph, not a word.
		const lev = sheet.locator('.card', { has: page.getByRole('img', { name: 'Leveraged' }) });
		await expect(lev).toHaveCount(1);
		expect((await paint(lev.locator('.lev-die'))).color).toBe(await resolve(page, '--color-leveraged'));
		await expect(lev).not.toContainText('Leveraged');
		await expect(lev.locator('.type-glyph [role="img"]')).toHaveAttribute('aria-label', 'Holding');

		// At risk: the count and the caret are red.
		const red = await resolve(page, '--color-danger');
		expect((await paint(card.locator('.count'))).color).toBe(red);

		// Open one: every line you can press meets the touch floor.
		await card.locator('button.header').click();
		await expect(card.getByRole('button', { name: 'Add a marginalia' })).toBeVisible();
		for (const line of await card.locator('.card-line-btn').all()) {
			const box = (await line.boundingBox())!;
			expect(box.height).toBeGreaterThanOrEqual(44);
		}
	} finally {
		await ctx.close();
	}
});

test("someone else's retinue shows the cards and the eyes, and nothing to edit or warn about", async ({ browser }) => {
	const g = await seed(['ret_cara', 'ret_dan']);
	// A second peer for dan: his main character is never offered "Make main character", even to him.
	const dan = await pwRequest.newContext({ baseURL: E2E });
	await dan.post('/api/dev/login?username=ret_dan');
	const made = await dan.post(`/api/dev/tables/${g.game_id}/assets`, {
		data: { asset_type: 'peer', name: 'Spare Hand', is_main_character: false, marginalia: ['unleveraged'] },
	});
	expect(made.ok(), await made.text()).toBeTruthy();
	await dan.dispose();
	const { ctx, page } = await playerPage(browser, 'ret_cara', g.game_id);
	try {
		const sheet = await openRetinue(page, 'ret_dan');
		// Dan is seat 2: the triangle. Presence sits beside the title.
		await expect(sheet.locator('.sheet-title svg[data-shape="triangle"]')).toBeVisible();
		await expect(sheet.locator('.presence')).toBeVisible();
		// A warning appears only where the viewer can act on it: Cara can't fill
		// Dan's slots, so there is no at-risk line and no red on his cards.
		await expect(sheet).not.toContainText('need marginalia');
		await expect(sheet.locator('[data-tone="danger"]')).toHaveCount(0);
		expect((await paint(sheet.locator('.card .count').first())).color).not.toBe(await resolve(page, '--color-danger'));
		// Open a card: his notes, and nothing here is Cara's to edit.
		for (const header of [
			sheet.locator('.card button.header').first(),
			sheet.locator('.card', { hasText: 'Spare Hand' }).locator('button.header'),
		]) {
			await header.click();
			await expect(header).toHaveAttribute('aria-expanded', 'true');
			for (const name of ['Add a marginalia', 'Write a secret', 'Rename', 'Make main character']) {
				await expect(sheet.getByRole('button', { name })).toHaveCount(0);
			}
			await expect(sheet.locator('.card-line-btn')).toHaveCount(0);
		}
	} finally {
		await ctx.close();
	}
});

test('the swap is pick, then commit: picking a note tears nothing, the main button tears one', async ({ browser }) => {
	const g = await seed(['ret_ivy', 'ret_jon']);
	const ivy = g.players.find((p) => p.display_name === 'ret_ivy')!.id;
	const { ctx, page } = await playerPage(browser, 'ret_ivy', g.game_id);
	try {
		const api = ctx.request;
		const spare = await api.post(`/api/dev/tables/${g.game_id}/assets`, {
			data: { name: 'Sister Agathe', asset_type: 'peer', marginalia: ['Keeps the ledgers.'] },
		});
		expect(spare.ok()).toBeTruthy();
		const all = (await (await api.get(`/api/tables/${g.game_id}/assets`)).json()) as {
			assets: { id: number; owner_id: number; is_main_character: boolean; name: string }[];
		};
		const mc = all.assets.find((a) => a.owner_id === ivy && a.is_main_character)!;
		expect(
			(await api.post(`/api/assets/${mc.id}/marginalia`, { data: { text: 'Loyal, for now.' } })).ok(),
		).toBeTruthy();
		await reloadTable(page);

		const sheet = await openRetinue(page, 'ret_ivy');
		const agathe = sheet.locator('.card', { hasText: 'Sister Agathe' });
		await agathe.locator('button.header').click();
		await agathe.getByRole('button', { name: 'Make main character' }).click();

		// The main character's card opens in its pick-a-note mode; the peer's shuts.
		const old = sheet.locator('.card', { hasText: mc.name });
		await expect(old.getByRole('checkbox')).toHaveCount(2);
		await expect(sheet.locator('button.header', { hasText: 'Sister Agathe' })).toHaveAttribute(
			'aria-expanded',
			'false',
		);
		const commit = sheet.getByRole('button', { name: 'Swap main character' });
		await expect(commit).toBeDisabled();

		// Picking only selects: the server still shows two intact notes.
		await old.getByRole('checkbox').last().click();
		await expect(commit).toBeEnabled();
		await expect(sheet).toContainText('This can’t be undone.');
		const intact = async () => {
			const r = (await (await api.get(`/api/tables/${g.game_id}/assets`)).json()) as {
				assets: { id: number; marginalia: { is_torn: boolean }[] }[];
			};
			return r.assets.find((a) => a.id === mc.id)!.marginalia.filter((m) => !m.is_torn).length;
		};
		expect(await intact()).toBe(2);

		// A double tap tears one note, not two: the button is disabled while the
		// first request is in flight and the server tears nothing on a repeat.
		// Counted on the wire: take the client guard out and two requests go out.
		const swapRequests: string[] = [];
		page.on('request', (r) => {
			if (r.method() === 'PUT' && /\/api\/assets\/\d+$/.test(new URL(r.url()).pathname))
				swapRequests.push(r.postData() ?? '');
		});
		// Two taps in one task, the worst case: the button's `disabled` has not been
		// repainted between them, so only the handler's own guard can drop the second.
		await commit.evaluate((el: HTMLElement) => {
			el.click();
			el.click();
		});
		await expect.poll(intact).toBe(1);
		expect(swapRequests, 'a double tap sends one swap request').toHaveLength(1);
		await expect(
			sheet.locator('button.header', { hasText: 'Sister Agathe' }).getByRole('img', { name: 'Main character' }),
		).toBeVisible();
	} finally {
		await ctx.close();
	}
});

test('a selected card is a bright gold border and a tick, with no fill, and does not move', async ({ browser }) => {
	const g = await seed(['ret_eve', 'ret_fay']);
	const eve = g.players.find((p) => p.display_name === 'ret_eve')!.id;
	const { ctx, page } = await playerPage(browser, 'ret_eve', g.game_id);
	try {
		// Eve gets two spare peers and loses her main character, which opens the
		// replacement choice: a picker of selectable cards.
		const api = ctx.request;
		for (const name of ['Captain Vell', 'Lady Merrow']) {
			const res = await api.post(`/api/dev/tables/${g.game_id}/assets`, {
				data: { name, asset_type: 'peer', marginalia: ['Keeps the harbour ledgers.'] },
			});
			expect(res.ok(), `create ${name}`).toBeTruthy();
		}
		const all = (await (await api.get(`/api/tables/${g.game_id}/assets`)).json()) as
			| { id: number; owner_id: number; is_main_character: boolean }[]
			| { assets: { id: number; owner_id: number; is_main_character: boolean }[] };
		const list = Array.isArray(all) ? all : all.assets;
		const mc = list.find((a) => a.owner_id === eve && a.is_main_character)!;
		const fixture = await pwRequest.newContext({ baseURL: E2E });
		const fay = g.players.find((p) => p.display_name === 'ret_fay')!.id;
		expect(
			(await fixture.post('/api/dev/take-asset', { data: { asset_id: mc.id, player_id: fay } })).ok(),
		).toBeTruthy();
		await fixture.dispose();
		await reloadTable(page);

		const panel = page.locator('.mc-choice');
		const card = panel.locator('.card', { hasText: 'Captain Vell' });
		await expect(card).toBeVisible();

		const before = await paint(card);
		const sizeBefore = (await card.boundingBox())!;
		expect(before.border).toBe(await resolve(page, '--color-border-piece'));
		expect(before.radius).toBe('4px');
		await expect(card.locator('.tone-mark')).toHaveCount(0);

		await card.getByRole('checkbox').click();
		await expect(card.getByRole('checkbox')).toHaveAttribute('aria-checked', 'true');

		const you = await resolve(page, '--color-you');
		const after = await paint(card);
		expect(after.border, 'selected is the bright gold border').toBe(you);
		expect(after.shadow, 'its second pixel').toContain(you);
		expect(after.background, 'selected has no fill').toBe(before.background);
		await expect(card.locator('.tone-mark')).toBeVisible();

		// The second pixel is an inset shadow, so nothing moves.
		const sizeAfter = (await card.boundingBox())!;
		expect(sizeAfter.width).toBeCloseTo(sizeBefore.width, 1);
		expect(sizeAfter.height).toBeCloseTo(sizeBefore.height, 1);

		// The card for another seat's peer wears that seat's shape, and no card
		// wears a coloured left edge: the border is the same on all four sides.
		await expect(card.locator('[data-shape="diamond"]')).toBeVisible();
		const sides = await card.evaluate((el) => {
			const s = getComputedStyle(el);
			return [s.borderTopColor, s.borderRightColor, s.borderBottomColor, s.borderLeftColor];
		});
		expect(new Set(sides).size).toBe(1);
	} finally {
		await ctx.close();
	}
});

test('conscripting a character: no preview card, the form is headed in gold, the inputs are 16px', async ({
	browser,
}) => {
	const g = await seed(['ret_gus', 'ret_hal']);
	const gus = g.players.find((p) => p.display_name === 'ret_gus')!.id;
	const { ctx, page } = await playerPage(browser, 'ret_gus', g.game_id);
	try {
		const all = (await (await ctx.request.get(`/api/tables/${g.game_id}/assets`)).json()) as
			| { id: number; owner_id: number; is_main_character: boolean }[]
			| { assets: { id: number; owner_id: number; is_main_character: boolean }[] };
		const list = Array.isArray(all) ? all : all.assets;
		const mc = list.find((a) => a.owner_id === gus && a.is_main_character)!;
		const hal = g.players.find((p) => p.display_name === 'ret_hal')!.id;
		const fixture = await pwRequest.newContext({ baseURL: E2E });
		expect(
			(await fixture.post('/api/dev/take-asset', { data: { asset_id: mc.id, player_id: hal } })).ok(),
		).toBeTruthy();
		await fixture.dispose();
		await reloadTable(page);

		const panel = page.locator('.mc-choice');

		// No preview card: the form's fields are the form. Its sub-heading names
		// the new piece, in deep gold, and nothing around the form is boxed.
		const heading = panel.locator('.acf-heading');
		await expect(heading).toHaveText(/New\s+peer/i);
		await expect(panel.locator('.card')).toHaveCount(0);
		expect((await paint(heading)).color).toBe(await resolve(page, '--color-text-gold'));
		expect((await paint(panel.locator('.acf'))).borderWidth).toBe('0px');

		// Inputs are 16px or iPhone Safari zooms the page when one is focused.
		for (const input of await panel.locator('.sp-input').all()) {
			expect(await input.evaluate((el) => getComputedStyle(el).fontSize)).toBe('16px');
		}

		// The reroll button is a 44px square.
		const reroll = (await panel.locator('.sp-reroll').first().boundingBox())!;
		expect(reroll.width).toBeGreaterThanOrEqual(44);
		expect(reroll.height).toBeGreaterThanOrEqual(44);
	} finally {
		await ctx.close();
	}
});

// ── editing in place ────────────────────────────────────────────────────────

type Api = import('@playwright/test').APIRequestContext;
async function assetsOf(api: Api, gameID: number) {
	const r = (await (await api.get(`/api/tables/${gameID}/assets`)).json()) as {
		assets: {
			id: number;
			owner_id: number;
			name: string;
			is_main_character: boolean;
			is_destroyed: boolean;
			asset_type: string;
			marginalia: { id: number; position: number; text: string; is_torn: boolean }[];
		}[];
	};
	return r.assets;
}

test('a note is edited in place and saved; a break that tears it keeps the field, the words and a notice', async ({
	browser,
}) => {
	const g = await seed(['ret_kim', 'ret_lou']);
	const kim = g.players.find((p) => p.display_name === 'ret_kim')!.id;
	const { ctx, page } = await playerPage(browser, 'ret_kim', g.game_id);
	try {
		const api = ctx.request;
		const mc = (await assetsOf(api, g.game_id)).find((a) => a.owner_id === kim && a.is_main_character)!;
		expect((await api.post(`/api/assets/${mc.id}/marginalia`, { data: { text: 'Second note.' } })).ok()).toBeTruthy();
		await reloadTable(page);
		const sheet = await openRetinue(page, 'ret_kim');
		const card = sheet.locator('.card', { hasText: mc.name });
		await card.locator('button.header').click();

		// Edit the second note and save: the server has the new words.
		await card.getByRole('button', { name: 'Edit marginalia 2' }).click();
		await card.locator('textarea').fill('Second note, edited.');
		await card.getByRole('button', { name: 'Save' }).click();
		await expect
			.poll(async () => (await assetsOf(api, g.game_id)).find((a) => a.id === mc.id)!.marginalia[1].text)
			.toBe('Second note, edited.');
		await expect(card).toContainText('Second note, edited.');

		// Edit it again, and a break lands on that note while the words are typed.
		await card.getByRole('button', { name: 'Edit marginalia 2' }).click();
		await card.locator('textarea').fill('Words I do not want to lose.');
		expect(
			(
				await page.request.post('/api/dev/tear-marginalia', { data: { asset_id: mc.id, position: 2, player_id: kim } })
			).ok(),
		).toBeTruthy();
		await expect(card).toContainText('torn while you were editing it');
		await expect(card.locator('textarea')).toHaveValue('Words I do not want to lose.');
		await expect(card.getByRole('button', { name: 'Save' })).toBeDisabled();
		// The card stays open around the field: pressing its row does not shut the notice away.
		await card.locator('button.header').click();
		await expect(card.locator('textarea')).toBeVisible();
		// Cancel is the player's.
		await card.getByRole('button', { name: 'Cancel' }).click();
		await expect(card.locator('textarea')).toHaveCount(0);
	} finally {
		await ctx.close();
	}
});

test('renaming does not save on blur; Escape cancels the note, secret and rename editors and leaves the sheet open', async ({
	browser,
}) => {
	const g = await seed(['ret_max', 'ret_nia']);
	const max = g.players.find((p) => p.display_name === 'ret_max')!.id;
	const { ctx, page } = await playerPage(browser, 'ret_max', g.game_id);
	try {
		const api = ctx.request;
		const mc = (await assetsOf(api, g.game_id)).find((a) => a.owner_id === max && a.is_main_character)!;
		const sheet = await openRetinue(page, 'ret_max');
		const card = sheet.locator('.card', { hasText: mc.name });
		await card.locator('button.header').click();

		// Blur does not save a rename.
		await card.getByRole('button', { name: 'Rename' }).click();
		const field = sheet.getByRole('textbox', { name: `Rename ${mc.name}` });
		await field.fill('A Different Name');
		await sheet.locator('.sheet-title').click();
		await expect(field).toBeVisible();
		expect((await assetsOf(api, g.game_id)).find((a) => a.id === mc.id)!.name).toBe(mc.name);
		// Escape cancels it, and the sheet stays.
		await field.press('Escape');
		await expect(field).toHaveCount(0);
		await expect(sheet.locator('.sheet-title')).toBeVisible();

		// A note.
		await card.getByRole('button', { name: 'Edit marginalia 1' }).click();
		await card.locator('textarea').press('Escape');
		await expect(card.locator('textarea')).toHaveCount(0);
		await expect(sheet.locator('.sheet-title')).toBeVisible();

		// A secret.
		await card.getByRole('button', { name: 'Write a secret' }).click();
		// The rules sit under the field, not in the placeholder, so they stay while the player types.
		await expect(card.locator('textarea')).toHaveAttribute('placeholder', 'What is this asset helping you hide?');
		await card.locator('textarea').fill('typed');
		await expect(card.getByText('decides nothing for another player’s character')).toBeVisible();
		await expect(card.getByText('Only you can read it.')).toBeVisible();
		await card.locator('textarea').press('Escape');
		await expect(card.locator('textarea')).toHaveCount(0);
		await expect(sheet.locator('.sheet-title')).toBeVisible();
	} finally {
		await ctx.close();
	}
});

test('Escape in the "+ Add a marginalia" field leaves the sheet and the words; Escape outside a field closes it', async ({
	browser,
}) => {
	const g = await seed(['ret_eve', 'ret_fay']);
	const eve = g.players.find((p) => p.display_name === 'ret_eve')!.id;
	const { ctx, page } = await playerPage(browser, 'ret_eve', g.game_id);
	try {
		const mc = (await assetsOf(ctx.request, g.game_id)).find((a) => a.owner_id === eve && a.is_main_character)!;
		const sheet = await openRetinue(page, 'ret_eve');
		const card = sheet.locator('.card', { hasText: mc.name });
		await card.locator('button.header').click();

		// Open the add field and type into it.
		await card.locator('.card-line-btn', { hasText: 'Add a marginalia' }).click();
		const field = card.locator('textarea');
		await field.fill('half a thought');

		// Escape from inside the field cancels nothing and closes nothing: the sheet
		// stays open and the words are still there.
		await field.press('Escape');
		await expect(sheet.locator('.sheet-title')).toBeVisible();
		await expect(field).toHaveValue('half a thought');

		// Escape with focus outside any field closes the sheet.
		await sheet.locator('.sheet-title').click();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('dialog')).toHaveCount(0);
	} finally {
		await ctx.close();
	}
});

test('writing a secret: it appears on the card with its eye, and the shut row counts it', async ({ browser }) => {
	const g = await seed(['ret_oz', 'ret_pat']);
	const oz = g.players.find((p) => p.display_name === 'ret_oz')!.id;
	const { ctx, page } = await playerPage(browser, 'ret_oz', g.game_id);
	try {
		const api = ctx.request;
		const mc = (await assetsOf(api, g.game_id)).find((a) => a.owner_id === oz && a.is_main_character)!;
		const sheet = await openRetinue(page, 'ret_oz');
		const card = sheet.locator('.card', { hasText: mc.name });
		await card.locator('button.header').click();
		await card.getByRole('button', { name: 'Write a secret' }).click();
		await card.locator('textarea').fill('Knows where the ledger is buried.');
		await card.getByRole('button', { name: 'Save' }).click();
		await expect(card.locator('.card-line.secret')).toContainText('Knows where the ledger is buried.');
		await expect(card.locator('.sec-badge.known')).toContainText('1');
		await expect(card.locator('textarea')).toHaveCount(0);
	} finally {
		await ctx.close();
	}
});

// ── the swap, around the edges ──────────────────────────────────────────────

test('the swap and an open field do not mix; a swap whose main character is destroyed under it is cancelled', async ({
	browser,
}) => {
	const g = await seed(['ret_quin', 'ret_rae']);
	const quin = g.players.find((p) => p.display_name === 'ret_quin')!.id;
	const { ctx, page } = await playerPage(browser, 'ret_quin', g.game_id);
	try {
		const api = ctx.request;
		expect(
			(
				await api.post(`/api/dev/tables/${g.game_id}/assets`, {
					data: { name: 'Sister Agathe', asset_type: 'peer', marginalia: ['Keeps the ledgers.'] },
				})
			).ok(),
		).toBeTruthy();
		const mc = (await assetsOf(api, g.game_id)).find((a) => a.owner_id === quin && a.is_main_character)!;
		expect((await api.post(`/api/assets/${mc.id}/marginalia`, { data: { text: 'A second note.' } })).ok()).toBeTruthy();
		await reloadTable(page);
		const sheet = await openRetinue(page, 'ret_quin');
		const mcCard = sheet.locator('.card', { hasText: mc.name });
		const agathe = sheet.locator('.card', { hasText: 'Sister Agathe' });

		// With a field open anywhere, "Make main character" is off (nothing typed is lost).
		await mcCard.locator('button.header').click();
		await mcCard.getByRole('button', { name: 'Edit marginalia 1' }).click();
		await agathe.locator('button.header').click();
		await expect(agathe.getByRole('button', { name: 'Make main character' })).toBeDisabled();
		await mcCard.getByRole('button', { name: 'Cancel' }).click();
		await expect(agathe.getByRole('button', { name: 'Make main character' })).toBeEnabled();

		// Start the swap, then the main character is destroyed by someone else's breaks.
		await agathe.getByRole('button', { name: 'Make main character' }).click();
		await expect(sheet.getByRole('button', { name: 'Swap main character' })).toBeVisible();
		for (const position of [1, 2]) {
			expect(
				(
					await page.request.post('/api/dev/tear-marginalia', { data: { asset_id: mc.id, position, player_id: quin } })
				).ok(),
			).toBeTruthy();
		}
		// No card is in pick mode any more, so the swap is cancelled rather than stuck.
		await expect(sheet.getByRole('button', { name: 'Swap main character' })).toHaveCount(0);
		// (The swap shut the peer's card; open it again: its foot is live, not stuck disabled.)
		await agathe.locator('button.header').click();
		await expect(agathe.getByRole('button', { name: 'Rename' })).toBeEnabled();
	} finally {
		await ctx.close();
	}
});

test('outside the swap window "Make main character" states the rule in the foot', async ({ browser }) => {
	const g = await seed(['ret_sol', 'ret_tia'], { phase: 'shake_up' });
	const { ctx, page } = await playerPage(browser, 'ret_sol', g.game_id);
	try {
		expect(
			(
				await ctx.request.post(`/api/dev/tables/${g.game_id}/assets`, {
					data: { name: 'Sister Agathe', asset_type: 'peer', marginalia: ['Keeps the ledgers.'] },
				})
			).ok(),
		).toBeTruthy();
		await reloadTable(page);
		const sheet = await openRetinue(page, 'ret_sol');
		const agathe = sheet.locator('.card', { hasText: 'Sister Agathe' });
		await agathe.locator('button.header').click();
		await agathe.getByRole('button', { name: 'Make main character' }).click();
		await expect(agathe).toContainText('You can change main character during scenes and plan preparation.');
		await expect(sheet.getByRole('button', { name: 'Swap main character' })).toHaveCount(0);
	} finally {
		await ctx.close();
	}
});

// Owner ruling 2026-12-11: before the Main Event the star is not offered at all, rather than
// offered and refused. The closing step has no open round, so it is checked beside the claims.
for (const phase of ['prologue_choosing', 'prologue_closing'] as const) {
	test(`in the Prologue (${phase}) a spare peer's card has no "Make main character"`, async ({ browser }) => {
		const g = await seed(['ret_uma', 'ret_vic'], { phase });
		const { ctx, page } = await playerPage(browser, 'ret_uma', g.game_id);
		try {
			expect(
				(
					await ctx.request.post(`/api/dev/tables/${g.game_id}/assets`, {
						data: { name: 'Sister Agathe', asset_type: 'peer', marginalia: ['Keeps the ledgers.'] },
					})
				).ok(),
			).toBeTruthy();
			await reloadTable(page);
			const sheet = await openRetinue(page, 'ret_uma');
			const agathe = sheet.locator('.card', { hasText: 'Sister Agathe' });
			await agathe.locator('button.header').click();
			// The card is open and its other foot controls are there; only the star is not.
			await expect(agathe.getByRole('button', { name: 'Rename' })).toBeVisible();
			await expect(agathe.getByRole('button', { name: 'Make main character' })).toHaveCount(0);
		} finally {
			await ctx.close();
		}
	});
}

// Reduced motion has to win over each entrance a sheet has. From two columns up a
// sheet with no column to cover is a centred dialog, whose `pop-in` comes from
// `.scope:not(.hosted) .sheet`: more specific than the plain `.sheet` reset, so only
// a reset that matches it stops it (RetinueSheet.svelte, the reduced-motion block).
// A retinue on the table page is always hosted by a column, so the centred case is
// read on the landing page's Help sheet, which is the same component. Read the
// computed animation-name, not the source: a stylesheet check can't see that it wins.
test('reduced motion: a sheet arrives still, as a centred dialog and as a phone sheet', async ({ browser }) => {
	const read = (dialog: Locator) =>
		dialog.evaluate((el) => {
			const scope = el.closest('.scope');
			return {
				hosted: scope?.classList.contains('hosted') ?? null,
				sheet: getComputedStyle(el).animationName,
				backdrop: getComputedStyle(scope?.querySelector('.backdrop') ?? el).animationName,
			};
		});

	// Signed in, so the landing page's account check is answered (a logged-out 401 is an allow-listed error elsewhere).
	const wide = await browser.newContext({
		baseURL: E2E,
		viewport: { width: 900, height: 700 },
		reducedMotion: 'reduce',
	});
	await wide.request.post('/api/dev/login?username=rm_alice');
	const home = await wide.newPage();
	await home.goto('/');
	await home.getByRole('button', { name: 'How to play & feedback' }).click();
	const help = home.getByRole('dialog');
	await expect(help.locator('.sheet-title').first()).toBeVisible();
	const centred = await read(help);
	expect(centred.hosted, 'the landing page has no column: the sheet is the centred dialog').toBe(false);
	expect(centred.sheet, 'the centred dialog arrives still').toBe('none');
	expect(centred.backdrop, 'its backdrop arrives still').toBe('none');
	await wide.close();

	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE_SHEET, reducedMotion: 'reduce' });
	await ctx.request.post('/api/dev/login?username=rm_alice');
	const page = await ctx.newPage();
	const g = await seed(['rm_alice', 'rm_bob']);
	await visitTable(page, g.game_id);
	await page.getByRole('button', { name: /^View rm_alice's retinue/ }).click();
	const sheet = page.getByRole('dialog');
	await expect(sheet.locator('.sheet-title')).toBeVisible();
	const phone = await read(sheet);
	expect(phone.sheet, 'the phone sheet arrives still').toBe('none');
	expect(phone.backdrop, 'its backdrop arrives still').toBe('none');
	await ctx.close();
});
