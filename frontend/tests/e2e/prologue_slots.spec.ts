import { test, expect, type Browser } from './fixtures';
import { cleanupGameAfterEach, openPane } from './helpers';
import { E2E } from './baseUrl';
import { expectedOutcomes } from './helpers/prologue_claim';
import { shot } from './helpers/fadeAudit';

// Make, take or ANY for each card of a tile (game/prologue_slots.go): the picker shows each slot's outcome
// before the claim; the claim sheet shows the table as it was when it opened and does not follow it, so a
// claim made after another player's changes a card is refused, and the refusal keeps what the player typed;
// and the chat says what the claim made, took and kept. Looked at 375px wide, in round 2.
// Round 1 is claimed over the API; the claim itself goes through the sheet.
//
// Set SHOTS_DIR to also write the screenshots the PR shows.

const PHONE = { width: 375, height: 812 };
const track = cleanupGameAfterEach();

type Card = { suit: string; value: string };
type Tile = { id: string; name: string; cards: Card[] };
const key = (c: Card) => `${c.suit}${c.value}`;
const shares = (a: Tile, b: Tile) => a.cards.some((c) => b.cards.some((d) => key(c) === key(d)));
const other = (t: Tile, c: Card) => t.cards.find((d) => key(d) !== key(c))!;

/**
 * The tiles the scene needs, found on the Hailing From sheet, which chains its tiles through their cards:
 *   mine   alice claims it in round 1, making both its cards, X and Y.
 *   take   shares X with `mine`; its other card Z is made in round 1 by bob (through `bobs`), so for alice
 *          in round 2 this tile is [ANY (X is hers), take (Z, held by bob since round 1)].
 *   make   shares Y with `mine`; its other card W is held by nobody: [ANY (Y), make (W)].
 *   later  the other tile that carries W: carol claims it in round 2, which makes W for her, so W becomes
 *          an ANY for alice and her open sheet for `make` goes stale.
 *   bobs   the other tile that carries Z: bob's round-1 claim.
 *   carols a tile alone: carol's round-1 claim.
 */
function findTiles(tiles: Tile[]) {
	for (const mine of tiles) {
		const [X, Y] = mine.cards;
		for (const take of tiles.filter((t) => t !== mine && t.cards.some((c) => key(c) === key(X)))) {
			for (const make of tiles.filter((t) => t !== mine && t !== take && t.cards.some((c) => key(c) === key(Y)))) {
				const Z = other(take, X);
				const W = other(make, Y);
				const bobs = tiles.find((t) => t !== take && t.cards.some((c) => key(c) === key(Z)));
				const later = tiles.find((t) => t !== make && t.cards.some((c) => key(c) === key(W)));
				if (!bobs || !later) continue;
				const used = [mine, take, make, bobs, later];
				if (new Set(used).size !== 5) continue;
				if (shares(bobs, mine) || shares(bobs, make) || shares(bobs, later)) continue;
				if (shares(later, mine) || shares(later, take)) continue;
				const carols = tiles.find((t) => !used.includes(t) && !used.some((u) => shares(t, u)));
				if (carols) return { mine, take, make, later, bobs, carols, X, Y, Z, W };
			}
		}
	}
	throw new Error('the Hailing From sheet has no tiles that fit the scene');
}

async function openPrologue(browser: Browser) {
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
	const ids = names.map((n) => players.find((p: { display_name: string }) => p.display_name === n).id as number);
	return { gameID: game.id as number, ctxs, ids };
}

