import { test, expect, expectFailedRequest, type Browser } from './fixtures';
import { cleanupGameAfterEach, openPane, visitTable, reloadTable } from './helpers';
import { E2E } from './baseUrl';
import { claimTile, completePeerSteps, openPrologue as openFreshPrologue } from './helpers/prologue_claim';
import { shot } from './helpers/fadeAudit';
import { readFileSync } from 'node:fs';
import { POINTS_VALUES as V } from '../../src/lib/prologue/pointsValues';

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
// The phrase the take question uses for a tile, pinned for every tile of the three sheets in takeFrames.json
// (src/lib/prologue/takeQuestion.ts; game/prologue_take_frames_test.go keeps the file in step with the sheets).
const FRAMES = JSON.parse(readFileSync('src/lib/prologue/takeFrames.json', 'utf8')) as {
	sheet: string;
	name: string;
	phrase: string;
}[];
const framed = (sheet: string, name: string) => FRAMES.find((f) => f.sheet === sheet && f.name === name)!.phrase;
const other = (t: Tile, c: Card) => t.cards.find((d) => key(d) !== key(c))!;

/**
 * The tiles the scene needs, found on the Hailing From sheet, which chains its tiles through their cards:
 *   mine   alice claims it in round 1, making both its cards, X and Y.
 *   take   shares X with `mine`; its other card Z is made in round 1 by bob (through `bobs`), so for alice
 *          in round 2 this tile is [ANY (X is hers), take (Z, held by bob since round 1)].
 *   make   shares Y with `mine`; its other card W is held by nobody: [ANY (Y), make (W)].
 *   later  the other tile that carries W: carol claims it in round 2, which makes W for her, so W becomes
 *          ANY for alice and her open sheet for `make` goes stale.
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

	const claimOver = (who: number, tile: Tile) =>
		claimTile(ctxs[who].request, gameID, ids[who], 'hailing_from', tile.name, tile.id);

	// Round 1.
	await claimOver(0, t.mine);
	await claimOver(1, t.bobs);
	await claimOver(2, t.carols);
	expect((await (await ctxs[0].request.get(`/api/tables/${gameID}/prologue/sheets`)).json()).round).toBe(2);

	const page = await ctxs[0].newPage();
	await visitTable(page, gameID);
	await page.getByRole('button', { name: /^Hailing From/ }).click();
	const tile = (x: Tile) => page.locator(`[data-tile-key="hailing_from::${x.id}"]`);
	await expect(tile(t.take)).toBeVisible();

	// ── The picker: one tile of take and ANY, one of make and ANY. An ANY is the no-asset dash then the word;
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
	// A slot with no asset reads ALL (it scores on every track); ANY stays on a heart's slot.
	const anyIdx = takeTile.findIndex((s) => s.text === 'ALL');
	expect(anyIdx, 'the card alice holds has no asset: ALL').toBeGreaterThanOrEqual(0);
	expect(takeTile[anyIdx]).toMatchObject({ icon: false, glyph: true, take: false, shape: false });
	expect(takeTile[1 - anyIdx]).toMatchObject({ icon: true, glyph: false, take: true, shape: true });
	const makeTile = await slots(t.make);
	const anyJdx = makeTile.findIndex((s) => s.text === 'ALL' && s.glyph);
	expect(anyJdx, 'the other card alice holds has no asset: ALL').toBeGreaterThanOrEqual(0);
	expect(makeTile[1 - anyJdx]).toMatchObject({ icon: true, glyph: false, take: false, shape: false });
	await tile(t.take).scrollIntoViewIfNeeded();
	await shot(page, 'picker');

	// ── The detail rows of the take-and-ANY tile: the asset side says why nothing is made or taken (and
	//    never "an ANY" or "wild"), and every row's ranking side leads with the podium, then the track.
	await tile(t.take).click();
	const detail = page.locator('.choice-detail');
	await expect(detail).toBeVisible();
	// The tile's own asset leads as a row of its own (prologue_score_updates.spec.ts); these are the card rows after it.
	const rows = detail.locator('.detail-card-row');
	await expect(rows).toHaveCount(3);
	await expect(rows.first()).toContainText(/An?\s+(artifact|holding|resource)\s+no\s+claim\s+can\s+take/);
	await expect(rows.locator('.detail-podium')).toHaveCount(3);
	const noAsset = rows.filter({ has: page.locator('.no-asset-glyph') });
	await expect(noAsset).toHaveCount(1);
	await expect(noAsset).toContainText('You already hold');
	await expect(noAsset).toContainText('nothing to take');
	// A card alice holds is no asset to claim: it scores the held value on every track (points.ts).
	await expect(noAsset.locator('.detail-track')).toHaveText(
		new RegExp(`\\+${V.noAssetSlot.held}\\s+ALL\\s+TRACKS`, 'i'),
	);
	await expect(detail).not.toContainText(/wild|an\s+ANY/i);
	await detail.scrollIntoViewIfNeeded();
	await shot(page, 'picker-detail');

	// ── The claim sheet for the make-and-ANY tile: a name box for the make only, none for the ANY.
	await tile(t.make).click();
	await page.getByRole('button', { name: 'Claim this tile' }).click();
	const sheet = page.locator('.modal-sheet');
	await expect(sheet).toBeVisible();
	// The asset step, the make's step (both disclosures), and the ANY plain row.
	await expect(sheet.locator('.step.disclosure')).toHaveCount(2);
	const anyRow = sheet.locator('.step.take');
	await expect(anyRow).toHaveCount(1);
	await expect(anyRow).toContainText('Nothing to take');
	await expect(anyRow).toContainText('You already hold');
	await expect(anyRow).not.toContainText(/wild|an\s+ANY/i);
	await expect(anyRow.locator('input, textarea')).toHaveCount(0);
	await expect(anyRow.locator('.no-asset-glyph')).toHaveCount(1);
	await shot(page, 'claim-sheet-make-any');

	// Everything typed so far: the tile's own asset, and the make's name.
	await sheet.getByPlaceholder('Name your new holding asset…').fill('The Salt Road');
	await sheet.getByPlaceholder(/A description, a function/).fill('Worn smooth by carts');
	await sheet.locator('.step.disclosure').nth(1).getByRole('button').first().click();
	// The make's own step: the tile's asset (a holding here) is named in a box worded the same way.
	const makeName = sheet
		.locator('.step.disclosure')
		.nth(1)
		.getByPlaceholder(/^Name your new (holding|resource|artifact|peer) asset…$/);
	await makeName.fill('Granary of Hale');

	// ── Stale, through the real path: carol (her own browser) claims the other tile that carries W while
	//    alice's sheet is open. W was a make for alice; carol makes it, so for alice it is now ANY.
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
	await completePeerSteps(sheet);
	expectFailedRequest({ status: 409, path: /\/api\/tables\/\d+\/prologue\/choose$/ });
	await page.getByRole('button', { name: /^Claim \(/ }).click();
	await expect(sheet.getByRole('alert')).toContainText('This tile changed while you were choosing.');
	// The sheet now shows the table as it is: the make has become ANY. Nothing typed is gone.
	await expect(sheet.locator('.step.disclosure')).toHaveCount(1);
	await expect(sheet.locator('.step.take')).toHaveCount(2);
	await expect(sheet.getByPlaceholder('Name your new holding asset…')).toHaveValue('The Salt Road');
	await expect(sheet.getByPlaceholder(/A description, a function/)).toHaveValue('Worn smooth by carts');
	await shot(page, 'stale-refusal');
	expect((await (await ctxs[0].request.get(`/api/tables/${gameID}/prologue/sheets`)).json()).claims).toHaveLength(4);
	await sheet.locator('.action-btn.secondary', { hasText: 'Close' }).click();
	await expect(sheet).toHaveCount(0);
	// The picker now: the card carol made this round is ANY for alice, on the tile where it was a make.
	await expect(tile(t.make).locator('.tile-slot').filter({ hasText: 'ALL' })).toHaveCount(2);
	await tile(t.make).scrollIntoViewIfNeeded();
	await expect(page.locator('.choice-detail')).toContainText('is new this round');
	await expect(page.locator('.choice-detail')).toContainText('nothing to take');
	await shot(page, 'picker-moved-this-round');

	// ── A claim that takes and keeps ANY, through the sheet, and what the chat says of it.
	await tile(t.take).click();
	await page.getByRole('button', { name: 'Claim this tile' }).click();
	// The ANY is a plain row; the take is a step of its own, which asks for the taker's note.
	await expect(sheet.locator('.step.take')).toHaveCount(1);
	await expect(sheet.locator('.step.disclosure')).toHaveCount(2);
	await sheet.getByPlaceholder('Name your new holding asset…').fill('The Old Mill');
	await sheet.getByPlaceholder(/A description, a function/).fill('Grinds nothing now');
	// A blocked Claim stays tappable, to say what is missing (aria-disabled, so the tap is forced).
	await page.getByRole('button', { name: /^Claim \(/ }).click({ force: true });
	await expect(sheet.getByText(/^Still\s+need:\s+.*bob's/)).toBeVisible(); // the note is required
	await sheet.locator('.step.disclosure').nth(1).getByRole('button').first().click();
	await sheet.getByRole('textbox', { name: /^Why does .* let you take/ }).fill('The mill-wheel was theirs to sell');
	await completePeerSteps(sheet);
	await page.getByRole('button', { name: /^Claim \(/ }).click();
	await expect(sheet).toHaveCount(0);

	await openPane(page, 'Chat');
	const lines = page.locator('.feed');
	// The slot alice already holds scores the held value on every track (the owner's wording, 2026-12-10).
	await expect(lines).toContainText(`gained no other asset, and ${V.noAssetSlot.held} on every track`);
	await expect(lines).not.toContainText(/wild|gained\s+ANY/);
	await expect(lines.locator('[data-code="prologue.slot_any"] .no-asset-glyph')).toHaveCount(1);
	const text = (await lines.innerText()).replace(/\s+/g, ' ');
	const at = (s: string) => text.lastIndexOf(s);
	// The claim's lines, in order: the tile's own asset, the take, the take's note, then the ANY.
	expect(at('claimed')).toBeGreaterThan(-1);
	expect(at(' took ')).toBeGreaterThan(at('claimed'));
	expect(at('The mill-wheel was theirs to sell')).toBeGreaterThan(at(' took '));
	expect(at('gained no other asset')).toBeGreaterThan(at('The mill-wheel was theirs to sell'));
	// The shot is of the claim's own lines, which are at the bottom of the feed.
	await page.getByText('gained no other asset').last().scrollIntoViewIfNeeded();
	await shot(page, 'chat-lines');

	for (const c of ctxs) await c.close();
});

/**
 * The take's note, and the room kept on card assets for takes (game/prologue_marginalia_cap.go).
 *   TM     the tile alice claims in round 2: cards [Z, W]. Z was made by bob in round 1 (through `bobs`), so it is a
 *          take for alice. W is held by nobody, a make, until carol claims it through `later` while alice's sheet is open.
 *   mine   alice's round-1 claim, which makes her two card assets.
 *   carols carol's round-1 claim.
 *   spare  bob's round-2 claim, which ends round 2.
 */
