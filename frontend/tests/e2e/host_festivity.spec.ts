import { test, expect, type Locator, type Page } from './fixtures';
import { afterTwoFrames, cleanupGameAfterEach, openPane, stepHeading, tableTitle } from './helpers';
import { declare, duelState, respond, section, selectStakes, type Duel } from './helpers/propose_duel';
import { expectRollOpen } from './helpers/roll_open';
import { expectFadeSound, fadeOf, shot } from './helpers/fadeAudit';
import {
	seedHFGame,
	startFestivity,
	openPages,
	act,
	startRoll,
	forceRoll,
	choose,
	rollAndChoose,
	optOut,
	festivity,
	festivityLog,
	expectLogLine,
	expectLogContaining,
	expectStatus,
	expectLocked,
	assetsOf,
	mainCharacter,
	addPeer,
	addMarginalia,
	planStatus,
	planResult,
	scoreRow,
	closeContextsAfterEach,
	type HFGame,
} from './helpers/host_festivity';

// What this spec is about comes after a roll, so the roll's sheet is closed as it gets in the way.
test.use({ passRollSheets: true });

// Regression specs for what the 12-plan UX audit and the festivity overhaul
// settled in Host Festivity:
//   · the host never rolls; every other player is a guest who rolls or opts out;
//   · a guest's mar or opt-out earns the HOST a make (the host's spoils, counted,
//     not owed to that guest) — a guest's own make does not;
//   · a guest who rolls a make holds an IOU: they can insist that the host take
//     a mar, and it is the HOST who chooses which (audit Q13);
//   · one roll-and-choice at a time, locked server-side across dice AND choice;
//   · the host ends the event through a gated end-event route, and the generic
//     "complete" path is closed;
//   · who sees what: the host's make picker and End button, a guest's roll
//     buttons and insist button, the scorecard for everyone.
//
// Setup (seed, prepare, rolls, forcing dice) goes over the API; the subject is
// what each player is shown and what the server allows. The log is read over the
// API and only its text is asserted, not its severity.
//
// Alice is the host; she sits at esteem rank 4, so a guest's roll is
// difficulty 2 and /api/dev/force-roll can reach a make with two dice.

/** The jump landed: the post that the tap names is wholly inside the chat's feed. */
async function expectLandedOn(page: Page, planID: number) {
	const post = page.locator(`[data-pane="chat"] .feed [data-code="plan.resolving"][data-plan-id="${planID}"]`);
	await expect(post).toHaveCount(1);
	await expect
		.poll(() =>
			post.evaluate((el) => {
				const box = el.closest('.feed')!.getBoundingClientRect();
				const at = el.getBoundingClientRect();
				return at.top >= box.top - 1 && at.bottom <= box.bottom + 1;
			}),
		)
		.toBe(true);
}

const track = cleanupGameAfterEach();
closeContextsAfterEach();

const RUMOR = 'It is said the host watered the wine.';
const MAR_RUMOR = 'Someone says the host keeps the good wine for herself.';

async function newFestivity(browser: Parameters<typeof seedHFGame>[0]) {
	const g = await seedHFGame(browser);
	track(g.gameID);
	const planID = await startFestivity(g);
	return { g, planID };
}

/** Bob rolls a make and takes the spread-a-rumor option: he now holds an IOU. */
async function bobMakes(g: HFGame, planID: number) {
	await rollAndChoose(g, 'bob', planID, 'make', { choice: 'spread_rumor', rumor_text: RUMOR });
}

const hostMakes = (page: Page, text: string) => expect(page.getByText(text)).toBeVisible();

test('the host never rolls: guests get Roll and Opt out, the host gets the make picker and End', async ({
	browser,
}) => {
	const { g, planID } = await newFestivity(browser);
	const { alice, bob, carol } = await openPages(g, ['alice', 'bob', 'carol']);

	// Host: introduces the event, holds the free make earned for hosting, and
	// can't wind it down yet. No roll controls at all.
	// (The host sees the first guest's screen as a copy, then her own moves under "While you wait".)
	await expect(alice.getByText('Make your entrance in chat')).toBeVisible();
	await expect(alice.locator('.step-heading', { hasText: 'While you wait' })).toBeVisible();
	await hostMakes(alice, '0 of 1 taken');
	// The earned makes are the host's own part, drawn inside the first guest's copy: the one box the
	// fade skips. The copy around it is muted; the guest's own screen is live.
	await alice.getByText('0 of 1 taken').scrollIntoViewIfNeeded();
	await alice.waitForTimeout(500);
	await shot(alice, 'festivity-host-own-part');
	await shot(bob, 'festivity-guest-actor');
	await expectFadeSound(alice);
	expect(await fadeOf(alice.getByText('0 of 1 taken')), "the host's own makes are never faded").toEqual({
		filter: 'none',
		opacity: '1',
	});
	expect((await fadeOf(alice.getByText('Make your entrance in chat'))).filter, "the guest's copy is faded").toBe(
		'grayscale(0.3)',
	);
	await expect(alice.getByRole('button', { name: 'End the event' })).toHaveCount(0);
	await expect(alice.getByRole('button', { name: 'Opt out' })).toBeDisabled(); // the first guest's, as a copy
	await expect(alice.getByRole('button', { name: 'Roll', exact: true })).toBeDisabled(); // the first guest's, as a copy
	await expect(scoreRow(alice, 'alice')).toContainText('Working the room');
	await expect(scoreRow(alice, 'alice')).toContainText('0 of 1 Make taken');

	// Guests: roll at the host's standing, or opt out. Neither sees the host's controls.
	for (const guest of [bob, carol]) {
		await expect(guest.getByText('Make your entrance in chat')).toBeVisible();
		// The figure sits on the piece above the button: the host's esteem rank 4 gives difficulty 2.
		await expect(guest.getByRole('img', { name: /^Difficulty 2\./ })).toBeVisible();
		await expect(guest.getByRole('button', { name: 'Roll', exact: true })).toBeEnabled();
		await expect(guest.getByRole('button', { name: 'Opt out' })).toBeEnabled();
		await expect(guest.getByText(/extra\s+Makes/)).toHaveCount(0);
		await expect(guest.getByRole('button', { name: 'End the event' })).toHaveCount(0);
		await expect(scoreRow(guest, 'bob')).toContainText('Yet to make their mark');
	}

	// The server holds the same line: the host can neither roll nor opt out nor
	// choose as a guest, and guests can't take host makes or end the event.
	await expectStatus(await act(g, 'alice', planID, 'guest-roll', { action: 'roll' }), 403);
	await expectStatus(await act(g, 'alice', planID, 'guest-roll', { action: 'opt_out' }), 403);
	await expectStatus(await act(g, 'alice', planID, 'guest-choice', { choice: 'spread_rumor', rumor_text: RUMOR }), 403);
	await expectStatus(await act(g, 'bob', planID, 'host-choice', { choice: 'spread_rumor', rumor_text: RUMOR }), 403);
	await expectStatus(await act(g, 'bob', planID, 'end-event'), 403);
	expect((await festivity(g, planID)).outcomes).toEqual({ [String(g.ids.alice)]: 'host' });
});

