import { test, expect, type APIResponse, type Page } from './fixtures';
import { cleanupGameAfterEach, expectHeading, visitTable } from './helpers';
import {
	seedECGame,
	runScene,
	prepareEC,
	resolveEC,
	openAll,
	offerTrade,
	declineAndForce,
	ownerOf,
	planStatus,
	expectPlanLog,
	closeContextsAfterEach,
	PEER,
	type ECOptions,
} from './helpers/exchange_courtiers';
import { PLAN_SUMMARIES, PLAN_SUMMARY_LABELS } from '../../src/lib/plans/planSummaries';

// What this spec is about comes after a roll, so the roll's sheet is closed as it gets in the way.
test.use({ passRollSheets: true });

// Regression specs for what the 12-plan UX audit fixed in Exchange Courtiers:
//   · the plan names the peer it is angling for, and offers the rules reference
//     (the Buffet) at preparation (it is shown up to the roll as well);
//   · the fair-trade pre-roll (target names a peer, preparer accepts/declines),
//     with both legs of the swap in the action log *before* the resolution line;
//   · the mar branch is the target's to choose, and "A Fair Trade" still swaps;
//   · a make owes the target a messy break, and the plan then closes itself —
//     no "Complete plan" button;
//   · a peer destroyed between prepare and resolve pauses the plan for a re-aim
//     (audit Tier 1 #5) instead of transferring a corpse;
//   · who sees what: the target acts, the preparer waits, a bystander only
//     watches.
//
// Setup (seed, scene, prepare, fast-forward, forcing the dice) goes over the API
// — it isn't the subject. Dice are forced with /api/dev/force-roll. The tests
// that read the action log use a desktop viewport, where the chat column is
// always open.
//
// Seed ranks put bob at power rank 3, so the roll's difficulty is 3 (2 with
// `easyTarget`, bob last). Alice rolls two dice, so a make needs the easy target:
// result 2 vs 2 is a make with margin 0; against 3, result 2 is a mar by 1 and
// result 1 a mar by 2.

const track = cleanupGameAfterEach();
closeContextsAfterEach();

/** A refusal, not a crash: a 4xx, so a 500 can't pass for "the server said no". */
function expectRefused(res: APIResponse) {
	expect(res.status()).toBeGreaterThanOrEqual(400);
	expect(res.status()).toBeLessThan(500);
}

/** A player's row in the target-player list (round 20: the whole row is the button, and the table
 *  header has same-named buttons, so this is the row by its class). */
function chip(page: Page, name: string) {
	return page.locator('.difficulty-row', { hasText: name });
}

/** Tick a card in a CardPicker (peers and marginalia are chosen by checkbox). */
async function pickCard(page: Page, name: string) {
	await page.locator('.card', { hasText: name }).getByRole('checkbox').click();
}

/** A start-of-resolution game: alice's plan is open and waiting on bob's offer. */
async function resolvingGame(browser: Parameters<typeof seedECGame>[0], opts?: ECOptions) {
	const g = await seedECGame(browser, opts);
	track(g.gameID);
	await runScene(g);
	const planID = await prepareEC(g);
	await resolveEC(g, planID);
	return { g, planID };
}

