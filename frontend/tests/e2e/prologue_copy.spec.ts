import { test, expect, type APIRequestContext, type Browser, type Page } from './fixtures';
import { cleanupGameAfterEach, expectHeading, stepHeading, tableTitle } from './helpers';
import { E2E } from './baseUrl';
import { expectedOutcomes, takeNotes } from './helpers/prologue_claim';
import { expectFadeSound, fadeOf, shot } from './helpers/fadeAudit';

// Round 16, "The Prologue gets the copy too": choosing a tile and ordering the unranked players wait on
// ONE player at a time (choosing is three rounds in which everyone with no claim yet in the round claims at
// once, so there it is the first of them). That player has their own live screen and every other player an inert copy of it, muted as a whole (50% grey, 80% opacity),
// drawn as them. The viewer's own marginalia row sits below the copy, live. Declare is not a copy
// step: a player who is done keeps their own screen. Looked at 375px wide. The claims are made over
// the API: the subject is the screens, not the claim form (prologue_claim.spec.ts has that).
//
// Set SHOTS_DIR to also write the screenshots the PR shows.

const PHONE = { width: 375, height: 812 };
const track = cleanupGameAfterEach();

type Pick = [sheet: string, name: string];
// alice takes Power cards (clubs); bob and carol take none, so they are the two unranked players when
// Power is ordered (the same picks as prologue_screens.spec.ts).
const PICKS: Record<string, Pick[]> = {
	alice: [
		['titles', 'The Monarch'],
		['titles', 'The Paramour'],
		['laws_rumors', 'Popular Law'],
	],
	bob: [
		['hailing_from', 'In the Capital'],
		['hailing_from', 'By the Seaside'],
		['hailing_from', 'Near the Enemy'],
	],
	carol: [
		['hailing_from', 'In the Woods'],
		['hailing_from', 'In the Mountains'],
		['hailing_from', 'A Place Far Away'],
	],
};

type Seat = { name: string; id: number; ctx: Awaited<ReturnType<Browser['newContext']>>; page: Page };

