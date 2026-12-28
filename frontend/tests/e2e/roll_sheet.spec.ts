import { test, expect, expectBoundaryError, expectFailedRequest, type BrowserContext, type Page } from './fixtures';
import { cleanupGameAfterEach, openPane, reloadTable, visitTable } from './helpers';
import { expectLanded } from './helpers/feed';
import * as hf from './helpers/host_festivity';
import * as md from './helpers/make_demands';
import { recordMotion } from './helpers/motion';
import * as sa from './helpers/seek_answers';

// The roll's sheet (DECISIONS "The roll's sheet"): the dice of a resolved plan roll fall in a sheet
// over Play, once for each player, and nothing of the result shows until they are down.

const track = cleanupGameAfterEach();
hf.closeContextsAfterEach();
md.cleanupAfterEach();
const opened: BrowserContext[] = [];
test.afterEach(async () => {
	for (const c of opened.splice(0)) await c.close().catch(() => {});
});

const sheet = (p: Page) => p.getByRole('dialog').filter({ has: p.getByRole('heading', { name: /\broll · / }) });
const see = (p: Page) => sheet(p).getByRole('button', { name: 'See the roll' });
const column = (p: Page) => p.locator('.phase-column');
/** Anything that would tell the result. */
const ANSWER = /\bMAKE\b|\bMAR\b|different\s+faces?|Next,/;
const FALL_MS = 15_000;

/** Seek Answers with its roll open and bob against, one die each way. Nobody's table is open. */
async function openRoll(browser: Parameters<typeof sa.setUp>[0]) {
	const t = await sa.setUp(browser, track, opened, [1, 2, 0]);
	const api = t.alice.ctx.request;
	const res = await api.post(`/api/plans/${t.planID}/seek-cast-roll`, {
		data: { research: 'I have been through the account books.', learned: 'The holdfast sits on a smugglers road.' },
	});
	expect(res.ok(), `cast: ${await res.text()}`).toBeTruthy();
	const roll = await sa.activeRoll(api, t.gameID);
	expect((await api.post(`/api/rolls/${roll.id}/skip-vote`)).ok()).toBeTruthy();
	const holding = (await sa.listAssets(api, t.gameID)).find(
		(a) => a.owner_id === t.ids.bob && a.asset_type === 'holding',
	)!;
	const bob = t.bob.ctx.request;
	expect((await bob.post(`/api/rolls/${roll.id}/intent`, { data: { intent: 'interfere' } })).ok()).toBeTruthy();
	expect((await bob.post(`/api/rolls/${roll.id}/leverage`, { data: { asset_id: holding.id } })).ok()).toBeTruthy();
	return { t, roll, force: () => sa.forceRoll(api, roll.id, { outcome: 'mar', result: 1 }) };
}

/** Taps "See the roll". A sheet that has just risen holds taps off, so it is tapped until it takes. */
async function seeTheRoll(p: Page) {
	await expect(async () => {
		await see(p).click({ timeout: 500 });
		await expect(see(p)).toHaveCount(0, { timeout: 200 });
	}).toPass();
}

async function expectCovered(p: Page) {
	await expect(column(p)).toHaveAttribute('inert', '');
	await expect(column(p)).toBeHidden();
}
async function expectUncovered(p: Page) {
	await expect(column(p)).not.toHaveAttribute('inert');
	await expect(column(p)).toBeVisible();
}

const chipNames = (p: Page) =>
	p
		.getByRole('navigation', { name: 'Players' })
		.getByRole('button')
		.evaluateAll((chips) => chips.map((c) => c.getAttribute('aria-label')));

/** The Play tab, while it wears the red "your move" badge. */
const playBadge = (p: Page) => p.getByRole('navigation', { name: 'Panes' }).getByRole('button', { name: /your move/ });

const skip = (p: Page) => sheet(p).getByRole('button', { name: 'Skip' });

/** Waits for every die to show its number. */
async function allNumbers(p: Page) {
	const dice = sheet(p).locator('.stage .die');
	await expect(dice).not.toHaveCount(0);
	await expect(sheet(p).locator('.stage .die .tile > .face')).toHaveCount(await dice.count());
}

