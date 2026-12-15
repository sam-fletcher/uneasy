import { test, expect, type Locator, type Page } from './fixtures';
import { animationsDone, cleanupGameAfterEach, openPane, tableTitle } from './helpers';
import { claimTile, claimTurns, openPrologue, seatPlayers, seedPrologueLastClaim } from './helpers/prologue_claim';
import { shot } from './helpers/fadeAudit';

// "Prologue score updates" (owner, 2026-12-11; DECISIONS, Screen anatomy), at 375px: the tile's own
// asset is a row in the opened tile, a claimed tile reads "held by", the live board has no tie line, and
// the podium is in the title bar from the first round with a sheet that is the live board for the REAL
// viewer, whoever's copy the Play pane draws. The claims are made over the API: the subject is the screens.
//
// Set SHOTS_DIR to also write the screenshots the PR shows.

const PHONE = { width: 375, height: 812 };
const track = cleanupGameAfterEach();

const podiumOf = (page: Page) => page.getByRole('button', { name: 'Rankings', exact: true });
const sheetOf = (page: Page) => page.getByRole('dialog');

/** How many times the page has asked for the Prologue's cards (the read that carries the board). Count
 *  it before the action and compare after: a read the page started on its own (its first load, a claim's
 *  reload) is already in the baseline, so only a read the action itself started can raise the count. */
function cardsReads(page: Page, gameID: number) {
	let n = 0;
	page.on('request', (r) => {
		if (r.url().includes(`/api/tables/${gameID}/prologue/cards`)) n++;
	});
	return {
		get count() {
			return n;
		},
	};
}

/** What the sheet's board shows for the viewer's own boxes (the gold ones), by track, as numbers on screen. */
async function ownNumbers(sheet: Locator): Promise<number[]> {
	return (await sheet.locator('.chip-num.own [data-points]').allTextContents()).map(Number);
}

/** Every player's number on a track in the sheet, keyed "track:player". */
async function allNumbers(sheet: Locator): Promise<Record<string, number>> {
	const out: Record<string, number> = {};
	for (const row of await sheet.locator('[data-track-row]').all()) {
		const key = await row.getAttribute('data-track-row');
		const n = row.locator('[data-points]');
		if (key && (await n.count())) out[key] = Number(await n.textContent());
	}
	return out;
}

test('the heading carries no number, and an opened Titles tile leads with its own asset on ESTEEM', async ({
	browser,
}) => {
	const { gameID, seats } = await openPrologue(browser, track, PHONE);
	const { alice } = seats;
	await alice.page.goto(`/table/${gameID}`);
	const titles = alice.page.getByRole('button', { name: /^Titles/ });
	await expect(titles).toBeVisible();
	await expect(titles).not.toContainText(/\+\d/);
	await shot(alice.page, 'score-updates-before-headings');
	await titles.click();
	await alice.page.locator('.choice-btn', { hasText: 'The Monarch' }).click();
	const first = alice.page.locator('.choice-detail .detail-card-row').first();
	await expect(first).toContainText('An artifact no claim can take');
	await expect(first).not.toContainText(/\b(you|your|yours)\b/i);
	await expect(first.locator('.detail-track')).toHaveText(/^\+\d+\s+ESTEEM$/);
	await shot(alice.page, 'score-updates-own-row');
	for (const s of Object.values(seats)) await s.ctx.close();
});

