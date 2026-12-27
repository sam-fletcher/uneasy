import { test, expect, type Page } from './fixtures';
import { cleanupGameAfterEach, reloadTable, visitTable } from './helpers';
import { openPrologue } from './helpers/prologue_claim';
import { shot } from './helpers/fadeAudit';

// The claim sheets say what is being claimed (DECISIONS, Screen anatomy, "Laws and rumors explained",
// 2026-12-15): what you claim comes first and opens first, then the asset it gives you; every sheet opens
// with a sentence; every box that names a new asset says its type. A law or rumor tile says nothing of
// itself. Looked at 375px wide. Set SHOTS_DIR to also write the screenshots the PR shows.

const PHONE = { width: 375, height: 812 };
const track = cleanupGameAfterEach();

const LAW_WORDS =
	"Laws are part of the story you're telling, and are up to the Monarch to enforce. They affect your characters but not any dice.";
const RUMOR_WORDS =
	"Rumors are part of the story you're telling, and may or may not be true. They affect your characters but not any dice.";

/** Open a tile's claim sheet. `display` is the sheet's name in the accordion ("Laws & Rumors"). */
async function openClaim(page: Page, display: string, sheetType: string, tileID: string) {
	const header = page.getByRole('button', { name: new RegExp(`^${display}`) });
	if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click();
	await page.locator(`[data-tile-key="${sheetType}::${tileID}"]`).click();
	await page.getByRole('button', { name: 'Claim this tile' }).click();
	const sheet = page.locator('.modal-sheet');
	await expect(sheet).toBeVisible();
	return sheet;
}

/** The steps' titles, in order, without the number, the track code or the summary. */
const stepTitles = (sheet: ReturnType<Page['locator']>) => sheet.locator('.step-header .step-title').allInnerTexts();