/** Watches for the word, and keeps how "Skip" looked as it appeared. */
async function watchSkipAtWord(p: Page): Promise<() => Promise<string[]>> {
	await p.evaluate(() => {
		const seen: string[] = ((window as unknown as { skipAtWord: string[] }).skipAtWord = []);
		new MutationObserver(() => {
			if (!document.querySelector('.word')) return;
			const button = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Skip');
			if (button) seen.push(getComputedStyle(button).visibility);
		}).observe(document.body, { childList: true, subtree: true, attributes: true });
	});
	return () => p.evaluate(() => (window as unknown as { skipAtWord: string[] }).skipAtWord);
}

/** Nothing on the page, seen or read aloud, tells the result yet. */
async function expectNoAnswer(p: Page) {
	expect(await p.locator('body').innerText()).not.toMatch(ANSWER);
	expect(await p.locator('body').ariaSnapshot()).not.toMatch(ANSWER);
}

/** The roll has been told to the server as seen, or not at all: `server` false keeps it unseen. */
async function watchMarks(p: Page, { server = true } = {}): Promise<string[]> {
	const marks: string[] = [];
	await p.route(/\/api\/tables\/\d+\/seen\/rolls\/\d+$/, async (route) => {
		marks.push(route.request().url());
		if (server) await route.continue();
		else await route.fulfill({ status: 204 });
	});
	return marks;
}

test('players at Play watch the dice fall, with nothing of the result until they land', async ({ browser }) => {
	const { t, force } = await openRoll(browser);
	const { alice, bob } = t;
	await visitTable(alice.page, t.gameID);
	await visitTable(bob.page, t.gameID);
	const marks = await watchMarks(bob.page);
	const said = await chipNames(bob.page);
	await expect(playBadge(bob.page)).toHaveCount(1); // bob still owes the roll a tap
	const skipAtWord = await watchSkipAtWord(bob.page);
	await force();

	for (const { page } of [alice, bob]) {
		await expect(sheet(page)).toBeVisible();
		await expect(see(page)).toHaveCount(0); // it falls by itself
		await expectCovered(page);
		await expectNoAnswer(page);
	}
	// Read aloud, the chips still name who was owed a move before the dice, and bob's tab keeps its
	// badge, even with every number showing: they wait for the sorting.
	await allNumbers(bob.page);
	await expectNoAnswer(bob.page);
	expect(await chipNames(bob.page)).toEqual(said);
	await expect(playBadge(bob.page)).toHaveCount(1, { timeout: 0 });
	for (const { page } of [alice, bob]) await expect(sheet(page).getByText('MAR')).toBeVisible({ timeout: FALL_MS });
	// "Skip" was gone from reach by the time the word was there to read.
	expect(new Set(await skipAtWord())).toEqual(new Set(['hidden']));
	await expect.poll(() => chipNames(bob.page)).not.toEqual(said);
	await expect(playBadge(bob.page)).toHaveCount(0);
	await expect(sheet(alice.page).getByText(/^Next,\s+you\s+choose/)).toBeVisible();
	await expect(sheet(bob.page).getByText(/^Next,\s+alice\s+chooses/)).toBeVisible();

	// The button is named for where it goes, and leaving by it is seeing the roll.
	expect(marks).toHaveLength(0);
	const leave = sheet(bob.page).getByRole('button', { name: 'Back to the table' });
	const at = (await leave.boundingBox())!;
	await bob.page.waitForTimeout(450); // past the moment a button that has just appeared takes no tap
	await leave.click();
	// For a moment a second tap on the same spot reaches nothing in Play.
	const under = await bob.page.evaluate(
		([x, y]) => document.elementFromPoint(x!, y!)?.className,
		[at.x + at.width / 2, at.y + at.height / 2],
	);
	expect(under).toContain('tap-shield');
	await expect(sheet(bob.page)).toHaveCount(0);
	await expectUncovered(bob.page);
	expect(marks).toHaveLength(1);
	await reloadTable(bob.page);
	await expectUncovered(bob.page);
	await expect(sheet(bob.page)).toHaveCount(0);

	await alice.page.waitForTimeout(450);
	await sheet(alice.page).getByRole('button', { name: 'Choose the options' }).click();
	await expect(alice.page.getByRole('button', { name: /^More / }).first()).toBeVisible();
});