test('a guest rolls a make through the UI: the choice lands, they hold an IOU, the host gains no make', async ({
	browser,
}) => {
	const { g, planID } = await newFestivity(browser);
	const { alice, bob, carol } = await openPages(g, ['alice', 'bob', 'carol']);

	await bob.getByRole('button', { name: 'Roll', exact: true }).click();
	await expect
		.poll(async () => Object.keys((await festivity(g, planID)).guest_roll_ids ?? {}))
		.toEqual([String(g.ids.bob)]);
	await expectRollOpen(bob);
	// Once bob has rolled, his difficulty piece is gone: the roll stage replaces the turn.
	await expect(bob.getByRole('img', { name: /^Difficulty/ })).toHaveCount(0);

	// The dice land on a make; bob is offered the make list.
	const rollID = (await festivity(g, planID)).guest_roll_ids![String(g.ids.bob)];
	await expectRollOpen(alice, bob, carol);
	await forceRoll(g, rollID, 'make');
	await expect(bob.locator('.outcome-make')).toHaveText('Make');
	await bob.getByRole('button', { name: 'Spread a new rumor' }).click();
	await bob.getByPlaceholder('What does the rumor say?').fill(RUMOR);
	await bob.getByRole('button', { name: 'Submit choice' }).click();

	await expect.poll(async () => (await festivity(g, planID)).outcomes?.[String(g.ids.bob)]).toBe('make');
	expect((await festivity(g, planID)).guest_ious).toEqual([g.ids.bob]);

	// Everyone reads the verdict off the scorecard; bob still holds something over the host.
	for (const page of [alice, bob, carol]) {
		await expect(scoreRow(page, 'bob')).toContainText('Made a good impression');
		await expect(scoreRow(page, 'bob')).toContainText('spread a rumor');
		await expect(scoreRow(page, 'bob')).toContainText('still holds something over the host');
	}
	// A guest's make earns the guest a mar to inflict, not the host a make.
	await expect(alice.getByText('0 of 1 taken')).toBeVisible();
	// Only the make-roller is offered the insist button.
	await expect(bob.getByRole('button', { name: 'Insist the host take a Mar' })).toBeVisible();
	await expect(carol.getByRole('button', { name: 'Insist the host take a Mar' })).toHaveCount(0);
	await expect(alice.getByRole('button', { name: 'Insist the host take a Mar' })).toHaveCount(0);
	// Once chosen, a guest has had their turn.
	await expect(bob.getByRole('button', { name: 'Roll', exact: true })).toHaveCount(0);
	await expectStatus(await act(g, 'bob', planID, 'guest-roll', { action: 'opt_out' }), 409);

	// The server agrees the make earned the host nothing: she has exactly the one
	// make for hosting, so the first host-choice lands and a second is refused.
	const first = await act(g, 'alice', planID, 'host-choice', { choice: 'spread_rumor', rumor_text: RUMOR });
	expect(first.status(), await first.text()).toBe(200);
	await expectLogContaining(g, planID, 'alice spread a new rumor at the event');
	await expectStatus(await act(g, 'alice', planID, 'host-choice', { choice: 'spread_rumor', rumor_text: RUMOR }), 409);
});

test('a mar or an opt-out earns the host a make, and the host spends them as spoils', async ({ browser }) => {
	const { g, planID } = await newFestivity(browser);
	const { alice, carol } = await openPages(g, ['alice', 'carol']);

	await optOut(g, 'carol', planID);
	await expectLogLine(g, planID, 'carol opted out of rolling — alice earns a make.');
	await expect(alice.getByText('0 of 2 taken')).toBeVisible();
	await expect(scoreRow(carol, 'carol')).toContainText('Kept to themselves');

	await rollAndChoose(g, 'dave', planID, 'mar', { choice: 'accept_duels' });
	await expectLogLine(g, planID, "dave's mar earns alice a make.");
	await expect(alice.getByText('0 of 3 taken')).toBeVisible();
	await expect(scoreRow(alice, 'dave')).toContainText('Slipped up');

	// The host takes one through the UI: the make is hers, tied to no guest.
	await alice.getByRole('button', { name: 'Spread a new rumor' }).click();
	await alice.getByLabel('Rumor text').fill(RUMOR);
	await alice.getByRole('button', { name: 'Take this Make (3 left)' }).click();
	await expect.poll(async () => (await festivity(g, planID)).host_makes_taken).toEqual(['spread_rumor']);
	await expect(alice.getByText('1 of 3 taken')).toBeVisible();
	await expect(scoreRow(alice, 'alice')).toContainText('1 of 3 Makes taken');
	await expectLogContaining(g, planID, 'alice spread a new rumor at the event');

	// She can spend exactly what she earned and no more.
	for (let i = 0; i < 2; i++) {
		const res = await act(g, 'alice', planID, 'host-choice', { choice: 'spread_rumor', rumor_text: RUMOR });
		expect(res.status(), await res.text()).toBe(200);
	}
	await expectStatus(await act(g, 'alice', planID, 'host-choice', { choice: 'spread_rumor', rumor_text: RUMOR }), 409);
	await expect(scoreRow(alice, 'alice')).toContainText('3 of 3 Makes taken');
	await expect(alice.getByText('Your extra Makes')).toHaveCount(0);
});

