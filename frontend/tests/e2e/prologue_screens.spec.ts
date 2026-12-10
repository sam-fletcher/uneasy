import { test, expect, type APIRequestContext, type Browser, type Page } from './fixtures';
import { cleanupGameAfterEach, expectHeading, openPane, stepHeading, tableTitle } from './helpers';
import { E2E } from './baseUrl';
import { expectedOutcomes, takeNotes } from './helpers/prologue_claim';

// The Prologue's screens, as the Round 8 boards drew them: one heading each (the
// table page's who-line and step heading), the title bar naming the stage, the
// board above the choice, and the closing's recap under "I'm ready". Everything
// is read at a phone's width. The claims are made over the API: the subject is
// what the screens say, not the claim form (prologue_claim.spec.ts has that).

const PHONE = { width: 375, height: 812 };
const track = cleanupGameAfterEach();

type Pick = [sheet: string, name: string];
// alice takes Power cards (clubs); bob and carol take none, so they are tied at zero on Power.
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

/** Three players at a Prologue table, each with their own browser context. */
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

/** Claim tiles in turn until `count` have been made. */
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

const headings = (page: Page) => page.locator('.step-heading');

// The profile page's row for the table says the same words as the table's own title bar, round and all:
// the server sends the round with the table's other title fields, and the row builds the title from them.
test("the profile list's row for a table in the Prologue names the open round", async ({ browser }) => {
	const { gameID, seats } = await openPrologue(browser);
	const { bob } = seats;
	const row = bob.page.locator(`a[href="/table/${gameID}"]`);
	const openProfile = async () => {
		await bob.page.goto('/profile');
		await expect(row).toBeVisible();
	};

	await openProfile();
	await expect(row).toContainText('Prologue · Round 1');

	// Round 1 ends with the third claim: the list now says round 2, as the table's title bar does.
	await claimTurns(gameID, seats, 3);
	await openProfile();
	await expect(row).toContainText('Prologue · Round 2');
	await bob.page.goto(`/table/${gameID}`);
	await expect(tableTitle(bob.page)).toHaveText('Prologue · Round 2');

	for (const s of Object.values(seats)) await s.ctx.close();
});