test('a player who comes back finds the sheet waiting, once', async ({ browser }) => {
	const { t, force } = await openRoll(browser);
	const { carol } = t;
	await force();
	await visitTable(carol.page, t.gameID);

	await expect(sheet(carol.page)).toHaveCount(1);
	await expect(see(carol.page)).toBeVisible();
	await expect(sheet(carol.page).getByText('What can happen?')).toBeVisible();
	await expectCovered(carol.page);
	await expectNoAnswer(carol.page);
	await expect(sheet(carol.page).locator(':focus')).toHaveCount(1); // Play is out of reach
	// While the button waits the chips are true: alice, who must choose, has her clock.
	await expect(
		carol.page.getByRole('navigation', { name: 'Players' }).getByRole('button', { name: /alice/ }),
	).toHaveAccessibleName(/their move/);

	await seeTheRoll(carol.page);
	await expect(sheet(carol.page).getByText('MAR')).toBeVisible({ timeout: FALL_MS });
	await sheet(carol.page).getByRole('button', { name: 'Close' }).click();
	await expectUncovered(carol.page);
	await reloadTable(carol.page);
	await expectUncovered(carol.page);
	await expect(sheet(carol.page)).toHaveCount(0);
});

test('the lists under "See the roll" scroll by themselves, and never carry it off', async ({ browser }) => {
	// The shortest phone, and the longest lists there are.
	const g = await hf.seedHFGame(browser, { width: 375, height: 664 });
	track(g.gameID);
	const planID = await hf.startFestivity(g);
	await hf.forceRoll(g, await hf.startRoll(g, 'bob', planID), 'mar');
	const { dave } = await hf.openPages(g, ['dave']);

	await expect(see(dave)).toBeVisible();
	await dave.waitForTimeout(400); // past the guard of a sheet that rose by itself
	await sheet(dave).getByText('What can happen?').click();
	await expect(sheet(dave).locator('li:visible').first()).toBeVisible();
	await expect(see(dave)).toBeInViewport({ ratio: 1 });
	const last = sheet(dave).locator('li:visible').last();
	await last.scrollIntoViewIfNeeded();
	await expect(last).toBeInViewport();
	await expect(see(dave)).toBeInViewport({ ratio: 1 });
	await seeTheRoll(dave);
});

test('a roll seen on another device stops waiting on this one', async ({ browser }) => {
	const { t, force } = await openRoll(browser);
	const { carol } = t;
	await force();
	const other = await carol.ctx.newPage();
	await visitTable(carol.page, t.gameID);
	await visitTable(other, t.gameID);
	await expect(see(other)).toBeVisible();

	await seeTheRoll(carol.page);
	await expect(sheet(carol.page).getByText('MAR')).toBeVisible({ timeout: FALL_MS });
	await sheet(carol.page).getByRole('button', { name: 'Close' }).click();
	await expect(see(other)).toBeVisible(); // no news of it yet
	await other.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
	await expect(sheet(other)).toHaveCount(0);
	await expectUncovered(other);
	// The sheet left no step behind it: one Back leaves the table.
	await other.goBack();
	await expect(other).not.toHaveURL(new RegExp(`/table/${t.gameID}$`));
});

test('a sheet opened from the chat hands the focus back to its button', async ({ browser }) => {
	const { t, force } = await openRoll(browser);
	const { carol } = t;
	await visitTable(carol.page, t.gameID);
	await openPane(carol.page, 'Chat');
	await force();
	// The line's one button, whatever it is called before and after the roll is seen.
	const button = carol.page.locator('[data-pane="chat"] .feed [data-code="roll.resolved"]').getByRole('button');

	await button.focus();
	await carol.page.keyboard.press('Enter');
	await expect(see(carol.page)).toBeVisible();
	await carol.page.keyboard.press('Escape');
	await expect(sheet(carol.page)).toHaveCount(0);
	await expect(button).toBeFocused();

	// A sheet whose roll can't be fetched marks nothing, so the chat is told nothing either.
	const rolls = /\/api\/rolls\/\d+$/;
	await carol.page.route(rolls, (route) => route.fulfill({ status: 500, json: { error: 'no' } }));
	expectFailedRequest({ status: 500, path: rolls });
	await carol.page.keyboard.press('Enter');
	// With no roll to name, the sheet is titled "The roll" alone.
	const empty = carol.page.getByRole('dialog');
	await expect(empty.getByText("Couldn't load that roll.")).toBeVisible();
	await expect(empty.locator(':focus')).toHaveCount(1);
	await carol.page.keyboard.press('Escape');
	await expect(empty).toHaveCount(0);
	await expect(button).toBeFocused();
});