function findTakeScene(tiles: Tile[]) {
	for (const tm of tiles) {
		for (const bobs of tiles.filter((t) => t !== tm && shares(t, tm))) {
			const Z = tm.cards.find((c) => bobs.cards.some((d) => key(d) === key(c)))!;
			const W = other(tm, Z);
			const later = tiles.find((t) => t !== tm && t !== bobs && t.cards.some((c) => key(c) === key(W)));
			if (!later || shares(later, bobs)) continue;
			const used = [tm, bobs, later];
			const free = tiles.filter((t) => !used.some((u) => shares(t, u)));
			const [mine, carols, spare] = free.filter((t, i) => free.slice(0, i).every((u) => !shares(t, u)));
			if (spare) return { tm, bobs, later, mine, carols, spare, Z, W };
		}
	}
	throw new Error('the Hailing From sheet has no tiles that fit the take scene');
}

test('a take asks for a note, the claim keeps it, and a card asset keeps room for takes', async ({ browser }) => {
	test.setTimeout(150000);
	const { gameID, ctxs, ids } = await openPrologue(browser);
	const sheets = await (await ctxs[0].request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const hailing = sheets.sheets.find((s: { type: string }) => s.type === 'hailing_from');
	const t = findTakeScene(hailing.choices);

	const claimOver = (who: number, tile: Tile) =>
		claimTile(ctxs[who].request, gameID, ids[who], 'hailing_from', tile.name, tile.id);
	const roundOf = async () =>
		(await (await ctxs[0].request.get(`/api/tables/${gameID}/prologue/sheets`)).json()).round as number;

	// Round 1.
	await claimOver(0, t.mine);
	await claimOver(1, t.bobs);
	await claimOver(2, t.carols);
	expect(await roundOf()).toBe(2);

	// Alice's card asset from round 1 takes two notes of her own and no third until round 3.
	const mineAsset = async () => {
		const { assets } = await (await ctxs[0].request.get(`/api/tables/${gameID}/assets`)).json();
		return assets.find(
			(a: { owner_id: number; linked_card_suit: string | null }) => a.owner_id === ids[0] && a.linked_card_suit,
		) as { id: number; name: string };
	};
	const card = await mineAsset();
	const addNote = (text: string) => ctxs[0].request.post(`/api/assets/${card.id}/marginalia`, { data: { text } });
	// A made peer already holds its serving marginalia, which counts toward the room: it is the
	// asset's first, so it leaves one place fewer of the two.
	const owned = await (await ctxs[0].request.get(`/api/tables/${gameID}/assets`)).json();
	const held = (owned.assets.find((a: { id: number }) => a.id === card.id)?.marginalia ?? []).length;
	for (let i = 0; i < 2 - held; i++) expect((await addNote(`A thing said of it, ${i}`)).status()).toBe(201);
	const refused = await addNote('A third, too soon');
	expect(refused.status()).toBe(409);
	expect(await refused.text()).toContain('Room kept for the story of a take: opens in round 3');

	const page = await ctxs[0].newPage();
	await visitTable(page, gameID);
	const openRetinue = async () => {
		await page.getByRole('button', { name: /^View alice's retinue/ }).click();
		const dialog = page.getByRole('dialog');
		await expect(dialog.locator('.sheet-title')).toBeVisible();
		await dialog.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
		return dialog;
	};

	// ── The retinue in round 2: the card asset at its cap shows the "+" blocked, with the reason.
	let retinue = await openRetinue();
	const cardRow = retinue.locator(`#asset-card-${card.id}`);
	await cardRow.getByRole('button').first().click();
	const blocked = cardRow.locator('.card-line.add.blocked');
	await expect(blocked).toContainText('Room kept for the story of a take: opens in round 3');
	await expect(blocked.locator('[aria-disabled="true"]')).toHaveCount(1);
	await expect(cardRow.getByRole('button', { name: /Add a marginalia/ })).toHaveCount(0);
	// A tile asset is not capped: its "+" is a plain one.
	const tileAsset = retinue.locator('.asset-item').filter({ hasText: `${t.mine.name} Holdfast ${t.mine.id}` });
	await tileAsset.getByRole('button').first().click();
	await expect(tileAsset.getByRole('button', { name: /Add a marginalia/ })).toHaveCount(1);
	await cardRow.scrollIntoViewIfNeeded();
	await shot(page, 'retinue-blocked-round-2');
	await page.keyboard.press('Escape');
	await expect(retinue).toHaveCount(0);

	// ── The claim sheet for the tile with a take.
	await page.getByRole('button', { name: /^Hailing From/ }).click();
	await page.locator(`[data-tile-key="hailing_from::${t.tm.id}"]`).click();
	await page.getByRole('button', { name: 'Claim this tile' }).click();
	const sheet = page.locator('.modal-sheet');
	await expect(sheet).toBeVisible();
	// The asset, the take (a step of its own now) and the make; no plain row.
	await expect(sheet.locator('.step.disclosure')).toHaveCount(3);
	await expect(sheet.locator('.step.take')).toHaveCount(0);
	await sheet.getByPlaceholder('Name your new holding asset…').fill('The Salt Road');
	await sheet.getByPlaceholder(/A description, a function/).fill('Worn smooth by carts');
	const takeStep = sheet.locator('.step.disclosure').filter({ hasText: "bob's" });
	await takeStep.getByRole('button').first().click();
	const note = sheet.getByRole('textbox', { name: /^Why does .* let you take/ });
	// The question is filled in for this pair: the tile, the asset taken and its holder.
	const prompt = (await takeStep.locator('.note-prompt').innerText()).replace(/\s+/g, ' ');
	expect(prompt).toContain(`Why does ${framed('hailing_from', t.tm.name)} let you take Card ${t.bobs.id}.`);
	expect(prompt).toMatch(/from .*bob ?\?$/);
	await expect(takeStep.locator('.note-prompt .asset-name')).toHaveCount(1);
	await expect(takeStep.locator('.note-prompt .player-name')).toHaveCount(1);
	// No suggestions and no reroll on a take.
	await expect(takeStep.locator('.sp-example-text')).toHaveCount(0);
	await expect(takeStep.getByRole('button', { name: /another|reroll|shuffle/i })).toHaveCount(0);
	// Claim waits for the note (and the make's name): tapping it says what is missing.
	await page.getByRole('button', { name: /^Claim \(/ }).click({ force: true });
	await expect(sheet.getByText(/^Still\s+need:\s+.*bob's/)).toBeVisible();
	await expect(page.getByRole('button', { name: /^Claim \(/ })).toHaveAttribute('aria-disabled', 'true');
	await shot(page, 'claim-sheet-take-note');
	await note.fill('The pass was theirs to sell');
	await sheet.locator('.step.disclosure').last().getByRole('button').first().click();
	const makeName = sheet
		.locator('.step.disclosure')
		.last()
		.getByPlaceholder(/^Name your new (holding|resource|artifact|peer) asset…$/);
	await makeName.fill('Granary of Hale');

	// ── Stale, through the real path: carol claims the other tile that carries W. The sheet does not follow
	//    it; alice's Claim is refused, and the take's note stays where she wrote it.
	await claimOver(2, t.later);
	await expect(page.locator(`[data-tile-key="hailing_from::${t.later.id}"]`)).toContainText('carol');
	await completePeerSteps(sheet);
	expectFailedRequest({ status: 409, path: /\/api\/tables\/\d+\/prologue\/choose$/ });
	await page.getByRole('button', { name: /^Claim \(/ }).click();
	await expect(sheet.getByRole('alert')).toContainText('This tile changed while you were choosing.');
	// The make is now ANY (a plain row); the take is still a take, with its note.
	await expect(sheet.locator('.step.take')).toHaveCount(1);
	await expect(sheet.locator('.step.disclosure')).toHaveCount(2);
	await expect(takeStep.locator('textarea')).toHaveValue('The pass was theirs to sell');
	// Open the take's step: the note is still where she wrote it.
	await takeStep.getByRole('button').first().click();
	await expect(takeStep.locator('textarea')).toBeVisible();
	await shot(page, 'stale-refusal-take-note');

	// ── Claim again, and the chat: the tile's line, the took line, its note straight after, then the ANY.
	await completePeerSteps(sheet);
	await page.getByRole('button', { name: /^Claim \(/ }).click();
	await expect(sheet).toHaveCount(0);
	await openPane(page, 'Chat');
	const lines = page.locator('.feed');
	// W was made by carol this round, so the slot scores the moved value on every track.
	await expect(lines).toContainText(`gained no other asset, and ${V.noAssetSlot.moved} on every track`);
	const text = (await lines.innerText()).replace(/\s+/g, ' ');
	const at = (s: string) => text.lastIndexOf(s);
	expect(at(' took ')).toBeGreaterThan(at('claimed'));
	expect(at('The pass was theirs to sell')).toBeGreaterThan(at(' took '));
	expect(at('gained no other asset')).toBeGreaterThan(at('The pass was theirs to sell'));
	expect(text.slice(at(' took '), at('The pass was theirs to sell'))).not.toMatch(/gained|claimed/);
	await page.getByText('gained no other asset').last().scrollIntoViewIfNeeded();
	await shot(page, 'chat-lines-take-note');

	// The take's note is on the taken asset, now alice's, at the first open position.
	const { assets } = await (await ctxs[0].request.get(`/api/tables/${gameID}/assets`)).json();
	const taken = assets.find(
		(a: { owner_id: number; name: string }) =>
			a.name === `Card ${t.bobs.id}.${t.bobs.cards.findIndex((c) => key(c) === key(t.Z))}`,
	);
	expect(taken.owner_id).toBe(ids[0]);
	// The take's note comes after anything its maker wrote: a made peer's serving marginalia is its first,
	// and the taker adds only the take's own (no second serving marginalia), so a peer holds two.
	const texts = taken.marginalia.map((m: { text: string }) => m.text);
	expect(texts.at(-1)).toBe('The pass was theirs to sell');
	expect(texts).toHaveLength(t.Z.suit === 'H' ? 2 : 1);

	// ── Round 3 (bob's claim ends round 2): the third note opens, a fourth waits for the end of the rounds.
	await claimOver(1, t.spare);
	expect(await roundOf()).toBe(3);
	expect((await addNote('The third, in round 3')).status()).toBe(201);
	const full = await addNote('A fourth, too soon');
	expect(full.status()).toBe(409);
	expect(await full.text()).toContain('opens when the rounds end');
	await reloadTable(page);
	retinue = await openRetinue();
	await retinue.locator(`#asset-card-${card.id}`).getByRole('button').first().click();
	await expect(retinue.locator(`#asset-card-${card.id} .card-line.add.blocked`)).toContainText(
		'Room kept for the story of a take: opens when the rounds end',
	);
	await retinue.locator(`#asset-card-${card.id}`).scrollIntoViewIfNeeded();
	await shot(page, 'retinue-blocked-until-rounds-end');

	for (const c of ctxs) await c.close();
});

type SheetTiles = { type: string; choices: Tile[] };

/**
 * A take on the sheet `target`, found across all three sheets:
 *   take   a tile of `target` that shares a card Z with `bobs`, so Z is a take for alice in round 2;
 *   bobs   a tile of any sheet: bob's round-1 claim, which makes Z;
 *   mine, carols   two Hailing From tiles that share nothing with each other or with the two above: alice's
 *          and carol's round-1 claims.
 */
function findTakeOn(sheets: SheetTiles[], target: string) {
	const all = sheets.flatMap((s) => s.choices.map((tile) => ({ sheet: s.type, tile })));
	const hailing = sheets.find((s) => s.type === 'hailing_from')!.choices;
	for (const take of sheets.find((s) => s.type === target)!.choices) {
		for (const bobs of all.filter((x) => x.tile !== take && shares(x.tile, take))) {
			const free = hailing.filter((h) => !shares(h, take) && !shares(h, bobs.tile));
			const [mine, carols] = free.filter((h, i) => free.slice(0, i).every((u) => !shares(h, u)));
			if (carols) return { take, bobs, mine, carols };
		}
	}
	throw new Error(`no take scene on the ${target} sheet`);
}

for (const [target, button] of [
	['titles', /^Titles/],
	['hailing_from', /^Hailing From/],
	['laws_rumors', /^Laws & Rumors/],
] as const) {
	test(`the take question names a ${target} tile in its own frame`, async ({ browser }) => {
		test.setTimeout(120000);
		const { gameID, ctxs, ids } = await openPrologue(browser);
		const { sheets } = await (await ctxs[0].request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
		const t = findTakeOn(sheets, target);

		const claimOver = (who: number, sheetType: string, tile: Tile) =>
			claimTile(ctxs[who].request, gameID, ids[who], sheetType, tile.name, tile.id);
		await claimOver(0, 'hailing_from', t.mine);
		await claimOver(1, t.bobs.sheet, t.bobs.tile);
		await claimOver(2, 'hailing_from', t.carols);

		const page = await ctxs[0].newPage();
		await visitTable(page, gameID);
		await page.getByRole('button', { name: button }).click();
		await page.locator(`[data-tile-key="${target}::${t.take.id}"]`).click();
		await page.getByRole('button', { name: 'Claim this tile' }).click();
		const sheet = page.locator('.modal-sheet');
		const takeStep = sheet.locator('.step.disclosure').filter({ hasText: "bob's" });
		await takeStep.getByRole('button').first().click();

		// "Why does <the phrase> let you take <asset> from <holder>?", the phrase one frame for the sheet.
		const phrase = framed(target, t.take.name);
		const prompt = (await takeStep.locator('.note-prompt').innerText()).replace(/\s+/g, ' ');
		expect(prompt).toContain(`Why does ${phrase} let you take `);
		// The tile's part is in the gold of the sheet's own title; the frame word is not.
		const tilePart = takeStep.locator('.note-tile');
		await expect(tilePart).toHaveText(phrase.replace(/^(being|growing up) /, ''));
		const gold = await sheet.locator('h3').evaluate((el) => getComputedStyle(el).color);
		expect(await tilePart.evaluate((el) => getComputedStyle(el).color)).toBe(gold);
		await shot(page, `take-question-${target}`);
		for (const c of ctxs) await c.close();
	});
}

// A claim refused because another player claimed the very tile (409): the refusal's refresh puts the tile in the
// claim list, and the sheet must then say so and stop offering Claim, rather than meeting the same 409 on every
// tap (ClaimSheet.tileTaken). The stale refusal above, where the tile is still free, is the other half.
test('a sheet whose tile was claimed by someone else says so and turns Claim off', async ({ browser }) => {
	const { gameID, seats } = await openFreshPrologue(browser, track, PHONE, ['alice', 'bob']);
	const alice = seats.alice;
	const bob = seats.bob;
	await visitTable(alice.page, gameID);

	const sheets = await (await alice.ctx.request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const sheet = sheets.sheets.find((s: { type: string }) => s.type === 'hailing_from');
	const choice = sheet.choices[0];
	await alice.page.getByRole('button', { name: new RegExp(`^${sheet.display_name}`) }).click();
	const tile = alice.page.locator(`[data-tile-key="hailing_from::${choice.id}"]`);
	await tile.click();
	await alice.page.getByRole('button', { name: 'Claim this tile' }).click();

	const modal = alice.page.locator('.modal-sheet');
	await expect(modal).toBeVisible();
	await modal.getByPlaceholder('Name your new holding asset…').fill('The Salt Road');
	await modal.getByPlaceholder(/A description, a function/).fill('Worn smooth by carts');
	const steps = modal.locator('.step.disclosure');
	for (let i = 1; i < (await steps.count()); i++) {
		const step = steps.nth(i);
		await step.getByRole('button').first().click();
		const name = step.getByPlaceholder(/^Name your new (holding|resource|artifact|peer) asset…$/);
		if ((await name.count()) > 0) await name.fill(`Granary ${i}`);
	}
	await completePeerSteps(modal);

	// bob claims the tile alice is looking at, from his own browser.
	await claimTile(bob.ctx.request, gameID, bob.id, 'hailing_from', choice.name, 'bobs');
	await expect(tile).toContainText('bob'); // his claim has reached alice's page

	const claim = alice.page.getByRole('button', { name: /^Claim \(/ });
	expectFailedRequest({ status: 409, path: /\/api\/tables\/\d+\/prologue\/choose$/ });
	await claim.click();
	await expect(modal.getByRole('alert')).toContainText('claimed by another player');
	await expect(claim).toHaveAttribute('aria-disabled', 'true');

	// Another tap sends nothing: the claim list stays at bob's one claim.
	const tapped: string[] = [];
	alice.page.on('request', (r) => {
		if (r.method() === 'POST' && r.url().endsWith('/prologue/choose')) tapped.push(r.url());
	});
	await claim.click({ force: true }); // aria-disabled, so Playwright would wait forever without force
	await alice.page.waitForTimeout(400);
	expect(tapped).toEqual([]);

	await alice.ctx.close();
	await bob.ctx.close();
});