test('choosing: one heading, the status line, the rules above the categories', async ({ browser }) => {
	const { gameID, seats } = await openPrologue(browser);
	await claimTurns(gameID, seats, 4);
	// alice, bob, carol, alice have claimed: round 2 is open and bob and carol still owe a claim.
	const { alice, bob } = seats;
	await Promise.all([alice.page.goto(`/table/${gameID}`), bob.page.goto(`/table/${gameID}`)]);
	// The title bar names the round, not the stage (the profile list's row is the next test).
	await expect(tableTitle(bob.page)).toHaveText('Prologue · Round 2');

	// The one heading, as a player still to claim and as a watcher who has; no second line says whose move it is.
	await expectHeading(bob.page, 'Your move · also carol. Choose a tile');
	await expectHeading(alice.page, 'Waiting on bob and carol. Choose a tile');
	await expect(headings(bob.page)).toHaveCount(1);
	await expect(bob.page.getByText(/is choosing|Your turn/)).toHaveCount(0);

	// One height in every state: the mover's line and the watcher's copy of it sit in the same box,
	// so nothing under it moves when the round turns over.
	const statusHeight = async (p: Page) => (await p.locator('.choice-status').boundingBox())!.height;
	expect(await statusHeight(bob.page)).toBe(await statusHeight(alice.page));

	// The status line is the one instruction, as the mover's own screen says it: no round (the title
	// bar has it) and no count of tiles chosen. A watcher's is a grey copy of it, so it reads the same.
	for (const p of [bob.page, alice.page]) {
		await expect(p.locator('.status-line')).toHaveText('Claim one tile from any category.');
		await expect(p.getByText(/Round \d of 3|tiles chosen/)).toHaveCount(0);
	}
	// On one line at 375px, level with the three pips beside it: one line of the type, and the pips
	// centred on it.
	const line = (await bob.page.locator('.status-line').boundingBox())!;
	expect(line.height).toBeLessThanOrEqual(22);
	const pips = (await bob.page.locator('.choice-status .choice-pip').first().boundingBox())!;
	expect(Math.abs(pips.y + pips.height / 2 - (line.y + line.height / 2))).toBeLessThanOrEqual(1);
	expect(pips.x).toBeGreaterThan(line.x + line.width - 1);

	// Order: the explainer and your standing come before the three categories.
	const top = async (loc: ReturnType<Page['locator']>) => (await loc.boundingBox())!.y;
	const help = await top(bob.page.getByRole('button', { name: 'How the Prologue works' }));
	const standingY = await top(bob.page.locator('.standing-head'));
	const sheets = await top(bob.page.locator('.sheet-accordion'));
	expect(help).toBeLessThan(standingY);
	expect(standingY).toBeLessThan(sheets);

	// The three choices are tiles in miniature, never round.
	const pip = bob.page.locator('.choice-status .choice-pip').first();
	expect(await pip.evaluate((el) => getComputedStyle(el).borderRadius)).toBe('2px');
	const box = await pip.boundingBox();
	expect([box!.width, box!.height]).toEqual([12, 8]);

	// Your standing is a disclosure whose subtitle is the strip; it opens the board.
	const standing = bob.page.locator('.standing-head');
	await expect(standing).toContainText('Your standing');
	await expect(standing).toContainText('POW');
	await expect(standing.locator('.mslot')).toHaveCount(15);
	await standing.click();
	await expect(bob.page.locator('#standing-board')).toBeVisible();

	// A watcher with assets that need marginalia is pointed at them, and that row opens elsewhere (›).
	// It is the watcher's own move, so it sits below the copy under "While you wait", live.
	const nudge = alice.page.locator('.prologue-view').getByRole('button', { name: /of your assets need marginalia/ });
	await expect(nudge).toBeVisible();
	await expect(alice.page.locator('.prologue-view').getByText('While you wait', { exact: true })).toBeVisible();
	await expect(nudge.locator('xpath=ancestor::*[@data-watching][1]')).toHaveAttribute('data-watching', 'off');
	await expect(nudge).not.toHaveAttribute('aria-disabled', 'true');
	await expect(
		bob.page.locator('.prologue-view').getByRole('button', { name: /assets? needs? marginalia/ }),
	).toHaveCount(0);

	for (const s of Object.values(seats)) await s.ctx.close();
});