test('the longest own row fits on one line at 375px beside the podium and its number', async ({ browser }) => {
	const { gameID, seats } = await openPrologue(browser, track, PHONE);
	const { alice } = seats;
	await alice.page.goto(`/table/${gameID}`);
	for (const [sheet, word] of [
		['Titles', 'An artifact no claim can take'],
		['Hailing From', 'A holding no claim can take'],
		['Laws', 'A resource no claim can take'],
	] as const) {
		await alice.page.getByRole('button', { name: new RegExp(`^${sheet}`) }).click();
		const panel = alice.page.locator('.sheet-panel', {
			has: alice.page.getByRole('button', { name: new RegExp(`^${sheet}`) }),
		});
		await panel.locator('.choice-btn').first().click();
		const row = panel.locator('.choice-detail .detail-card-row').first();
		await expect(row).toContainText(word);
		const text = row.locator('.detail-card-text');
		const { height, line } = await text.evaluate((el) => ({
			height: el.getBoundingClientRect().height,
			line: parseFloat(getComputedStyle(el).lineHeight),
		}));
		// One line: the box is no taller than one line of its text. If this fails, report the width, don't shorten the words.
		expect(
			height,
			`${word} wraps (${await text.evaluate((el) => el.getBoundingClientRect().width)}px wide)`,
		).toBeLessThanOrEqual(line + 1);
		await shot(alice.page, `score-updates-own-row-${sheet.split(' ')[0].toLowerCase()}`);
		await alice.page.getByRole('button', { name: new RegExp(`^${sheet}`) }).click();
	}
	for (const s of Object.values(seats)) await s.ctx.close();
});

test("right after alice's claim: the podium is unfaded beside bob's copy, and its sheet is alice's board, from Play and from Chat", async ({
	browser,
}) => {
	const { gameID, seats } = await openPrologue(browser, track, PHONE);
	const { alice, bob } = seats;
	await Promise.all([alice.page.goto(`/table/${gameID}`), bob.page.goto(`/table/${gameID}`)]);
	await expect(tableTitle(alice.page)).toHaveText('Prologue · Round 1');
	// From the first round, before anyone has claimed: the podium is there, and the sheet is a board.
	await expect(podiumOf(alice.page)).toBeVisible();

	await claimTile(alice.ctx.request, gameID, alice.id, 'titles', 'The Monarch', 'a');
	// alice now watches a copy of the first player still owed.
	const copy = alice.page.locator('.prologue-view [data-watching="true"]');
	await expect(copy).toBeVisible();

	// The podium is the viewer's own chrome: outside every copy, never faded.
	const podium = podiumOf(alice.page);
	await expect(podium).toBeVisible();
	expect(await podium.evaluate((el) => el.closest('[data-watching="true"]') === null)).toBe(true);
	expect(await podium.evaluate((el) => getComputedStyle(el.closest('header')!).opacity)).toBe('1');

	// The sheet draws alice's numbers in gold: what the server computed for her.
	await podium.click();
	const sheet = sheetOf(alice.page);
	await expect(sheet.getByRole('heading', { name: 'Rankings' })).toBeVisible();
	await expect(sheet.locator('.rankings-tabs')).toHaveCount(0);
	await expect(sheet).not.toContainText('This can change');
	const cards = await (await alice.ctx.request.get(`/api/tables/${gameID}/prologue/cards`)).json();
	const mine = cards.standing.totals.find((t: { player_id: number }) => t.player_id === alice.id);
	await expect.poll(async () => ownNumbers(sheet)).toEqual([mine.power + 100, mine.knowledge + 100, mine.esteem + 100]);
	expect(mine.power + mine.knowledge + mine.esteem).toBeGreaterThan(0); // a claim moved something
	const fromPlay = await allNumbers(sheet);
	await animationsDone(alice.page);
	await shot(alice.page, 'score-updates-sheet-after-claim');
	await alice.page.keyboard.press('Escape');
	await expect(sheet).toHaveCount(0);

	// From Chat it is the same sheet: the board is the view's, which stays mounted behind every pane.
	await openPane(alice.page, 'Chat');
	await podiumOf(alice.page).click();
	await expect(sheetOf(alice.page).locator('.track-board')).toBeVisible();
	expect(await allNumbers(sheetOf(alice.page))).toEqual(fromPlay);
	await animationsDone(alice.page);
	await shot(alice.page, 'score-updates-sheet-from-chat');
	await alice.page.keyboard.press('Escape');

	// bob, who has not claimed, sees his own gold: the sheet is always drawn for its own viewer.
	await podiumOf(bob.page).click();
	const bobSheet = sheetOf(bob.page);
	const bobMine = cards.standing.totals.find((t: { player_id: number }) => t.player_id === bob.id);
	await expect
		.poll(async () => ownNumbers(bobSheet))
		.toEqual([bobMine.power + 100, bobMine.knowledge + 100, bobMine.esteem + 100]);
	for (const s of Object.values(seats)) await s.ctx.close();
});

