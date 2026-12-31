import { test, expect, type Page } from './fixtures';
import { cleanupGameAfterEach, openTones, visitTable, reloadTable } from './helpers';
import {
	claimTile,
	completePeerSteps,
	openPrologue,
	seatPlayers,
	seedPrologueLastClaim,
} from './helpers/prologue_claim';
import { seedECGame, runScene, closeContextsAfterEach, PEER } from './helpers/exchange_courtiers';
import { shot } from './helpers/fadeAudit';

// Typed text is saved on the device (lib/savedText) until the server takes it: it outlives a closed
// sheet and a reload, it never shows on another step, and a successful submit forgets it.
// The keys and their rules are unit-tested (lib/savedText.test.ts); this is what a player sees.
//
// Set SHOTS_DIR to also write the screenshots the PR shows.

const PHONE = { width: 375, height: 812 };
const track = cleanupGameAfterEach();
closeContextsAfterEach();

const storedKeys = (page: Page) =>
	page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('uneasy:text:')));

test('the claim sheet keeps what was typed when it is closed, and after a reload', async ({ browser }) => {
	const { gameID, seats } = await openPrologue(browser, track, PHONE);
	const { alice, bob, carol } = seats;
	// Round 1: alice makes the K of diamonds. In round 2 bob's A Place Far Away takes it from her.
	const over = (s: typeof alice, name: string) => claimTile(s.ctx.request, gameID, s.id, 'hailing_from', name, s.name);
	await over(alice, 'In the Capital');
	await over(bob, 'The Plains');
	await over(carol, 'In the Mountains');

	const page = bob.page;
	await visitTable(page, gameID);
	const sheet = page.locator('.modal-sheet');
	const openClaim = async (tile: string) => {
		const grid = page.getByRole('button', { name: /^Hailing From/ });
		if ((await grid.getAttribute('aria-expanded')) !== 'true') await grid.click();
		// A tile left open from before stays open: pressing it again would shut it.
		const button = page.locator(`[data-tile-key="hailing_from::${tile}"]`);
		if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
		await page.getByRole('button', { name: 'Claim this tile' }).click();
		await expect(sheet).toBeVisible();
	};
	const assetName = sheet.getByPlaceholder('Name your new holding asset…');
	const takeStep = sheet.locator('.step.disclosure').filter({ has: page.locator('.note-prompt') });
	const takeBox = takeStep.getByRole('textbox').first();

	await openClaim('far_away');
	await assetName.fill('The Old Port');
	await takeStep.locator('.step-header').click();
	await takeBox.fill('The pass was theirs to sell');

	// Closed: opened again, it is all still there.
	const close = sheet.locator('.modal-sheet-footer').getByRole('button', { name: 'Close' });
	await close.click();
	await expect(sheet).toHaveCount(0);
	await openClaim('far_away');
	await expect(assetName).toHaveValue('The Old Port');
	await takeStep.locator('.step-header').click();
	await expect(takeBox).toHaveValue('The pass was theirs to sell');
	await takeStep.scrollIntoViewIfNeeded();
	await shot(page, 'claim-sheet-reopened');

	// Another tile is another step: nothing carries over.
	await close.click();
	await openClaim('woods');
	await expect(assetName).toHaveValue('');
	await close.click();

	await reloadTable(page);
	await openClaim('far_away');
	await expect(assetName).toHaveValue('The Old Port');
	await takeStep.locator('.step-header').click();
	await expect(takeBox).toHaveValue('The pass was theirs to sell');

	// Claimed: the saved copy goes. (The server refuses nothing here, so a claim is one tap once
	// every step is filled.)
	await completePeerSteps(sheet);
	const steps = sheet.locator('.step.disclosure');
	for (let i = 0; i < (await steps.count()); i++) {
		const step = steps.nth(i);
		const header = step.locator('.step-header');
		if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click();
		const marginalia = step.getByPlaceholder(/A description, a function/);
		if ((await marginalia.count()) > 0) await marginalia.fill('Gulls on every post');
		const made = step.getByPlaceholder(/^Name your new (holding|artifact|resource|peer) asset…$/);
		if ((await made.count()) > 0) await made.fill('The Customs House');
	}
	await expect.poll(async () => (await storedKeys(page)).length).toBe(1);
	await page.getByRole('button', { name: /^Claim \(/ }).click();
	await expect(sheet).toHaveCount(0);
	await expect.poll(() => storedKeys(page)).toEqual([]);
});

test('a preparation note survives a reload, stays on its own plan, and is forgotten once prepared', async ({
	browser,
}) => {
	const g = await seedECGame(browser, { viewport: PHONE });
	track(g.gameID);
	await runScene(g);
	const alice = await g.ctx.alice.newPage();
	await visitTable(alice, g.gameID);

	const row = (name: string) => alice.getByText(name, { exact: true });
	const notes = alice.getByPlaceholder('How will you bring them into your retinue?');
	await row('Exchange Courtiers').click();
	await notes.fill('Sweet words and a better stipend.');

	await reloadTable(alice);
	await row('Exchange Courtiers').click();
	await expect(notes).toHaveValue('Sweet words and a better stipend.');
	await notes.scrollIntoViewIfNeeded();
	await shot(alice, 'prep-note-after-reload');

	// Another plan's box is another step's.
	await row('Seek Answers').click();
	await expect(alice.getByPlaceholder('What are you learning, and how?')).toHaveValue('');

	await row('Exchange Courtiers').click();
	await alice.locator('.difficulty-row', { hasText: 'bob' }).click();
	await alice.locator('.card', { hasText: PEER.bob }).getByRole('checkbox').click();
	await alice.getByRole('button', { name: 'Prepare Exchange Courtiers' }).click();
	await expect.poll(() => storedKeys(alice)).toEqual([]);
});

test('a new peer’s name and title survive a reload; a custom tone sent without retyping empties its box', async ({
	browser,
}) => {
	const { gameID, players } = await seedPrologueLastClaim(['alice', 'bob', 'carol']);
	track(gameID);
	const seats = await seatPlayers(browser, players, PHONE);
	const { alice } = seats;
	const sheets = await (await alice.ctx.request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const last = Object.values(seats).find((s) => s.id === sheets.current_player_id)!;
	await claimTile(last.ctx.request, gameID, last.id, 'hailing_from', 'The River Delta', 'last');

	const page = alice.page;
	await visitTable(page, gameID);
	const peerName = page.getByPlaceholder('Name your new peer asset…');
	const wording = page.getByPlaceholder('How does this title sit on them?');
	const title = page.locator('.title-chip').first();
	await title.click();
	const titleName = await wording.inputValue();
	expect(titleName, 'the wording opens as the title’s name').not.toBe('');
	await peerName.fill('Old Tamsin');
	await wording.fill('Heretic in all but name');

	await reloadTable(page);
	await title.click();
	await expect(peerName).toHaveValue('Old Tamsin');
	await expect(wording).toHaveValue('Heretic in all but name');
	// Leaving a title still throws its wording away (the name stays).
	await title.click();
	await title.click();
	await expect(wording).toHaveValue(titleName);
	await expect(peerName).toHaveValue('Old Tamsin');

	await page.getByRole('button', { name: 'Create peer' }).click();
	await expect.poll(() => storedKeys(page)).toEqual([]);

	// Restored from storage and sent without a keystroke: the box still empties.
	const topic = page.getByPlaceholder('Add a custom topic…');
	await openTones(page);
	await topic.fill('Drowning');
	await reloadTable(page);
	await openTones(page);
	await expect(topic).toHaveValue('Drowning');
	await page.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(topic).toHaveValue('');
	await expect.poll(() => storedKeys(page)).toEqual([]);
	for (const s of Object.values(seats)) await s.ctx.close();
});
