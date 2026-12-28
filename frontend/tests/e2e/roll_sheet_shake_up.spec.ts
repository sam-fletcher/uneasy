import { test, expect, type BrowserContext, type Page } from './fixtures';
import { afterTwoFrames, cleanupGameAfterEach, openPane, reloadTable, stepHeading, visitTable } from './helpers';
import { playerContext, seedGame } from './helpers/endgame';

// The roll's sheet in the Shake-Up (DECISIONS "The roll's sheet"): a player's own roll falls in the
// sheet as it lands, nobody else gets one by itself, and its line in the chat opens it for anyone.

const track = cleanupGameAfterEach();
const opened: BrowserContext[] = [];
test.afterEach(async () => {
	for (const c of opened.splice(0)) await c.close().catch(() => {});
});

const sheet = (p: Page) => p.getByRole('dialog').filter({ has: p.getByRole('heading', { name: /\broll · / }) });
const column = (p: Page) => p.locator('.phase-column');
const rollLines = (p: Page) => p.locator('[data-pane="chat"] .feed [data-code="shake_up.rolled"]');
const rollButton = (p: Page) => p.getByRole('button', { name: /^(Roll the dice|Commit \d+ and roll)$/ });
/** Anything that would tell the result. */
const ANSWER = /\btokens? \(pool|distinct faces|\bfor Esteem\b|Next,/;
const FALL_MS = 15_000;

/** Three players at the first act's first roll, each with their table open, in the order they roll. */
async function open(browser: Parameters<typeof playerContext>[0]) {
	const seeded = await seedGame({ phase: 'shake_up', players: ['alice', 'bob', 'carol'] });
	track(seeded.game_id);
	const seats = await Promise.all(
		seeded.players.map(async (player) => {
			const ctx = await playerContext(browser, player.display_name);
			opened.push(ctx);
			const page = await ctx.newPage();
			await visitTable(page, seeded.game_id);
			return { ...player, ctx, page };
		}),
	);
	// The seed ranks every track in seat order, and the lowest rank rolls first.
	return { id: seeded.game_id, order: [...seats].reverse() };
}

/** Readies the open roll over the API, as its roller's other device would. */
async function rollByAPI(t: Awaited<ReturnType<typeof open>>, seat: number) {
	const active = await (await t.order[seat].ctx.request.get(`/api/tables/${t.id}/rolls/active`)).json();
	const res = await t.order[seat].ctx.request.post(`/api/rolls/${active.roll.id}/ready`, {
		data: { is_ready: true },
	});
	expect(res.ok(), await res.text()).toBeTruthy();
	return active.roll.id as number;
}

/** Taps "Skip". A sheet that has just risen holds taps off, so it is tapped until it takes. */
async function skipFall(p: Page) {
	const skip = sheet(p).getByRole('button', { name: 'Skip' });
	await expect(async () => {
		await skip.click({ timeout: 500 });
		await expect(skip).toHaveCount(0, { timeout: 200 });
	}).toPass();
}

/** Leaves the sheet by the button at its foot, past the moment a late tap is refused. */
async function leaveBy(p: Page, name: string) {
	await expect(async () => {
		await sheet(p).getByRole('button', { name }).click({ timeout: 500 });
		await expect(sheet(p)).toHaveCount(0, { timeout: 500 });
	}).toPass();
}

test('a roller’s tap drops their dice in the sheet, and nobody else gets one', async ({ browser }) => {
	const t = await open(browser);
	const [first, second] = t.order;

	// An asset committed with the roll: the button says so, and the sheet shows its die.
	await first.page
		.getByRole('button', { name: /^Leverage .* for \+1 die$/ })
		.first()
		.click();
	await rollButton(first.page).click();
	await expect(sheet(first.page)).toBeVisible();
	await expect(sheet(first.page).getByRole('heading', { name: 'The roll · Esteem' })).toBeVisible();
	await expect(sheet(first.page).getByRole('button', { name: 'See the roll' })).toHaveCount(0);
	await expect(sheet(first.page).getByRole('button', { name: 'Skip' })).toBeVisible();
	await expect(sheet(first.page)).toContainText(/Tokens\s*One\s+for\s+each\s+different\s+face\s*Your\s+dice/i);
	await expect(sheet(first.page).locator('.stage .space')).toHaveCount(0);
	await expect(sheet(first.page).locator('.stage .die')).toHaveCount(3);

	// Play is out of reach, so its token pools can't tell the result, and nothing says it yet.
	await expect(column(first.page)).toHaveAttribute('inert', '');
	await expect(column(first.page)).toBeHidden();
	expect(await first.page.locator('body').innerText()).not.toMatch(ANSWER);

	// The watcher's Play has moved on to their own roll, which the roll's events brought, and no sheet.
	await expect(rollButton(second.page)).toBeEnabled();
	await expect(sheet(second.page)).toHaveCount(0);

	await expect(sheet(first.page).getByRole('button', { name: 'Back to the table' })).toBeVisible({
		timeout: FALL_MS,
	});
	await expect(sheet(first.page).locator('.word')).toHaveText(/^\d+\s+tokens?$/);
	await expect(sheet(first.page)).toContainText('for Esteem');
	await expect(sheet(first.page)).toContainText(`Next, ${second.display_name} rolls.`);
	await leaveBy(first.page, 'Back to the table');
	await expect(column(first.page)).toBeVisible();
	await expect(column(first.page)).not.toHaveAttribute('inert');

	// Their own line now says the result, with the dice a tap away.
	await openPane(first.page, 'Chat');
	await expect(rollLines(first.page)).toContainText('distinct faces');
	await expect(rollLines(first.page).getByRole('button', { name: 'See the dice' })).toBeVisible();
});

test('a roller who reloads mid-fall meets no sheet again', async ({ browser }) => {
	const t = await open(browser);
	const [first] = t.order;
	await rollButton(first.page).click();
	await expect(sheet(first.page).getByRole('button', { name: 'Skip' })).toBeVisible();
	await reloadTable(first.page);
	// The table has drawn with Play uncovered, its chat read and nothing waiting.
	await expect(column(first.page)).toBeVisible();
	await openPane(first.page, 'Chat');
	await expect(rollLines(first.page)).toContainText('rolled');
	await afterTwoFrames(first.page);
	await expect(sheet(first.page)).toHaveCount(0);
	// Not having seen the dice, their line still keeps the result back.
	await expect(rollLines(first.page)).toContainText(
		new RegExp(`${first.display_name}\\s+rolled\\s+two\\s+dice\\s+for\\s+Esteem\\s+tokens\\.`),
	);
	await expect(rollLines(first.page)).not.toContainText('distinct faces');
});

test('“See the dice” opens the sheet from the roller’s seat and from another’s', async ({ browser }) => {
	test.slow(); // two dice falls in full
	const t = await open(browser);
	const [first, second, last] = t.order;
	await openPane(first.page, 'Chat');
	await openPane(second.page, 'Chat');
	await rollByAPI(t, 0);

	// The roller, who was on Chat: no sheet, and their line keeps the result back.
	await expect(rollLines(first.page)).toContainText(`${first.display_name} rolled two dice for Esteem tokens.`);
	await expect(rollLines(first.page)).not.toContainText('distinct faces');
	// Nor does one wait for them on Play: a player who comes back later gets none.
	await openPane(first.page, 'Play');
	await afterTwoFrames(first.page);
	await expect(sheet(first.page)).toHaveCount(0);
	await openPane(first.page, 'Chat');
	// Anyone else reads it as it is.
	await expect(rollLines(second.page)).toContainText('distinct faces');

	await rollLines(second.page).getByRole('button', { name: 'See the dice' }).click();
	const theirs = sheet(second.page);
	await expect(theirs.getByRole('heading', { name: `${first.display_name}'s roll · Esteem` })).toBeVisible();
	await expect(theirs).toContainText(`For:`);
	await expect(theirs).not.toContainText(/your\s+dice/i);
	// Already sorted: the answer and the button are there with no fall.
	await expect(theirs.locator('.word')).toHaveText(/^\d+\s+tokens?$/);
	await expect(theirs.getByRole('button', { name: /See the roll|Skip/ })).toHaveCount(0);
	await expect(theirs).toContainText('Next, you roll.');
	await leaveBy(second.page, 'Back to the table');

	await rollLines(first.page).getByRole('button', { name: 'See the dice' }).click();
	await expect(sheet(first.page).getByRole('button', { name: 'See the roll' })).toBeVisible();
	await expect(sheet(first.page).locator('.word')).toHaveCount(0);
	await expect(async () => {
		await sheet(first.page).getByRole('button', { name: 'See the roll' }).click({ timeout: 500 });
		await expect(sheet(first.page).getByRole('button', { name: 'See the roll' })).toHaveCount(0, { timeout: 200 });
	}).toPass();
	await expect(sheet(first.page).getByRole('button', { name: 'Back to the table' })).toBeVisible({
		timeout: FALL_MS,
	});
	await leaveBy(first.page, 'Back to the table');
	await expect(rollLines(first.page)).toContainText('distinct faces');

	// The last roller's roll opens the spending, which starts with the first: their button is its heading.
	await rollByAPI(t, 1);
	await openPane(last.page, 'Play');
	await rollButton(last.page).click();
	await skipFall(last.page);
	await expect(sheet(last.page)).toContainText(`Next, the spending starts, with ${first.display_name}.`);
	await expect(sheet(last.page).getByRole('button', { name: 'Back to the table' })).toBeVisible();
	await leaveBy(last.page, 'Back to the table');

	await rollLines(first.page).last().getByRole('button', { name: 'See the dice' }).click();
	const lastRoll = sheet(first.page);
	await expect(lastRoll.getByRole('heading', { name: `${last.display_name}'s roll · Esteem` })).toBeVisible();
	await expect(lastRoll).toContainText('Next, the spending starts, with you.');
	await expect(lastRoll.getByRole('button', { name: 'Spend a token' })).toBeVisible();
	await leaveBy(first.page, 'Spend a token');
	await expect(stepHeading(first.page)).toContainText('Spend a token');
});

test('another roll’s line pressed while your own dice fall swaps to it', async ({ browser }) => {
	const t = await open(browser);
	const [first, second] = t.order;
	// Wide, so the chat's lines are in reach beside the sheet.
	await second.page.setViewportSize({ width: 1400, height: 900 });
	await rollByAPI(t, 0);

	await rollButton(second.page).click();
	await expect(sheet(second.page).getByRole('button', { name: 'Skip' })).toBeVisible();
	await rollLines(second.page).first().getByRole('button', { name: 'See the dice' }).click();
	const theirs = sheet(second.page).getByRole('heading', { name: `${first.display_name}'s roll · Esteem` });
	await expect(theirs).toBeVisible();

	// The one cut short is not put behind it, and its line still keeps the result back.
	await sheet(second.page).getByRole('button', { name: 'Close' }).click();
	await expect(sheet(second.page)).toHaveCount(0);
	await expect(rollLines(second.page).last()).toContainText(
		`${second.display_name} rolled two dice for Esteem tokens.`,
	);
});
