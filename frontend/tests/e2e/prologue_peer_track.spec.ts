import { test, expect, type Browser, type Page } from './fixtures';
import { cleanupGameAfterEach, openPane, visitTable } from './helpers';
import { E2E } from './baseUrl';
import { claimTile, openClaims } from './helpers/prologue_claim';
import { shot } from './helpers/fadeAudit';
import { POINTS_VALUES as V } from '../../src/lib/prologue/pointsValues';

// A peer's track on the claim sheet (owner, 2026-12-10, the Prologue points board): a heart that a claim
// makes or takes is a peer, its gainer picks the track it serves on, everyone else learns it when the round
// ends, and a made peer also gets a marginalia. Looked at 375px wide. Alice claims through the sheet; the
// others over the API.
//
// Set SHOTS_DIR to also write the screenshots the PR shows.

const PHONE = { width: 375, height: 812 };
const track = cleanupGameAfterEach();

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

type CardRow = { card_suit: string; card_value: string; player_id: number; peer_track: string | null };
const cardsOf = async (ctx: { request: Page['request'] }, gameID: number) =>
	((await (await ctx.request.get(`/api/tables/${gameID}/prologue/cards`)).json()).cards as CardRow[]) ?? [];
const row = (cards: CardRow[], suit: string, value: string) =>
	cards.find((c) => c.card_suit === suit && c.card_value === value);

/** Open a tile's claim sheet from the Hailing From grid. */
async function openClaim(page: Page, tileID: string) {
	await page.getByRole('button', { name: /^Hailing From/ }).click();
	await page.locator(`[data-tile-key="hailing_from::${tileID}"]`).click();
	await page.getByRole('button', { name: 'Claim this tile' }).click();
	const sheet = page.locator('.modal-sheet');
	await expect(sheet).toBeVisible();
	await sheet.getByPlaceholder('Name your new holding asset…').fill('The Old Port');
	await sheet.getByPlaceholder(/A description, a function/).fill('Gulls on every post');
	return sheet;
}