// In Play a button that makes a move is centred whatever else is on the screen
// (owner, 2026-12-24), so a Mar owed below doesn't move the host's Make: before
// the Mar's own button is drawn, and after. The guest's "Insist", a lone outline
// button, is a move too.
test('the Make button stays centred while a Mar is owed below it', async ({ browser }) => {
	const { g, planID } = await newFestivity(browser);
	await optOut(g, 'carol', planID);
	await bobMakes(g, planID);
	const { alice, bob } = await openPages(g, ['alice', 'bob']);
	const offCentre = (button: Locator) =>
		button.evaluate((el) => {
			const [r, p] = [el.getBoundingClientRect(), el.parentElement!.getBoundingClientRect()];
			return Math.abs(Math.round(r.left - p.left - (p.right - r.right)));
		});
	const insist = bob.getByRole('button', { name: 'Insist the host take a Mar' });
	await expect.poll(() => offCentre(insist)).toBeLessThanOrEqual(1);
	await insist.click();
	await expect(alice.getByText('bob insists you take a Mar')).toBeVisible();

	const make = alice.getByRole('button', { name: /Take this Make/ });
	await expect.poll(() => offCentre(make)).toBeLessThanOrEqual(1);
	await alice.getByRole('button', { name: 'You must accept all duels' }).click();
	const mar = alice.getByRole('button', { name: 'Take this Mar' });
	await expect(mar).toBeVisible();
	await expect.poll(() => offCentre(make)).toBeLessThanOrEqual(1);
	await expect.poll(() => offCentre(mar)).toBeLessThanOrEqual(1);
});

test('a make-roller insists; the host, not the guest, chooses the mar', async ({ browser }) => {
	const { g, planID } = await newFestivity(browser);
	await bobMakes(g, planID);
	const { alice, bob, carol } = await openPages(g, ['alice', 'bob', 'carol']);

	// Only an IOU holder can insist, and only once.
	await expectStatus(await act(g, 'carol', planID, 'insist-host-mar'), 403);
	await expectStatus(await act(g, 'alice', planID, 'insist-host-mar'), 403);
	// The insist carries no option: the guest can't pick the mar.
	await bob.getByRole('button', { name: 'Insist the host take a Mar' }).click();
	await expect.poll(async () => (await festivity(g, planID)).unchosen_host_mars).toEqual([g.ids.bob]);
	await expectLogLine(g, planID, 'bob insisted that alice take a mar — alice chooses which.');
	await expectStatus(await act(g, 'bob', planID, 'insist-host-mar'), 403);
	await expect(bob.getByRole('button', { name: 'Insist the host take a Mar' })).toHaveCount(0);

	// The host is handed the choice of all four; nobody else is.
	await expect(alice.getByText('bob insists you take a Mar')).toBeVisible();
	for (const label of ['A rumor spreads about you', 'You must accept all duels', 'Break your main character']) {
		await expect(alice.getByRole('button', { name: label })).toBeEnabled();
	}
	// (Falling out with a peer is on offer too, but locked: the host has no peer to lose.)
	await expect(alice.getByRole('button', { name: 'A peer considers leaving' })).toBeDisabled();
	// (Positive first: carol's page must have rendered the insist before "nothing" means anything.)
	await expect(scoreRow(carol, 'alice')).toContainText('1 Mar to choose');
	await expect(scoreRow(bob, 'alice')).toContainText('1 Mar to choose');
	// bob sees the host's own screen as a copy, which names her (design principle 10); the choice stays hers.
	await expect(bob.getByText('insists alice take a Mar')).toHaveCount(1);
	// "Take this Mar" is only drawn after a pick, so try one on carol's copy: it takes none.
	await carol.getByRole('button', { name: /must accept all duels/ }).click({ force: true }); // a copy names alice
	await afterTwoFrames(carol);
	await expect(carol.getByRole('button', { name: 'Take this Mar' })).toHaveCount(0);
	await expectStatus(
		await act(g, 'bob', planID, 'resolve-host-mar', { insister_id: g.ids.bob, mar_option: 'accept_duels' }),
		403,
	);
	await expectStatus(
		await act(g, 'carol', planID, 'resolve-host-mar', { insister_id: g.ids.bob, mar_option: 'accept_duels' }),
		403,
	);

	await alice.getByRole('button', { name: 'You must accept all duels' }).click();
	await alice.getByRole('button', { name: 'Take this Mar' }).click();
	await expect.poll(async () => (await festivity(g, planID)).host_mar_insists).toEqual(['accept_duels']);
	expect((await festivity(g, planID)).unchosen_host_mars ?? []).toEqual([]);
	expect((await festivity(g, planID)).guest_ious ?? []).toEqual([]);
	await expectLogLine(
		g,
		planID,
		"alice chose to accept any duel challenge for the rest of the event in answer to bob's insistence.",
	);

	// The scorecard now says the IOU is spent, and the host's mar is counted.
	await expect(scoreRow(carol, 'bob')).toContainText('got the better of the host');
	await expect(scoreRow(carol, 'alice')).toContainText('1 Mar from guests');
	await expect(alice.getByText('insists you take a Mar')).toHaveCount(0);
});

