import { test, expect, type Browser, type BrowserContext, type Page } from './fixtures';
import { afterTwoFrames, cleanupGameAfterEach, tableTitle, visitTable } from './helpers';
import { E2E } from './baseUrl';

// The blue "new" dot on changed assets (owner, 2026-12-05), seen by alice while
// bob and she change bob's main character. Two players, so two browser contexts
// (two cookie jars: Playwright tabs in one context share a login).
//
// Three layers: bob's chip in the player row, the mark that changed on his shut
// card, and the changed line inside it on the opening that clears the card. The
// news is private to alice and nothing pushes it to her: the page asks the
// server again shortly after an event that changes an asset.

const PHONE = { width: 375, height: 812 };

const track = cleanupGameAfterEach();
const opened: BrowserContext[] = [];
test.afterEach(async () => {
	for (const c of opened.splice(0)) await c.close().catch(() => {});
});

async function seat(browser: Browser, who: string): Promise<{ ctx: BrowserContext; page: Page }> {
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	opened.push(ctx);
	const login = await ctx.request.post(`/api/dev/login?username=${who}`);
	expect(login.ok(), `dev-login for ${who}`).toBeTruthy();
	return { ctx, page: await ctx.newPage() };
}

const chip = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^View ${name}'s retinue`) });
const sheet = (page: Page) => page.getByRole('dialog');
const closeSheet = (page: Page) => sheet(page).getByRole('button', { name: 'Close' }).click();
/** A card's shut row, found by the asset's name. */
const cardHeader = (page: Page, name: string) => sheet(page).locator('button.header', { hasText: name });