test('a late tap meant for "Skip" doesn’t leave the sheet; a key press does at once', async ({ browser }) => {
	const { t, force } = await openRoll(browser);
	const { bob } = t;
	await visitTable(bob.page, t.gameID);
	// The tap lands the instant the button appears, which no click from out here could be sure to do.
	await bob.page.evaluate(() => {
		new MutationObserver((_, seen) => {
			const button = [...document.querySelectorAll('button')].find(
				(b) => b.textContent?.trim() === 'Back to the table',
			);
			if (!button) return;
			seen.disconnect();
			button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
			button.dataset.tapped = 'yes';
		}).observe(document.body, { childList: true, subtree: true });
	});
	await force();
	const leave = sheet(bob.page).getByRole('button', { name: 'Back to the table' });
	await expect(leave).toHaveAttribute('data-tapped', 'yes', { timeout: FALL_MS });
	await expect(sheet(bob.page)).toBeVisible();
	await leave.press('Enter');
	await expect(sheet(bob.page)).toHaveCount(0);
});

test('a roll that closes its plan as it lands leaves the chat beside Play waiting only a moment', async ({
	browser,
}) => {
	const { t, roll } = await openRoll(browser);
	const { alice, bob, carol } = t;
	const api = alice.ctx.request;
	// Two dice each way, all cancelled, and no resource left to break: a Seek Answers with nothing to
	// choose and nothing owed. It closes as the dice land, and no sheet rises for it.
	const assets = await sa.listAssets(api, t.gameID);
	for (const a of assets.filter((a) => a.owner_id === t.ids.alice && a.asset_type === 'resource')) {
		const taken = await api.post('/api/dev/take-asset', { data: { asset_id: a.id, player_id: t.ids.carol } });
		expect(taken.ok(), `take: ${await taken.text()}`).toBeTruthy();
	}
	const holding = assets.find((a) => a.owner_id === t.ids.carol && a.asset_type === 'holding')!;
	const other = carol.ctx.request;
	expect((await other.post(`/api/rolls/${roll.id}/intent`, { data: { intent: 'interfere' } })).ok()).toBeTruthy();
	expect((await other.post(`/api/rolls/${roll.id}/leverage`, { data: { asset_id: holding.id } })).ok()).toBeTruthy();

	await bob.page.setViewportSize({ width: 1280, height: 800 });
	await visitTable(bob.page, t.gameID);
	const feed = bob.page.locator('[data-pane="chat"] .feed');
	await sa.forceRoll(api, roll.id, { outcome: 'mar', result: 0 });
	await expect(feed.locator('[data-code="roll.resolved"]')).toBeVisible();
	const said = await api.post(`/api/tables/${t.gameID}/posts`, { data: { body: 'Still here' } });
	expect(said.ok(), `post: ${await said.text()}`).toBeTruthy();
	await expect(feed.getByText('Still here')).toBeVisible({ timeout: 6000 });
	await expect(sheet(bob.page)).toHaveCount(0);
});

test('by keyboard, focus stays in the sheet and ends on its button', async ({ browser }) => {
	const { t, force } = await openRoll(browser);
	const { carol } = t;
	await force();
	await visitTable(carol.page, t.gameID);
	await carol.page.waitForTimeout(400); // past the guard of a sheet that rose by itself

	await see(carol.page).focus();
	await carol.page.keyboard.press('Enter');
	await expect(see(carol.page)).toHaveCount(0);
	await expect(skip(carol.page)).toBeFocused();
	await expect(sheet(carol.page).getByRole('button', { name: 'Back to the table' })).toBeFocused({ timeout: FALL_MS });
});

