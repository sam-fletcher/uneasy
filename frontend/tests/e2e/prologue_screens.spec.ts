import { test, expect, type Browser, type Page } from './fixtures';
import { E2E } from './baseUrl';
import { cleanupGameAfterEach, expectHeading, openPane, stepHeading, tableTitle, visitTable } from './helpers';
import {
	claimTile,
	claimTurns,
	openPrologue as openTable,
	openSeededChoosing,
	seatPlayers,
	seedPrologueLastClaim,
	type Seat,
} from './helpers/prologue_claim';
import { shot } from './helpers/fadeAudit';
import { POINTS_VALUES as V } from '../../src/lib/prologue/pointsValues';

// The Prologue's screens, as the Round 8 boards drew them: one heading each (the
// table page's who-line and step heading), the title bar naming the stage, the
// board above the choice, and the closing's recap under "I'm ready". Everything
// is read at a phone's width. The claims are made over the API: the subject is
// what the screens say, not the claim form (prologue_claim.spec.ts has that).

const PHONE = { width: 375, height: 812 };
const track = cleanupGameAfterEach();

/** Three players at a Prologue table, each with their own browser context. */
const openPrologue = (browser: Browser) => openTable(browser, track, PHONE);
/** The same three players, mid-round from the dev seed (prologue_seeds.spec.ts says what each state is). */
const openSeeded = (browser: Browser, opts: { round?: number; claims?: number }) =>
	openSeededChoosing(browser, track, PHONE, opts);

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

	// Round 1 ends with the third claim: the list now says round 2, as the table's title bar does. This is the
	// change under test, so the claims are made here rather than by the seed (which opens round 2 already).
	await claimTurns(gameID, seats, 3);
	await openProfile();
	await expect(row).toContainText('Prologue · Round 2');
	await visitTable(bob.page, gameID);
	await expect(tableTitle(bob.page)).toHaveText('Prologue · Round 2');

	for (const s of Object.values(seats)) await s.ctx.close();
});