test("a claim's broadcast lands while the sheet is open: the board updates in place", async ({ browser }) => {
	const { gameID, seats } = await openPrologue(browser, track, PHONE);
	const { alice, bob } = seats;
	await Promise.all([alice.page.goto(`/table/${gameID}`), bob.page.goto(`/table/${gameID}`)]);
	await expect(tableTitle(bob.page)).toHaveText('Prologue · Round 1');
	// Opening the sheet asks the server for a fresh board (a dropped socket would have left a stale one).
	// The page's own load is done once the categories have drawn.
	const reads = cardsReads(bob.page, gameID);
	await expect(bob.page.getByRole('button', { name: /^Titles/ })).toBeVisible();
	const readsBefore = reads.count;
	await podiumOf(bob.page).click();
	await expect.poll(() => reads.count).toBeGreaterThan(readsBefore);
	const sheet = sheetOf(bob.page);
	await expect(sheet.locator('.track-board')).toBeVisible();
	const before = await allNumbers(sheet);
	await claimTile(alice.ctx.request, gameID, alice.id, 'titles', 'The Monarch', 'a');
	// bob never touches the sheet: alice's numbers move under his eyes.
	await expect.poll(async () => JSON.stringify(await allNumbers(sheet))).not.toBe(JSON.stringify(before));
	expect((await allNumbers(sheet))[`power:${alice.id}`]).toBeGreaterThan(100);
	for (const s of Object.values(seats)) await s.ctx.close();
});

test("a round ends while the sheet is open: it follows the new round and shows the server's board", async ({
	browser,
}) => {
	const { gameID, seats } = await openPrologue(browser, track, PHONE);
	const { alice, bob } = seats;
	await Promise.all([alice.page.goto(`/table/${gameID}`), bob.page.goto(`/table/${gameID}`)]);
	await expect(tableTitle(bob.page)).toHaveText('Prologue · Round 1');
	await podiumOf(bob.page).click();
	const sheet = sheetOf(bob.page);
	await expect(sheet.locator('.track-board')).toBeVisible();
	// All three claim in round 1 (bob's, over the API, while his sheet is open): the round ends under his eyes.
	await claimTurns(gameID, seats, 3);
	await expect(tableTitle(bob.page)).toHaveText('Prologue · Round 2');
	// The sheet is still there, and shows what the server now ranks: every player's number on every track.
	await expect(sheet.locator('.track-board')).toBeVisible();
	const standing = (await (await bob.ctx.request.get(`/api/tables/${gameID}/prologue/cards`)).json()).standing;
	await expect
		.poll(async () => allNumbers(sheet))
		.toEqual(
			Object.fromEntries(
				standing.totals.flatMap((t: { player_id: number; power: number; knowledge: number; esteem: number }) =>
					(['power', 'knowledge', 'esteem'] as const).map((k) => [`${k}:${t.player_id}`, t[k] + 100]),
				),
			),
		);
	for (const s of Object.values(seats)) await s.ctx.close();
});