async function claim(
	req: APIRequestContext,
	gameID: number,
	playerID: number,
	sheetType: string,
	name: string,
	n: number,
) {
	const sheets = await (await req.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const sheet = sheets.sheets.find((s: { type: string }) => s.type === sheetType);
	const choice = sheet.choices.find((c: { name: string }) => c.name === name);
	const res = await req.post(`/api/tables/${gameID}/prologue/choose`, {
		data: {
			sheet_type: sheetType,
			tile_id: choice.id,
			asset_text: `${name} Holdfast ${n}`,
			asset_marginalia: [`a note about ${name}`],
			expected_outcomes: await expectedOutcomes(req, gameID, playerID, choice),
			take_notes: takeNotes(choice),
			card_assets: choice.cards.map((c: { suit: string; value: string }, j: number) => ({
				suit: c.suit,
				value: c.value,
				text: `Card asset ${n}.${j}`,
			})),
			...(sheetType === 'titles' ? { marginalia_text: 'Wears the title heavily' } : {}),
			...(sheetType === 'laws_rumors' ? { law_or_rumor_text: 'No one sits before the crown does.' } : {}),
		},
	});
	expect(res.ok(), `claim ${name}: ${await res.text()}`).toBeTruthy();
}

/** Three players at a Prologue table, each with their own browser context, and a spectator-free table. */
async function openPrologue(browser: Browser): Promise<{ gameID: number; seats: Record<string, Seat> }> {
	const names = ['alice', 'bob', 'carol'];
	const ctxs = await Promise.all(names.map(() => browser.newContext({ baseURL: E2E, viewport: PHONE })));
	for (const [i, n] of names.entries()) {
		expect((await ctxs[i].request.post(`/api/dev/login?username=${n}`)).ok()).toBeTruthy();
	}
	const { game } = await (await ctxs[0].request.post('/api/tables')).json();
	track(game.id);
	for (const ctx of ctxs.slice(1)) {
		await ctx.request.post('/api/tables/join', { data: { join_code: game.join_code } });
	}
	await ctxs[0].request.post(`/api/tables/${game.id}/start-prologue`);
	const { players } = await (await ctxs[0].request.get(`/api/tables/${game.id}`)).json();
	const seats: Record<string, Seat> = {};
	for (const [i, n] of names.entries()) {
		seats[n] = {
			name: n,
			id: players.find((p: { display_name: string }) => p.display_name === n).id,
			ctx: ctxs[i],
			page: await ctxs[i].newPage(),
		};
	}
	return { gameID: game.id, seats };
}

/** Claim tiles one after another until `count` have been made, always by the first player still owed. */
async function claimTurns(gameID: number, seats: Record<string, Seat>, count: number) {
	const used: Record<string, number> = { alice: 0, bob: 0, carol: 0 };
	for (let k = 0; k < count; k++) {
		const sheets = await (await seats.alice.ctx.request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
		const who = Object.values(seats).find((s) => s.id === sheets.current_player_id)!;
		const [sheet, name] = PICKS[who.name][used[who.name]++];
		await claim(who.ctx.request, gameID, who.id, sheet, name, k);
	}
}

async function step(gameID: number, seats: Record<string, Seat>): Promise<string | null> {
	const { game } = await (await seats.alice.ctx.request.get(`/api/tables/${gameID}`)).json();
	return game.prologue_ranking_step;
}

const colourOf = (loc: ReturnType<Page['locator']>) => loc.evaluate((el) => getComputedStyle(el).color);
// What the copy sits under (app.css, [data-watching]): the two tokens' values, and nothing on a live screen.
const FADED = { filter: 'grayscale(0.5)', opacity: '0.8' };
const LIVE = { filter: 'none', opacity: '1' };

/** The heading's wording, the one word the gold or the grey sits on. */
const headingText = (page: Page) => stepHeading(page).locator('.label, .step-label, .step-text').first();

async function openSheet(page: Page, display: string) {
	const header = page.getByRole('button', { name: new RegExp(`^${display}`) });
	if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click();
}

test('choosing: the chooser has their own live screen, everyone else a grey inert copy of it', async ({ browser }) => {
	const { gameID, seats } = await openPrologue(browser);
	await claimTurns(gameID, seats, 4);
	// alice, bob, carol, alice have claimed: round 2 is open and bob and carol still owe their claim, at once.
	// alice has claimed and watches the first of them (bob); bob and carol each have their own live screen.
	const { alice, bob, carol } = seats;
	await Promise.all(Object.values(seats).map((s) => s.page.goto(`/table/${gameID}`)));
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
	await expect(copyOf(alice.page).getByText(/need marginalia/)).toHaveCount(0);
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

	for (const s of Object.values(seats)) await s.ctx.close();
});

test("ordering: the unranked players are ordered on a faded copy of the top player's screen", async ({ browser }) => {
	const { gameID, seats } = await openPrologue(browser);
	await claimTurns(gameID, seats, 9);
	const { alice, bob } = seats;
	for (const s of Object.values(seats)) {
		await s.ctx.request.post(`/api/tables/${gameID}/prologue/done`, { data: { track: 'power', done: true } });
	}
	await expect.poll(() => step(gameID, seats)).toBe('place_set_asides_power');
	await Promise.all([alice.page.goto(`/table/${gameID}`), bob.page.goto(`/table/${gameID}`)]);
	await expectHeading(alice.page, 'Your move. Order the unranked players on Power');
	await expectHeading(bob.page, 'Waiting on alice. Order the unranked players on Power');

	await expect(bob.page.locator('.prologue-view [data-watching="true"]')).toHaveCount(1);
	await expect(alice.page.locator('.prologue-view [data-watching="true"]')).toHaveCount(0);
	expect(await fadeOf(headingText(bob.page))).toEqual(FADED);
	expect(await fadeOf(headingText(alice.page))).toEqual(LIVE);
	await expectFadeSound(bob.page);

	// Alice's own screen and bob's copy of it say the same: "You top the track", her arrows, her button.
	for (const s of [alice, bob]) {
		await expect(s.page.locator('.placer')).toContainText('You top the track, so you choose their order.');
		await expect(s.page.getByRole('button', { name: 'Confirm order' })).toBeVisible();
	}
	await expect(alice.page.getByRole('button', { name: 'Confirm order' })).not.toHaveAttribute('aria-disabled', 'true');
	await expect(bob.page.getByRole('button', { name: 'Confirm order' })).toHaveAttribute('aria-disabled', 'true');

	await bob.page.waitForTimeout(600);
	await shot(bob.page, 'ordering-watcher');
	await shot(alice.page, 'ordering-actor');

	// The copy draws them as the actor's own, not recoloured: only the fade dims them (owner, 2026-12-08).
	const paint = (p: Page, name: string) =>
		p.getByRole('button', { name }).evaluate((el) => {
			const c = getComputedStyle(el);
			return `${c.borderTopColor} ${c.backgroundColor} ${c.color}`;
		});
	for (const name of ['Move bob down', 'Confirm order']) {
		expect(await paint(bob.page, name), `${name} keeps the actor's own look on the copy`).toBe(
			await paint(alice.page, name),
		);
	}
	await bob.page.locator('.prologue-view').evaluate((el) => (el.scrollTop = el.scrollHeight));
	await shot(bob.page, 'ordering-watcher-foot');
	await alice.page.locator('.prologue-view').evaluate((el) => (el.scrollTop = el.scrollHeight));
	await shot(alice.page, 'ordering-actor-foot');

	// Pressing the copy's arrow or button changes nothing: bob's list and the server's step stay put.
	const list = bob.page.locator('.placer-list li');
	await expect(list).toHaveText([/bob/, /carol/]);
	await bob.page.getByRole('button', { name: 'Move bob down' }).click({ force: true });
	await bob.page.getByRole('button', { name: 'Confirm order' }).click({ force: true });
	await expect(list).toHaveText([/bob/, /carol/]);
	expect(await step(gameID, seats)).toBe('place_set_asides_power');

	// A disclosure on a copy still opens.
	const rules = bob.page.getByRole('button', { name: 'How the rankings work' });
	await rules.click();
	await expect(rules).toHaveAttribute('aria-expanded', 'true');

	for (const s of Object.values(seats)) await s.ctx.close();
});

/** The three players of a declare step, by what they hold: someone with no ANY card, and the two who hold some. */
async function openDeclare(browser: Browser) {
	const { gameID, seats } = await openPrologue(browser);
	await claimTurns(gameID, seats, 9);
	expect(await step(gameID, seats)).toBe('declare_power');
	const cards = (await (await seats.alice.ctx.request.get(`/api/tables/${gameID}/prologue/cards`)).json()).cards;
	const holds = (s: Seat) =>
		cards.some((c: { player_id: number; card_suit: string }) => c.player_id === s.id && c.card_suit === 'H');
	const all = Object.values(seats);
	const noCard = all.find((s) => !holds(s))!;
	const [first, second] = all.filter(holds);
	expect(noCard, 'a player with no ANY card').toBeTruthy();
	await Promise.all(all.map((s) => s.page.goto(`/table/${gameID}`)));
	await expect(stepHeading(first.page)).toContainText('Spend ANY cards on Power');
	return { gameID, seats, noCard, first, second };
}

test('declare: a player with no ANY card watches the first player still owing, in grey', async ({ browser }) => {
	const { gameID, seats, noCard, first, second } = await openDeclare(browser);
	const copies = (p: Page) => p.locator('.prologue-view [data-watching="true"]');

	// The game waits on the two who hold a card. The one with none has no button, and sees a copy of the first
	// one's screen: grey heading and grey button, drawn as them. The two who owe keep their own.
	await expect(copies(noCard.page)).toHaveCount(1);
	await expect(copies(first.page)).toHaveCount(0);
	await expect(copies(second.page)).toHaveCount(0);
	await expect(stepHeading(noCard.page)).toContainText(`Waiting on ${first.name}`);
	expect(await fadeOf(headingText(noCard.page))).toEqual(FADED);
	expect(await fadeOf(headingText(first.page))).toEqual(LIVE);
	await expectFadeSound(noCard.page);
	await expect(noCard.page.getByRole('button', { name: "I'm done" })).toHaveAttribute('aria-disabled', 'true');
	await expect(first.page.getByRole('button', { name: "I'm done" })).not.toHaveAttribute('aria-disabled', 'true');

	// Their own marginalia move sits below the copy, live, under "While you wait" and the move's own heading.
	const nudge = noCard.page.locator('.prologue-view').getByRole('button', { name: /of your assets need marginalia/ });
	await expect(nudge).toBeVisible();
	await expect(nudge.locator('xpath=ancestor::*[@data-watching][1]')).toHaveAttribute('data-watching', 'off');
	await expect(noCard.page.locator('.prologue-view [data-watching="off"] .step-heading')).toContainText(
		'While you wait',
	);
	await noCard.page.locator('.prologue-view').evaluate((el) => (el.scrollTop = el.scrollHeight));
	await noCard.page.waitForTimeout(600);
	await shot(noCard.page, 'declare-no-card-watcher');

	// The copy follows the game: when the first one is done it is of the next one still owing.
	await first.ctx.request.post(`/api/tables/${gameID}/prologue/done`, {
		data: { track: 'power', done: true },
	});
	await expect(stepHeading(noCard.page)).toContainText(`Waiting on ${second.name}`);
	await expect(copies(noCard.page)).toHaveCount(1);

	for (const s of Object.values(seats)) await s.ctx.close();
});

test('declare: a player who tapped Done keeps their own screen and their own gold heading', async ({ browser }) => {
	const { gameID, seats, noCard, first } = await openDeclare(browser);

	// first taps "Done ✓ (tap to undo)": the game no longer waits on them, but they can still undo it, so the
	// screen stays theirs. (Keyed on the done flag alone they would get the copy.)
	const before = await colourOf(headingText(first.page));
	await first.ctx.request.post(`/api/tables/${gameID}/prologue/done`, { data: { track: 'power', done: true } });
	await expect(first.page.getByRole('button', { name: /Done ✓/ })).toBeVisible();
	await expect(first.page.locator('.prologue-view [data-watching="true"]')).toHaveCount(0);
	await expect(first.page.getByText('While you wait')).toHaveCount(0);
	expect(await colourOf(headingText(first.page))).toBe(before);
	await expect(first.page.getByRole('button', { name: /Done ✓/ })).not.toHaveAttribute('aria-disabled', 'true');
	await shot(first.page, 'declare-done-own-screen');
	// While the no-card player still watches a copy.
	await expect(noCard.page.locator('.prologue-view [data-watching="true"]')).toHaveCount(1);
	// "Ping me when it's my move" (watcher_ping_row.spec.ts) is the watcher's alone: this headless browser's
	// push is off, so the watcher has the row and the player who is done but can still undo has none.
	const ping = (p: Page) => p.getByRole('link', { name: /Ping me when it's my move/ });
	await expect(ping(noCard.page)).toBeVisible();
	await expect(ping(first.page)).toHaveCount(0);

	for (const s of Object.values(seats)) await s.ctx.close();
});

/** bob fills in and opens the claim form for "Near the Enemy", ready to press Claim. */
async function openClaimForm(browser: Browser) {
	const { gameID, seats } = await openPrologue(browser);
	await claimTurns(gameID, seats, 4);
	const { bob } = seats;
	await Promise.all(Object.values(seats).map((s) => s.page.goto(`/table/${gameID}`)));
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
	await bob.page.getByRole('button', { name: /^Claim \(/ }).click();
	// The claim passes the turn to carol and bob's screen is her faded copy at once: no six seconds of
	// his own, no "Claimed …" line. A short timeout, so a hold would fail it.
	const copies = bob.page.locator('.prologue-view [data-watching="true"]');
	await expect(copies).toHaveCount(1, { timeout: 3000 });
	await expect(bob.page.getByText(/^Claimed Near the Enemy/)).toHaveCount(0);
	expect(await fadeOf(headingText(bob.page))).toEqual(FADED);
	await expect(alice.page.locator('.prologue-view [data-watching="true"]')).toHaveCount(1);
	await shot(bob.page, 'own-claim-copy');
	// And it stays: nothing hands the screen back to bob some seconds later.
	await bob.page.waitForTimeout(7000);
	await expect(copies).toHaveCount(1);

	for (const s of Object.values(seats)) await s.ctx.close();
});

// The socket echo of a claim can reach the claimer before the HTTP reply does, and it has already passed the
// turn on. The copy must not flash up under the claimer's own open modal while the reply is on its way: it
// starts once, when the reply has landed, and never switches off and on again.
test('choosing: the copy starts once when the socket echo beats the reply', async ({ browser }) => {
	test.setTimeout(90000);
	const { seats } = await openClaimForm(browser);
	const { bob } = seats;
	await bob.page.route('**/prologue/choose', async (route) => {
		const reply = await route.fetch();
		await new Promise((r) => setTimeout(r, 2500));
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
	await expect(stepHeading(bob.page)).toContainText('Waiting on', { timeout: 2000 });
	const copies = bob.page.locator('.prologue-view [data-watching="true"]');
	for (let t = 0; t < 8; t++) {
		// Counted now, not retried: a retrying assertion would wait out the held reply and pass.
		expect(await copies.count(), 'no copy while the reply is held back').toBe(0);
		expect(await fadeOf(headingText(bob.page))).toEqual(LIVE);
		await bob.page.waitForTimeout(200);
	}
	// The reply lands: the copy starts, once.
	await expect(copies).toHaveCount(1, { timeout: 5000 });
	await bob.page.waitForTimeout(1500);
	await expect(copies).toHaveCount(1);
	expect(await bob.page.evaluate(() => (window as unknown as { __copyStarts: number }).__copyStarts)).toBe(1);

	for (const s of Object.values(seats)) await s.ctx.close();
});

// A copy is of whoever the game waits on NOW: as claims land in a round, a watcher's copy moves to the first
// player still owed with no reload (the claim's own event carries no round state; prologue.turn_advanced does).
// And when the last claim of a round lands, the next round opens to everyone, the claimer included.
test('choosing: a watcher follows the round as claims land', async ({ browser }) => {
	const { gameID, seats } = await openPrologue(browser);
	await claimTurns(gameID, seats, 3);
	const { alice, bob, carol } = seats;
	await Promise.all(Object.values(seats).map((s) => s.page.goto(`/table/${gameID}`)));
	// Round 1 is over: round 2 is open to all three at once, and nobody watches.
	for (const s of [alice, bob, carol]) await expect(stepHeading(s.page)).toContainText('Your move');
	// The round is the title bar's, and the status line holds no round and no count.
	for (const s of [alice, bob, carol]) await expect(tableTitle(s.page)).toHaveText('Prologue · Round 2');
	await expect(alice.page.getByText(/Round \d of 3|tiles chosen/)).toHaveCount(0);
	await expect(alice.page.locator('.prologue-view [data-watching="true"]')).toHaveCount(0);

	// alice claims first: she is a watcher now, of bob (the first still owed); bob and carol are still live.
	await claim(alice.ctx.request, gameID, alice.id, 'titles', 'The Paramour', 9);
	await expectHeading(alice.page, 'Waiting on bob and carol. Choose a tile');
	await expect(alice.page.locator('.prologue-view [data-watching="true"]')).toHaveCount(1);
	await expectHeading(bob.page, 'Your move · also carol. Choose a tile');
	await expect(bob.page.locator('.prologue-view [data-watching="true"]')).toHaveCount(0);
	await expect(carol.page.locator('.prologue-view [data-watching="true"]')).toHaveCount(0);
	// The round has not turned over, so the title bar still says round 2 on every screen.
	for (const s of [alice, bob, carol]) await expect(tableTitle(s.page)).toHaveText('Prologue · Round 2');

	// bob claims: the copy moves on to carol, live, on both watchers' screens.
	await claim(bob.ctx.request, gameID, bob.id, 'hailing_from', 'Near the Enemy', 10);
	await expectHeading(carol.page, 'Your move. Choose a tile');
	await expectHeading(alice.page, 'Waiting on carol. Choose a tile');
	await expectHeading(bob.page, 'Waiting on carol. Choose a tile');
	await expect(bob.page.locator('.prologue-view [data-watching="true"]')).toHaveCount(1);
	await expect(carol.page.locator('.prologue-view [data-watching="true"]')).toHaveCount(0);

	// carol's claim ends round 2: round 3 is open to all three, with every screen live, hers included.
	await claim(carol.ctx.request, gameID, carol.id, 'hailing_from', 'A Place Far Away', 11);
	for (const s of [alice, bob, carol]) await expect(stepHeading(s.page)).toContainText('Your move');
	// The title bar turns over with it, live, on every screen: the turn event moves it, no reload.
	for (const s of [alice, bob, carol]) await expect(tableTitle(s.page)).toHaveText('Prologue · Round 3');
	for (const s of [alice, bob, carol]) {
		await expect(s.page.locator('.prologue-view [data-watching="true"]')).toHaveCount(0);
	}

	for (const s of Object.values(seats)) await s.ctx.close();
});