test('a peer’s track: the sheet asks, the claimer sees it, everyone else learns it when the round ends', async ({
	browser,
}) => {
	test.setTimeout(150000);
	const { gameID, ctxs, ids } = await openPrologue(browser);
	const over = (who: number, sheetType: string, name: string, n: string) =>
		claimTile(ctxs[who].request, gameID, ids[who], sheetType, name, n);
	const page = await ctxs[0].newPage();
	await visitTable(page, gameID);

	// ── Round 1: alice makes a peer (the K of hearts) and a resource through In the Capital.
	const sheet = await openClaim(page, 'capital');
	const peerStep = sheet.locator('.step.disclosure').filter({ has: page.locator('.peer-pick') });
	await expect(peerStep).toHaveCount(1);
	await peerStep.locator('.step-header').click();
	await peerStep.getByPlaceholder(/^Name your new peer asset…$/).fill('Brother Aldric');
	// Before a pick: the sentence and three chips, the padlock line, and no marginalia box.
	await expect(peerStep.locator('.peer-pick')).toContainText('Brother Aldric serves you in…');
	await expect(peerStep.getByRole('button', { name: /^(Power|Knowledge|Esteem)$/ })).toHaveCount(3);
	await expect(peerStep.locator('.peer-pick')).toContainText(
		'Only you see the track until round 1 ends. The marginalia shows at once.',
	);
	await expect(peerStep.locator('.peer-pick textarea')).toHaveCount(0);
	await peerStep.scrollIntoViewIfNeeded();
	await shot(page, 'peer-make-before-pick');
	// The claim is not ready: the peer has no track, and tapping Claim says so.
	await page.getByRole('button', { name: /^Claim \(/ }).click({ force: true });
	await expect(sheet.getByText(/^Still\s+need:\s+/)).toBeVisible();
	// A pick: the box appears with that track's placeholder, and its question names the track.
	await peerStep.getByRole('button', { name: 'Esteem', exact: true }).click();
	const box = peerStep.getByRole('textbox', { name: /^How does/ });
	await expect(box).toHaveAttribute('placeholder', 'Sings your praises at every feast…');
	await expect(peerStep.locator('.peer-pick')).toContainText('How does Brother Aldric serve you in Esteem?');
	await expect(peerStep.locator('.peer-pick')).toContainText('Adds 1 marginalia to Brother Aldric.');
	await shot(page, 'peer-make-esteem');
	await peerStep.getByRole('button', { name: 'Power', exact: true }).click();
	await expect(box).toHaveAttribute('placeholder', 'Keeps the garrison loyal to you…');
	await peerStep.getByRole('button', { name: 'Esteem', exact: true }).click();
	await box.fill('Sings of the harbour at every feast');
	// The other card is a resource, with no track to ask.
	const rest = sheet.locator('.step.disclosure').filter({ hasNot: page.locator('.peer-pick') });
	await rest.last().locator('.step-header').click();
	await rest
		.last()
		.getByPlaceholder(/^Name your new resource asset…$/)
		.fill('The Customs House');
	await expect(page.getByRole('button', { name: /^Claim \(3 of 3 done\)/ })).toHaveAttribute('aria-disabled', 'false');
	await page.getByRole('button', { name: /^Claim \(/ }).click();
	await expect(sheet).toHaveCount(0);

	// The claimer's own pick survived their own broadcast echo, and the table cannot read it yet.
	await expect.poll(async () => row(await cardsOf(ctxs[0], gameID), 'H', 'K')?.peer_track).toBe('esteem');
	const bobsView = row(await cardsOf(ctxs[1], gameID), 'H', 'K');
	expect(bobsView, 'bob sees the card and its holder').toBeTruthy();
	expect(bobsView!.player_id).toBe(ids[0]);
	expect(bobsView!.peer_track, 'but not its track, while the round is open').toBeNull();
	await openPane(page, 'Chat');
	const feed = page.locator('.feed');
	await openClaims(feed);
	await expect(feed).toContainText('Brother Aldric');
	await expect(feed).not.toContainText(/serves\s+.*\s+in\s+Esteem/);
	await shot(page, 'log-after-peer-claim');

	// ── The round's last claim reveals every pick made in it, in one line.
	await over(1, 'hailing_from', 'The Plains', 'bob1');
	await over(2, 'hailing_from', 'In the Woods', 'carol1');
	// The next round opens with its own boundary, after the reveal.
	await expect(feed.locator('[data-code="prologue.round_started"]')).toHaveText('Round 2');
	await expect(feed).toContainText(/Brother\s+Aldric\s+serves\s+.*alice.*\s+in\s+Esteem/);
	await expect(feed.locator('[data-code="prologue.round_ended"]')).toHaveCount(1);
	expect(row(await cardsOf(ctxs[1], gameID), 'H', 'K')!.peer_track, 'public once the round has ended').toBe('esteem');
	await feed.locator('[data-code="prologue.round_ended"]').scrollIntoViewIfNeeded();
	await shot(page, 'log-round-end-reveal');
	for (const c of ctxs) await c.close();
});

test('a take of a peer, a two-heart tile, and a slot with no asset (ALL)', async ({ browser }) => {
	test.setTimeout(150000);
	const { gameID, ctxs, ids } = await openPrologue(browser);
	const over = (who: number, name: string, n: string) =>
		claimTile(ctxs[who].request, gameID, ids[who], 'hailing_from', name, n);
	// Round 1: alice makes the K of hearts and the K of diamonds; bob and carol claim tiles that touch neither.
	await over(0, 'In the Capital', 'alice0');
	await over(1, 'The Plains', 'bob0');
	await over(2, 'In the Mountains', 'carol0');

	const page = await ctxs[1].newPage();
	await visitTable(page, gameID);
	// A slot with no asset reads ALL on the tile: alice's picker for The Frozen Lands would, and for bob it
	// is the K of diamonds that alice made in round 1, so a take. Bob looks at A Place Far Away instead:
	// the K of hearts is a take, the Q of hearts a make, and both are peers.
	await page.getByRole('button', { name: /^Hailing From/ }).click();
	await page.locator('[data-tile-key="hailing_from::far_away"]').scrollIntoViewIfNeeded();
	await shot(page, 'tile-grid-hearts');
	await page.locator('[data-tile-key="hailing_from::far_away"]').click();
	await page.getByRole('button', { name: 'Claim this tile' }).click();
	const sheet = page.locator('.modal-sheet');
	await sheet.getByPlaceholder('Name your new holding asset…').fill('Beyond the Pass');
	await sheet.getByPlaceholder(/A description, a function/).fill('Far from everyone');
	const peers = sheet.locator('.step.disclosure').filter({ has: page.locator('.peer-pick') });
	await expect(peers, 'two peer steps').toHaveCount(2);

	// The take first: its question, the new hint, then the chips.
	const take = peers.first();
	await take.locator('.step-header').click();
	await expect(take.locator('.note-prompt')).toContainText('let you take');
	await expect(take).toContainText('Adds 1 marginalia to');
	await expect(take.locator('.peer-pick')).toContainText('serves you in…');
	await expect(take.locator('.peer-pick')).toContainText('Only you see the track until round 2 ends.');
	await expect(take.locator('.peer-pick')).not.toContainText('The marginalia shows at once');
	await expect(take.locator('.peer-pick textarea')).toHaveCount(0); // no second marginalia on a take
	await take.getByRole('textbox').first().fill('The pass was theirs to sell');
	await take.getByRole('button', { name: 'Power', exact: true }).click();
	await take.scrollIntoViewIfNeeded();
	await shot(page, 'peer-take');

	// The made peer next.
	const made = peers.last();
	await made.locator('.step-header').click();
	await made.getByPlaceholder(/^Name your new peer asset…$/).fill('Lady Joan');
	await made.getByRole('button', { name: 'Knowledge', exact: true }).click();
	await expect(made.getByRole('textbox', { name: /^How does/ })).toHaveAttribute(
		'placeholder',
		'Reads every letter before it is sealed…',
	);
	await made.getByRole('textbox', { name: /^How does/ }).fill('Reads every letter at the pass');
	await made.scrollIntoViewIfNeeded();
	await shot(page, 'peer-two-hearts');
	await page.getByRole('button', { name: /^Claim \(/ }).click();
	await expect(sheet).toHaveCount(0);

	// Alice looks at The Frozen Lands: she holds the K of diamonds, so that slot has no asset and reads ALL.
	const alice = await ctxs[0].newPage();
	await visitTable(alice, gameID);
	await alice.getByRole('button', { name: /^Hailing From/ }).click();
	const frozen = alice.locator('[data-tile-key="hailing_from::frozen_lands"]');
	await expect(frozen.locator('.tile-slot').filter({ hasText: 'ALL' })).toHaveCount(1);
	await expect(frozen.locator('.tile-slot').filter({ hasText: 'ANY' })).toHaveCount(0);
	await frozen.scrollIntoViewIfNeeded();
	await shot(alice, 'tile-grid-all');

	// Alice claims it, then carol: carol's claim ends round 2 and reveals both of bob's peers.
	await claimTile(ctxs[0].request, gameID, ids[0], 'hailing_from', 'The Frozen Lands', 'alice1');
	await claimTile(ctxs[2].request, gameID, ids[2], 'hailing_from', 'Upon the Cliffs', 'carol1');
	await openPane(page, 'Chat');
	const feed = page.locator('.feed');
	await openClaims(feed);
	// The no-asset slot scores the held value on every track, and the claim's own lines name no track.
	await expect(feed).toContainText(`No other asset, ${V.noAssetSlot.held} on every track`);
	await expect(feed.locator('[data-code="prologue.round_started"]')).toHaveText(['Round 2', 'Round 3']);
	await expect(feed).toContainText(/Lady\s+Joan\s+serves\s+.*bob.*\s+in\s+Knowledge/);
	await expect(feed).not.toContainText('gained ANY');
	await feed.getByText('No other asset').last().scrollIntoViewIfNeeded();
	await shot(page, 'log-no-asset');
	for (const c of ctxs) await c.close();
});