test('preparation: the target peer is picked from the target player', async ({ browser }) => {
	const g = await seedECGame(browser, { viewport: { width: 375, height: 812 } });
	track(g.gameID);
	await runScene(g);
	const alice = await g.ctx.alice.newPage();
	await visitTable(alice, g.gameID);

	await alice.getByText('Exchange Courtiers', { exact: true }).click();

	// Nothing can be submitted until a peer and notes are given.
	const prepare = alice.getByRole('button', { name: 'Prepare to Exchange Courtiers' });
	await expect(prepare).toBeVisible();
	await expect(prepare).toBeDisabled();

	// Before committing there is the plan's short summary; the long reference comes while it
	// resolves.
	// Scoped to this row and its first line, so no wording of the owner's can make it ambiguous.
	const row = alice.locator('#plan-row-exchange_courtiers');
	await row.getByRole('button', { name: PLAN_SUMMARY_LABELS.about, exact: true }).click();
	await expect(row.locator('#about-plan-exchange_courtiers dd').first()).toHaveText(
		PLAN_SUMMARIES.exchange_courtiers.involves,
	);
	await expect(alice.getByRole('button', { name: 'What can happen' })).toHaveCount(0);

	// Nobody is picked for her: both rows are there, neither pressed, and no peers yet.
	await expect(chip(alice, 'bob')).toHaveAttribute('aria-pressed', 'false');
	await expect(chip(alice, 'carol')).toHaveAttribute('aria-pressed', 'false');
	await expect(alice.locator('.card', { hasText: PEER.bob })).toHaveCount(0);
	await chip(alice, 'bob').click();
	await pickCard(alice, PEER.bob);
	await alice.getByPlaceholder('How will you bring them into your retinue?').fill('Sweet words and a better stipend.');
	await expect(prepare).toBeEnabled();

	// Switching to carol drops the peer pick: one target overall.
	await chip(alice, 'carol').click();
	await expect(prepare).toBeDisabled();
	await chip(alice, 'bob').click();
	await pickCard(alice, PEER.bob);
	await expect(prepare).toBeEnabled();
	// A second tap on the player undoes the pick, peer and all.
	await chip(alice, 'bob').click();
	await expect(prepare).toBeDisabled();
	await expect(alice.locator('.card', { hasText: PEER.bob })).toHaveCount(0);
	await chip(alice, 'bob').click();
	await pickCard(alice, PEER.bob);
	await prepare.click();

	await expect
		.poll(async () => {
			const res = await g.ctx.alice.request.get(`/api/tables/${g.gameID}/plans`);
			const { plans } = (await res.json()) as {
				plans: { plan_type: string; target_player_id: number; target_asset_id: number }[];
			};
			const ec = plans.find((p) => p.plan_type === 'exchange_courtiers');
			return ec ? [ec.target_player_id, ec.target_asset_id] : null;
		})
		.toEqual([g.ids.bob, g.peers.bob]);
});

test("preparation: the server refuses a peer that is not the target player's", async ({ browser }) => {
	const g = await seedECGame(browser);
	track(g.gameID);
	await runScene(g);
	const res = await g.ctx.alice.request.post(`/api/tables/${g.gameID}/prepare-plan`, {
		data: {
			plan_type: 'exchange_courtiers',
			target_player_id: g.ids.bob,
			target_asset_id: g.peers.carol,
			preparation_notes: 'Wrong courtier.',
		},
	});
	expectRefused(res);
});