test('one roll at a time: while a roll-and-choice is open, nobody else may act — dice or choice', async ({
	browser,
}) => {
	const { g, planID } = await newFestivity(browser);
	const rollID = await startRoll(g, 'bob', planID);
	const { alice, carol } = await openPages(g, ['alice', 'carol']);

	// A bystander is told who they are waiting on and can't roll or opt out.
	await expect(carol.getByText('Waiting for bob to finish their roll…')).toBeVisible();
	await expect(carol.getByRole('button', { name: 'Roll', exact: true })).toBeDisabled();
	await expect(carol.getByRole('button', { name: 'Opt out' })).toBeDisabled();

	// The host has her hosting make but the server would refuse it now, so she is
	// told to wait rather than handed a picker that can only fail.
	await expect(alice.getByText('Waiting for bob to finish their roll…')).toBeVisible();
	await expect(alice.getByText('Take a Make — pick one')).toHaveCount(0);
	await expect(alice.getByRole('button', { name: /Take this Make/ })).toHaveCount(0);

	// The server refuses every other festivity action with the lock's own 409 —
	// including the host's.
	await expectLocked(await act(g, 'carol', planID, 'guest-roll', { action: 'roll' }));
	await expectLocked(await act(g, 'carol', planID, 'guest-roll', { action: 'opt_out' }));
	await expectLocked(await act(g, 'alice', planID, 'host-choice', { choice: 'spread_rumor', rumor_text: RUMOR }));

	// The lock outlasts the dice: bob's roll has resolved but he hasn't chosen yet.
	await forceRoll(g, rollID, 'make');
	await expectLocked(await act(g, 'carol', planID, 'guest-roll', { action: 'opt_out' }));
	await expectLocked(await act(g, 'alice', planID, 'host-choice', { choice: 'spread_rumor', rumor_text: RUMOR }));
	// The dice are done: the game now waits on bob alone, so carol sees his own choice screen as a copy
	// (round 16) and not her own wait line.
	await expect(carol.getByText('Waiting for bob to finish their roll…')).toHaveCount(0);
	// The host's own make is an optional move the server refuses while bob's choice is open: not drawn,
	// no wait line and no "While you wait" heading over nothing (round 16).
	await expect(alice.getByText('Waiting for bob to finish their roll…')).toHaveCount(0);
	// Her wait line going is how we know she has heard the dice: only now can "no button" mean anything.
	await expect(alice.getByRole('button', { name: 'End the event' })).toHaveCount(0);
	await expect(alice.locator('.step-heading', { hasText: 'While you wait' })).toHaveCount(0);

	// Bob concludes; the table is free again, and the host's picker is back.
	await choose(g, 'bob', planID, { choice: 'spread_rumor', rumor_text: RUMOR });
	await expect(alice.getByText('Take a Make — pick one')).toBeVisible();
	await expect(carol.getByRole('button', { name: 'Roll', exact: true })).toBeEnabled();
	await optOut(g, 'carol', planID);
	const res = await act(g, 'alice', planID, 'host-choice', { choice: 'spread_rumor', rumor_text: RUMOR });
	expect(res.status(), await res.text()).toBe(200);
});

test("the host's Make picker and pending Mar keep what she typed through a duel challenge", async ({ browser }) => {
	const { g, planID } = await newFestivity(browser);
	await bobMakes(g, planID);
	await optOut(g, 'dave', planID); // +1 host make: two to take
	expect((await act(g, 'bob', planID, 'insist-host-mar')).status()).toBe(200);
	const { alice, carol } = await openPages(g, ['alice', 'carol']);

	// Alice owes a Mar and holds two makes. She half-fills both cards.
	const mar = alice.locator('.choices-section', { hasText: 'bob insists you take a Mar' });
	await mar.getByRole('button', { name: 'A rumor spreads about you' }).click();
	await mar.getByRole('textbox', { name: 'The rumor about you' }).fill(MAR_RUMOR);
	const make = alice.locator('.choices-section', { hasText: 'Your extra Makes' });
	await make.getByRole('button', { name: 'Spread a new rumor' }).click();
	await make.getByRole('textbox', { name: 'Rumor text' }).fill(RUMOR);

	// The host's earned make is open while a mar is owed (nobody else is owed it), so she
	// spends one on a duel challenge to carol. Both of her cards leave the page while the
	// table waits on carol.
	const challenge = await act(g, 'alice', planID, 'host-choice', {
		choice: 'challenge_duel',
		target_player_id: g.ids.carol,
		duel_type: 'arms',
		preparation_notes: 'The orchard gate.',
	});
	expect(challenge.status(), await challenge.text()).toBe(201);
	// The game waits on the target alone: alice sees carol's own screen as a copy, her buttons greyed out.
	await expect(alice.getByRole('button', { name: 'Accept challenge' })).toBeDisabled();
	await expect(alice.getByText('bob insists you take a Mar')).toHaveCount(0);
	await expect(alice.getByText('Your extra Makes')).toHaveCount(0);

	// Carol waves it off. The cards come back with the picks and the words in them.
	await carol.getByRole('button', { name: 'Decline' }).click();
	await expect(alice.getByRole('button', { name: 'Accept challenge' })).toHaveCount(0); // she has heard
	await expect(mar.getByRole('textbox', { name: 'The rumor about you' })).toHaveValue(MAR_RUMOR);
	await expect(make.getByRole('textbox', { name: 'Rumor text' })).toHaveValue(RUMOR);
	await mar.getByRole('button', { name: 'Take this Mar' }).click();
	await expect.poll(async () => (await festivity(g, planID)).host_mar_insists).toEqual(['rumor_about_you']);
});