test('choosing: one heading, the status line, the rules above the categories', async ({ browser }) => {
	// Round 1 made by the seed, and alice's first claim of round 2: bob and carol still owe a claim.
	const { gameID, seats } = await openSeeded(browser, { round: 2, claims: 1 });
	const { alice, bob } = seats;
	await Promise.all([visitTable(alice.page, gameID), visitTable(bob.page, gameID)]);
	// The title bar names the round, not the stage (the profile list's row is the next test).
	await expect(tableTitle(bob.page)).toHaveText('Prologue · Round 2');

	// The one heading, as a player still to claim and as a watcher who has; no second line says whose move it is.
	await expectHeading(bob.page, 'Your move · also carol. Choose a tile');
	await expectHeading(alice.page, 'Waiting on bob and carol. Choose a tile');
	await expect(headings(bob.page)).toHaveCount(1);
	await expect(bob.page.getByText(/is\s+choosing|Your\s+turn/)).toHaveCount(0);

	// One height in every state: the mover's line and the watcher's copy of it sit in the same box,
	// so nothing under it moves when the round turns over.
	const statusHeight = async (p: Page) => (await p.locator('.choice-status').boundingBox())!.height;
	expect(await statusHeight(bob.page)).toBe(await statusHeight(alice.page));

	// The status line is the one instruction, as the mover's own screen says it: no round (the title
	// bar has it) and no count of tiles chosen. A watcher's is a grey copy of it, so it reads the same.
	for (const p of [bob.page, alice.page]) {
		await expect(p.locator('.status-line')).toHaveText('Claim one tile from any category.');
		await expect(p.getByText(/Round\s+\d\s+of\s+3|tiles\s+chosen/)).toHaveCount(0);
	}
	// On one line at 375px, level with the three pips beside it: one line of the type, and the pips
	// centred on it.
	const line = (await bob.page.locator('.status-line').boundingBox())!;
	expect(line.height).toBeLessThanOrEqual(22);
	const pips = (await bob.page.locator('.choice-status .choice-pip').first().boundingBox())!;
	expect(Math.abs(pips.y + pips.height / 2 - (line.y + line.height / 2))).toBeLessThanOrEqual(1);
	expect(pips.x).toBeGreaterThan(line.x + line.width - 1);

	// Order: the explainer and the Rankings row come before the three categories.
	const top = async (loc: ReturnType<Page['locator']>) => (await loc.boundingBox())!.y;
	const help = await top(bob.page.getByRole('button', { name: 'How the Prologue works' }));
	const standingY = await top(bob.page.getByRole('button', { name: /^Rankings Power/ }));
	const sheets = await top(bob.page.locator('.sheet-accordion'));
	expect(help).toBeLessThan(standingY);
	expect(standingY).toBeLessThan(sheets);

	// The three choices are tiles in miniature, never round.
	const pip = bob.page.locator('.choice-status .choice-pip').first();
	expect(await pip.evaluate((el) => getComputedStyle(el).borderRadius)).toBe('2px');
	const box = await pip.boundingBox();
	expect([box!.width, box!.height]).toEqual([12, 8]);

	// The Rankings row is a link to the title bar's sheet; its subtitle spells the tracks out in full, and it has
	// no strip of pips, since in a copy that would show the copied player's ranks.
	const rankings = bob.page.getByRole('button', { name: /^Rankings Power/ });
	await expect(rankings).toContainText('Rankings');
	await expect(rankings).toContainText('Power · Knowledge · Esteem');
	await expect(bob.page.locator('.mslot')).toHaveCount(0);
	await rankings.click();
	await expect(bob.page.getByRole('dialog').locator('.track-board')).toBeVisible();
	await bob.page.keyboard.press('Escape');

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
	// Round 2 open, nothing claimed in it: the seed's round 1 has Monarch claimed (alice) and The Consort open,
	// which is all this asserts.
	const { gameID, seats } = await openSeeded(browser, { round: 2, claims: 0 });
	const page = seats.bob.page;
	// 360 is the narrowest phone in the 360–440 band (docs/style/layout-widths.md: every layout promise holds
	// there); 456 puts the play column at its 440 cap.
	for (const width of [360, 456]) {
		await page.setViewportSize({ width, height: 900 });
		await visitTable(page, gameID);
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
	const { gameID, seats } = await openSeeded(browser, { round: 2, claims: 0 });
	const page = seats.bob.page;
	// 320 is WCAG 1.4.10's reflow width. Below 360 a tile may wrap or stand taller (docs/style/layout-widths.md,
	// "Design and verify at 360 first"), so this asserts only that nothing overflows: no tile
	// heights here.
	await page.setViewportSize({ width: 320, height: 900 });
	await visitTable(page, gameID);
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

test('the last claim ranks by points: straight to the closing, whose board draws every number', async ({ browser }) => {
	const { gameID, players } = await seedPrologueLastClaim(['alice', 'bob', 'carol']);
	track(gameID);
	const seats = await seatPlayers(browser, players, PHONE);
	const { alice, bob } = seats;
	await Promise.all([visitTable(alice.page, gameID), visitTable(bob.page, gameID)]);
	await expect(tableTitle(alice.page)).toHaveText('Prologue · Round 3');

	// bob has a category open and is scrolled to its foot as the closing takes the choosing's place.
	const view = bob.page.locator('.prologue-view');
	await bob.page.locator('.sheet-header').last().click();
	await view.evaluate((el) => (el.scrollTop = el.scrollHeight));
	expect(await view.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);

	// No declare, no spend: the claim ranks all three tracks and the game is at the closing.
	const sheets = await (await alice.ctx.request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const last = Object.values(seats).find((s) => s.id === sheets.current_player_id)!;
	await claimTile(last.ctx.request, gameID, last.id, 'hailing_from', 'The River Delta', 'last');
	expect(await step(gameID, seats)).toBe('closing');
	await expect(tableTitle(bob.page)).toHaveText('Prologue · Closing');
	await expect(stepHeading(bob.page)).toContainText('Get ready for the Main Event');
	await expect(headings(bob.page)).toHaveCount(1);
	await expect(bob.page.getByText(/Spend\s+ANY|ranking$/)).toHaveCount(0);
	// A new step opens at its top.
	expect(await view.evaluate((el) => el.scrollTop)).toBe(0);

	// The kept scores come from the server, never from this screen's guess: the same nine numbers as the
	// closing state, each drawn from 100.
	const state = await (await bob.ctx.request.get(`/api/tables/${gameID}/prologue/closing-state`)).json();
	expect(state.scores).toHaveLength(9);
	const board = bob.page.locator('.track-board').first();
	await expect(board.locator('.chip-num')).toHaveCount(9);
	const shown = await board
		.locator('.chip-num [data-points]')
		.evaluateAll((els) => els.map((e) => [Number(e.getAttribute('data-points')), Number(e.textContent)]));
	for (const [points, text] of shown) expect(text).toBe(V.boardBase + points);
	// bob's own numbers are the gold ones: one per track.
	await expect(board.locator('.chip-num.own')).toHaveCount(3);
	await shot(bob.page, 'closing-board-bob');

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
	await visitTable(page, gameID);

	await expect(tableTitle(page)).toHaveText('Prologue · Closing');
	await expect(stepHeading(page)).toContainText('Get ready for the Main Event');
	await expect(headings(page)).toHaveCount(1);
	// The one sentence says what is outstanding; the old title, lede and ready roster are gone.
	await expect(page.getByText('One thing left before you can ready up: your court needs an extra peer.')).toBeVisible();
	await expect(page.getByText(/The\s+Stage\s+is\s+Set\.|Ready\s+roster/)).toHaveCount(0);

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