test('fair trade accepted: both peers change hands, the log names both, then the resolution', async ({ browser }) => {
	const { g, planID } = await resolvingGame(browser);
	const pages = await openAll(g);
	const { alice, bob, carol } = pages;

	// Pre-roll, before any offer: the target is asked, the preparer waits, and a
	// bystander sees a copy of the target's own screen: the same sentence and peers, the button
	// drawn greyed out, pressing a card does nothing (round 16).
	await expect(bob.getByText('You may name one of their peers to receive in exchange')).toBeVisible();
	await expect(bob.getByRole('button', { name: 'Propose trade' })).toBeDisabled();
	await expect(alice.getByText(`alice prepared Exchange Courtiers for bob's ${PEER.bob}`)).toBeVisible();
	await expect(carol.getByRole('button', { name: 'Propose trade' })).toBeDisabled();
	for (const watcher of [alice, carol]) {
		await expect(watcher.getByText('You may name one of their peers to receive in exchange')).toBeVisible();
		await expect(watcher.getByText('Peer to receive in trade')).toBeVisible();
		const box = watcher.locator('.select-tap').first();
		await box.click({ force: true });
		await expect(box).toHaveAttribute('aria-checked', 'false'); // a press does nothing in a copy
		await expect(watcher.getByRole('button', { name: 'Propose trade' })).toBeDisabled();
	}
	// The difficulty, before the dice, for everyone: bob's power status.
	// bob's power rank, filled from the hard end.
	for (const p of [alice, bob, carol]) {
		await expect(p.locator('.piece')).toHaveAttribute('data-from', 'hard');
		await expect(p.locator('.piece')).toHaveAttribute('data-track', 'power');
	}

	// The preparation line names the exact peer being angled for.
	await expect(carol.getByRole('complementary', { name: 'Chat' }).locator('.feed')).toContainText(
		`alice prepared Exchange Courtiers, angling for the peer ${PEER.bob}`,
	);

	// The target proposes through the UI.
	await pickCard(bob, PEER.alice);
	await bob.getByRole('button', { name: 'Propose trade' }).click();

	// The preparer is handed the decision live; the target waits on it.
	await expect(alice.getByText(`bob will hand over ${PEER.bob} if you give them ${PEER.alice}`)).toBeVisible();
	await expect(bob.getByText(`will hand over ${PEER.bob} if you give them ${PEER.alice}`)).toBeVisible(); // alice's screen, as a copy
	await expect(alice.getByRole('button', { name: 'Accept — exchange without rolling' })).toBeVisible();
	// The players waiting on that answer see alice's own screen as a copy: her note on what accepting
	// does, and her two buttons greyed out and doing nothing.
	for (const waiting of [bob, carol]) {
		await expect(
			waiting.getByText('Accepting ends the plan with no roll: the peers swap and Exchange Courtiers resolves.'),
		).toBeVisible();
		await expect(waiting.getByRole('button', { name: /^Accept/ })).toBeDisabled();
		await expect(waiting.getByRole('button', { name: /^Decline/ })).toBeDisabled();
	}
	// Nothing has moved yet.
	expect(await ownerOf(g, g.peers.bob)).toBe(g.ids.bob);
	expect(await ownerOf(g, g.peers.alice)).toBe(g.ids.alice);

	await alice.getByRole('button', { name: 'Accept — exchange without rolling' }).click();

	await expect.poll(() => planStatus(g, planID)).toBe('resolved');
	// Each peer crossed over.
	expect(await ownerOf(g, g.peers.bob)).toBe(g.ids.alice);
	expect(await ownerOf(g, g.peers.alice)).toBe(g.ids.bob);

	// The log: the offer, then BOTH transfers, then the resolution line.
	await expectPlanLog(carol, planID, [
		`bob proposed a fair trade: alice's ${PEER.alice} in exchange.`,
		'alice accepted the fair trade',
		`alice took ${PEER.bob} from bob`,
		`bob took ${PEER.alice} from alice`,
		'Exchange Courtiers succeeded.',
	]);
	// A resolved plan offers nobody a "Complete" step.
	for (const p of [alice, bob, carol]) {
		await expect(p.getByRole('button', { name: /Complete plan/ })).toHaveCount(0);
	}
});

