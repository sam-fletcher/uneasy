import { test, expect, type Locator, type Page } from './fixtures';
import { cleanupGameAfterEach, tableTitle, visitTable, reloadTable } from './helpers';
import { PHONE, playerContext, playShakeUpToEnd, seedGame } from './helpers/endgame';
import { claimTile, seatPlayers, seedPrologueLastClaim } from './helpers/prologue_claim';

// A name on a piece of the rankings board is in its player's colour, like a name
// anywhere else (docs/decisions/screen-anatomy/inside-a-step.md, owner,
// 2026-12-14). It was plain for weeks because the pieces shared a class name with
// the house chip, so this reads what the browser paints, in each place the board
// is drawn, and not any stylesheet.

const track = cleanupGameAfterEach();
const PLAYERS = ['alice', 'bob', 'carol'];

const podium = (page: Page) => page.getByRole('button', { name: /^Rankings(, new update)?$/ });
const recap = (page: Page) => page.getByRole('region', { name: 'How the table stands' });

async function expectColouredNames(where: Locator, label: string) {
	const names = where.locator('.track-board .rank-piece .player-name');
	await expect(names.first(), `${label}: no piece with a name`).toBeVisible();
	const painted = await names.evaluateAll((els) =>
		els.map((el) => ({
			name: el.textContent!.trim(),
			text: getComputedStyle(el.querySelector('.player-name-text')!).color,
			shape: getComputedStyle(el.querySelector('.player-shape path')!).fill,
		})),
	);
	expect
		.soft(
			painted.filter((p) => p.text !== p.shape),
			`${label}: names not in their shape's colour`,
		)
		.toEqual([]);
	expect
		.soft(new Set(painted.map((p) => p.text)).size, `${label}: one colour for each player`)
		.toBe(new Set(painted.map((p) => p.name)).size);
}

test("the Prologue's live board and its closing name each player in their colour", async ({ browser }) => {
	const { gameID, players } = await seedPrologueLastClaim(PLAYERS);
	track(gameID);
	const seats = await seatPlayers(browser, players, PHONE);
	const { page } = seats.alice;
	await visitTable(page, gameID);
	await podium(page).click();
	await expectColouredNames(page.getByRole('dialog'), 'the sheet, mid-round');

	const sheets = await (await seats.alice.ctx.request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const last = Object.values(seats).find((s) => s.id === sheets.current_player_id)!;
	await claimTile(last.ctx.request, gameID, last.id, 'titles', 'The Heretic', 'last');
	await reloadTable(page);
	await expect(tableTitle(page)).toHaveText('Prologue · Closing');
	await expectColouredNames(recap(page), "the closing's recap");
	await podium(page).click();
	await expectColouredNames(page.getByRole('dialog'), 'the sheet, at the closing');

	for (const s of Object.values(seats)) await s.ctx.close();
});

test("the main event's Now and After boards name each player in their colour", async ({ browser }) => {
	const { game_id: gameID } = await seedGame({ phase: 'main_event', players: PLAYERS });
	track(gameID);
	const ctx = await playerContext(browser, 'alice');
	const page = await ctx.newPage();
	await visitTable(page, gameID);
	await podium(page).click();
	const sheet = page.getByRole('dialog');
	await expectColouredNames(sheet, 'Now');
	await sheet.getByRole('button', { name: /^After row/ }).click();
	await expect(sheet.getByRole('button', { name: /^After row/ })).toHaveAttribute('aria-current', 'page');
	await expectColouredNames(sheet, 'After');
	await ctx.close();
});

test('the end screen names each player in their colour', async ({ browser }) => {
	const seeded = await seedGame({
		phase: 'shake_up',
		players: PLAYERS,
		shake_up_tokens: 0,
		shake_up_step: 'rolling',
	});
	track(seeded.game_id);
	const ctxs = Object.fromEntries(
		await Promise.all(PLAYERS.map(async (n) => [n, await playerContext(browser, n)] as const)),
	);
	await playShakeUpToEnd((n) => ctxs[n].request, seeded.game_id, seeded.players);

	const page = await ctxs.alice.newPage();
	await visitTable(page, seeded.game_id);
	await expect(tableTitle(page)).toHaveText('Game Over');
	await expectColouredNames(recap(page), 'the end screen');
	for (const ctx of Object.values(ctxs)) await ctx.close();
});