test('a claimed tile reads "held by", and no board line says who is level while the rounds run', async ({
	browser,
}) => {
	const { gameID, seats } = await openPrologue(browser, track, PHONE);
	const { alice, bob } = seats;
	const reads = cardsReads(bob.page, gameID);
	await Promise.all([alice.page.goto(`/table/${gameID}`), bob.page.goto(`/table/${gameID}`)]);
	await claimTile(alice.ctx.request, gameID, alice.id, 'titles', 'The Monarch', 'a');

	await bob.page.getByRole('button', { name: /^Titles/ }).click();
	await bob.page.locator('.choice-btn', { hasText: 'The Monarch' }).click();
	const detail = bob.page.locator('.choice-detail');
	await expect(detail).toContainText('Claimed by alice');
	const text = (await detail.locator('.detail-card-text').allTextContents()).join(' | ');
	expect(text).toMatch(/held by\s+alice/i);
	expect(text).not.toMatch(/now\s+held/i);
	// A claimed tile draws its own-asset row with the track word and no number, as its card rows do.
	const own = detail.locator('.detail-card-row').first();
	await expect(own.locator('.detail-track')).toHaveText('ESTEEM');
	// It names the asset the claim made and who owns it; the card rows say "held by" (a held asset can still
	// change hands, an owned one can't).
	await expect(own.locator('.detail-card-text')).toHaveText(/The\s+Monarch\s+Holdfast\s+a\s+—\s+owned\s+by\s+alice/);
	await expect(own.locator('.detail-card-text')).not.toContainText(/held\s+by/i);
	await shot(bob.page, 'score-updates-held-by');

	// bob and carol are level at the base while alice has claimed: the board draws no tie line, in any round.
	await podiumOf(bob.page).click();
	const sheet = sheetOf(bob.page);
	await expect(sheet.locator('.track-board')).toBeVisible();
	await expect(sheet.locator('.note.tie')).toHaveCount(0);
	await expect(sheet).not.toContainText(/level\s+on|Ties\s+go/);

	// The Play pane's "Rankings ›" row opens the very same sheet, and asks for a fresh board as it does.
	const numbers = await allNumbers(sheet);
	await bob.page.keyboard.press('Escape');
	await expect(sheet).toHaveCount(0);
	const readsBefore = reads.count;
	await bob.page.getByRole('button', { name: /^Rankings Power · Knowledge · Esteem/ }).click();
	await expect.poll(() => reads.count).toBeGreaterThan(readsBefore);
	await expect(sheetOf(bob.page).locator('.track-board')).toBeVisible();
	expect(await allNumbers(sheetOf(bob.page))).toEqual(numbers);
	for (const s of Object.values(seats)) await s.ctx.close();
});

test('the closing: the podium stays, and its sheet is the final board with the one generic tie line', async ({
	browser,
}) => {
	const { gameID, players } = await seedPrologueLastClaim(['alice', 'bob', 'carol']);
	track(gameID);
	const seats = await seatPlayers(browser, players, PHONE);
	const { alice } = seats;
	await alice.page.goto(`/table/${gameID}`);
	const sheets = await (await alice.ctx.request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const last = Object.values(seats).find((s) => s.id === sheets.current_player_id)!;
	await claimTile(last.ctx.request, gameID, last.id, 'titles', 'The Heretic', 'last');
	await alice.page.reload();
	await expect(tableTitle(alice.page)).toHaveText('Prologue · Closing');
	await expect(podiumOf(alice.page)).toBeVisible();
	await podiumOf(alice.page).click();
	const sheet = sheetOf(alice.page);
	await expect(sheet.locator('.track-board')).toBeVisible();
	await expect(sheet.locator('.rankings-tabs')).toHaveCount(0);
	await expect.poll(async () => Object.keys(await allNumbers(sheet)).length).toBeGreaterThan(0);
	const numbers = await allNumbers(sheet);
	const byTrack: Record<string, number[]> = {};
	for (const [key, n] of Object.entries(numbers)) (byTrack[key.split(':')[0]] ??= []).push(n);
	// The seed's last claim on this tile leaves two players level on a track (the seed is fixed), so the
	// line is always asserted; the board with no tie draws none (prologueScreens.test.ts).
	const hasTie = Object.values(byTrack).some((ns) => new Set(ns).size < ns.length);
	expect(hasTie, 'the seeded closing no longer has a tie: pick another last claim').toBe(true);
	await expect(sheet.locator('.note.tie')).toHaveCount(1);
	await expect(sheet).toContainText('Ties go to whoever finished claiming first.');
	await expect(sheet).not.toContainText(/are\s+level\s+on/);
	await animationsDone(alice.page);
	await shot(alice.page, 'score-updates-closing-sheet');
	for (const s of Object.values(seats)) await s.ctx.close();
});