test('mar: the target chooses; capped by the margin; "A Fair Trade" still swaps both peers', async ({ browser }) => {
	const { g, planID } = await resolvingGame(browser);
	const pages = await openAll(g);
	const { alice, bob, carol } = pages;
	await offerTrade(g, planID);
	await declineAndForce(g, planID, 2); // difficulty 3, result 2: a mar by 1

	// The target — not the preparer — is handed the choice, with the margin.
	await expect(bob.getByText("alice's plan was marred by 1")).toBeVisible();
	await expect(bob.getByRole('button', { name: 'A Fair Trade' })).toBeVisible();
	await expect(bob.getByText('needs −2')).toBeVisible(); // Riposte is out of reach
	await expect(bob.getByText('needs −3')).toBeVisible(); // so is Forfeit
	// Everyone else sees the target's own screen as a copy: the same sentence and options, and a press
	// on an option picks nothing, so the button stays greyed out (round 16).
	for (const watcher of [alice, carol]) {
		await expect(watcher.getByText("alice's plan was marred by 1")).toBeVisible();
		const fair = watcher.getByRole('button', { name: 'A Fair Trade' });
		await fair.click({ force: true });
		await expect(fair).toHaveAttribute('aria-pressed', 'false'); // a press on a copy picks nothing
		await expect(watcher.getByRole('button', { name: 'Apply choices' })).toBeDisabled();
	}
	// (No assertion on carol's wait line here: when the roll is created and forced
	// within milliseconds her page can keep "Dice roll in progress…" until reload —
	// see the note.)

	await bob.getByRole('button', { name: 'A Fair Trade' }).click();
	await bob.getByRole('button', { name: 'Apply choices' }).click();

	await expect.poll(() => planStatus(g, planID)).toBe('resolved');
	expect(await ownerOf(g, g.peers.bob)).toBe(g.ids.alice);
	expect(await ownerOf(g, g.peers.alice)).toBe(g.ids.bob);

	await expectPlanLog(carol, planID, [
		`alice declined the fair trade`,
		`A fair trade: ${PEER.bob} passed to alice after all.`,
		`bob received ${PEER.alice} in exchange.`,
		'Exchange Courtiers marred.',
	]);
});

test('mar by 2: riposte lets the preparer break the requested peer before bob takes it', async ({ browser }) => {
	const { g, planID } = await resolvingGame(browser);
	const { alice, bob, carol } = await openAll(g);
	await offerTrade(g, planID);
	await declineAndForce(g, planID, 1); // difficulty 3, result 1: a mar by 2

	await expect(bob.getByText("alice's plan was marred by 2")).toBeVisible();
	await expect(bob.getByText('needs −3')).toBeVisible();
	await bob.getByText('Riposte').click();
	await bob.getByRole('button', { name: 'Apply choices' }).click();

	// The preparer is now the one who acts; the target and bystander wait.
	await expect(alice.getByText(`Riposte: bob takes your ${PEER.alice}`)).toBeVisible();
	// …and they see her own screen as a copy: her sentence, her buttons drawn greyed out. Whose peer
	// it is is a fact, so the copy names her (design principle 10).
	for (const watcher of [bob, carol]) {
		await expect(watcher.getByText(`Riposte: bob takes alice's ${PEER.alice}`)).toBeVisible();
		await expect(watcher.getByRole('button', { name: 'Surrender intact' })).toBeDisabled();
	}
	// Still alice's until she decides.
	expect(await ownerOf(g, g.peers.alice)).toBe(g.ids.alice);

	// Her courtier has one marginalia, which the server won't let her tear (the
	// peer must survive to be surrendered), so she isn't offered it.
	await expect(alice.getByText(`${PEER.alice} has one marginalia left`)).toBeVisible();
	await expect(alice.getByRole('button', { name: 'Break, then surrender' })).toHaveCount(0);
	await expect(alice.getByText('Marginalium to break')).toHaveCount(0);

	await alice.getByRole('button', { name: 'Surrender intact' }).click();

	await expect.poll(() => planStatus(g, planID)).toBe('resolved');
	expect(await ownerOf(g, g.peers.alice)).toBe(g.ids.bob);
	// A mar by riposte leaves the targeted peer where it was.
	expect(await ownerOf(g, g.peers.bob)).toBe(g.ids.bob);
	// The riposte is announced when it is chosen, before the preparer acts.
	await expectPlanLog(carol, planID, [
		'alice declined the fair trade',
		// One note, so no break is offered, and the line must not say there is one (the
		// picker above says the same: it can only be surrendered).
		`bob chose a riposte — the requested peer ${PEER.alice} can't be broken first, so it can only be surrendered intact.`,
		`alice surrendered their ${PEER.alice} intact.`,
	]);
});

