import { test, expect, type Browser, type Page } from './fixtures';
import {
	afterTwoFrames,
	animationsDone,
	cleanupGameAfterEach,
	expectHeading,
	stepHeading,
	tableTitle,
	visitTable,
	waitingOnNames,
	watchFrames,
} from './helpers';
import { claimTile, claimTurns, openPrologue as openTable, openSeededChoosing } from './helpers/prologue_claim';
import { expectFadeSound, fadeOf, shot } from './helpers/fadeAudit';
import { recordMotion } from './helpers/motion';

// Round 16, "The Prologue gets the copy too": choosing a tile waits on
// ONE player at a time (choosing is three rounds in which everyone with no claim yet in the round claims at
// once, so there it is the first of them). That player has their own live screen and every other player an inert copy of it, muted as a whole (30% grey, 80% opacity),
// drawn as them. The viewer's own marginalia row sits below the copy, live. Looked at 375px wide. The claims are made over
// the API: the subject is the screens, not the claim form (prologue_claim.spec.ts has that).
//
// Set SHOTS_DIR to also write the screenshots the PR shows.

const PHONE = { width: 375, height: 812 };
const track = cleanupGameAfterEach();

/** Three players at a Prologue table, each with their own browser context. */
const openPrologue = (browser: Browser) => openTable(browser, track, PHONE);
/** The same three players, mid-round from the dev seed (prologue_seeds.spec.ts says what each state is). */
const openSeeded = (browser: Browser, opts: { round?: number; claims?: number }) =>
	openSeededChoosing(browser, track, PHONE, opts);

const colourOf = (loc: ReturnType<Page['locator']>) => loc.evaluate((el) => getComputedStyle(el).color);
// What the copy sits under (app.css, [data-watching]): the two tokens' values, and nothing on a live screen.
const FADED = { filter: 'grayscale(0.3)', opacity: '0.8' };
const LIVE = { filter: 'none', opacity: '1' };

/** The heading's wording, the one word the gold or the grey sits on. */
const headingText = (page: Page) => stepHeading(page).locator('.label, .step-label, .step-text').first();

async function openSheet(page: Page, display: string) {
	const header = page.getByRole('button', { name: new RegExp(`^${display}`) });
	if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click();
}

