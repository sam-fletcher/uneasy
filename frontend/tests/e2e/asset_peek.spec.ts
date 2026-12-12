import { test, expect, request as pwRequest, type Browser, type Locator, type Page } from './fixtures';
import { cleanupGameAfterEach, openPane } from './helpers';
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
	await page.goto(`/table/${gameID}`);
	await page.getByRole('button', { name: /^Hailing From/ }).click();
	await page.locator(`[data-tile-key="hailing_from::${t.take.id}"]`).click();
	await page.getByRole('button', { name: 'Claim this tile' }).click();
	const sheet = page.locator('.modal-sheet');
	await expect(sheet).toBeVisible();
	const step = sheet.locator('.step.disclosure').filter({ hasText: "bob's" });
	await step.getByRole('button').first().click();
	const box = step.getByRole('textbox', { name: /^Why does .* let you take/ });
	await box.fill('The pass was theirs to sell');
	return { gameID, page, sheet, step, box };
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
	await page.goto(`/table/${gameID}`);
	await openPane(page, 'Chat');
	const chat = page.locator('[aria-label="Chat"]');
	const message = (text: string) => chat.locator('.message').filter({ hasText: text });
	await expect(message('about it')).toBeVisible();
	return { page, chat, message, mc };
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
	const copy = pages.carol.locator('[data-watching="true"]');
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

test('chat: a name in "With …" under a scene opens its card', async ({ browser }) => {
	const { page, chat } = await sceneChat(browser);
	const name = names(chat.locator('.scene-participants')).filter({ hasText: 'Lady Wren' });
	await name.click();
	await expect(peek(page).locator('[data-peek-title]')).toContainText('Lady Wren');
	await expect(peek(page)).toContainText('a quiet watcher');
});