test('the tile grids: two columns and one tile height, at the narrowest and the widest column', async ({ browser }) => {
	const { gameID, seats } = await openPrologue(browser);
	// alice's Monarch, bob's In the Capital, carol's In the Woods, alice's Paramour.
	await claimTurns(gameID, seats, 4);
	const page = seats.bob.page;
	// 360 is the narrowest phone in the 360–440 band (STYLE_GUIDE: every layout promise holds
	// there); 456 puts the play column at its 440 cap.
	for (const width of [360, 456]) {
		await page.setViewportSize({ width, height: 900 });
		await page.goto(`/table/${gameID}`);
		const headers = page.locator('.sheet-header');
		await expect(headers).toHaveCount(3);
		for (let i = 0; i < 3; i++) await headers.nth(i).click();
		await expect(page.locator('.tile-grid')).toHaveCount(3);

		const grids = await page.locator('.tile-grid').evaluateAll((gs) =>
			gs.map((g) => {
				const tiles = [...g.querySelectorAll<HTMLElement>('.choice-btn')];
				const rect = (t: HTMLElement) => t.getBoundingClientRect();
				const even = tiles;
				// The second slot starts at the middle of the slot line, so codes line up down the grid.
				const offMiddle = tiles.flatMap((t) => {
					const cards = t.querySelector('.choice-cards');
					const cells = t.querySelectorAll('.slot-cell');
					if (!cards || cells.length !== 2) return [];
					const c = cards.getBoundingClientRect();
					const miss = Math.abs(cells[1].getBoundingClientRect().left - (c.left + c.width / 2));
					return miss > 1 ? [`${t.textContent!.trim()}: ${miss.toFixed(1)}px`] : [];
				});
				return {
					columns: new Set(tiles.map((t) => Math.round(rect(t).left))).size,
					heights: [...new Set(even.map((t) => Math.round(rect(t).height)))],
					offMiddle,
				};
			}),
		);
		for (const g of grids) {
			expect(g.columns, `columns at ${width}`).toBe(2);
			// A long name, an EST slot or a claim used to make a tile taller than its neighbours.
			expect(g.heights, `tile heights at ${width}`).toHaveLength(1);
			expect(g.offMiddle, `second slots off the middle at ${width}`).toEqual([]);
		}

		// A claimed tile says who in the slots' place; an open one shows its two slots.
		const claimed = page.locator('[data-tile-key="titles::monarch"]');
		await expect(claimed).toContainText('Claimed by');
		await expect(claimed.locator('.tile-slot')).toHaveCount(0);
		await expect(page.locator('[data-tile-key="titles::consort"] .tile-slot')).toHaveCount(2);

		// A claimer with a 20-character name (the username cap) still fits on one line: the
		// name ends in "…" rather than wrapping the tile taller.
		const before = (await claimed.boundingBox())!.height;
		await claimed.locator('.player-name-text').evaluate((el) => (el.textContent = 'maximiliandelacroixw'));
		expect((await claimed.boundingBox())!.height, `a long claimer at ${width}`).toBe(before);
		// …because the name is cut with "…", not spilled past the tile's edge: its text is
		// wider than its box, and the box clips it with an ellipsis.
		const cut = await claimed.locator('.player-name-text').evaluate((el) => {
			const cs = getComputedStyle(el);
			return { overflows: el.scrollWidth > el.clientWidth, clip: cs.overflowX, ellipsis: cs.textOverflow };
		});
		expect(cut, `a long claimer's name at ${width}`).toEqual({
			// At 440 a 20-character name only just overflows, so require it at the narrowest width only.
			overflows: width === 360 ? true : cut.overflows,
			clip: 'hidden',
			ellipsis: 'ellipsis',
		});
	}

	for (const s of Object.values(seats)) await s.ctx.close();
});

test('the tile grids below 360 only reflow: at 320 nothing scrolls sideways and no tile is cut off', async ({
	browser,
}) => {
	const { gameID, seats } = await openPrologue(browser);
	// alice's Monarch, bob's In the Capital, carol's In the Woods, alice's Paramour.
	await claimTurns(gameID, seats, 4);
	const page = seats.bob.page;
	// 320 is WCAG 1.4.10's reflow width. Below 360 a tile may wrap or stand taller (STYLE_GUIDE,
	// "Design and verify at 360 first"), so this asserts only that nothing overflows: no tile
	// heights here.
	await page.setViewportSize({ width: 320, height: 900 });
	await page.goto(`/table/${gameID}`);
	const headers = page.locator('.sheet-header');
	await expect(headers).toHaveCount(3);
	for (let i = 0; i < 3; i++) await headers.nth(i).click();
	await expect(page.locator('.tile-grid')).toHaveCount(3);

	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
	);
	expect(overflow, 'sideways scroll at 320').toBeLessThanOrEqual(0);

	const cut = await page.locator('.tile-grid').evaluateAll((gs) =>
		gs.flatMap((g, gi) => {
			const box = g.getBoundingClientRect();
			return [...g.querySelectorAll<HTMLElement>('.choice-btn')].flatMap((t) => {
				const r = t.getBoundingClientRect();
				return r.left < box.left - 0.5 || r.right > box.right + 0.5 ? [`grid ${gi}: ${t.textContent!.trim()}`] : [];
			});
		}),
	);
	expect(cut, 'tiles outside their grid at 320').toEqual([]);

	for (const s of Object.values(seats)) await s.ctx.close();
});