test('choosing: the chooser has their own live screen, everyone else a grey inert copy of it', async ({ browser }) => {
	// Round 1 made by the seed, and alice's first claim of round 2: bob and carol still owe their claim, at once.
	const { gameID, seats } = await openSeeded(browser, { round: 2, claims: 1 });
	// alice has claimed and watches the first of them (bob); bob and carol each have their own live screen.
	const { alice, bob, carol } = seats;
	await Promise.all(Object.values(seats).map((s) => visitTable(s.page, gameID)));
	await expectHeading(bob.page, 'Your move · also carol. Choose a tile');
	await expectHeading(carol.page, 'Your move · also bob. Choose a tile');
	await expectHeading(alice.page, 'Waiting on bob and carol. Choose a tile');

	const copyOf = (p: Page) => p.locator('.prologue-view [data-watching="true"]');
	await expect(copyOf(alice.page)).toHaveCount(1);
	await expect(copyOf(carol.page)).toHaveCount(0);
	await expect(copyOf(bob.page)).toHaveCount(0);

	await alice.page.waitForTimeout(600); // the page fades in
	await shot(alice.page, 'choosing-watcher');
	await shot(bob.page, 'choosing-chooser');
	await shot(carol.page, 'choosing-claimant-carol');

	// The page's heading keeps the actor's own gold and fades with the copy; the chooser's is live. The
	// who-line ("Waiting on bob") is the watcher's own and does not fade.
	expect(await colourOf(headingText(alice.page)), "a copy keeps the actor's colours").toBe(
		await colourOf(headingText(bob.page)),
	);
	expect(await fadeOf(headingText(alice.page))).toEqual(FADED);
	expect(await fadeOf(headingText(bob.page))).toEqual(LIVE);
	expect(await fadeOf(stepHeading(alice.page).locator('[data-own]'))).toEqual(LIVE);
	await expectFadeSound(alice.page);

	// The tiles: open a category on both screens and one tile. The chooser's own screen has "Claim this
	// tile" live; the copy draws it, greyed out and doing nothing.
	const sheets = await (await bob.ctx.request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const sheet = sheets.sheets.find((s: { type: string }) => s.type === 'hailing_from');
	const tile = sheet.choices.find((c: { name: string }) => c.name === 'Near the Enemy');
	for (const s of [alice, bob]) {
		await openSheet(s.page, sheet.display_name);
		await s.page.locator(`[data-tile-key="${sheet.type}::${tile.id}"]`).click();
	}
	const claimBtn = (p: Page) => p.getByRole('button', { name: 'Claim this tile' });
	await expect(claimBtn(bob.page)).toBeVisible();
	await expect(claimBtn(alice.page)).toBeVisible();
	await expect(claimBtn(alice.page)).toHaveAttribute('aria-disabled', 'true');
	await expect(claimBtn(bob.page)).not.toHaveAttribute('aria-disabled', 'true');
	// An unclaimed tile's name: the same colour on both screens, faded on the copy.
	const tileName = (p: Page) => p.locator(`[data-tile-key="${sheet.type}::${tile.id}"] .choice-name`);
	expect(await colourOf(tileName(alice.page))).toBe(await colourOf(tileName(bob.page)));
	expect(await fadeOf(tileName(alice.page))).toEqual(FADED);
	expect(await fadeOf(tileName(bob.page))).toEqual(LIVE);
	await expectFadeSound(alice.page); // with a tile open

	// The chooser's own screen has no marginalia row, and the watcher's is below the copy, live.
	const nudge = alice.page.locator('.prologue-view').getByRole('button', { name: /of your assets need marginalia/ });
	await expect(bob.page.getByText('While you wait')).toHaveCount(0);
	await expect(nudge).toBeVisible();
	await expect(nudge.locator('xpath=ancestor::*[@data-watching][1]')).toHaveAttribute('data-watching', 'off');
	await expect(copyOf(alice.page).getByText(/need\s+marginalia/)).toHaveCount(0);
	expect(await fadeOf(nudge), "the watcher's own row is never faded").toEqual(LIVE);

	// Pressing the grey button does nothing: no claim sheet opens.
	await claimBtn(alice.page).click({ force: true });
	await expect(alice.page.getByRole('button', { name: /^Claim \(\d of \d done\)/ })).toHaveCount(0);

	// The copy is drawn as bob: his pips are on alice's screen, and his "Claim one" line.
	await expect(alice.page.getByText('Claim one tile from any category.')).toBeVisible();
	await expect(alice.page.getByRole('img', { name: /choices left/ }).first()).toHaveAccessibleName(
		(await bob.page
			.getByRole('img', { name: /choices left/ })
			.first()
			.getAttribute('aria-label')) as string,
	);

	// Below the whole copy, alice's own row, live and in normal colours.
	await alice.page.getByText('While you wait', { exact: true }).scrollIntoViewIfNeeded();
	await alice.page.locator('.prologue-view').evaluate((el) => (el.scrollTop = el.scrollHeight));
	await shot(alice.page, 'choosing-watcher-below');

	// A claimed tile says who holds what. "you" is bob's own screen only: the copy of it names him
	// (design principle 10).
	for (const s of [alice, bob]) for (const sh of sheets.sheets) await openSheet(s.page, sh.display_name);
	const bobsTile = (p: Page) => p.locator('.choice-btn[aria-label$=", claimed by bob"]').first();
	for (const s of [alice, bob]) await bobsTile(s.page).click();
	const holders = (p: Page) => p.locator('.choice-detail .detail-card-text').filter({ hasText: /(owned|held)\s+by/ });
	await expect(holders(bob.page).first()).toContainText(/by\s+you\b/);
	await expect(holders(alice.page).first()).toContainText(/by\s+bob\b/);
	await expect(alice.page.locator('.choice-detail')).not.toContainText(/by\s+you\b/);

	for (const s of Object.values(seats)) await s.ctx.close();
});

// A card the chooser took in an earlier round can be neither made nor taken. Their own screen says "You
// already hold" it; the copy says that they do, never that the card is new this round.
test('choosing: a copy says who already holds a card from an earlier round', async ({ browser }) => {
	// Round 3, with alice's claim made: in round 2 of the seed her claim takes both of bob's cards.
	const { gameID, seats } = await openSeeded(browser, { round: 3, claims: 1 });
	const { alice, bob } = seats;
	await Promise.all([alice, bob].map((s) => visitTable(s.page, gameID)));
	await expectHeading(alice.page, 'Waiting on bob and carol. Choose a tile');

	const sheets = await (await bob.ctx.request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const { cards } = await (await bob.ctx.request.get(`/api/tables/${gameID}/prologue/cards`)).json();
	const old = new Set(
		cards
			.filter((c: { player_id: number; moved_round: number }) => c.player_id === bob.id && c.moved_round !== 3)
			.map((c: { card_suit: string; card_value: string }) => `${c.card_suit}::${c.card_value}`),
	);
	type Tile = { type: string; id: string; cards: { suit: string; value: string }[] };
	const tile: Tile | undefined = sheets.sheets
		.flatMap((sh: { type: string; choices: Omit<Tile, 'type'>[] }) => sh.choices.map((t) => ({ ...t, type: sh.type })))
		.find(
			(t: Tile) =>
				t.cards.some((c) => old.has(`${c.suit}::${c.value}`)) &&
				!sheets.claims.some(
					(k: { sheet_type: string; tile_id: string }) => k.sheet_type === t.type && k.tile_id === t.id,
				),
		);
	expect(tile, 'an unclaimed tile with a card bob has held since an earlier round').toBeDefined();
	const sheet = sheets.sheets.find((sh: { type: string }) => sh.type === tile!.type);

	const nothingToTake = async (p: Page) => {
		await openSheet(p, sheet.display_name);
		await p.locator(`[data-tile-key="${tile!.type}::${tile!.id}"]`).click();
		const rows = p.locator('.choice-detail .detail-card-text').filter({ hasText: /nothing\s+to\s+take/ });
		await expect(rows.first()).toBeVisible();
		return (await rows.allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim());
	};
	const bobsOwn = await nothingToTake(bob.page);
	expect(bobsOwn.join(' | ')).toContain('You already hold');
	expect(await nothingToTake(alice.page)).toEqual(
		bobsOwn.map((t) => t.replace('You already hold', 'bob already holds')),
	);

	for (const s of Object.values(seats)) await s.ctx.close();
});

/** The server's word that the turn has passed on has reached the page, and been drawn. */
async function turnAdvanced(page: Page, frames: string[]) {
	await expect.poll(() => frames.some((f) => f.includes('prologue.turn_advanced'))).toBe(true);
	await afterTwoFrames(page);
}

/** bob fills in and opens the claim form for "Near the Enemy", ready to press Claim. */
async function openClaimForm(browser: Browser, beforeVisit?: (seats: Record<string, { page: Page }>) => Promise<void>) {
	const { gameID, seats } = await openSeeded(browser, { round: 2, claims: 1 });
	const { bob } = seats;
	await beforeVisit?.(seats);
	await Promise.all(Object.values(seats).map((s) => visitTable(s.page, gameID)));
	await expectHeading(bob.page, 'Your move · also carol. Choose a tile');
	const sheets = await (await bob.ctx.request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const sheet = sheets.sheets.find((s: { type: string }) => s.type === 'hailing_from');
	const tile = sheet.choices.find((c: { name: string }) => c.name === 'Near the Enemy');
	await openSheet(bob.page, sheet.display_name);
	await bob.page.locator(`[data-tile-key="${sheet.type}::${tile.id}"]`).click();
	await bob.page.getByRole('button', { name: 'Claim this tile' }).click();
	const claimBtn = bob.page.getByRole('button', { name: /^Claim \(/ });
	for (let round = 0; round < 6 && (await claimBtn.getAttribute('aria-disabled')) === 'true'; round++) {
		const n = await bob.page.locator('.step-header').count();
		for (let i = 0; i < n; i++) {
			const h = bob.page.locator('.step-header').nth(i);
			if ((await h.getAttribute('aria-expanded')) !== 'true') await h.click();
			// A heart that makes or takes is a peer, and asks for the track it serves on first: its
			// marginalia box appears once a chip is picked, and the textbox pass below then fills it.
			const power = bob.page.locator('.step.open .peer-pick').getByRole('button', { name: 'Power', exact: true });
			if ((await power.count()) > 0 && (await power.getAttribute('aria-pressed')) !== 'true') await power.click();
			for (const f of await bob.page.locator('.step.open .step-body').getByRole('textbox').all()) {
				if ((await f.isVisible()) && !(await f.inputValue())) await f.fill(`text ${round}${i}`);
			}
		}
	}
	return { gameID, seats };
}

test('choosing: your own claim goes straight to the copy, with no hold on your own screen', async ({ browser }) => {
	test.setTimeout(90000);
	const { seats } = await openClaimForm(browser);
	const { alice, bob } = seats;
	await bob.page.clock.install(); // a hold of bob's own screen would be a timer
	await bob.page.getByRole('button', { name: /^Claim \(/ }).click();
	// The claim passes the turn to carol and bob's screen is her faded copy at once: no six seconds of
	// his own, no "Claimed …" line. A short timeout, so a hold would fail it.
	const copies = bob.page.locator('.prologue-view [data-watching="true"]');
	await expect(copies).toHaveCount(1, { timeout: 3000 });
	await expect(bob.page.getByText(/^Claimed\s+Near\s+the\s+Enemy/)).toHaveCount(0);
	expect(await fadeOf(headingText(bob.page))).toEqual(FADED);
	await expect(alice.page.locator('.prologue-view [data-watching="true"]')).toHaveCount(1);
	await shot(bob.page, 'own-claim-copy');
	// And it stays: nothing hands the screen back to bob some seconds later.
	await bob.page.clock.runFor(7000);
	await expect(copies).toHaveCount(1);

	for (const s of Object.values(seats)) await s.ctx.close();
});

// The socket echo of a claim can reach the claimer before the HTTP reply does, and it has already passed the
// turn on. The copy must not flash up under the claimer's own open modal while the reply is on its way: it
// starts once, when the reply has landed, and never switches off and on again.
test('choosing: the copy starts once when the socket echo beats the reply', async ({ browser }) => {
	test.setTimeout(90000);
	let frames!: string[];
	const { seats } = await openClaimForm(browser, async (s) => {
		frames = watchFrames(s.bob.page);
	});
	const { bob } = seats;
	await bob.page.route('**/prologue/choose', async (route) => {
		const reply = await route.fetch();
		await new Promise((r) => setTimeout(r, 1200));
		await route.fulfill({ response: reply });
	});
	// Count the times the copy appears, from inside the page: polling could miss a flash.
	await bob.page.evaluate(() => {
		const w = window as unknown as { __copyStarts: number; __copyOn: boolean };
		w.__copyStarts = 0;
		w.__copyOn = false;
		const look = () => {
			const on = document.querySelector('.prologue-view [data-watching="true"]') != null;
			if (on && !w.__copyOn) w.__copyStarts++;
			w.__copyOn = on;
		};
		new MutationObserver(look).observe(document.body, {
			subtree: true,
			childList: true,
			attributes: true,
			attributeFilter: ['data-watching'],
		});
	});
	await bob.page.getByRole('button', { name: /^Claim \(/ }).click();
	// The echo moves the turn on to carol while the reply is held back.
	await turnAdvanced(bob.page, frames);
	const copies = bob.page.locator('.prologue-view [data-watching="true"]');
	for (let t = 0; t < 4; t++) {
		// Counted now, not retried: a retrying assertion would wait out the held reply and pass.
		expect(await copies.count(), 'no copy while the reply is held back').toBe(0);
		expect(await fadeOf(headingText(bob.page))).toEqual(LIVE);
		await bob.page.waitForTimeout(200);
	}
	// The reply lands: the heading moves and the copy starts, once.
	await expect(stepHeading(bob.page)).toContainText('Waiting on', { timeout: 5000 });
	await expect(copies).toHaveCount(1);
	await bob.page.waitForTimeout(500);
	await expect(copies).toHaveCount(1);
	expect(await bob.page.evaluate(() => (window as unknown as { __copyStarts: number }).__copyStarts)).toBe(1);

	for (const s of Object.values(seats)) await s.ctx.close();
});

test('choosing: your claim moves on your screen alone, once the sheet has closed', async ({ browser }) => {
	test.setTimeout(90000);
	let bobMoved!: () => Promise<string[]>;
	let aliceMoved!: () => Promise<string[]>;
	let frames!: string[];
	const { seats } = await openClaimForm(browser, async (s) => {
		frames = watchFrames(s.bob.page);
		bobMoved = await recordMotion(s.bob.page);
		aliceMoved = await recordMotion(s.alice.page);
	});
	const { alice, bob } = seats;
	let reply!: () => void;
	const held = new Promise<void>((done) => (reply = done));
	await bob.page.route('**/prologue/choose', async (route) => {
		const response = await route.fetch();
		await held;
		await route.fulfill({ response });
	});
	await bob.page.getByRole('button', { name: /^Claim \(/ }).click();
	// The socket has passed the turn on under the open sheet: the clock stays on bob, and nothing moves.
	await turnAdvanced(bob.page, frames);
	expect(await waitingOnNames(bob.page)).toContain('bob');
	await animationsDone(bob.page);
	expect(await bobMoved()).toEqual([]);
	reply();
	await expect.poll(bobMoved).toEqual(['copy-dim', 'name-lands']);
	expect(await waitingOnNames(bob.page)).not.toContain('bob');
	await expectHeading(alice.page, /^Waiting\s+on\s+carol\./);
	await animationsDone(alice.page);
	expect(await aliceMoved()).toEqual([]);

	for (const s of Object.values(seats)) await s.ctx.close();
});

// A copy is of whoever the game waits on NOW: as claims land in a round, a watcher's copy moves to the first
// player still owed with no reload (the claim's own event carries no round state; prologue.turn_advanced does).
// And when the last claim of a round lands, the next round opens to everyone, the claimer included.
test('choosing: a watcher follows the round as claims land', async ({ browser }) => {
	// Not the seed: the claims below take tiles the seed's round 1 has already claimed (The Paramour is carol's
	// there), so this test keeps claimTurns and its own round 1.
	const { gameID, seats } = await openPrologue(browser);
	await claimTurns(gameID, seats, 3);
	const { alice, bob, carol } = seats;
	await Promise.all(Object.values(seats).map((s) => visitTable(s.page, gameID)));
	// Round 1 is over: round 2 is open to all three at once, and nobody watches.
	for (const s of [alice, bob, carol]) await expect(stepHeading(s.page)).toContainText('Your move');
	// The round is the title bar's, and the status line holds no round and no count.
	for (const s of [alice, bob, carol]) await expect(tableTitle(s.page)).toHaveText('Prologue · Round 2');
	await expect(alice.page.getByText(/Round\s+\d\s+of\s+3|tiles\s+chosen/)).toHaveCount(0);
	for (const s of [alice, bob, carol])
		await expect(s.page.locator('.prologue-view [data-watching="true"]')).toHaveCount(0);

	// alice claims first: she is a watcher now, of bob (the first still owed); bob and carol are still live.
	await claimTile(alice.ctx.request, gameID, alice.id, 'titles', 'The Paramour', 9);
	await expectHeading(alice.page, 'Waiting on bob and carol. Choose a tile');
	await expect(alice.page.locator('.prologue-view [data-watching="true"]')).toHaveCount(1);
	await expectHeading(bob.page, 'Your move · also carol. Choose a tile');
	await expect(bob.page.locator('.prologue-view [data-watching="true"]')).toHaveCount(0);
	await expectHeading(carol.page, 'Your move · also bob. Choose a tile');
	await expect(carol.page.locator('.prologue-view [data-watching="true"]')).toHaveCount(0);
	// The round has not turned over, so the title bar still says round 2 on every screen.
	for (const s of [alice, bob, carol]) await expect(tableTitle(s.page)).toHaveText('Prologue · Round 2');

	// bob claims: the copy moves on to carol, live, on both watchers' screens.
	await claimTile(bob.ctx.request, gameID, bob.id, 'hailing_from', 'Near the Enemy', 10);
	await expectHeading(carol.page, 'Your move. Choose a tile');
	await expectHeading(alice.page, 'Waiting on carol. Choose a tile');
	await expectHeading(bob.page, 'Waiting on carol. Choose a tile');
	await expect(bob.page.locator('.prologue-view [data-watching="true"]')).toHaveCount(1);
	await expect(carol.page.locator('.prologue-view [data-watching="true"]')).toHaveCount(0);

	// carol's claim ends round 2: round 3 is open to all three, with every screen live, hers included.
	await claimTile(carol.ctx.request, gameID, carol.id, 'hailing_from', 'A Place Far Away', 11);
	for (const s of [alice, bob, carol]) await expect(stepHeading(s.page)).toContainText('Your move');
	// The title bar turns over with it, live, on every screen: the turn event moves it, no reload.
	for (const s of [alice, bob, carol]) await expect(tableTitle(s.page)).toHaveText('Prologue · Round 3');
	for (const s of [alice, bob, carol]) {
		await expect(s.page.locator('.prologue-view [data-watching="true"]')).toHaveCount(0);
	}

	for (const s of Object.values(seats)) await s.ctx.close();
});