test('the lock also covers insisting and challenging, and frees when the roller chooses', async ({ browser }) => {
	const { g, planID } = await newFestivity(browser);
	// Bob and carol make and keep their IOUs: each could insist or challenge.
	await bobMakes(g, planID);
	await rollAndChoose(g, 'carol', planID, 'make', { choice: 'spread_rumor', rumor_text: RUMOR });

	// Dave's roll is open: each of these would otherwise succeed.
	const daveRoll = await startRoll(g, 'dave', planID);
	await expectLocked(await act(g, 'carol', planID, 'insist-host-mar'));
	await expectLocked(
		await act(g, 'alice', planID, 'host-choice', { choice: 'challenge_duel', target_player_id: g.ids.carol }),
	);
	await expectLocked(await act(g, 'carol', planID, 'challenge-duel', { target_player_id: g.ids.bob }));
	expect((await festivity(g, planID)).guest_ious).toEqual([g.ids.bob, g.ids.carol]);

	// Dave concludes; the same actions now go through, and the mar is the host's to settle.
	await forceRoll(g, daveRoll, 'make');
	await choose(g, 'dave', planID, { choice: 'spread_rumor', rumor_text: RUMOR });
	expect((await act(g, 'carol', planID, 'insist-host-mar')).status()).toBe(200);
	const settle = await act(g, 'alice', planID, 'resolve-host-mar', {
		insister_id: g.ids.carol,
		mar_option: 'accept_duels',
	});
	expect(settle.status(), await settle.text()).toBe(200);
	// (The roller's own exemption on insisting can't be shown: a guest only
	// holds an IOU once their roll-and-choice has concluded.)
});

test('an insisted mar pauses the event: nobody else rolls, opts out, insists or challenges until the host has chosen it', async ({
	browser,
}) => {
	const { g, planID } = await newFestivity(browser);
	await bobMakes(g, planID);
	await rollAndChoose(g, 'carol', planID, 'make', { choice: 'spread_rumor', rumor_text: RUMOR });
	expect((await act(g, 'bob', planID, 'insist-host-mar')).status()).toBe(200);
	const { alice, bob, carol, dave } = await openPages(g, ['alice', 'bob', 'carol', 'dave']);

	// The game waits on one step at a time: alice owes the mar alone.
	await expect(stepHeading(dave)).toHaveText('Waiting on alice. The festivity', { timeout: 10_000 });
	await expect(stepHeading(alice)).toHaveText('Your move. The festivity');
	// dave sees alice's own screen as a copy (her pending mar), and his own Roll and Opt out are moves
	// the server refuses while the mar is owed, so they are not drawn at all.
	await expect(dave.getByText('bob insists alice take a Mar')).toBeVisible();
	await expect(dave.getByRole('button', { name: 'Roll', exact: true })).toHaveCount(0);
	await expect(dave.getByRole('button', { name: 'Opt out' })).toHaveCount(0);
	// Carol holds an IOU of her own, but can't insist while bob's mar is owed.
	await expect(carol.getByRole('button', { name: 'Insist the host take a Mar' })).toHaveCount(0);

	for (const [who, route, body] of [
		['dave', 'guest-roll', { action: 'roll' }],
		['dave', 'guest-roll', { action: 'opt_out' }],
		['carol', 'insist-host-mar', undefined],
		['carol', 'challenge-duel', { target_player_id: g.ids.bob }],
	] as const) {
		const res = await act(g, who, planID, route, body);
		expect(res.status(), `${who} ${route}`).toBe(409);
		expect(await res.text()).toContain('insisted on a mar');
	}

	// The host chooses; the table is open again and waits on the guests who owe.
	const settle = await act(g, 'alice', planID, 'resolve-host-mar', {
		insister_id: g.ids.bob,
		mar_option: 'accept_duels',
	});
	expect(settle.status(), await settle.text()).toBe(200);
	await expect(dave.getByRole('button', { name: 'Roll', exact: true })).toBeEnabled();
	await expect(stepHeading(bob)).toHaveText(
		/^Waiting\s+on\s+(carol\s+and\s+dave|dave\s+and\s+carol)\.\s+The\s+festivity$/,
		{
			timeout: 10_000,
		},
	);
	expect((await act(g, 'dave', planID, 'guest-roll', { action: 'opt_out' })).status()).toBe(200);
});

