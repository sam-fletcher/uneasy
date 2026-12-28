import { test, expect, request as pwRequest, type Browser, type Locator, type Page } from './fixtures';
import { afterTwoFrames, cleanupGameAfterEach, openPane, visitTable, reloadTable } from './helpers';
import { E2E } from './baseUrl';
import { claimTile, openPrologue } from './helpers/prologue_claim';
import {
	seedECGame,
	runScene,
	prepareEC,
	resolveEC,
	openAll,
	closeContextsAfterEach,
	PEER,
} from './helpers/exchange_courtiers';

// The asset peek (DECISIONS "Asset peeks", owner, 2026-12-11): an asset's name in text opens a
// small read-only card without leaving the screen. What needs a browser: every way it closes
// (Escape, Back, a tap outside, the name again) closing only the card, the typed words on a claim
// sheet surviving, a tap on a name in chat not showing the message's time, and a name still
// opening in a watcher's copy. Looked at 375px wide.

const PHONE = { width: 375, height: 812 };
const track = cleanupGameAfterEach();
closeContextsAfterEach();

type Card = { suit: string; value: string };
type Tile = { id: string; name: string; cards: Card[] };

const peek = (page: Page) => page.locator('.asset-peek');
const names = (root: Locator) => root.locator('[data-asset-peek]');

const shares = (a: Tile, b: Tile) => a.cards.some((c) => b.cards.some((d) => c.suit === d.suit && c.value === d.value));

/** Three Hailing From tiles that share no cards, one each for round 1, and a fourth that shares a
 *  card with bob's and none with alice's: in round 2 it takes bob's asset. */
function takingTiles(tiles: Tile[]) {
	for (const alice of tiles) {
		for (const bob of tiles.filter((t) => t !== alice && !shares(t, alice))) {
			const take = tiles.find((t) => t !== bob && t !== alice && shares(t, bob) && !shares(t, alice));
			if (!take) continue;
			const carol = tiles.find((t) => ![alice, bob, take].includes(t) && ![alice, bob, take].some((u) => shares(t, u)));
			if (carol) return { alice, bob, carol, take };
		}
	}
	throw new Error('the Hailing From sheet has no tiles for a take');
}

