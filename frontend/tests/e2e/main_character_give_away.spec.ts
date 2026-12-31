import { test, expect, type Page } from './fixtures';
import { cleanupGameAfterEach, visitTable } from './helpers';
import {
	seedECGame,
	runScene,
	prepareEC,
	resolveEC,
	openAll,
	PEER,
	closeContextsAfterEach,
	type ECGame,
} from './helpers/exchange_courtiers';

// The line under a picker's button when the peer chosen is a main character (ruled
// 2026-12-02): "X is your main character: you'll choose a new one once this plan ends." For
// another player's main character it names the owner instead. Exchange Courtiers' target
// picker (the preparer's prep form, which a watcher sees as a copy) and the fair-trade offer
// (the target's picker) both say it. The picks are local to the picker, so these specs drive
// the pick through the UI; the component's own tests cover the words.

const track = cleanupGameAfterEach();
closeContextsAfterEach();

const PHONE = { width: 375, height: 812 };

/** The name of a player's main character, from the table's asset list. */
async function mainCharacterName(g: ECGame, playerID: number): Promise<string> {
	const res = await g.ctx.alice.request.get(`/api/tables/${g.gameID}/assets`);
	expect(res.ok(), `assets: ${await res.text()}`).toBeTruthy();
	const { assets } = (await res.json()) as { assets: { name: string; owner_id: number; is_main_character: boolean }[] };
	const mc = assets.find((a) => a.owner_id === playerID && a.is_main_character);
	expect(mc, `player ${playerID} has no main character`).toBeTruthy();
	return mc!.name;
}

/** Tick a card in a CardPicker (peers are chosen by checkbox). */
async function pickCard(page: Page, name: string) {
	await page.locator('.card', { hasText: name }).getByRole('checkbox').click();
}

test('preparation: the target, watching the preparer\'s form, reads the line as the preparer\'s screen does, not as "your"', async ({
	browser,
}) => {
	const g = await seedECGame(browser, { viewport: PHONE });
	track(g.gameID);
	await runScene(g);
	const alice = await g.ctx.alice.newPage();
	// A draft is relayed live and kept nowhere (DECISIONS, "Saving live drafts for late
	// watchers"), so the watcher must already be on the table when the preparer picks: a page
	// that loads after her debounced draft went out shows no copy at all.
	const bob = await g.ctx.bob.newPage();
	await visitTable(alice, g.gameID);
	await visitTable(bob, g.gameID);
	await bob
		.getByRole('button', { name: /Exchange Courtiers/ })
		.first()
		.waitFor();
	await alice.getByText('Exchange Courtiers', { exact: true }).click();
	const bobMC = await mainCharacterName(g, g.ids.bob);
	await alice.locator('.difficulty-row', { hasText: 'bob' }).click();
	await pickCard(alice, bobMC);
	await expect(alice.getByText("is bob's main character: they'll choose a new one once this plan ends.")).toBeVisible();

	// Bob is the target. During preparation his copy of alice's form is drawn with bob as the
	// viewer, so "your" must follow the preparer (alice). The peer is bob's, so the words are "bob's".
	await expect(bob.getByText("is bob's main character: they'll choose a new one once this plan ends.")).toBeVisible({
		timeout: 10_000,
	});
	await expect(bob.getByText('is your main character')).toHaveCount(0);
});

test('preparation: a main character picked as the target says whose it is, a courtier takes the line away, and a watcher sees it too', async ({
	browser,
}) => {
	const g = await seedECGame(browser, { viewport: PHONE });
	track(g.gameID);
	await runScene(g);
	const { alice, carol } = { alice: await g.ctx.alice.newPage(), carol: await g.ctx.carol.newPage() };
	await visitTable(alice, g.gameID);
	// Carol is on the table before alice picks: drafts are live-only (see the first test).
	await visitTable(carol, g.gameID);
	await carol
		.getByRole('button', { name: /Exchange Courtiers/ })
		.first()
		.waitFor();
	await alice.getByText('Exchange Courtiers', { exact: true }).click();

	const bobMC = await mainCharacterName(g, g.ids.bob);
	await alice.locator('.difficulty-row', { hasText: 'bob' }).click();
	await pickCard(alice, bobMC);
	await expect(alice.getByText("is bob's main character: they'll choose a new one once this plan ends.")).toBeVisible();

	// A courtier is not a main character: the line goes.
	await pickCard(alice, PEER.bob);
	await expect(alice.getByText("main character: they'll choose a new one")).toHaveCount(0);

	// Back to the main character; carol's copy of alice's form carries the same words.
	await pickCard(alice, bobMC);
	await expect(carol.getByText("is bob's main character: they'll choose a new one once this plan ends.")).toBeVisible({
		timeout: 10_000,
	});
});

test("fair trade: the target offering the preparer's main character says whose it is, and a courtier takes the line away", async ({
	browser,
}) => {
	const g = await seedECGame(browser, { viewport: PHONE });
	track(g.gameID);
	await runScene(g);
	const planID = await prepareEC(g);
	await resolveEC(g, planID);
	const pages = await openAll(g);
	const { bob } = pages;

	const aliceMC = await mainCharacterName(g, g.ids.alice);
	await pickCard(bob, aliceMC);
	await expect(bob.getByText("is alice's main character: they'll choose a new one once this plan ends.")).toBeVisible();

	// The target's choice changes to a courtier, which is no main character: the line goes.
	await pickCard(bob, PEER.alice);
	await expect(bob.getByText("main character: they'll choose a new one")).toHaveCount(0);
});