test('ranking: the board above, the hand below, and a tie settled automatically', async ({ browser }) => {
	const { gameID, seats } = await openPrologue(browser);
	await claimTurns(gameID, seats, 9);
	const { alice, bob } = seats;
	expect(await step(gameID, seats)).toBe('declare_power');
	await Promise.all([alice.page.goto(`/table/${gameID}`), bob.page.goto(`/table/${gameID}`)]);

	// The title names the stage; the heading names the step. Nothing else does either.
	await expect(tableTitle(bob.page)).toHaveText('Prologue · Power ranking');
	await expect(stepHeading(bob.page)).toContainText('Spend ANY on Power');
	await expect(headings(bob.page)).toHaveCount(1);
	await expect(bob.page.locator('.prologue-view').getByRole('heading')).toHaveCount(0);
	// The rules are a shut disclosure above the cards.
	const rules = bob.page.getByRole('button', { name: 'How the rankings work' });
	await expect(rules).toHaveAttribute('aria-expanded', 'false');
	const hand = bob.page.locator('.hand-strip');
	expect((await rules.boundingBox())!.y).toBeLessThan((await hand.boundingBox())!.y);
	await expect(hand).toContainText("you don't end up needing come back to you");
	// No card weights anywhere on the screen.
	await expect(bob.page.locator('.weight')).toHaveCount(0);

	// ANY is spent as a count: one + puts one on Power, and the server keeps it across a reload. Then back
	// to none, so the rest of the test (bob and carol tied at zero) is unchanged.
	const count = hand.locator('.stepper-count');
	await expect(count).toHaveText('0');
	await expect(hand.getByRole('button', { name: 'Fewer ANY on Power' })).toBeDisabled();
	const saved = bob.page.waitForResponse(
		(r) => r.url().endsWith('/prologue/committed-hearts') && r.request().method() === 'POST',
	);
	await hand.getByRole('button', { name: 'More ANY on Power' }).click();
	await expect(count).toHaveText('1');
	await expect(hand).toContainText('3 ANY left');
	expect((await saved).ok()).toBeTruthy();
	await bob.page.reload();
	await expect(hand.locator('.stepper-count')).toHaveText('1');
	await hand.getByRole('button', { name: 'Fewer ANY on Power' }).click();
	await expect(hand.locator('.stepper-count')).toHaveText('0');
	// Two quick taps on the same +, with the server slow to answer: the broadcast of the first POST
	// arrives before the second tap is sent, and must not undo it. (It did: two taps ended as one.)
	await bob.page.route('**/prologue/committed-hearts', async (route) => {
		await new Promise((r) => setTimeout(r, 400));
		await route.continue();
	});
	const more = hand.getByRole('button', { name: 'More ANY on Power' });
	await more.click();
	await more.click();
	await expect(hand.locator('.stepper-count')).toHaveText('2');
	await bob.page.waitForTimeout(1500); // both POSTs, and every echo, have landed
	await expect(hand.locator('.stepper-count')).toHaveText('2');
	await bob.page.unroute('**/prologue/committed-hearts');
	await bob.page.reload();
	await expect(hand.locator('.stepper-count')).toHaveText('2');
	await hand.getByRole('button', { name: 'Fewer ANY on Power' }).click();
	await hand.getByRole('button', { name: 'Fewer ANY on Power' }).click();
	await expect(hand.locator('.stepper-count')).toHaveText('0');
	await bob.page.waitForTimeout(500);

	// Everyone marks done on Power. bob and carol have no Power cards, so they are tied at zero: nobody
	// is asked to order them. The ladder does, and the track moves on at once.
	for (const s of Object.values(seats)) {
		await s.ctx.request.post(`/api/tables/${gameID}/prologue/done`, { data: { track: 'power', done: true } });
	}
	await expect.poll(() => step(gameID, seats)).toBe('declare_knowledge');
	await expect(tableTitle(alice.page)).toHaveText('Prologue · Knowledge ranking');

	const ranks = await (await alice.ctx.request.get(`/api/tables/${gameID}/rankings`)).json();
	const power = ranks.rankings
		.filter((r: { category: string; player_id: number | null }) => r.category === 'power' && r.player_id != null)
		.sort((a: { rank: number }, b: { rank: number }) => a.rank - b.rank)
		.map((r: { player_id: number }) => r.player_id);
	// alice tops Power. The two tied at zero follow in the order the ladder gives (rungs 3 to 5): more
	// tile holdings, then fewer assets in all, then whoever finished their total first (their last
	// claim). Neither holds a Power card or has placed an ANY rank, so rungs 0 to 2 are level.
	const claims = (await (await alice.ctx.request.get(`/api/tables/${gameID}/prologue/sheets`)).json()).claims as {
		id: number;
		player_id: number;
	}[];
	const assets = (await (await alice.ctx.request.get(`/api/tables/${gameID}/assets`)).json()).assets as {
		owner_id: number;
		asset_type: string;
		is_main_character: boolean;
		linked_card_suit: string | null;
	}[];
	const standing = (pid: number) => {
		const mine = assets.filter((a) => a.owner_id === pid && !a.is_main_character);
		return {
			holdings: mine.filter((a) => a.asset_type === 'holding' && a.linked_card_suit == null).length,
			total: mine.length,
			finished: Math.max(...claims.filter((c) => c.player_id === pid).map((c) => c.id)),
		};
	};
	const tied = [bob.id, seats.carol.id].sort((x, y) => {
		const a = standing(x);
		const b = standing(y);
		return b.holdings - a.holdings || a.total - b.total || a.finished - b.finished;
	});
	expect(power).toEqual([alice.id, ...tied]);

	// The board shows all three on the Power column, the two with nothing marked "none".
	await alice.page.reload();
	await expect(alice.page.locator('.column').first().locator('.none-word')).toHaveCount(2);

	for (const s of Object.values(seats)) await s.ctx.close();
});