/** alice's round-2 claim sheet on a tile that takes bob's asset, its take step open and written in. */
async function takeSheet(browser: Browser, viewport = PHONE) {
	const { gameID, seats } = await openPrologue(browser, track, viewport);
	const sheets = await (await seats.alice.ctx.request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const t = takingTiles(sheets.sheets.find((s: { type: string }) => s.type === 'hailing_from').choices);
	for (const n of ['alice', 'bob', 'carol'] as const) {
		await claimTile(seats[n].ctx.request, gameID, seats[n].id, 'hailing_from', t[n].name, t[n].id);
	}
	const { page } = seats.alice;
	await visitTable(page, gameID);
	await page.getByRole('button', { name: /^Hailing From/ }).click();
	await page.locator(`[data-tile-key="hailing_from::${t.take.id}"]`).click();
	await page.getByRole('button', { name: 'Claim this tile' }).click();
	const sheet = page.locator('.modal-sheet');
	await expect(sheet).toBeVisible();
	const step = sheet.locator('.step.disclosure').filter({ hasText: "bob's" });
	await step.getByRole('button').first().click();
	const box = step.getByRole('textbox', { name: /^Why does .* let you take/ });
	await box.fill('The pass was theirs to sell');
	return { gameID, seats, page, sheet, step, box };
}

test('the take step: a name opens its card over the sheet, and every way out closes only the card', async ({
	browser,
}) => {
	test.setTimeout(90000);
	const { page, sheet, step, box } = await takeSheet(browser);
	// Both names press: the question's and the hint's. The box is named and described by them.
	await expect(names(step.locator('.note-prompt'))).toHaveCount(1);
	await expect(names(step.locator('.hint'))).toHaveCount(1);
	await expect(box).toHaveAccessibleDescription(/^Adds 1 marginalia to Card /);
	const name = names(step.locator('.note-prompt'));
	const stillTyped = async () => {
		await expect(peek(page)).toHaveCount(0);
		await expect(sheet).toBeVisible();
		await expect(box).toHaveValue('The pass was theirs to sell');
	};
	const open = async () => {
		await name.click();
		await expect(peek(page)).toBeVisible();
		await expect(name).toHaveAttribute('aria-expanded', 'true');
	};

	// The card is inside the dialog, spans the phone less its gutters, and shows bob's asset.
	await open();
	await expect(sheet.locator('.asset-peek')).toHaveCount(1);
	const card = (await peek(page).boundingBox())!;
	expect(card.x).toBeCloseTo(8, 0);
	expect(card.width).toBeCloseTo(359, 0);
	await expect(peek(page).locator('[data-peek-title]')).toContainText(await name.innerText());
	await expect(peek(page).locator('.senses')).toContainText('1');

	// The name again.
	await name.click();
	await stillTyped();

	// Escape.
	await open();
	await page.keyboard.press('Escape');
	await stillTyped();

	// Back, the phone's Escape.
	await open();
	await page.goBack();
	await stillTyped();

	// A tap outside, on the sheet.
	await open();
	await sheet.locator('h3').click();
	await stillTyped();

	// Another name moves the card: one at a time. (The hint's card opens below the hint, clear
	// of the question above it.)
	const inHint = names(step.locator('.hint'));
	await inHint.click();
	await expect(inHint).toHaveAttribute('aria-expanded', 'true');
	await name.click();
	await expect(peek(page)).toHaveCount(1);
	await expect(name).toHaveAttribute('aria-expanded', 'true');
	await expect(inHint).toHaveAttribute('aria-expanded', 'false');
	await page.keyboard.press('Escape');
	await stillTyped();

	// A tap on the field closes the card and puts the caret there.
	await inHint.click();
	await expect(peek(page)).toBeVisible();
	await box.click();
	await stillTyped();
	await expect(box).toBeFocused();

	// The keyboard: Enter opens with focus in the card, Escape gives it back to the name.
	await name.focus();
	await page.keyboard.press('Enter');
	await expect(peek(page)).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(name).toBeFocused();
	await stillTyped();

	// The same name again: a new opening, which takes the focus as the first did.
	await page.keyboard.press('Enter');
	await expect(peek(page)).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(name).toBeFocused();

	// A click leaves the focus on the name; Tab off it takes the card along.
	await name.click();
	await expect(peek(page)).toBeVisible();
	await expect(name).toBeFocused();
	await page.keyboard.press('Tab');
	await stillTyped();

	// Nothing was left on the history stack: one Back now closes the sheet itself.
	await page.goBack();
	await expect(sheet).toHaveCount(0);
});

/* The claim sheet is a dialog with a scrim from two columns up; on a phone it covers the screen. */
test('a tap on the scrim with a card open closes only the card', async ({ browser }) => {
	test.setTimeout(90000);
	const { page, sheet, step, box } = await takeSheet(browser, { width: 1024, height: 800 });
	const scrim = page.locator('.modal-backdrop');
	const name = names(step.locator('.note-prompt'));
	await name.click();
	await expect(peek(page)).toBeVisible();
	await scrim.click({ position: { x: 20, y: 20 } });
	await expect(peek(page)).toHaveCount(0);
	await expect(sheet).toBeVisible();
	await expect(box).toHaveValue('The pass was theirs to sell');

	// A press on the scrim that never becomes a click (the finger scrolled) leaves no trap behind:
	// the next click, here from the keyboard, still lands.
	await name.click();
	await expect(peek(page)).toBeVisible();
	await scrim.dispatchEvent('pointerdown');
	await scrim.dispatchEvent('pointercancel');
	await expect(peek(page)).toHaveCount(0);
	await sheet.getByRole('button', { name: 'Close' }).first().press('Enter');
	await expect(sheet).toHaveCount(0);
});

/** A live scene at alice's table: her main character has said and done something, and her peer
 *  Lady Wren, who is in the scene, has been mentioned. `notes` is how many marginalia Wren holds. */
async function sceneChat(browser: Browser, notes = 1) {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const seeded = await (
		await fixture.post('/api/dev/seed', { data: { phase: 'main_event', players: ['alice', 'bob', 'carol'] } })
	).json();
	await fixture.dispose();
	const gameID = seeded.game_id as number;
	track(gameID);
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	await ctx.request.post('/api/dev/login?username=alice');
	const wren = await ctx.request.post(`/api/dev/tables/${gameID}/assets`, {
		data: { asset_type: 'peer', name: 'Lady Wren', is_main_character: false, marginalia: ['a quiet watcher'] },
	});
	const wrenID = (await wren.json()).asset.id as number;
	for (let i = 1; i < notes; i++) {
		const text = `Has kept the tally of every claimant since the old king died, and never once shown it, ${i}.`;
		const res = await ctx.request.post(`/api/assets/${wrenID}/marginalia`, { data: { text } });
		expect(res.ok(), await res.text()).toBeTruthy();
	}
	const scene = await ctx.request.post(`/api/tables/${gameID}/scenes`, {
		data: {
			situation: 'A quiet moment before the storm.',
			location_custom: 'The Mill',
			time_elapsed: 'days',
			present_peer_ids: [wrenID],
		},
	});
	expect(scene.ok(), await scene.text()).toBeTruthy();
	const { assets } = await (await ctx.request.get(`/api/tables/${gameID}/assets`)).json();
	const mc = assets.find(
		(a: { name: string; is_main_character: boolean }) => a.is_main_character && a.name.startsWith('alice'),
	) as { id: number; name: string };
	const say = async (data: object) => {
		const res = await ctx.request.post(`/api/tables/${gameID}/posts`, { data });
		expect(res.ok(), await res.text()).toBeTruthy();
	};
	await say({ body: 'Rain again.', speaking_as_asset_id: mc.id, voice: 'says' });
	await say({ body: 'shuts the window.', speaking_as_asset_id: mc.id, voice: 'does' });
	await say({ body: `Ask <@a:${wrenID}> about it.` });

	const page = await ctx.newPage();
	await visitTable(page, gameID);
	await openPane(page, 'Chat');
	const chat = page.locator('[aria-label="Chat"]');
	const message = (text: string) => chat.locator('.message').filter({ hasText: text });
	await expect(message('about it')).toBeVisible();
	return { page, chat, message, mc, wrenID };
}

test('chat: a byline, a Does name and an @-mention open the card; the tap does not show the time', async ({
	browser,
}) => {
	const { page, message, mc } = await sceneChat(browser);
	for (const [text, who] of [
		['Rain again', mc.name],
		['shuts the window', mc.name],
		['about it', 'Lady Wren'],
	] as const) {
		const msg = message(text);
		await names(msg).first().click();
		await expect(peek(page)).toBeVisible();
		await expect(peek(page).locator('[data-peek-title]')).toContainText(who);
		await expect(msg).not.toHaveClass(/show-time/);
		await page.keyboard.press('Escape');
		await expect(peek(page)).toHaveCount(0);
	}
	// The words around the name still show the time.
	const says = message('Rain again');
	await says.locator('.msg-body').click();
	await expect(says).toHaveClass(/show-time/);
});

test('chat: a hold on a name opens the message\u2019s actions, not the card', async ({ browser }) => {
	const { page, message } = await sceneChat(browser);
	const name = names(message('about it')).first();
	const at = { pointerType: 'touch', isPrimary: true, bubbles: true };
	await name.dispatchEvent('pointerdown', at);
	const actions = page.locator('.message-sheet');
	await expect(actions).toBeVisible();
	// The finger lifts, and an engine that ignores the cancelled touchend still sends the click.
	await name.evaluate((el, init) => {
		el.dispatchEvent(new PointerEvent('pointerup', init));
		el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
	}, at);
	await expect(peek(page)).toHaveCount(0);
	await expect(actions).toBeVisible();
});

test('chat: the card closes when its name scrolls, or stops being drawn', async ({ browser }) => {
	const { page, message } = await sceneChat(browser);
	await page.setViewportSize({ width: 375, height: 420 });
	const name = names(message('about it')).first();
	await name.click();
	await expect(peek(page)).toBeVisible();
	const moved = await name.evaluate((el) => {
		const scrolls = (n: Element) =>
			n.scrollHeight > n.clientHeight && /auto|scroll/.test(getComputedStyle(n).overflowY);
		let feed = el.parentElement!;
		while (!scrolls(feed)) feed = feed.parentElement!;
		const before = el.getBoundingClientRect().top;
		feed.scrollTop = feed.scrollTop > 0 ? 0 : feed.scrollHeight;
		return Math.abs(el.getBoundingClientRect().top - before);
	});
	expect(moved).toBeGreaterThan(1);
	await expect(peek(page)).toHaveCount(0);

	// A hidden ancestor leaves the name with no box to point at, and a resize measures again. (An
	// error thrown there fails the test by itself.)
	await name.click();
	await expect(peek(page)).toBeVisible();
	await name.evaluate((el) => {
		el.closest<HTMLElement>('.message')!.style.display = 'none';
		window.dispatchEvent(new Event('resize'));
	});
	await expect(peek(page)).toHaveCount(0);
});

/* The claim sheet has no Escape of its own to protect, so this is where "Escape closes only the
   card" can fail: the message editor under it cancels on Escape. */
test('chat: Escape with a card open leaves the message being edited as it was', async ({ browser }) => {
	const { page, chat, message } = await sceneChat(browser);
	await message('about it').hover();
	await message('about it').getByRole('button', { name: 'Message actions' }).click();
	await page.getByRole('button', { name: 'Edit' }).click();
	const field = chat.locator('.message.editing').getByRole('textbox', { name: 'Edit your message' });
	await expect(field).toBeFocused();
	await page.keyboard.press('End');
	await page.keyboard.type(' Tonight.');

	// A tap on a name leaves the caret in the field; Escape is then the card's alone.
	await names(message('shuts the window')).first().click();
	await expect(peek(page)).toBeVisible();
	await expect(field).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(peek(page)).toHaveCount(0);
	await expect(field).toHaveValue(/Tonight\.$/);

	// With no card, the same key cancels the edit.
	await page.keyboard.press('Escape');
	await expect(field).toHaveCount(0);
});

test('a phone with the keyboard up: a card that fits neither side scrolls, its title fixed', async ({ browser }) => {
	const { page, chat, message } = await sceneChat(browser, 4);
	// What the keyboard leaves of a 375×667 phone.
	await page.setViewportSize({ width: 375, height: 367 });
	const composer = chat.getByRole('textbox').last();
	await composer.focus();
	await composer.fill('Half a thought');
	const name = names(message('about it')).first();
	await name.click();
	await expect(peek(page)).toBeVisible();
	// The field keeps the focus, and so the keyboard.
	await expect(composer).toBeFocused();
	const card = (await peek(page).boundingBox())!;
	expect(card.y).toBeGreaterThanOrEqual(7);
	expect(card.y + card.height).toBeLessThanOrEqual(367 - 7);
	const body = peek(page).locator('[data-peek-body]');
	expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
	const title = peek(page).locator('[data-peek-title]');
	const before = (await title.boundingBox())!;
	// Scrolling inside the card leaves it open, with its title line where it was.
	await body.evaluate((el) => (el.scrollTop = el.scrollHeight));
	await expect(peek(page)).toBeVisible();
	expect((await title.boundingBox())!.y).toBeCloseTo(before.y, 0);
	await expect(composer).toHaveValue('Half a thought');

	// Opened from the keyboard, the keys scroll it: the focus goes to the part that scrolls.
	await page.keyboard.press('Escape');
	await expect(peek(page)).toHaveCount(0);
	await name.focus();
	await page.keyboard.press('Enter');
	await expect(body).toBeFocused();
	await page.keyboard.press('End');
	await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
});

test("a watcher's copy: a name still opens its card", async ({ browser }) => {
	const g = await seedECGame(browser, { viewport: PHONE });
	track(g.gameID);
	await runScene(g);
	const planID = await prepareEC(g);
	await resolveEC(g, planID);
	const pages = await openAll(g);
	// carol watches bob's step, the fair trade offer, drawn as bob's own screen.
	const copy = pages.carol.locator('[data-watching="true"]').filter({ has: pages.carol.locator('.ft-prompt') });
	await expect(copy).toBeVisible();
	const name = names(copy.locator('.ft-prompt')).filter({ hasText: PEER.bob });
	await expect(name).not.toHaveAttribute('aria-disabled', 'true');
	await name.click();
	await expect(peek(pages.carol)).toBeVisible();
	await expect(peek(pages.carol).locator('[data-peek-title]')).toContainText(PEER.bob);
	await expect(peek(pages.carol)).toContainText('sharp-tongued');
});

test('chat: a name in a log line opens its own asset, and two that share a name stay two', async ({ browser }) => {
	const { page, chat } = await sceneChat(browser);
	// Two players each make a peer of the same name, told apart by what is written on them.
	const gameID = Number(new URL(page.url()).pathname.split('/').pop());
	for (const [who, note] of [
		['alice', 'keeps the cellar keys'],
		['bob', 'counts the silver'],
	]) {
		await page.context().request.post(`/api/dev/login?username=${who}`);
		const res = await page.context().request.post(`/api/dev/tables/${gameID}/assets`, {
			data: { asset_type: 'peer', name: 'Steward', is_main_character: false, marginalia: [note] },
		});
		expect(res.ok(), await res.text()).toBeTruthy();
	}
	await page.context().request.post('/api/dev/login?username=alice');

	const lines = chat.locator('.log[data-code="asset.created"]').filter({ hasText: 'Steward' });
	await expect(lines).toHaveCount(2);
	const first = names(lines.nth(0));
	const second = names(lines.nth(1));
	await expect(first).toHaveText('Steward');
	await expect(first).toHaveAttribute('aria-expanded', 'false');

	await first.click();
	await expect(peek(page)).toContainText('keeps the cellar keys');
	await expect(peek(page)).not.toContainText('counts the silver');
	await expect(first).toHaveAttribute('aria-expanded', 'true');
	// The press is the name's: the line under it does not show its time.
	await expect(lines.nth(0)).not.toHaveClass(/show-time/);

	// The other name moves the card to the other asset, and the first says it is shut.
	await second.click();
	await expect(peek(page)).toContainText('counts the silver');
	await expect(peek(page)).not.toContainText('keeps the cellar keys');
	await expect(first).toHaveAttribute('aria-expanded', 'false');

	// The name again closes it; so do Escape and the phone's Back, and nothing else.
	await second.click();
	await expect(peek(page)).toHaveCount(0);
	await second.press('Enter');
	await expect(peek(page)).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(peek(page)).toHaveCount(0);
	await expect(second).toBeFocused();
	await second.press('Space');
	await expect(peek(page)).toBeVisible();
	await page.goBack();
	await expect(peek(page)).toHaveCount(0);
	await expect(lines).toHaveCount(2);

	// The words around the name still show the time.
	await lines
		.nth(0)
		.locator('.log-time')
		.evaluate((el) => (el.parentElement as HTMLElement).click());
	await expect(lines.nth(0)).toHaveClass(/show-time/);

	// A line drawn afresh (its HTML is replaced, nothing moving) takes its card with it: the card
	// would be pointing at a name that is gone.
	await first.click();
	await expect(peek(page)).toBeVisible();
	// Let the new card finish sizing itself first: that would measure the name, and close it too.
	await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
	await first.evaluate((el) => el.replaceWith(el.cloneNode(true)));
	await expect(peek(page)).toHaveCount(0);
});

/** Where each run of a row's words is drawn, measured from the row, its time left out. */
const wordRects = (row: Locator) =>
	row.evaluate((el) => {
		const origin = el.getBoundingClientRect();
		const rects: number[][] = [];
		const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		for (let node = walk.nextNode(); node; node = walk.nextNode()) {
			if (!node.textContent?.trim() || node.parentElement?.closest('.log-time, .msg-time, .sr-only')) continue;
			const range = document.createRange();
			range.selectNodeContents(node);
			for (const r of range.getClientRects()) {
				rects.push([r.x - origin.x, r.y - origin.y, r.width, r.height].map((n) => Math.round(n * 10) / 10));
			}
		}
		return rects;
	});

/** Where every pressable name in a row is drawn. */
const nameBoxes = async (row: Locator) => Promise.all((await names(row).all()).map((n) => n.boundingBox()));

/** A row's time chip sits wholly above the row, so over none of the row's own words, and is what a
 *  pointer finds there (nothing paints over it or clips it). The row must be clear of the feed's edge. */
async function expectChipAbove(row: Locator) {
	const at = await row.evaluate((el) => {
		const chip = el.querySelector('.time-chip')!;
		const box = chip.getBoundingClientRect();
		const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
		return { gap: el.getBoundingClientRect().top - box.bottom, onTop: chip.contains(hit) };
	});
	expect(at.gap).toBeGreaterThanOrEqual(-0.5);
	expect(at.onTop).toBe(true);
}

// The time shows on hover, so it must take no room from the words before it: a pressable name
// that moves as the mouse reaches it can't be pressed (owner, 2026-12-12).
test("chat: hovering a log line shows its time without moving the line's words", async ({ browser }) => {
	const { page, chat } = await sceneChat(browser);
	await page.setViewportSize({ width: 1280, height: 800 });
	// Wait for the wide layout before posting the line below. At a phone's width it lands under the
	// fold, and the feed's "1 new below" chip then stays over the foot after the page widens, where
	// it can take the hover meant for the line.
	await expect(chat.getByRole('heading', { name: 'Chat' })).toBeVisible();
	const gameID = Number(new URL(page.url()).pathname.split('/').pop());
	// A name of short words and a long note, so the line wraps and any loss of width shows.
	const res = await page.context().request.post(`/api/dev/tables/${gameID}/assets`, {
		data: {
			asset_type: 'peer',
			name: 'Old Tam of the red hall by the sea and the low fen',
			is_main_character: false,
			marginalia: ['keeps the cellar keys and the long tally of every cask laid down in the dry years'],
		},
	});
	expect(res.ok(), await res.text()).toBeTruthy();
	const line = chat.locator('.log[data-code="asset.created"]').filter({ hasText: 'Old Tam' });
	const time = line.locator('.log-time');
	const name = names(line);
	await expect(name).toBeVisible();
	await page.mouse.move(0, 0);
	await expect(time).toBeHidden();

	const before = await wordRects(line);
	expect(before.length).toBeGreaterThan(2); // it does wrap
	const nameBefore = await name.boundingBox();

	await line.hover();
	await expect(time).toBeVisible();
	expect(await name.boundingBox()).toEqual(nameBefore);
	expect(await wordRects(line)).toEqual(before);
	await expectChipAbove(line);
});

// Every kind of message, at many lengths: a time set among the words or beside a name moves them
// only when the line it lands on is nearly full.
test("chat: hovering a message shows its time without moving the message's words", async ({ browser }) => {
	test.setTimeout(90000);
	const { page, chat, mc, wrenID } = await sceneChat(browser);
	await page.setViewportSize({ width: 1280, height: 800 });
	const gameID = Number(new URL(page.url()).pathname.split('/').pop());
	// A name long enough that the byline has no room to spare for the time.
	const renamed = await page.context().request.put(`/api/assets/${mc.id}`, {
		data: { name: 'Old Tam of the red hall by the sea and the low fen' },
	});
	expect(renamed.ok(), await renamed.text()).toBeTruthy();
	const words = 'the tally of every cask laid down in the dry years and no more than that was said'.split(' ');
	for (const voice of ['says', 'does']) {
		for (let n = 4; n <= words.length; n++) {
			const res = await page.context().request.post(`/api/tables/${gameID}/posts`, {
				// The mention puts a pressable name in every one of them.
				data: { body: `${voice} <@a:${wrenID}> ${words.slice(0, n).join(' ')}.`, speaking_as_asset_id: mc.id, voice },
			});
			expect(res.ok(), await res.text()).toBeTruthy();
		}
	}
	await reloadTable(page);
	const messages = chat.locator('.message');
	await expect(messages.filter({ hasText: `${words.join(' ')}.` })).toHaveCount(2);

	/** What showing a time must leave alone: the words, the names and the row's own height. */
	const drawn = async (row: Locator) =>
		JSON.stringify([await wordRects(row), await nameBoxes(row), (await row.boundingBox())!.height]);
	const moved: string[] = [];
	for (const message of await messages.all()) {
		await message.evaluate((el) => el.scrollIntoView({ block: 'center' }));
		await page.mouse.move(0, 0);
		const before = await drawn(message);
		await message.hover();
		await expect(message.locator('.msg-time')).toBeVisible();
		if ((await drawn(message)) !== before) moved.push(await message.innerText());
		await expectChipAbove(message);
	}
	expect(moved).toEqual([]);

	// The top of the feed: the first row, under its day divider, still has room for its chip.
	const feed = chat.locator('.feed');
	await feed.evaluate((el) => (el.scrollTop = 0));
	const first = feed.locator('.log, .message').first();
	await first.hover();
	const chip = first.locator('.time-chip');
	await expect(chip).toBeVisible();
	expect((await chip.boundingBox())!.y).toBeGreaterThanOrEqual((await feed.boundingBox())!.y);
});

/** The row's chip lies wholly inside the feed as it is scrolled, and its words clear of its edges. */
async function expectChipWhole(row: Locator) {
	const at = await row.evaluate((el) => {
		const chip = el.querySelector('.time-chip')!;
		const box = chip.getBoundingClientRect();
		const feed = el.closest('.feed')!.getBoundingClientRect();
		const words = document.createRange();
		words.selectNodeContents(chip.querySelector('.msg-time') ?? chip);
		const text = words.getBoundingClientRect();
		return {
			inFeed: [box.left - feed.left, box.top - feed.top, feed.right - box.right],
			padding: [text.left - box.left, box.right - text.right],
		};
	});
	for (const room of at.inFeed) expect(room).toBeGreaterThanOrEqual(-0.5);
	for (const room of at.padding) expect(room).toBeGreaterThanOrEqual(4);
}

test('a phone: a tap shows a whole chip, on a row at the top edge of the feed too', async ({ browser }) => {
	const { page: desk, mc } = await sceneChat(browser);
	const gameID = Number(new URL(desk.url()).pathname.split('/').pop());
	const post = async (data: object) => {
		const res = await desk.context().request.post(`/api/tables/${gameID}/posts`, { data });
		expect(res.ok(), await res.text()).toBeTruthy();
	};
	// A message that pings alice sits out past its column, on its own ground. From bob.
	const { players } = await (await desk.context().request.get(`/api/tables/${gameID}`)).json();
	const alice = players.find((p: { display_name: string }) => p.display_name === 'alice').id as number;
	await desk.context().request.post('/api/dev/login?username=bob');
	await post({ body: `Over to you, <@p:${alice}>.` });
	await desk.context().request.post('/api/dev/login?username=alice');
	for (let n = 1; n <= 20; n++) await post({ body: `shuts window ${n}.`, speaking_as_asset_id: mc.id, voice: 'does' });

	const phone = await browser.newContext({ baseURL: E2E, viewport: PHONE, hasTouch: true, isMobile: true });
	await phone.request.post('/api/dev/login?username=alice');
	const page = await phone.newPage();
	await visitTable(page, gameID);
	await openPane(page, 'Chat');
	const chat = page.locator('[aria-label="Chat"]');
	const rows = {
		log: chat.locator('.log').filter({ hasText: 'Lady Wren' }),
		byline: chat.locator('.message').filter({ hasText: 'Rain again' }),
		mention: chat.locator('.message.mentions-me'),
		does: chat.locator('.message').filter({ hasText: 'shuts window 20.' }),
	};
	for (const row of Object.values(rows)) {
		await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
		// The corner: never a name, which would open its card instead.
		await row.tap({ position: { x: 2, y: 2 } });
		await expect(row.locator('.msg-time, .log-time')).toBeVisible();
		await expectChipWhole(row);
	}

	// Scroll a row's top to the feed's top, where its chip has no room, and tap it.
	const edge = chat.locator('.message').filter({ hasText: 'shuts window 3.' });
	const under = () =>
		edge.evaluate((el) => el.getBoundingClientRect().top - el.closest('.feed')!.getBoundingClientRect().top);
	await edge.evaluate((el) => {
		const feed = el.closest('.feed')!;
		feed.scrollTop += el.getBoundingClientRect().top - feed.getBoundingClientRect().top;
	});
	expect(Math.abs(await under())).toBeLessThan(1);
	await edge.tap({ position: { x: 2, y: 2 } });
	await expectChipWhole(edge);
	// Only as far as the chip needs.
	expect(await under()).toBeLessThan(30);
});

// The "⋯" is above its message, so a mouse heading for it from the message's words leaves the
// message on the way. The chip waits for it.
test('chat: a mouse reaches the "⋯" from across the message, Tab does too, and a hidden chip takes no press', async ({
	browser,
}) => {
	const { page, message } = await sceneChat(browser);
	await page.setViewportSize({ width: 1280, height: 800 });
	const row = message('about it');
	const more = row.getByRole('button', { name: 'Message actions' });
	const sheet = page.locator('.message-sheet');
	const found = () =>
		more.evaluate((el) => {
			const box = el.getBoundingClientRect();
			return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
		});
	expect(await found()).toBe(false);

	const box = (await row.boundingBox())!;
	const dots = (await more.boundingBox())!;
	const chip = (await row.locator('.msg-chip').boundingBox())!;
	const from = { x: box.x + 2, y: box.y + box.height / 2 };
	const to = { x: dots.x + dots.width / 2, y: dots.y + dots.height / 2 };
	// The straight line leaves the message before it is under the chip.
	expect(from.x + ((to.x - from.x) * (from.y - box.y)) / (from.y - to.y)).toBeLessThan(chip.x);
	await page.mouse.move(from.x, from.y);
	for (let step = 1; step <= 10; step++) {
		await page.mouse.move(from.x + ((to.x - from.x) * step) / 10, from.y + ((to.y - from.y) * step) / 10);
		await page.waitForTimeout(10);
	}
	await page.mouse.down();
	await page.mouse.up();
	await expect(sheet).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(sheet).toHaveCount(0);

	// Once the mouse has been gone a moment, nothing of the chip can be pressed: it lies over
	// the message above, whose words may be a name.
	await page.locator('body').click({ position: { x: 1, y: 1 } });
	await expect.poll(found).toBe(false);

	// The keyboard comes to it from the name before it, and it shows.
	await names(row).first().focus();
	await page.keyboard.press('Tab');
	await expect(more).toBeFocused();
	await expect.poll(found).toBe(true);
	await page.keyboard.press('Enter');
	await expect(sheet).toBeVisible();
});

test('chat: a name in "With …" under a scene opens its card', async ({ browser }) => {
	const { page, chat } = await sceneChat(browser);
	const name = names(chat.locator('.scene-participants')).filter({ hasText: 'Lady Wren' });
	await name.click();
	await expect(peek(page).locator('[data-peek-title]')).toContainText('Lady Wren');
	await expect(peek(page)).toContainText('a quiet watcher');
});

// The "Laws, rumors and tones" link under a writing field (DECISIONS "Laws, rumors and tones while
// writing", owner, 2026-12-12): a second kind of card on the same peek.

const link = (root: Page | Locator) => root.locator('[data-record-peek]');

test('the link: one peek at a time with a name, every way out keeps the sheet and the words', async ({ browser }) => {
	test.setTimeout(90000);
	const { gameID, seats, page, sheet, step, box } = await takeSheet(browser);
	const seen: string[] = [];
	page.on('request', (r) => {
		if (r.url().includes('/seen/')) seen.push(r.url());
	});
	// A law of bob's on the record: with nothing there, reading the card could mark nothing anyway.
	const { sheets } = await (await seats.alice.ctx.request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const law = (sheets as { type: string; choices: Tile[] }[]).find((s) => s.type === 'laws_rumors')!.choices[0]!;
	await claimTile(seats.bob.ctx.request, gameID, seats.bob.id, 'laws_rumors', law.name, law.id);
	const record = link(step);
	const stillTyped = async () => {
		await expect(peek(page)).toHaveCount(0);
		await expect(sheet).toBeVisible();
		await expect(box).toHaveValue('The pass was theirs to sell');
	};
	const open = async () => {
		await record.click();
		await expect(peek(page)).toHaveAccessibleName('Laws, rumors and tones');
		await expect(record).toHaveAttribute('aria-expanded', 'true');
	};

	await open();
	await expect(peek(page).getByRole('heading')).toHaveText(['Laws', 'Rumors', 'Tones · not locked yet']);
	await record.click();
	await stillTyped();

	await open();
	await page.keyboard.press('Escape');
	await stillTyped();

	await open();
	await page.goBack();
	await stillTyped();

	await open();
	await sheet.locator('#claim-modal-heading').click();
	await stillTyped();

	// One peek at a time, both ways: the link's card gives way to a name's, and back.
	// The hint's name: its card opens below the line the link is on, so both can be pressed.
	const name = names(step.locator('.hint'));
	await open();
	await peek(page).press('Escape');
	await name.click();
	await expect(peek(page)).toHaveCount(1);
	await record.click();
	await expect(peek(page)).toHaveCount(1);
	await expect(record).toHaveAttribute('aria-expanded', 'true');
	await expect(name).toHaveAttribute('aria-expanded', 'false');

	// Reading it, with bob's law in it, marks nothing seen.
	await expect(peek(page)).toContainText('No one sits before the crown does.');
	await afterTwoFrames(page);
	expect(seen).toEqual([]);
});

test('a law another player wrote and a tone they set are in the card, with no one’s name on them', async ({
	browser,
}) => {
	test.setTimeout(90000);
	const { gameID, seats } = await openPrologue(browser, track, PHONE);
	const sheets = await (await seats.alice.ctx.request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const of = (type: string): Tile[] => sheets.sheets.find((s: { type: string }) => s.type === type).choices;
	const law = of('laws_rumors')[0]!;
	const mine = of('titles').find((t) => !shares(t, law))!;

	const { page } = seats.alice;
	await visitTable(page, gameID);
	await page.getByRole('button', { name: /^Titles/ }).click();
	await page.locator(`[data-tile-key="titles::${mine.id}"]`).click();
	await page.getByRole('button', { name: 'Claim this tile' }).click();
	// The title is the first step of its sheet, so it is the one that opens (a press would shut it).
	const step = page.locator('.modal-sheet .step.disclosure').filter({ hasText: "main character's title" });
	await expect(step.getByRole('button').first()).toHaveAttribute('aria-expanded', 'true');
	await link(step).click();
	await expect(peek(page)).toContainText('No tones set yet.');

	// Both arrive while the card is open.
	await claimTile(seats.bob.ctx.request, gameID, seats.bob.id, 'laws_rumors', law.name, law.id);
	const { topics } = await (await seats.bob.ctx.request.get(`/api/tables/${gameID}/tone`)).json();
	const put = await seats.bob.ctx.request.put(`/api/tables/${gameID}/tone/${topics[0].id}`, {
		data: { status: 'never' },
	});
	expect(put.ok(), await put.text()).toBeTruthy();

	await expect(peek(page)).toContainText('No one sits before the crown does.');
	await expect(peek(page)).toContainText(topics[0].topic);
	await expect(peek(page)).not.toContainText('bob');
});

/** A table on the row where alice's Spread Rumors resolves, its rumor still to be stated. */
async function rumorToState(browser: Browser) {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const seeded = await (
		await fixture.post('/api/dev/seed', {
			data: { phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: 1 },
		})
	).json();
	await fixture.dispose();
	const gameID = seeded.game_id as number;
	track(gameID);
	const open = async (username: string, viewport: { width: number; height: number }) => {
		const ctx = await browser.newContext({ baseURL: E2E, viewport });
		await ctx.request.post(`/api/dev/login?username=${username}`);
		return { ctx, page: await ctx.newPage() };
	};
	// 667 less a phone's keyboard.
	const alice = await open('alice', { width: 375, height: 407 });
	const bob = await open('bob', PHONE);
	const req = alice.ctx.request;
	const scene = await req.post(`/api/tables/${gameID}/scenes`, {
		data: { situation: 'A quiet moment.', location_custom: 'The Orangery', time_elapsed: 'days', present_peer_ids: [] },
	});
	expect(scene.ok(), await scene.text()).toBeTruthy();
	await req.post(`/api/tables/${gameID}/end-scene`, { data: { record_line: 'It passes.' } });
	const { assets } = await (await req.get(`/api/tables/${gameID}/assets`)).json();
	const target = assets.find((a: { owner_id: number }) => a.owner_id === seeded.players[1].id);
	const prep = await req.post(`/api/tables/${gameID}/prepare-plan`, {
		data: { plan_type: 'spread_rumors', preparation_notes: 'A debt was never paid.', target_asset_id: target.id },
	});
	expect(prep.ok(), await prep.text()).toBeTruthy();
	const planID = (await prep.json()).plan.id;
	await req.post('/api/dev/advance-row', { data: { plan_id: planID } });
	await visitTable(alice.page, gameID);
	await visitTable(bob.page, gameID);
	return { alice: alice.page, bob: bob.page };
}

test('with the keyboard up the card opens above the link and the field keeps the caret', async ({ browser }) => {
	const { alice, bob } = await rumorToState(browser);
	await expect(alice.getByText('You can edit your draft.')).toBeVisible();
	await expect(alice.getByText('Starts from your preparation note')).toHaveCount(0);

	const box = alice.getByRole('textbox', { name: 'The rumor' });
	const record = link(alice);
	await box.evaluate((el) => el.scrollIntoView({ block: 'center' }));
	await box.click();

	// The tap box: 24px from the top of the words, taking no room and covering no control.
	const hit = await record.evaluate((el) => {
		const r = el.getBoundingClientRect();
		const x = r.left + r.width / 2;
		const next = document.querySelectorAll('.pre-roll textarea')[1]!.closest('label')!;
		return {
			low: document.elementFromPoint(x, r.top + 23) === el,
			words: r.height,
			toNext: next.getBoundingClientRect().top - r.top,
		};
	});
	expect(hit.low).toBe(true);
	expect(hit.words).toBeLessThan(20);
	expect(hit.toNext).toBeGreaterThanOrEqual(24);

	await record.click();
	await expect(peek(alice)).toBeVisible();
	await expect(box).toBeFocused();
	await expect
		.poll(async () => {
			const card = (await peek(alice).boundingBox())!;
			return card.y + card.height <= (await record.boundingBox())!.y;
		})
		.toBe(true);
	await alice.keyboard.type(' Twice.');
	await expect(peek(alice)).toBeVisible();
	await record.click();
	await expect(peek(alice)).toHaveCount(0);
	await expect(box).toBeFocused();

	// A watcher's copy: the link only reads, so it still opens.
	await link(bob).click();
	await expect(peek(bob)).toHaveAccessibleName('Laws, rumors and tones');

	// The step moves on under the watcher: the link goes, and its card with it.
	await alice.getByRole('textbox', { name: 'How you are spreading it' }).fill('Over supper.');
	await alice.getByRole('button', { name: 'Post & open the roll' }).click();
	await expect(link(bob)).toHaveCount(0);
	await expect(peek(bob)).toHaveCount(0);
});