test('mar by 2: with a second marginalia on it, alice can tear one before surrendering the peer', async ({
	browser,
}) => {
	const { g, planID } = await resolvingGame(browser, {
		aliceMarginalia: ['quick with a knife', 'owes the steward money'],
	});
	const { alice, bob } = await openAll(g);
	await offerTrade(g, planID);
	await declineAndForce(g, planID, 1); // difficulty 3, result 1: a mar by 2
	await bob.getByText('Riposte').click();
	await bob.getByRole('button', { name: 'Apply choices' }).click();

	await expect(alice.getByText('Break it first, or surrender it intact.')).toBeVisible();
	const breakFirst = alice.getByRole('button', { name: 'Break, then surrender' });
	await expect(breakFirst).toBeDisabled();
	await alice.locator('.card', { hasText: PEER.alice }).getByRole('checkbox').first().click();
	await breakFirst.click();

	await expect.poll(() => planStatus(g, planID)).toBe('resolved');
	// The peer went over damaged, not destroyed.
	expect(await ownerOf(g, g.peers.alice)).toBe(g.ids.bob);
	const res = await g.ctx.alice.request.get(`/api/tables/${g.gameID}/assets`);
	const { assets } = (await res.json()) as {
		assets: { id: number; is_destroyed: boolean; marginalia: { is_torn: boolean }[] }[];
	};
	const courtier = assets.find((a) => a.id === g.peers.alice)!;
	expect(courtier.is_destroyed).toBe(false);
	expect(courtier.marginalia.filter((m) => m.is_torn)).toHaveLength(1);
	// With a second note the break is on offer, and the choice's line says who may make it.
	await expectPlanLog(bob, planID, [
		`bob chose a riposte — alice may break the requested peer ${PEER.alice} before bob takes it.`,
	]);
});

test('make: the targeted peer transfers, the target owes a messy break, then it closes itself', async ({ browser }) => {
	const { g, planID } = await resolvingGame(browser, { easyTarget: true });
	const { alice, bob, carol } = await openAll(g);
	await offerTrade(g, planID);
	await declineAndForce(g, planID, 2); // difficulty 2, result 2: a make with margin 0

	// Only Messy is open at margin 0; the others show what they would need.
	await expect(alice.getByText('You beat the difficulty by 0')).toBeVisible();
	await expect(alice.getByText('needs +1')).toBeVisible();
	await expect(alice.getByText('needs +2')).toBeVisible();
	// The target and a bystander see her own screen as a copy: the same options, and a press picks nothing.
	for (const watcher of [bob, carol]) {
		const messy = watcher.getByRole('button', { name: /Messy/ });
		await messy.click({ force: true });
		await expect(messy).toHaveAttribute('aria-pressed', 'false'); // a press on a copy picks nothing
		await expect(watcher.getByRole('button', { name: 'Apply choices' })).toBeDisabled();
	}

	await alice.getByText('Messy').click();
	await alice.getByRole('button', { name: 'Apply choices' }).click();

	// The peer moved; the target now owes a break on one of alice's assets.
	await expect.poll(() => ownerOf(g, g.peers.bob)).toBe(g.ids.alice);
	await expect(bob.getByText("The exchange was messy. You may break one of alice's marginalia")).toBeVisible();
	await expectHeading(alice, 'Waiting on bob. Break a marginalia');
	await expectHeading(carol, 'Waiting on bob. Break a marginalia');
	expect(await planStatus(g, planID)).toBe('resolving');

	// bob breaks the sole marginalia on alice's courtier (destroying it). It is her
	// courtier's last note with empty slots left, so the picker warns first, as every
	// other break picker does.
	await expect(bob.getByRole('button', { name: 'Break marginalia' })).toBeDisabled();
	await expect(bob.getByText("Heads up: this is the asset's last marginalia")).toHaveCount(0);
	await bob.locator('.card', { hasText: PEER.alice }).getByRole('checkbox').click();
	await expect(bob.getByText("Heads up: this is the asset's last marginalia")).toBeVisible();
	await bob.getByRole('button', { name: 'Break marginalia' }).click();

	// The break was the last step: the plan resolves with no Complete click.
	await expect.poll(() => planStatus(g, planID)).toBe('resolved');
	for (const p of [alice, bob, carol]) {
		await expect(p.getByRole('button', { name: /Complete plan/ })).toHaveCount(0);
	}
	await expectPlanLog(carol, planID, [
		`alice took the peer ${PEER.bob} from bob.`,
		"It got messy — bob may break one of alice's assets.",
		`bob destroyed alice's ${PEER.alice} in the mess.`,
		'Exchange Courtiers succeeded.',
	]);
});