test('a law, a rumor, a title and a homeland: the claim first and open, the asset it gives after, a sentence on top', async ({
	browser,
}) => {
	test.setTimeout(120000);
	const { gameID, seats } = await openPrologue(browser, track, PHONE);
	const page = seats.alice.page;
	await visitTable(page, gameID);
	const { sheets } = await (await seats.alice.ctx.request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const named = (type: string) => sheets.find((s: { type: string }) => s.type === type);
	const lr = named('laws_rumors');
	const closeSheet = async (sheet: ReturnType<Page['locator']>) => {
		await sheet.locator('.modal-close').click();
		await expect(sheet).toHaveCount(0);
	};

	// ── A law: the law, then the resource it gives.
	let sheet = await openClaim(page, lr.display_name, 'laws_rumors', 'popular_law');
	await expect(sheet.getByRole('heading', { name: 'Popular Law' })).toBeVisible();
	await expect(sheet.locator('.choice-desc')).toHaveText(LAW_WORDS);
	const titles = (await stepTitles(sheet)).map((t) => t.trim());
	expect(titles.slice(0, 2)).toEqual(['A popular law', 'The resource it gives you']);
	// The first step is the one that is open.
	await expect(sheet.locator('.step-header').first()).toHaveAttribute('aria-expanded', 'true');
	await expect(sheet.locator('.step-header').nth(1)).toHaveAttribute('aria-expanded', 'false');
	await expect(sheet.locator('.step.open textarea').first()).toHaveAttribute('placeholder', 'Describe the law');
	await shot(page, 'claim-words-law');
	// Both steps can still be opened in any order, and the resource's box says its type.
	await sheet.locator('.step-header').nth(1).click();
	await expect(sheet.getByPlaceholder('Name your new resource asset…')).toBeVisible();
	await closeSheet(sheet);

	// ── The tiles themselves say nothing of what a law is: the sentence is the sheet's.
	await expect(page.locator('[data-tile-key="laws_rumors::popular_law"]')).not.toContainText('story you');
	// The tile is still open under the closed sheet: its own words, below the button, say nothing of it either.
	const openedTile = page.locator('#choice-laws_rumors-popular_law-detail');
	await expect(openedTile).toBeVisible();
	await expect(openedTile).not.toContainText('story you');

	// ── A rumor, and the other kinds of rumor: the same words, whatever the tile is called.
	for (const [id, title] of [
		['old_rumor', 'An old rumor'],
		['true_rumor', 'A true rumor'],
		['false_rumor', 'A false rumor'],
	]) {
		sheet = await openClaim(page, lr.display_name, 'laws_rumors', id);
		await expect(sheet.locator('.choice-desc')).toHaveText(RUMOR_WORDS);
		expect((await stepTitles(sheet))[0].trim()).toBe(title);
		if (id === 'old_rumor') await shot(page, 'claim-words-rumor');
		await closeSheet(sheet);
	}
	// A law named for a vowel sound, and one that is not: the article follows the sound.
	for (const [id, title] of [
		['ancient_law', 'An ancient law'],
		['useless_law', 'A useless law'],
	]) {
		sheet = await openClaim(page, lr.display_name, 'laws_rumors', id);
		expect((await stepTitles(sheet))[0].trim()).toBe(title);
		await closeSheet(sheet);
	}

	// ── A title: added to the main character, then the artifact it gives. It keeps the book's own words.
	const titlesSheet = named('titles');
	const monarch = titlesSheet.choices.find((c: { id: string }) => c.id === 'monarch');
	sheet = await openClaim(page, titlesSheet.display_name, 'titles', 'monarch');
	expect((await stepTitles(sheet)).slice(0, 2).map((t) => t.trim())).toEqual([
		"Your main character's title",
		'The artifact it gives you',
	]);
	await expect(sheet.locator('.choice-desc')).toHaveText(monarch.description);
	await expect(sheet.locator('.step-header').first()).toHaveAttribute('aria-expanded', 'true');
	await shot(page, 'claim-words-title');
	await closeSheet(sheet);

	// ── Hailing From: the holding in your homeland is the open step, under its own sentence.
	const hail = named('hailing_from');
	sheet = await openClaim(page, hail.display_name, 'hailing_from', hail.choices[0].id);
	await expect(sheet.locator('.choice-desc')).toHaveText(
		'Your character hails from here. Give them a holding that shows what the region is like.',
	);
	expect((await stepTitles(sheet))[0].trim()).toBe('A holding in your homeland');
	await expect(sheet.locator('.step-header').first()).toHaveAttribute('aria-expanded', 'true');
	await expect(sheet.getByPlaceholder('Name your new holding asset…')).toBeVisible();
	await shot(page, 'claim-words-hailing');
});

test('a claim draft written before the steps were reordered still loads, its words in the right steps', async ({
	browser,
}) => {
	const { gameID, seats } = await openPrologue(browser, track, PHONE);
	const alice = seats.alice;
	const page = alice.page;
	await visitTable(page, gameID);
	const { sheets, round } = await (await alice.ctx.request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const lr = sheets.find((s: { type: string }) => s.type === 'laws_rumors');

	// What the sheet saved before this change, written as it wrote it: words by field, never a step's
	// place or title (lib/savedText: the value is the typed claim as a JSON string).
	const key = `uneasy:text:${gameID}:${alice.id}:prologue:r${round}:claim:laws_rumors:popular_law`;
	const draft = {
		assetText: 'The Song Tax',
		assetMarginalia: 'Paid in verse',
		marginaliaText: '',
		lawOrRumorText: 'No taxation without song.',
		cards: {},
	};
	await page.evaluate(
		([k, v]) => window.localStorage.setItem(k, JSON.stringify({ v, t: Date.now() })),
		[key, JSON.stringify(draft)],
	);
	await reloadTable(page);

	const sheet = await openClaim(page, lr.display_name, 'laws_rumors', 'popular_law');
	// The law's words are in the law's step (the first, and open), and the resource's in its own.
	await expect(sheet.locator('.step.open textarea').first()).toHaveValue('No taxation without song.');
	await sheet.locator('.step-header').nth(1).click();
	await expect(sheet.getByPlaceholder('Name your new resource asset…')).toHaveValue('The Song Tax');
	await expect(sheet.getByPlaceholder(/A description, a function/)).toHaveValue('Paid in verse');
});