test('the host ends the event only when everything is settled; generic complete is closed', async ({ browser }) => {
	const { g, planID } = await newFestivity(browser);
	const { alice, bob, carol } = await openPages(g, ['alice', 'bob', 'carol']);
	const end = alice.getByRole('button', { name: 'End the event' });

	// Guests haven't chosen: gated, in the UI and on the server. The generic
	// complete route can't reach the roster, so it is refused outright.
	await expect(end).toHaveCount(0);
	await expectStatus(await act(g, 'alice', planID, 'end-event'), 409);
	await expectStatus(await act(g, 'alice', planID, 'complete'), 409);

	await bobMakes(g, planID); // bob: a make, so an IOU
	await optOut(g, 'carol', planID); // +1 host make
	await rollAndChoose(g, 'dave', planID, 'mar', { choice: 'accept_duels' }); // +1 host make

	// Every guest has chosen and the host has three earned makes. Makes are
	// optional (owner ruling 2026-11-03): only bob's mar still holds the event
	// open. The host takes two and will leave the third unclaimed.
	await expect(alice.getByText('0 of 3 taken')).toBeVisible();
	await expect(end).toHaveCount(0);
	await expectStatus(await act(g, 'alice', planID, 'end-event'), 409);
	for (let i = 0; i < 2; i++) {
		const res = await act(g, 'alice', planID, 'host-choice', { choice: 'spread_rumor', rumor_text: RUMOR });
		expect(res.status(), await res.text()).toBe(200);
	}

	// bob's mar is still owed. PROVISIONAL: the owner ruled the guest's mar
	// compulsory "for now" (audit Tier 3 #12, listed in principle 6's register
	// of rules-optional choices). If it becomes waivable, this pin and the "IOU
	// gating" half of the end gate change with it.
	await expect(scoreRow(alice, 'alice')).toContainText('2 of 3 Makes taken');
	await expect(end).toHaveCount(0);
	await expectStatus(await act(g, 'alice', planID, 'end-event'), 409);

	// Bob insists; until the host has chosen and settled the mar, still gated.
	await act(g, 'bob', planID, 'insist-host-mar').then((r) => expect(r.status()).toBe(200));
	await expect(alice.getByText('bob insists you take a Mar')).toBeVisible();
	await expect(end).toHaveCount(0);
	await expectStatus(await act(g, 'alice', planID, 'end-event'), 409);

	await alice.getByRole('button', { name: 'You must accept all duels' }).click();
	await alice.getByRole('button', { name: 'Take this Mar' }).click();

	// Now it can end. Only the host is offered the button; a guest is refused.
	await expect(end).toBeEnabled();
	await expect(alice.getByText('Ending now forfeits your 1 unclaimed Make.')).toBeVisible();
	await expect(scoreRow(bob, 'alice')).toContainText('1 Mar from guests');
	// The game now waits on the host alone, so End is the step's main button and a guest sees the host's screen as a
	// copy: End is drawn in its body, greyed and inert, and never under "While you wait" (owner, 2026-12-03).
	await expect(bob.getByRole('button', { name: 'End the event' })).toBeDisabled();
	await expect(bob.locator('.step-heading', { hasText: 'While you wait' })).toHaveCount(0);
	await expectStatus(await act(g, 'bob', planID, 'end-event'), 403);
	await end.click();

	await expect.poll(() => planStatus(g, planID)).toBe('resolved');
	expect(await planResult(g, planID)).toBe('make');
	// The table is told it wound down, the panel clears for everyone, and the
	// record moves on to the next scene.
	await expect
		.poll(async () => (await festivityLog(g, planID, false)).some((l) => l.includes('The festivity drew to a close.')))
		.toBe(true);
	await expectLogContaining(g, planID, 'leaving 1 earned make unclaimed');
	for (const page of [alice, bob, carol]) {
		await expect(page.getByText('The Talk of the Event')).toHaveCount(0);
		await expect(page.getByRole('button', { name: 'End the event' })).toHaveCount(0);
		// The open step's heading says the ask. (Not a text match on the words: the closing post
		// now ends "Next: <who> to set the scene.", which a substring match also hits.)
		await expect(stepHeading(page)).toContainText('Set the scene');
	}
	// Nothing further is accepted.
	await expectStatus(await act(g, 'alice', planID, 'end-event'), 409);
	await expectStatus(await act(g, 'carol', planID, 'guest-roll', { action: 'opt_out' }), 409);
	await expectStatus(await act(g, 'alice', planID, 'host-choice', { choice: 'spread_rumor', rumor_text: RUMOR }), 409);
});

test('the host spends an earned make on a duel; a guest bound by accept_duels cannot decline', async ({ browser }) => {
	const { g, planID } = await newFestivity(browser);
	await rollAndChoose(g, 'carol', planID, 'mar', { choice: 'accept_duels' }); // +1 host make, carol must accept
	const { alice, carol, dave } = await openPages(g, ['alice', 'carol', 'dave']);

	// First make: a challenge to dave, through the host's picker.
	await expect(alice.getByText('0 of 2 taken')).toBeVisible();
	await alice.getByRole('button', { name: 'Propose a duel' }).click();
	await alice.getByRole('button', { name: 'dave', exact: true }).click();
	await alice.getByRole('textbox', { name: 'Location' }).fill('The old orchard.');
	await alice.getByRole('button', { name: 'Take this Make (2 left)' }).click();
	await expect.poll(async () => (await festivity(g, planID)).host_makes_taken).toEqual(['challenge_duel']);
	expect((await festivity(g, planID)).pending_challenge).toMatchObject({
		challenger_id: g.ids.alice,
		target_id: g.ids.dave,
		duel_type: 'arms',
		notes: 'The old orchard.',
	});
	await expectLogContaining(g, planID, 'alice threw down a challenge across the hall, calling out dave to a duel.');

	// Only the target is asked; everyone else sees the table paused.
	await expect(dave.getByRole('button', { name: 'Accept challenge' })).toBeEnabled();
	await expect(dave.getByRole('button', { name: 'Decline' })).toBeEnabled();
	await expect(dave.getByText("you can't decline")).toHaveCount(0);
	// Everyone else sees the target's own screen as a copy: its buttons drawn greyed out.
	await expect(carol.getByRole('button', { name: 'Accept challenge' })).toBeDisabled();
	await expect(alice.getByRole('button', { name: 'Accept challenge' })).toBeDisabled();
	await expectStatus(await act(g, 'carol', planID, 'respond-challenge', { accept: false }), 403);

	await dave.getByRole('button', { name: 'Decline' }).click();
	await expectLogContaining(g, planID, "dave waved off alice's challenge, and the moment passed.");
	await expect.poll(async () => (await festivity(g, planID)).pending_challenge ?? null).toBeNull();

	// The make is spent whether or not it is accepted. Her second goes at carol,
	// who took accept_duels: the picker says so and she cannot decline.
	await alice.getByRole('button', { name: 'Propose a duel' }).click();
	await alice.getByRole('button', { name: 'carol', exact: true }).click();
	await expect(alice.getByText('This challenge must be accepted.')).toBeVisible();
	await alice.getByRole('textbox', { name: 'Location' }).fill('The mill yard.');
	await alice.getByRole('button', { name: 'Take this Make (1 left)' }).click();
	await expect
		.poll(async () => (await festivity(g, planID)).host_makes_taken)
		.toEqual(['challenge_duel', 'challenge_duel']);
	await expect(carol.getByRole('button', { name: 'Accept challenge' })).toBeEnabled();
	await expect(carol.getByRole('button', { name: 'Decline' })).toBeDisabled();
	// And she is told why on the page, where a touch screen can read it.
	await expect(
		carol.getByText("You must accept any duel challenge during this event, so you can't decline."),
	).toBeVisible();
	// alice sees carol's own screen as a copy, so the line names carol, and her buttons greyed out.
	await expect(
		alice.getByText("carol must accept any duel challenge during this event, so they can't decline."),
	).toBeVisible();
	await expectStatus(await act(g, 'carol', planID, 'respond-challenge', { accept: false }), 409);
	await expectStatus(await act(g, 'alice', planID, 'host-choice', { choice: 'spread_rumor', rumor_text: RUMOR }), 409);
});