test('make: a messy break that only tears (does not destroy) still posts to the log', async ({ browser }) => {
	// alice's courtier has two marginalia, so tearing one leaves it standing.
	const { g, planID } = await resolvingGame(browser, {
		easyTarget: true,
		aliceMarginalia: ['quick with a knife', 'owes the steward money'],
	});
	const { alice, bob } = await openAll(g);
	await offerTrade(g, planID);
	await declineAndForce(g, planID, 2);

	await alice.getByText('Messy').click();
	await alice.getByRole('button', { name: 'Apply choices' }).click();
	await expect(bob.getByText('The exchange was messy.')).toBeVisible();

	// Tear the first marginalia on alice's courtier.
	await bob.locator('.card', { hasText: PEER.alice }).getByRole('checkbox').first().click();
	await bob.getByRole('button', { name: 'Break marginalia' }).click();

	await expect.poll(() => planStatus(g, planID)).toBe('resolved');
	// The courtier survives, one marginalia down; the break still has its own line.
	const res = await g.ctx.alice.request.get(`/api/tables/${g.gameID}/assets`);
	const { assets } = (await res.json()) as {
		assets: { id: number; is_destroyed: boolean; marginalia: { is_torn: boolean }[] }[];
	};
	const courtier = assets.find((a) => a.id === g.peers.alice)!;
	expect(courtier.is_destroyed).toBe(false);
	expect(courtier.marginalia.filter((m) => m.is_torn)).toHaveLength(1);
	await expectPlanLog(bob, planID, [`bob broke alice's ${PEER.alice} in the mess.`, 'Exchange Courtiers succeeded.']);
});

test('re-aim: a peer destroyed before resolution pauses the plan for the preparer to re-aim', async ({ browser }) => {
	const g = await seedECGame(browser);
	track(g.gameID);
	await runScene(g);
	const planID = await prepareEC(g);

	// Five rows pass; meanwhile bob's courtier loses its only marginalia.
	const tear = await g.ctx.bob.request.post('/api/dev/tear-marginalia', {
		data: { asset_id: g.peers.bob, position: 1, player_id: g.ids.bob },
	});
	expect(tear.ok(), `tear failed: ${await tear.text()}`).toBeTruthy();
	await resolveEC(g, planID);
	const { alice, bob, carol } = await openAll(g);

	// The plan did not transfer the corpse or open a trade over it.
	const panel = alice.locator('.reaim');
	await expect(panel.getByText('has lost its mark')).toBeVisible();
	await expect(panel.getByText(`The peer ${PEER.bob} has been destroyed.`)).toBeVisible();
	expect(await ownerOf(g, g.peers.bob)).toBe(g.ids.bob);
	await expect(alice.getByRole('button', { name: 'Re-aim this plan' })).toBeDisabled();
	// Target and bystander see the preparer's own screen as a copy: her picker, the button greyed out.
	for (const p of [bob, carol]) {
		await expect(p.getByText('Choose a new target.')).toBeVisible();
		await expect(p.getByRole('button', { name: 'Re-aim this plan' })).toBeDisabled();
		await expect(p.getByRole('button', { name: 'Propose trade' })).toHaveCount(0);
	}
	// The server refuses every other route while the re-aim is owed.
	const offer = await g.ctx.bob.request.post(`/api/plans/${planID}/fair-trade`, {
		data: { action: 'offer', offered_asset_id: g.peers.alice },
	});
	expectRefused(offer);

	// Only the preparer may re-aim.
	const bobTry = await g.ctx.bob.request.post(`/api/plans/${planID}/reaim`, {
		data: { target_player_id: g.ids.bob, target_asset_id: g.peers.bob },
	});
	expectRefused(bobTry);

	// alice re-aims at carol's courtier through the panel. The re-aim panel keeps its player chips
	// (only the prep form's list shows the difficulty), so this is the chip, not a list row.
	await alice.getByRole('button', { name: 'carol', exact: true }).click();
	await pickCard(alice, PEER.carol);
	await alice.getByRole('button', { name: 'Re-aim this plan' }).click();

	// The plan carries on from the top, now about carol — who is the one asked
	// to name a trade; bob (no longer the target) only watches.
	await expect(carol.getByText('You may name one of their peers to receive in exchange')).toBeVisible();
	await expect(alice.getByText(`alice prepared Exchange Courtiers, now for carol's ${PEER.carol}`)).toBeVisible();
	await expect(bob.getByRole('button', { name: 'Propose trade' })).toBeDisabled(); // carol's screen, as a copy

	await expectPlanLog(carol, planID, [
		`has lost its mark: The peer ${PEER.bob} has been destroyed.`,
		`alice re-aimed their Exchange Courtiers at carol's peer ${PEER.carol}.`,
	]);
});