test('while the dice fall only "Skip" skips, and no double tap carries through', async ({ browser }) => {
	const { t, force } = await openRoll(browser);
	const { bob, carol } = t;
	await visitTable(bob.page, t.gameID);
	await force();

	// Dice that start by themselves have "Skip" from the start. Twice on it: the end shows, and the
	// second tap doesn't press the button that comes in its place.
	await bob.page.waitForTimeout(400); // past the guard of a sheet that rose by itself
	await skip(bob.page).dblclick();
	await expect(sheet(bob.page).getByText('MAR')).toBeVisible({ timeout: 500 });
	await expect(skip(bob.page)).toHaveCount(0);
	await expect(sheet(bob.page)).toBeVisible();

	// Twice on "See the roll", which becomes "Skip" where it is: the second tap doesn't skip.
	await visitTable(carol.page, t.gameID);
	await carol.page.waitForTimeout(400);
	const at = (await see(carol.page).boundingBox())!;
	await see(carol.page).dblclick();
	await expect(skip(carol.page)).toBeFocused();
	expect((await skip(carol.page).boundingBox())!.y).toBe(at.y);

	// A tap on a die, on the sheet or on the dimmed page changes nothing.
	await carol.page.waitForTimeout(400);
	await sheet(carol.page).locator('.stage .die').first().click({ force: true });
	await sheet(carol.page)
		.getByRole('heading', { name: /\broll · / })
		.click();
	await carol.page.mouse.click(10, 10);
	await expect(skip(carol.page)).toBeVisible({ timeout: 0 });
	await expectNoAnswer(carol.page);

	// A reload mid-fall brings the button back.
	await reloadTable(carol.page);
	await expect(see(carol.page)).toBeVisible();
	await expectCovered(carol.page);
	await expectNoAnswer(carol.page);
});

test('every way out counts as seeing it, and none leaves the table', async ({ browser }) => {
	const { t, force } = await openRoll(browser);
	const { carol } = t;
	await force();
	// The server is never told, so each visit finds the sheet again for the next way out.
	const marks = await watchMarks(carol.page, { server: false });
	const ways: [string, (p: Page) => Promise<unknown>][] = [
		['the close button', (p) => sheet(p).getByRole('button', { name: 'Close' }).click()],
		['the backdrop', (p) => p.mouse.click(10, 10)],
		['Escape', (p) => p.keyboard.press('Escape')],
		['Back', (p) => p.goBack()],
	];
	for (const [name, leave] of ways) {
		await visitTable(carol.page, t.gameID);
		await expect(see(carol.page), name).toBeVisible();
		await carol.page.waitForTimeout(400); // past the guard of a sheet that rose by itself
		const before = marks.length;
		await leave(carol.page);
		await expect(sheet(carol.page), name).toHaveCount(0);
		await expectUncovered(carol.page);
		await expect(carol.page, name).toHaveURL(new RegExp(`/table/${t.gameID}$`));
		expect(marks.length, name).toBe(before + 1);
	}
});

test("a closed sheet doesn't come back from the cached table, before the server has heard", async ({ browser }) => {
	const { t, force } = await openRoll(browser);
	const { carol } = t;
	await force();
	await watchMarks(carol.page, { server: false });
	await visitTable(carol.page, t.gameID);
	await expect(see(carol.page)).toBeVisible();
	await carol.page.waitForTimeout(400);
	await sheet(carol.page).getByRole('button', { name: 'Close' }).click();
	await expect(sheet(carol.page)).toHaveCount(0);

	await carol.page.getByRole('link', { name: 'Home' }).click();
	await carol.page.locator(`a[href="/table/${t.gameID}"]`).first().click();
	await expect(carol.page).toHaveURL(new RegExp(`/table/${t.gameID}$`));
	await expectUncovered(carol.page);
	await expect(sheet(carol.page)).toHaveCount(0);
});