// The table keeps one active roll per row, and a duel the festivity spawns shares
// the festivity's row. The duel's panel is handed only its own roll: before it has
// rolled, the festivity guest's resolved mar is not on its card, and it does not
// stand in for the duel's result (the winner-takes-N step reads that result).
test("a duel the festivity spawns does not show the festivity guest's roll before it has rolled", async ({
	browser,
}) => {
	const { g, planID } = await newFestivity(browser);
	const { alice, carol } = await openPages(g, ['alice', 'carol']);

	// Carol's roll resolves as a mar: it is the row's active roll for everyone.
	await rollAndChoose(g, 'carol', planID, 'mar', { choice: 'accept_duels' }); // +1 host make
	await expect(alice.getByText('0 of 2 taken')).toBeVisible();

	// The host spends it on a duel against carol; carol accepts, and the duel
	// spawns on this row, paused over the festivity.
	const challenge = await act(g, 'alice', planID, 'host-choice', {
		choice: 'challenge_duel',
		target_player_id: g.ids.carol,
		duel_type: 'arms',
		preparation_notes: 'The orchard gate.',
	});
	expect(challenge.ok(), await challenge.text()).toBeTruthy();
	await expect(tableTitle(alice)).toHaveText(/^Row\s+\d+\s+·\s+Host\s+Festivity$/);
	await carol.getByRole('button', { name: 'Accept challenge' }).click();
	await expect.poll(async () => (await festivity(g, planID)).pending_duel_plan_id ?? null).not.toBeNull();
	// A plan resolving inside another names both, live, at both seats (DECISIONS, "The title names the
	// row's step").
	await expect(tableTitle(alice)).toHaveText(/^Row\s+\d+\s+·\s+Festivity\s+·\s+Duel$/);
	await expect(tableTitle(carol)).toHaveText(/^Row\s+\d+\s+·\s+Festivity\s+·\s+Duel$/);

	// The duel is on screen for carol (its stakes step) and no roll is drawn on it.
	await expect(carol.getByText('The stakes', { exact: false }).first()).toBeVisible();
	await expect(carol.getByText(/Rolled\s+(MAR|MAKE)/i)).toHaveCount(0);
	await expect(carol.locator('.die-tile')).toHaveCount(0);
});

test('a festivity duel: its Public Record line opens the "is resolving" post while it resolves, and after it has resolved', async ({
	browser,
}) => {
	const { g, planID } = await newFestivity(browser);
	const { alice, carol } = await openPages(g, ['alice', 'carol']);
	const alicePeer = await addPeer(g, 'alice', 'Alice Peer', ['unleveraged']);
	const carolPeer = await addPeer(g, 'carol', 'Carol Peer', ['unleveraged']);

	// The duel starts resolving the moment carol accepts, so its record line can only
	// reach the plan.resolving post the accept writes, and the live record must show it.
	await rollAndChoose(g, 'carol', planID, 'mar', { choice: 'accept_duels' });
	const challenge = await act(g, 'alice', planID, 'host-choice', {
		choice: 'challenge_duel',
		target_player_id: g.ids.carol,
		duel_type: 'arms',
		preparation_notes: 'The orchard gate.',
	});
	expect(challenge.ok(), await challenge.text()).toBeTruthy();
	await carol.getByRole('button', { name: 'Accept challenge' }).click();
	await expect.poll(async () => (await festivity(g, planID)).pending_duel_plan_id ?? null).not.toBeNull();
	const duelID = (await festivity(g, planID)).pending_duel_plan_id as number;

	const record = alice.locator('[data-pane="record"]');
	const duelLine = () => record.getByRole('button', { name: /^Propose Duel by alice/ });

	// While it resolves: the line is on the live record (no reload), reads Resolving, and the
	// tap lands on the duel's own block.
	await openPane(alice, 'Public Record');
	await expect(duelLine()).toHaveAttribute('aria-label', /Resolving/);
	await duelLine().click();
	await expectLandedOn(alice, duelID);

	// After it has resolved: each duellist stakes a peer, then alice declares and carol answers.
	const duel = {
		gameID: g.gameID,
		planID: duelID,
		ids: { alice: g.ids.alice, bob: g.ids.bob, carol: g.ids.carol },
		ctx: { alice: g.ctx.alice, bob: g.ctx.bob, carol: g.ctx.carol },
	} as Duel;
	expect((await selectStakes(duel, 'alice', [alicePeer])).ok()).toBeTruthy();
	expect((await selectStakes(duel, 'carol', [carolPeer])).ok()).toBeTruthy();
	const stakes = (await duelState(duel, 'alice')).stakes;
	const aliceStake = stakes.find((x) => x.player_id === g.ids.alice);
	const carolStake = stakes.find((x) => x.player_id === g.ids.carol);
	expect(aliceStake, 'alice has a stake').toBeTruthy();
	expect(carolStake, 'carol has a stake').toBeTruthy();
	// Initiative goes to whichever duellist the rules give it to, so whoever the server lets
	// declare does, and the other answers with their stake.
	const aliceDeclares = (await declare(duel, 'alice', aliceStake!.id, 'high')).ok();
	if (!aliceDeclares) {
		const d = await declare(duel, 'carol', carolStake!.id, 'high');
		expect(d.ok(), await d.text()).toBeTruthy();
	}
	const answered = await respond(
		duel,
		aliceDeclares ? 'carol' : 'alice',
		aliceDeclares ? carolStake!.id : aliceStake!.id,
	);
	expect(answered.ok(), await answered.text()).toBeTruthy();

	// On a mar the other duellist may spare the loser's stake: they take it, as propose_duel does.
	await expect
		.poll(
			async () => {
				for (const [who, peer] of [
					['alice', 'Alice Peer'],
					['carol', 'Carol Peer'],
				] as const) {
					for (const page of [alice, carol]) {
						const spare = page.getByRole('button', { name: `Spare ${who}` });
						if (!(await spare.isVisible())) continue;
						const claim = section(page, 'every staked asset on both sides');
						await claim.locator('.card', { hasText: peer }).getByRole('checkbox').click();
						await claim.getByRole('button', { name: /^Take 1 staked asset/ }).click();
					}
				}
				return planStatus(g, duelID);
			},
			{ timeout: 15_000, message: 'the duel should settle' },
		)
		.toBe('resolved');

	await openPane(alice, 'Public Record');
	await duelLine().click();
	await expectLandedOn(alice, duelID);
});