// Regression (audit Tier 6, second-person wording shown to non-actors): the
// post-offer wait line must not tell a bystander "You asked for …".
test('after the offer, a bystander is not addressed as the one who asked', async ({ browser }) => {
	const { g, planID } = await resolvingGame(browser);
	const { alice, bob, carol } = await openAll(g);
	await offerTrade(g, planID);
	// After the offer the step is the preparer's: everyone sees her own screen (a copy for the others).
	await expect(alice.getByText('will hand over')).toBeVisible();
	await expect(bob.getByText('will hand over')).toBeVisible();
	await expect(carol.getByText('will hand over')).toBeVisible();
	await expect(carol.getByRole('button', { name: /Accept — exchange without rolling/ })).toBeDisabled();
	for (const p of [bob, carol]) await expect(p.getByText('You asked for')).toHaveCount(0);
});

// Regression (audit Tier 6): a non-acting seat is always told who the plan is
// waiting on, and for what. The open step's heading says it.
test('every seat that is not acting is told who the plan is waiting on', async ({ browser }) => {
	const { g, planID } = await resolvingGame(browser, { easyTarget: true });
	const { alice, bob, carol } = await openAll(g);

	// A bystander before the offer: waiting on bob, who owes the offer.
	await expectHeading(carol, 'Waiting on bob. Propose a fair trade');

	// The preparer while the target chooses the mar response: waiting on bob.
	await offerTrade(g, planID);
	await declineAndForce(g, planID, 1); // difficulty 2, result 1: a mar by 1
	await expect(bob.getByRole('button', { name: 'Apply choices' })).toBeVisible();
	await expectHeading(alice, 'Waiting on bob. Choose how to respond to the mar');
});

test('the target is told the preparer is choosing, during a make', async ({ browser }) => {
	const { g, planID } = await resolvingGame(browser, { easyTarget: true });
	const { alice, bob } = await openAll(g);
	await offerTrade(g, planID);
	await declineAndForce(g, planID, 2); // difficulty 2, result 2: a make
	await expect(alice.getByRole('button', { name: 'Apply choices' })).toBeVisible();
	await expectHeading(bob, 'Waiting on alice. Say how the trade went');
});

// Regression (audit Tier 6): Riposte is described to its chooser, the target;
// breaking the peer first is the preparer's move, not the target's.
test('riposte is not described to the target as something "you" may break', async ({ browser }) => {
	const { g, planID } = await resolvingGame(browser);
	const { bob } = await openAll(g);
	await offerTrade(g, planID);
	await declineAndForce(g, planID, 1); // difficulty 3, result 1: a mar by 2
	const riposte = bob.getByRole('button', { name: 'Riposte' });
	await expect(riposte).toBeVisible();
	await expect(riposte).not.toContainText('you may break');
	await expect(riposte).toContainText('They may break');
});