test('make, take or ANY: the picker, the sheet, a stale refusal that keeps the text, and the chat lines', async ({
	browser,
}) => {
	test.setTimeout(120000);
	const { gameID, ctxs, ids } = await openPrologue(browser);
	const sheets = await (await ctxs[0].request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const hailing = sheets.sheets.find((s: { type: string }) => s.type === 'hailing_from');
	const t = findTiles(hailing.choices);

	const claimOver = async (who: number, tile: Tile) => {
		const req = ctxs[who].request;
		const res = await req.post(`/api/tables/${gameID}/prologue/choose`, {
			data: {
				sheet_type: 'hailing_from',
				tile_id: tile.id,
				asset_text: `Holdfast of ${tile.id}`,
				asset_marginalia: ['a note'],
				card_assets: tile.cards.map((c, j) => ({ suit: c.suit, value: c.value, text: `Card ${tile.id}.${j}` })),
				expected_outcomes: await expectedOutcomes(req, gameID, ids[who], tile),
			},
		});
		expect(res.ok(), await res.text()).toBeTruthy();
	};

	// Round 1.
	await claimOver(0, t.mine);
	await claimOver(1, t.bobs);
	await claimOver(2, t.carols);
	expect((await (await ctxs[0].request.get(`/api/tables/${gameID}/prologue/sheets`)).json()).round).toBe(2);

	const page = await ctxs[0].newPage();
	await page.goto(`/table/${gameID}`);
	await page.getByRole('button', { name: /^Hailing From/ }).click();
	const tile = (x: Tile) => page.locator(`[data-tile-key="hailing_from::${x.id}"]`);
	await expect(tile(t.take)).toBeVisible();

	// ── The picker: one tile of take and ANY, one of make and ANY. An ANY is the dashed square (no asset) then the word;
	//    a take is the take blue with the holder's shape; a make is its asset's icon and track code.
	const slots = (x: Tile) =>
		tile(x)
			.locator('.tile-slot')
			.evaluateAll((els) =>
				els.map((el) => ({
					text: el.textContent!.trim(),
					icon: el.querySelector('.type-icon') != null,
					glyph: el.querySelector('.no-asset-glyph') != null,
					take: el.querySelector('.track-code.take') != null,
					shape: el.querySelector('[data-shape]') != null,
				})),
			);
	const takeTile = await slots(t.take);
	expect(takeTile).toHaveLength(2);
	const anyIdx = takeTile.findIndex((s) => s.text === 'ANY');
	expect(anyIdx, 'the card alice holds is an ANY').toBeGreaterThanOrEqual(0);
	expect(takeTile[anyIdx]).toMatchObject({ icon: false, glyph: true, take: false, shape: false });
	expect(takeTile[1 - anyIdx]).toMatchObject({ icon: true, glyph: false, take: true, shape: true });
	const makeTile = await slots(t.make);
	const anyJdx = makeTile.findIndex((s) => s.text === 'ANY' && s.glyph);
	expect(anyJdx, 'the other card alice holds is an ANY').toBeGreaterThanOrEqual(0);
	expect(makeTile[1 - anyJdx]).toMatchObject({ icon: true, glyph: false, take: false, shape: false });
	await tile(t.take).scrollIntoViewIfNeeded();
	await shot(page, 'picker');

	// ── The detail rows of the take-and-ANY tile: the asset side says why nothing is made or taken (and
	//    never "an ANY" or "wild"), and every row's ranking side leads with the podium, then the track.
	await tile(t.take).click();
	const detail = page.locator('.choice-detail');
	await expect(detail).toBeVisible();
	const rows = detail.locator('.detail-card-row');
	await expect(rows).toHaveCount(2);
	await expect(rows.locator('.detail-podium')).toHaveCount(2);
	const noAsset = rows.filter({ has: page.locator('.no-asset-glyph') });
	await expect(noAsset).toHaveCount(1);
	await expect(noAsset).toContainText('You already hold');
	await expect(noAsset).toContainText('nothing to take');
	await expect(noAsset.locator('.detail-track')).toHaveText(/any track/i);
	await expect(detail).not.toContainText(/wild|an ANY/i);
	await detail.scrollIntoViewIfNeeded();
	await shot(page, 'picker-detail');

	// ── The claim sheet for the make-and-ANY tile: a name box for the make only, none for the ANY.
	await tile(t.make).click();
	await page.getByRole('button', { name: 'Claim this tile' }).click();
	const sheet = page.locator('.modal-sheet');
	await expect(sheet).toBeVisible();
	// The asset step, the make's step (both disclosures), and the ANY's plain row.
	await expect(sheet.locator('.step.disclosure')).toHaveCount(2);
	const anyRow = sheet.locator('.step.take');
	await expect(anyRow).toHaveCount(1);
	await expect(anyRow).toContainText('Nothing to take');
	await expect(anyRow).toContainText('You already hold');
	await expect(anyRow).not.toContainText(/wild|an ANY/i);
	await expect(anyRow.locator('input, textarea')).toHaveCount(0);
	await expect(anyRow.locator('.no-asset-glyph')).toHaveCount(1);
	await shot(page, 'claim-sheet-make-any');

	// Everything typed so far: the tile's own asset, and the make's name.
	await sheet.getByPlaceholder('Name your new asset…').fill('The Salt Road');
	await sheet.getByPlaceholder(/A description, a function/).fill('Worn smooth by carts');
	await sheet.locator('.step.disclosure').nth(1).getByRole('button').first().click();
	const makeName = sheet.getByPlaceholder(/^Name your (holding|resource|artifact|peer)$/);
	await makeName.fill('Granary of Hale');

	// ── Stale, through the real path: carol (her own browser) claims the other tile that carries W while
	//    alice's sheet is open. W was a make for alice; carol makes it, so for alice it is now an ANY.
	//    The sheet does not follow the table: nothing under alice's thumb changes, not the row, not her
	//    typing, not the example names. Only her Claim is refused.
	const examples = () => sheet.locator('.sp-example-text').allInnerTexts();
	const before = await examples();
	expect(before.length).toBeGreaterThan(0);
	await claimOver(2, t.later);
	await expect(tile(t.later)).toContainText('carol'); // carol's claim has reached alice's page
	await expect(sheet.locator('.step.disclosure')).toHaveCount(2); // the make is still a make
	await expect(sheet.locator('.step.take')).toHaveCount(1);
	await expect(makeName).toHaveValue('Granary of Hale');
	expect(await examples(), 'the examples are not reshuffled by carol claiming').toEqual(before);
	await page.getByRole('button', { name: /^Claim \(/ }).click();
	await expect(sheet.getByRole('alert')).toContainText('This tile changed while you were choosing.');
	// The sheet now shows the table as it is: the make has become an ANY. Nothing typed is gone.
	await expect(sheet.locator('.step.disclosure')).toHaveCount(1);
	await expect(sheet.locator('.step.take')).toHaveCount(2);
	await expect(sheet.getByPlaceholder('Name your new asset…')).toHaveValue('The Salt Road');
	await expect(sheet.getByPlaceholder(/A description, a function/)).toHaveValue('Worn smooth by carts');
	await shot(page, 'stale-refusal');
	expect((await (await ctxs[0].request.get(`/api/tables/${gameID}/prologue/sheets`)).json()).claims).toHaveLength(4);
	await sheet.locator('.action-btn.secondary', { hasText: 'Cancel' }).click();
	await expect(sheet).toHaveCount(0);
	// The picker now: the card carol made this round is an ANY for alice, on the tile where it was a make.
	await expect(tile(t.make).locator('.tile-slot').filter({ hasText: 'ANY' })).toHaveCount(2);
	await tile(t.make).scrollIntoViewIfNeeded();
	await expect(page.locator('.choice-detail')).toContainText('is new this round');
	await expect(page.locator('.choice-detail')).toContainText('nothing to take');
	await shot(page, 'picker-moved-this-round');

	// ── A claim that takes and keeps an ANY, through the sheet, and what the chat says of it.
	await tile(t.take).click();
	await page.getByRole('button', { name: 'Claim this tile' }).click();
	await expect(sheet.locator('.step.take')).toHaveCount(2);
	await sheet.getByPlaceholder('Name your new asset…').fill('The Old Mill');
	await sheet.getByPlaceholder(/A description, a function/).fill('Grinds nothing now');
	await page.getByRole('button', { name: /^Claim \(/ }).click();
	await expect(sheet).toHaveCount(0);

	await openPane(page, 'Chat');
	const lines = page.locator('.feed');
	await expect(lines).toContainText('gained a rank on ANY track, with no asset');
	await expect(lines).not.toContainText('wild');
	await expect(lines.locator('[data-code="prologue.slot_any"] .no-asset-glyph')).toHaveCount(1);
	const text = (await lines.innerText()).replace(/\s+/g, ' ');
	const at = (s: string) => text.lastIndexOf(s);
	// The claim's lines, in order: the tile's own asset, the take, then the ANY.
	expect(at('claimed')).toBeGreaterThan(-1);
	expect(at(' took ')).toBeGreaterThan(at('claimed'));
	expect(at('gained a rank on ANY track')).toBeGreaterThan(at(' took '));
	// The shot is of the claim's own lines, which are at the bottom of the feed.
	await page.getByText('gained a rank on ANY track').last().scrollIntoViewIfNeeded();
	await shot(page, 'chat-lines');

	for (const c of ctxs) await c.close();
});