test("alice sees bob's added note, then the secret she learns by tearing his note", async ({ browser }) => {
	const alice = await seat(browser, 'alice');
	const bob = await seat(browser, 'bob');
	const res = await alice.ctx.request.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob'], current_row: 3 },
	});
	expect(res.ok()).toBeTruthy();
	const { game_id: gameID, players } = (await res.json()) as {
		game_id: number;
		players: { id: number; display_name: string }[];
	};
	track(gameID);
	const aliceID = players.find((p) => p.display_name === 'alice')!.id;
	const bobID = players.find((p) => p.display_name === 'bob')!.id;

	const assets = (await (await bob.ctx.request.get(`/api/tables/${gameID}/assets`)).json()) as {
		assets: {
			id: number;
			owner_id: number;
			name: string;
			is_main_character: boolean;
			marginalia: { position: number }[];
		}[];
	};
	const mc = assets.assets.find((a) => a.owner_id === bobID && a.is_main_character)!;
	expect(mc, "bob's main character").toBeTruthy();

	await visitTable(alice.page, gameID);
	await expect(tableTitle(alice.page)).toHaveText(/^Row\s+\d+/);
	// A seeded board is nothing new: no chip wears the dot.
	await expect(chip(alice.page, 'bob')).not.toHaveAccessibleName(/something new/);

	// ── bob adds a note ──
	const added = await bob.ctx.request.post(`/api/assets/${mc.id}/marginalia`, {
		data: { text: 'The cellars flood each spring.' },
	});
	expect(added.ok()).toBeTruthy();

	// Layer 1: bob's chip.
	await expect(chip(alice.page, 'bob')).toHaveAccessibleName(/something new/, { timeout: 5000 });
	await expect(chip(alice.page, 'alice')).not.toHaveAccessibleName(/something new/);

	// Layer 2: opening the retinue clears the chip; the shut card keeps its dot, on
	// the note count.
	await chip(alice.page, 'bob').click();
	await expect(sheet(alice.page)).toBeVisible();
	const header = cardHeader(alice.page, mc.name);
	await expect(header.getByRole('img', { name: 'a note added or torn' })).toBeVisible();
	await expect(header.getByRole('img', { name: 'new to this retinue' })).toHaveCount(0);

	// Layer 3: opening the card clears its mark and lights the new line, at its end.
	await header.click();
	await expect(header.getByRole('img', { name: 'a note added or torn' })).toHaveCount(0);
	const line = sheet(alice.page).locator('li.card-line', { hasText: 'The cellars flood each spring.' });
	await expect(line.getByRole('img', { name: 'new note' })).toBeVisible();
	const [textBox, dotBox] = await Promise.all([
		line.locator('.m-text').boundingBox(),
		line.getByRole('img', { name: 'new note' }).boundingBox(),
	]);
	expect(dotBox!.x, 'the dot is at the end of the line').toBeGreaterThan(textBox!.x + textBox!.width);

	// Shut the card and the line's dot is gone; open it again and it stays gone.
	await header.click();
	await header.click();
	await expect(line.getByRole('img', { name: 'new note' })).toHaveCount(0);
	await closeSheet(alice.page);
	await expect(chip(alice.page, 'bob')).not.toHaveAccessibleName(/something new/);

	// ── bob writes a secret (alice can't read it: nothing lights), then alice tears
	// his note ──
	// The new secret is an event the page answers by asking the server for her news again,
	// a beat later (assetNewsState's refresh delay). Wait for that answer, not for a guess.
	const asked = alice.page.waitForResponse(
		(r) => r.request().method() === 'GET' && r.url().endsWith(`/api/tables/${gameID}/seen/assets`),
	);
	const secret = await bob.ctx.request.post(`/api/assets/${mc.id}/secrets`, {
		data: { text: 'The letters are forged.' },
	});
	expect(secret.ok()).toBeTruthy();
	await asked;
	await afterTwoFrames(alice.page); // and the page has acted on it
	await expect(chip(alice.page, 'bob')).not.toHaveAccessibleName(/something new/);

	const torn = await alice.ctx.request.post('/api/dev/tear-marginalia', {
		data: { asset_id: mc.id, position: 1, player_id: aliceID },
	});
	expect(torn.ok()).toBeTruthy();

	// Her own tear is not news to her; the secret it taught her is.
	await expect(chip(alice.page, 'bob')).toHaveAccessibleName(/something new/, { timeout: 5000 });
	await chip(alice.page, 'bob').click();
	await expect(header.getByRole('img', { name: 'a secret newly yours to read' })).toBeVisible();
	await expect(header.getByRole('img', { name: 'a note added or torn' })).toHaveCount(0);
	await header.click();
	const secretLine = sheet(alice.page).locator('li.card-line.secret', { hasText: 'The letters are forged.' });
	await expect(secretLine.getByRole('img', { name: 'newly yours to read' })).toBeVisible();
	await expect(sheet(alice.page).getByRole('img', { name: 'newly torn' })).toHaveCount(0);
	await closeSheet(alice.page);

	// bob's view: alice's tear of his note is news to him. His own chip carries the
	// red at-risk badge (a seeded retinue has assets with one note), and the two
	// marks never sit on one door, so the red one shows; the card inside has the
	// blue on the mark that changed.
	await visitTable(bob.page, gameID);
	await expect(tableTitle(bob.page)).toHaveText(/^Row\s+\d+/);
	await expect(chip(bob.page, 'bob')).toHaveAccessibleName(/some assets need marginalia/);
	await expect(chip(bob.page, 'bob')).not.toHaveAccessibleName(/something new/);
	await chip(bob.page, 'bob').click();
	const bobHeader = cardHeader(bob.page, mc.name);
	await expect(bobHeader.getByRole('img', { name: 'a note added or torn' })).toBeVisible();
	await bobHeader.click();
	await expect(sheet(bob.page).getByRole('img', { name: 'newly torn' })).toBeVisible();
	// His own note and his own secret are never new to him.
	await expect(sheet(bob.page).getByRole('img', { name: 'new note' })).toHaveCount(0);
	await expect(sheet(bob.page).getByRole('img', { name: 'newly yours to read' })).toHaveCount(0);
});