test('closing: the ask first, the recap under "I\'m ready", and Laws and Rumors open their tabs', async ({
	browser,
}) => {
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	expect((await ctx.request.post('/api/dev/login?username=alice')).ok()).toBeTruthy();
	const res = await ctx.request.post('/api/dev/seed', {
		data: { phase: 'prologue_closing', players: ['alice', 'bob', 'carol'] },
	});
	expect(res.ok()).toBeTruthy();
	const { game_id: gameID } = await res.json();
	track(gameID);
	const page = await ctx.newPage();
	await page.goto(`/table/${gameID}`);

	await expect(tableTitle(page)).toHaveText('Prologue · Closing');
	await expect(stepHeading(page)).toContainText('Get ready for the Main Event');
	await expect(headings(page)).toHaveCount(1);
	// The one sentence says what is outstanding; the old title, lede and ready roster are gone.
	await expect(page.getByText('One thing left before you can ready up: your court needs an extra peer.')).toBeVisible();
	await expect(page.getByText(/The Stage is Set\.|Ready roster/)).toHaveCount(0);

	// The recap is an overview of the Main Event, so it sits under the main button.
	const ready = page.getByRole('button', { name: "I'm ready" });
	const recap = page.getByText('The stage is set', { exact: true });
	expect((await recap.boundingBox())!.y).toBeGreaterThan((await ready.boundingBox())!.y);
	await expect(page.getByText('0 of 3 ready; the table moves on the moment all three of you are.')).toBeVisible();

	// A row per player, with the assets by type and a › to their retinue.
	const rows = page.locator('.recap-row');
	await expect(rows).toHaveCount(3);
	await expect(rows.first()).toContainText('You');
	await expect(rows.first().locator('.tally-count')).toHaveCount(4);
	await rows.first().click();
	await expect(page.getByRole('dialog')).toBeVisible();
	await page.keyboard.press('Escape');

	// Laws and Rumors: two › rows side by side, each opening its tab on the Public Record.
	const [laws, rumors] = await page.locator('.record-pair .record-row').all();
	const a = await laws.boundingBox();
	const b = await rumors.boundingBox();
	expect(a!.y).toBe(b!.y);
	expect(a!.x + a!.width).toBeLessThan(b!.x);
	await laws.click();
	const recordNav = page.getByRole('navigation', { name: 'Public Record' });
	await expect(
		page.getByRole('navigation', { name: 'Panes' }).getByRole('button', { name: /Public Record/ }),
	).toHaveAttribute('aria-current', 'page');
	await expect(recordNav.getByRole('button', { name: /Laws/ })).toHaveAttribute('aria-current', 'page');
	await openPane(page, 'Play');
	await page.locator('.record-pair .record-row').nth(1).click();
	await expect(recordNav.getByRole('button', { name: /Rumors/ })).toHaveAttribute('aria-current', 'page');

	await ctx.close();
});