test('mars the host settles herself: break_self tears her main character; a fallen-out peer rejoins broken at the end', async ({
	browser,
}) => {
	const { g, planID } = await newFestivity(browser);
	// Alice's main character needs a second marginalia (so one tear doesn't
	// destroy it), and she needs a non-main peer with two (so the rejoin break
	// tears rather than destroys).
	const mc = await mainCharacter(g, 'alice');
	await addMarginalia(g, 'alice', mc.id, 'Quick to anger.');
	const peerID = await addPeer(g, 'alice', 'Lord Quill', ['Fond of cards.', 'Owes everyone.']);

	await bobMakes(g, planID);
	await rollAndChoose(g, 'carol', planID, 'make', { choice: 'spread_rumor', rumor_text: RUMOR });
	await optOut(g, 'dave', planID); // +1 host make: two to take
	// One mar at a time: carol can't insist until alice has chosen bob's.
	expect((await act(g, 'bob', planID, 'insist-host-mar')).status()).toBe(200);
	expect((await act(g, 'carol', planID, 'insist-host-mar')).status()).toBe(409);
	const { alice, bob } = await openPages(g, ['alice', 'bob']);

	// The insisting guest can't pick or supply the host's asset; the host does.
	await expect(alice.getByText('bob insists you take a Mar')).toBeVisible();
	await expect(scoreRow(bob, 'alice')).toContainText('Mar to choose');

	// break_self: the host picks which marginalia on her own main character tears.
	const quick = mc.marginalia.length ? mc.marginalia[0].id : 0;
	const tear = await act(g, 'alice', planID, 'resolve-host-mar', {
		insister_id: g.ids.bob,
		mar_option: 'break_self',
		marginalia_id: quick,
	});
	expect(tear.status(), await tear.text()).toBe(200);
	await expect
		.poll(async () => {
			const m = (await mainCharacter(g, 'alice')).marginalia.find((x) => x.id === quick);
			return m?.is_torn;
		})
		.toBe(true);
	expect((await mainCharacter(g, 'alice')).is_destroyed).toBe(false);

	// disagreement: carol insists now that bob's mar is chosen; her peer goes to the
	// centre, still hers; a main character can't.
	expect((await act(g, 'carol', planID, 'insist-host-mar')).status()).toBe(200);
	await expectStatus(
		await act(g, 'alice', planID, 'resolve-host-mar', {
			insister_id: g.ids.carol,
			mar_option: 'disagreement',
			asset_id: mc.id,
		}),
		400,
	);
	const fall = await act(g, 'alice', planID, 'resolve-host-mar', {
		insister_id: g.ids.carol,
		mar_option: 'disagreement',
		asset_id: peerID,
	});
	expect(fall.status(), await fall.text()).toBe(200);
	await expect.poll(async () => (await festivity(g, planID)).centered_asset_ids).toEqual([peerID]);
	await expectLogContaining(g, planID, 'fell out with their peer **Lord Quill**');
	await expect(alice.getByText('Peers who may join a retinue')).toBeVisible();
	await expect(alice.getByRole('listitem').filter({ hasText: 'Lord Quill' })).toBeVisible();

	// Nobody takes him. Ending the event sends him home broken (torn, not destroyed).
	for (let i = 0; i < 2; i++) {
		const res = await act(g, 'alice', planID, 'host-choice', { choice: 'spread_rumor', rumor_text: RUMOR });
		expect(res.status(), await res.text()).toBe(200);
	}
	const end = await act(g, 'alice', planID, 'end-event');
	expect(end.status(), await end.text()).toBe(200);
	await expectLogContaining(g, planID, '**Lord Quill** rejoined alice, broken by the falling-out.');
	const quill = (await assetsOf(g)).find((a) => a.id === peerID)!;
	expect(quill.owner_id).toBe(g.ids.alice);
	expect(quill.is_destroyed).toBe(false);
	expect(quill.marginalia.filter((m) => m.is_torn)).toHaveLength(1);
});