test('reduced motion keeps the order and the pauses, and nothing shakes or travels', async ({ browser }) => {
	const { t, force } = await openRoll(browser);
	const { bob } = t;
	await bob.page.emulateMedia({ reducedMotion: 'reduce' });
	await visitTable(bob.page, t.gameID);
	await force();
	await expect(sheet(bob.page)).toBeVisible();
	await expectNoAnswer(bob.page);
	const moving = await sheet(bob.page).evaluate((el) =>
		el
			.getAnimations({ subtree: true })
			.map((a) => (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty)
			.filter((n) => /shake|tumble|pop|transform/.test(n)),
	);
	expect(moving).toEqual([]);
	await expect(sheet(bob.page).getByText('MAR')).toBeVisible({ timeout: FALL_MS });
});

test('widening a phone that was on Chat shows the sheet over Play, which comes back when it closes', async ({
	browser,
}) => {
	const { t, force } = await openRoll(browser);
	const { bob } = t;
	await visitTable(bob.page, t.gameID);
	await openPane(bob.page, 'Chat');
	await force();
	// Play is away, so it is covered and no sheet rises over Chat.
	await expect(column(bob.page)).toHaveAttribute('inert', '');
	await expect(sheet(bob.page)).toHaveCount(0);

	await bob.page.setViewportSize({ width: 1280, height: 800 });
	await expect(see(bob.page)).toBeVisible();
	await bob.page.waitForTimeout(400);
	await sheet(bob.page).getByRole('button', { name: 'Close' }).click();
	await expectUncovered(bob.page);
});

test('a sheet that crashes leaves Play as it was', async ({ browser }) => {
	const { t, force } = await openRoll(browser);
	const { bob } = t;
	// The dice stage watches its own size as it mounts; only that watch throws.
	await bob.page.addInitScript(() => {
		const observe = ResizeObserver.prototype.observe;
		ResizeObserver.prototype.observe = function (target, options) {
			if (target.classList.contains('stage')) throw new Error('the stage broke');
			observe.call(this, target, options);
		};
	});
	await visitTable(bob.page, t.gameID);
	expectBoundaryError('roll sheet', 'the stage broke');
	await force();
	await expect(sheet(bob.page)).toHaveCount(0);
	await expectUncovered(bob.page);
});

test('a second roll while a sheet is open waits for it, and Back takes each in turn', async ({ browser }) => {
	const g = await hf.seedHFGame(browser);
	track(g.gameID);
	const planID = await hf.startFestivity(g);
	const { dave } = await hf.openPages(g, ['dave']);

	await hf.forceRoll(g, await hf.startRoll(g, 'bob', planID), 'mar');
	await expect(sheet(dave)).toBeVisible();
	await expect(sheet(dave).getByText('MAR')).toBeVisible({ timeout: FALL_MS });
	await hf.choose(g, 'bob', planID, { choice: 'accept_duels' });

	await hf.forceRoll(g, await hf.startRoll(g, 'carol', planID), 'make');
	await expect(sheet(dave).getByText('MAR')).toBeVisible(); // still bob's
	await dave.goBack();
	await expect(see(dave)).toBeVisible(); // carol's, behind its button
	await dave.waitForTimeout(400);
	await dave.goBack();
	await expect(sheet(dave)).toHaveCount(0);
	await expectUncovered(dave);
	await expect(dave).toHaveURL(new RegExp(`/table/${g.gameID}$`));
});

test('a line pressed mid-fall swaps sheets, the one cut short comes back, and ✕ mid-fall closes it', async ({
	browser,
}) => {
	// Wide, so the chat's lines are in reach beside the sheet.
	const g = await hf.seedHFGame(browser, { width: 1400, height: 900 });
	track(g.gameID);
	const planID = await hf.startFestivity(g);
	const { dave } = await hf.openPages(g, ['dave']);
	const title = sheet(dave).getByRole('heading', { name: /\broll · / });

	await hf.forceRoll(g, await hf.startRoll(g, 'bob', planID), 'mar');
	await expect(sheet(dave).getByText('MAR')).toBeVisible({ timeout: FALL_MS });
	await sheet(dave).getByRole('button', { name: 'Close' }).click();
	await expect(sheet(dave)).toHaveCount(0);
	await hf.choose(g, 'bob', planID, { choice: 'accept_duels' });

	await hf.forceRoll(g, await hf.startRoll(g, 'carol', planID), 'make');
	await expect(skip(dave)).toBeVisible(); // carol's dice are falling
	const lines = dave.locator('[data-pane="chat"] .feed [data-code="roll.resolved"]');
	await lines.first().getByRole('button').click();
	await expect(title).toContainText('bob');
	await expect(sheet(dave).getByText('MAR')).toBeVisible();

	// Cut short, carol's was never seen: it waits behind its button.
	await sheet(dave).getByRole('button', { name: 'Close' }).click();
	await expect(title).toContainText('carol');
	await expect(see(dave)).toBeVisible();

	// Closed while its dice fall, it goes for good, and counts as seen.
	await seeTheRoll(dave);
	await dave.waitForTimeout(400); // past the guard of "See the roll"
	await expect(skip(dave)).toBeVisible();
	await sheet(dave).getByRole('button', { name: 'Close' }).click();
	await expect(sheet(dave)).toHaveCount(0);
	await expect(lines.last()).toContainText('vs difficulty');
});

test('the sheet does not rise while a field on Play is typed in', async ({ browser }) => {
	const { t, force } = await openRoll(browser);
	const { bob } = t;
	await visitTable(bob.page, t.gameID);
	// Play has no field at this step, so one is put in it.
	await column(bob.page).evaluate((el) => {
		const field = el.appendChild(document.createElement('input'));
		field.id = 'typed-in';
		field.focus();
	});
	await force();
	await bob.page.waitForTimeout(1500); // long enough for the roll to have landed
	await expect(sheet(bob.page)).toHaveCount(0, { timeout: 0 });

	await bob.page.locator('#typed-in').blur();
	await expect(see(bob.page)).toBeVisible();
});

test('a sheet over Play holds the roll back, and closes when the roll is opened from chat', async ({ browser }) => {
	const { t, force } = await openRoll(browser);
	const { carol } = t;
	await carol.page.setViewportSize({ width: 1280, height: 800 });
	await visitTable(carol.page, t.gameID);
	await carol.page.getByRole('navigation', { name: 'Players' }).getByRole('button', { name: /alice/ }).click();
	const retinue = carol.page.getByRole('dialog');
	await expect(retinue).toHaveCount(1);
	await force();

	const line = carol.page.locator('[data-pane="chat"] .feed [data-code="roll.resolved"]');
	await expect(line).toBeVisible();
	await carol.page.waitForTimeout(1500);
	await expect(sheet(carol.page)).toHaveCount(0, { timeout: 0 });

	await line.getByRole('button', { name: 'See the dice' }).click();
	await expect(see(carol.page)).toBeVisible();
	await expect(retinue).toHaveCount(1); // the roll's sheet, alone
});

test('on a small screen every die is in view once they are down, and nothing scrolls sideways', async ({ browser }) => {
	const { t, force } = await openRoll(browser);
	const { carol } = t;
	await carol.page.setViewportSize({ width: 320, height: 560 });
	await force();
	await visitTable(carol.page, t.gameID);
	await seeTheRoll(carol.page);
	await expect(sheet(carol.page).getByText('MAR')).toBeVisible({ timeout: FALL_MS });
	const dice = sheet(carol.page).locator('.stage .die');
	await expect(dice).not.toHaveCount(0);
	for (const die of await dice.all()) await expect(die).toBeInViewport({ ratio: 1 });
	expect(
		await sheet(carol.page)
			.locator('.sheet-body')
			.evaluate((el) => el.scrollWidth - el.clientWidth),
	).toBe(0);
});

test('"Choose one option" takes a guest from the chat to Play', async ({ browser }) => {
	const g = await hf.seedHFGame(browser);
	track(g.gameID);
	const planID = await hf.startFestivity(g);
	const { bob } = await hf.openPages(g, ['bob']);
	await openPane(bob, 'Chat');
	await hf.forceRoll(g, await hf.startRoll(g, 'bob', planID), 'make');

	const line = bob.locator('[data-pane="chat"] .feed [data-code="roll.resolved"]');
	await line.getByRole('button', { name: 'See the dice' }).click();
	await seeTheRoll(bob);
	await sheet(bob).getByRole('button', { name: 'Choose one option' }).click({ timeout: FALL_MS });
	await expect(sheet(bob)).toHaveCount(0);
	await expect(column(bob)).toBeVisible();
});

test('beside the sheet, the chat holds what a roll caused until the dice are down', async ({ browser }) => {
	const f = await md.seedMD();
	await md.prepareDemand(f);
	await md.reachRow(f);
	for (let i = 1; i <= 30; i++) {
		await f.api.carol.post(`/api/tables/${f.gameID}/posts`, { data: { body: `Gossip ${i}` } });
	}
	const pages = await md.openPages(browser, f, { width: 1280, height: 800 });
	const phone = await pages.bob.context().newPage();
	await phone.setViewportSize({ width: 375, height: 812 });
	await visitTable(phone, f.gameID);
	await openPane(phone, 'Chat');
	const feed = (p: Page) => p.locator('[data-pane="chat"] .feed');
	const rolled = (p: Page) => feed(p).locator('[data-code="roll.resolved"]');
	const caused = (p: Page) => feed(p).getByText(/demand\s+against\s+.*\s+was\s+marred/);
	// Alice and Carol read at the foot.
	for (const p of [pages.alice, pages.carol]) {
		await expect(feed(p)).toContainText('Gossip 30');
		await feed(p).evaluate((el) => (el.scrollTop = el.scrollHeight));
		await expectLanded(feed(p), feed(p).getByText('Gossip 30'));
	}

	await md.rollDemand(f, 'mar');
	const { alice, bob, carol } = pages;
	// Alice watches the dice: the roll's line is there, and nothing it caused. What she says is.
	await expect(sheet(alice)).toBeVisible();
	await expect(rolled(alice)).toBeVisible();
	const lineID = Number(await rolled(alice).getAttribute('data-post-id'));
	// Reading her own message below them does not read the held lines.
	const reported = alice.waitForRequest(
		(r) => r.url().endsWith('/read-marker') && r.method() === 'PUT' && r.postDataJSON().last_read_post_id >= lineID,
	);
	await f.api.alice.post(`/api/tables/${f.gameID}/posts`, { data: { body: 'I saw that coming' } });
	await expect(feed(alice)).toContainText('I saw that coming');
	await allNumbers(alice);
	await expect(caused(alice)).toHaveCount(0, { timeout: 0 });
	await expect(caused(alice)).toHaveCount(0);
	await expect(sheet(alice).getByText('MAR')).toHaveCount(0);

	// Bob skips and carol closes, each while their dice still fall: the line is there at once.
	await expect(sheet(bob)).toBeVisible();
	await bob.waitForTimeout(400); // past the guard of a sheet that rose by itself
	await skip(bob).click();
	await expect(caused(bob)).toBeVisible({ timeout: 1000 });
	// Carol says something below the held lines and reads back up before closing: what the hold kept
	// is below her now, and she hasn't read it, whatever she read under it.
	await expect(sheet(carol)).toBeVisible();
	await f.api.carol.post(`/api/tables/${f.gameID}/posts`, { data: { body: 'Nor did I' } });
	await expectLanded(feed(carol), feed(carol).getByText('Nor did I'));
	await feed(carol).evaluate((el) => (el.scrollTop -= 400));
	await expect(caused(carol)).toHaveCount(0, { timeout: 0 });
	await sheet(carol).getByRole('button', { name: 'Close' }).click();
	await expect(caused(carol)).toHaveCount(1, { timeout: 1000 });
	await expect(carol.getByRole('button', { name: /new below/ })).toBeVisible();
	// On a phone's Chat tab nobody is watching the dice, so nothing is held.
	await expect(caused(phone)).toBeVisible({ timeout: 1000 });

	expect((await reported).postDataJSON().last_read_post_id).toBe(lineID);

	// Down: the held line takes its place, before what alice said, and she is still at the foot.
	await expect(sheet(alice).getByText('MAR')).toBeVisible({ timeout: FALL_MS });
	await expect(caused(alice)).toBeVisible();
	const said = await feed(alice).locator('[data-post-id]').allTextContents();
	const at = (words: RegExp) => said.findIndex((text) => words.test(text));
	expect(at(/rolled\s+\d+\s+vs\s+difficulty/)).toBeLessThan(at(/was\s+marred/));
	expect(at(/was\s+marred/)).toBeLessThan(at(/I\s+saw\s+that\s+coming/));
	await expectLanded(feed(alice), feed(alice).getByText('I saw that coming'));
});

test('the last player to ready sees their own roll fall, and the second half of a double tap skips nothing', async ({
	browser,
}) => {
	const { t, roll } = await openRoll(browser);
	const { alice, bob, carol } = t;
	for (const p of [alice, carol]) {
		const res = await p.ctx.request.post(`/api/rolls/${roll.id}/ready`, { data: { is_ready: true } });
		expect(res.ok(), `ready: ${await res.text()}`).toBeTruthy();
	}
	// Their Play turns into a copy of alice's next step behind the sheet, where nothing moves.
	const moved = await recordMotion(bob.page);
	await visitTable(bob.page, t.gameID);
	const ready = bob.page.getByRole('region', { name: 'Dice roll' }).locator('.step-actions .action-btn.primary');
	const at = (await ready.boundingBox())!;
	await ready.click();
	await expect(sheet(bob.page)).toBeVisible();
	await expect(see(bob.page)).toHaveCount(0); // their own tap rolled: no button, it falls
	await bob.page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
	await expect(sheet(bob.page)).toBeVisible();
	await expect(sheet(bob.page).getByText(/^(MAKE|MAR)$/)).toHaveCount(0);
	await expect(sheet(bob.page).getByText(/^(MAKE|MAR)$/)).toBeVisible({ timeout: FALL_MS });
	expect(await moved()).toEqual([]);
});
