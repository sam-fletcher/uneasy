import {
	test,
	expect,
	expectFailedRequest,
	request as pwRequest,
	type BrowserContext,
	type Locator,
	type Page,
} from './fixtures';
import { E2E } from './baseUrl';
import {
	afterTwoFrames,
	cleanupGameAfterEach,
	stepHeading,
	expectWaitingOn,
	waitingOnNames,
	visitTable,
	reloadTable,
	serverHasCaughtUp,
	watchFrames,
} from './helpers';
import { expectFadeSound } from './helpers/fadeAudit';
import { changes, framesOf, recordFrames, slowRowState } from './helpers/stepFrames';
import {
	seedWarGame,
	runScene,
	declareWar,
	joinWar,
	revealFaces,
	advanceTo,
	warAtCostRow,
	warState,
	assetNamed,
	frontPayer,
	openAll,
	expectLogged,
	postWith,
	closeContextsAfterEach,
	WHO,
	type WarGame,
	type Who,
} from './helpers/make_war';

// Regression specs for what the 12-plan UX audit fixed in Make War:
//   · declaring war: pick the enemies, give a casus belli; the war opens a
//     delay vote (average of the revealed faces, rounded up) that anyone not
//     yet in may join either side of, or sit out;
//   · the cost of battle is owed per opponent, in reverse power order, and is
//     shown in the PLAY AREA to everyone (audit #2: it used to hide behind a
//     32px header chip); the open step's heading and the clocks name the one payer;
//   · peace (audit #8): the bar names the voters, a rejection is announced
//     and hands the gate back to the payer, unanimity ends the war;
//   · surrender is a form of paying the cost; when it empties a side the war
//     ends in the same call, the claims stay open, and the panel stays up for
//     the claimant (f6d17fd, fa13795) while bystanders are told whose choice
//     the table is waiting on.
//
// Setup goes over the API; the panels under test are driven through the UI.
// Dev seed ranks make carol the lowest power, then bob, then alice, so the
// payment order is carol, bob, alice (the specs read it from the war rather
// than assume it). Every seeded player owns "<name>'s holding", "...'s
// artifact" and so on, each with one marginalia.

const track = cleanupGameAfterEach();
closeContextsAfterEach();

const NOTES = 'The border has been insulted once too often.';
// The words only a claimant's own pick says.
const SPOILS = /surrendered\. Pick one of their assets to take/;

async function game(browser: Parameters<typeof seedWarGame>[0], viewport = { width: 375, height: 812 }) {
	const g = await seedWarGame(browser, viewport);
	track(g.gameID);
	return g;
}

/** alice (side 1) and carol (side 1) against bob; carol pays first at row 5. */
function threeWayWar(g: WarGame) {
	return warAtCostRow(g, { joins: [['carol', 1]], faces: { alice: 2, bob: 3, carol: 1 } });
}

/** Open a peace proposal from the payer's cost-of-battle form. */
async function proposePeace(page: Page, opponent: string, terms: string) {
	await opponentChip(page, opponent);
	await page.getByRole('button', { name: 'Propose peace' }).click();
	await page.getByPlaceholder('Describe the terms you propose…').fill(terms);
	await page.getByRole('button', { name: 'Propose peace' }).last().click();
}

/** The payer's cost-of-battle form: a labelled group, since the heading above it already says the ask. */
// The payer's own screen says "Your"; a watcher's copy of it names the payer.
const costForm = (page: Page, whose = 'Your') => page.getByRole('group', { name: `${whose} cost of battle` });

/** Tick the (only) marginalia on `assetName`'s card in the "Your cost of battle" picker. */
async function tearMarginalia(page: Page, assetName: string) {
	await costForm(page).locator('.card', { hasText: assetName }).locator('.m-tap').click();
}

async function opponentChip(page: Page, name: string) {
	await costForm(page).getByRole('button', { name, exact: true }).click();
}

/** Each side's column, either side of war's mark. */
async function expectSides(page: Page | Locator, one: string, two: string) {
	await expect(page.locator('.war-sides .side[data-side="1"]')).toContainText(one);
	await expect(page.locator('.war-sides .side[data-side="2"]')).toContainText(two);
}

/** The parts of a step stand in this order, top to bottom ("The war's screens"). */
async function expectTopToBottom(parts: Locator[]) {
	for (const part of parts) await expect(part).toBeVisible();
	const tops = await Promise.all(parts.map(async (l) => (await l.boundingBox())!.y));
	expect(tops, 'the parts of the step, top to bottom').toEqual([...tops].sort((a, b) => a - b));
}

/** The war band at the top of Play, named for the war ("alice’s war on bob"). */
const warBand = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(name) });

async function planRow(g: WarGame): Promise<number | null> {
	const res = await g.ctx.alice.request.get(`/api/tables/${g.gameID}/plans`);
	const { plans } = (await res.json()) as { plans: { id: number; row_number: number | null }[] };
	return plans.find((p) => p.id === g.planID)!.row_number;
}

test('declaring war: enemies and a casus belli are both required, and the declaration is public', async ({
	browser,
}) => {
	const g = await game(browser);
	await runScene(g);
	const alice = await g.ctx.alice.newPage();
	await visitTable(alice, g.gameID);

	await alice.getByText('Make War', { exact: true }).click();
	const prepare = alice.getByRole('button', { name: 'Prepare to Make War' });
	await expect(prepare).toBeDisabled();

	await alice.getByRole('button', { name: 'bob', exact: true }).click();
	await expect(prepare).toBeDisabled(); // enemies alone are not enough
	await alice.getByPlaceholder('Why are you going to war?').fill(NOTES);
	await expect(prepare).toBeEnabled();
	await prepare.click();

	await expect
		.poll(async () => {
			const res = await g.ctx.alice.request.get(`/api/tables/${g.gameID}/plans`);
			const { plans } = (await res.json()) as {
				plans: { plan_type: string; preparer_id: number; resolution_data: string }[];
			};
			const war = plans.find((p) => p.plan_type === 'make_war');
			return war ? [war.preparer_id, JSON.parse(war.resolution_data).make_war.enemy_player_ids] : null;
		})
		.toEqual([g.ids.alice, [g.ids.bob]]);

	// The declaration is public at once: its own line, before the vote places the war.
	await expectLogged(g, 'declared war on');
});

test('declaring war: the server refuses a war on nobody, on yourself, or on someone outside the game', async ({
	browser,
}) => {
	const g = await game(browser);
	await runScene(g);
	const prep = (enemy_player_ids: number[]) =>
		g.ctx.alice.request.post(`/api/tables/${g.gameID}/prepare-plan`, {
			data: { plan_type: 'make_war', enemy_player_ids, preparation_notes: NOTES },
		});
	expect((await prep([])).status()).toBe(400);
	expect((await prep([g.ids.bob, g.ids.bob])).status()).toBe(400);
	expect((await prep([g.ids.alice])).status()).toBe(400);
	expect((await prep([999_999])).status()).toBe(400);
});

test('delay vote: a bystander sees the sides and the join choices; the participants do not', async ({ browser }) => {
	const g = await game(browser);
	await runScene(g);
	await declareWar(g);
	const { alice, bob, carol } = await openAll(g);

	for (const p of [alice, bob, carol]) {
		// Who is on each side: no band names the war before the vote closes.
		await expectSides(p, 'alice', 'bob');
		await expect(stepHeading(p)).toContainText('The plan’s delay');
	}
	// The two in the war reveal a face and owe nothing else; carol only watches.
	await expect(alice.getByRole('button', { name: 'Submit' })).toBeVisible();
	await expect(bob.getByRole('button', { name: 'Submit' })).toBeVisible();
	// Carol is not in the war: she sees alice's own ballot, greyed and empty (round 16), its buttons drawn
	// and doing nothing; pressing one changes nothing for anyone.
	await expect(carol.getByRole('button', { name: 'Submit', exact: true })).toHaveAttribute('aria-disabled', 'true');
	await carol.getByRole('button', { name: 'Pick 2' }).click({ force: true });
	await expect(carol.locator('[aria-pressed="true"]')).toHaveCount(0);
	await expect(stepHeading(carol)).toContainText('The plan’s delay');
	await expectWaitingOn(carol, ['alice', 'bob'], 'carol');

	// Three chips named for the leaders. Nothing is picked, so nothing is priced
	// and the main button waits.
	for (const name of ['Join alice', 'Join bob', 'Stay out']) {
		await expect(carol.getByRole('button', { name, exact: true })).toBeVisible();
	}
	await expect(carol.getByRole('button', { name: 'Choose an option' })).toBeDisabled();
	await expect(carol.getByText('You’re not in this war.')).toBeVisible();
	await expectFadeSound(carol); // the delay-reveal takeover, drawn as alice
	for (const p of [alice, bob]) {
		await expect(p.getByRole('button', { name: 'Join alice', exact: true })).toHaveCount(0);
		await expect(p.getByRole('button', { name: 'Stay out', exact: true })).toHaveCount(0);
	}
});

test('delay vote: joining a side is free before the war begins and puts the joiner in the vote', async ({
	browser,
}) => {
	const g = await game(browser);
	await runScene(g);
	await declareWar(g);
	const { alice, carol } = await openAll(g);

	// A side other than 1 or 2 is a bad request — sent by carol, who is not yet in
	// the war, so only the side itself can be what is wrong.
	const bad = await g.ctx.carol.request.post(`/api/plans/${g.planID}/join-war`, { data: { side: 3 } });
	expect(bad.status()).toBe(400);
	expect((await warState(g)).participants).toHaveLength(2);

	// Joining takes two taps: pick a side, read what it costs, then commit to it.
	await carol.getByRole('button', { name: 'Join bob', exact: true }).click();
	await expect(carol.getByText('Joining is free while the war’s delay is still being voted')).toBeVisible();
	expect((await warState(g)).participants, 'picking is not joining').toHaveLength(2);
	await carol.getByRole('button', { name: 'Join bob’s side' }).click();

	await expect
		.poll(async () => {
			const s = await warState(g);
			return s.participants.map((p) => [p.player_id, p.side]);
		})
		.toEqual([
			[g.ids.alice, 1],
			[g.ids.bob, 2],
			[g.ids.carol, 2],
		]);

	// Carol now owes a face like the other two, and the others see her seated.
	await expect(carol.getByRole('button', { name: 'Submit' })).toBeVisible();
	await expect(carol.getByRole('button', { name: 'Join alice', exact: true })).toHaveCount(0);
	await expect(alice.locator('.side[data-side="2"]')).toContainText('carol');

	// Once in, a second join is refused rather than silently moving sides.
	const again = await g.ctx.carol.request.post(`/api/plans/${g.planID}/join-war`, { data: { side: 1 } });
	expect(again.status()).toBe(409);
});

// "Stay out" is a client-only note (warStayOuts), not a server state: the war
// itself is unchanged by it, so there is no server read to pin here beyond "nobody
// joined". It is also not final: the war can be joined for as long as it lasts, so
// the chips stay with "Stay out" picked, and picking a side starts a join.
test('delay vote: "Stay out" is two taps, becomes a note, and can still be changed to a join', async ({ browser }) => {
	const g = await game(browser);
	await runScene(g);
	await declareWar(g);
	const { carol } = await openAll(g);
	const chips = carol.getByRole('group', { name: 'Your choice' });

	await chips.getByRole('button', { name: 'Stay out' }).click();
	await expect(carol.getByText('Staying out tells the table you won’t join.')).toBeVisible();
	await carol.locator('.join-main').click();
	await expect(carol.getByText('You’re staying out of this war.')).toBeVisible();
	await expect(carol.locator('.join-main')).toHaveCount(0);
	await expect(chips.getByRole('button', { name: 'Stay out' })).toHaveAttribute('aria-pressed', 'true');
	expect((await warState(g)).participants).toHaveLength(2);

	// Changing your mind: a side can be picked again, and the join button returns.
	await chips.getByRole('button', { name: 'Join alice' }).click();
	await expect(carol.getByRole('button', { name: 'Join alice’s side' })).toBeVisible();
	await expect(carol.getByText('You’re staying out of this war.')).toHaveCount(0);
});

test('delay vote: the delay is the average of the faces rounded up, and the vote closes on the last face', async ({
	browser,
}) => {
	// 2 and 3 average 2.5 → 3 rows after the declaration (row 1).
	const g = await game(browser);
	await runScene(g);
	await declareWar(g);
	expect(await planRow(g)).toBeNull();
	await revealFaces(g, { alice: 2 });
	expect(await planRow(g), 'one face is not the whole vote').toBeNull();
	await revealFaces(g, { bob: 3 });
	expect(await planRow(g)).toBe(4);

	// Three faces, 2+3+1 = 6/3 = 2 exactly → row 3.
	const g2 = await game(browser);
	await runScene(g2);
	await declareWar(g2);
	await joinWar(g2, 'carol', 1);
	await revealFaces(g2, { alice: 2, bob: 3, carol: 1 });
	expect(await planRow(g2)).toBe(3);
});

test('cost of battle: owed per opponent, shown in the play area to everyone, and the bar names the one payer', async ({
	browser,
}) => {
	const g = await game(browser);
	await threeWayWar(g);

	// carol (side 1) owes bob; bob (alone on side 2) owes both alice and carol;
	// alice owes bob — one cost per opponent on the other side.
	const s = await warState(g);
	const owed = s.outstanding_costs.map((c) => `${c.payer_id}>${c.opponent_id}`).sort();
	expect(owed).toEqual(
		[
			`${g.ids.alice}>${g.ids.bob}`,
			`${g.ids.bob}>${g.ids.alice}`,
			`${g.ids.bob}>${g.ids.carol}`,
			`${g.ids.carol}>${g.ids.bob}`,
		].sort(),
	);
	const payer = await frontPayer(g);
	expect(payer).toBe('carol');

	const pages = await openAll(g);
	for (const who of ['alice', 'bob', 'carol'] as Who[]) {
		const p = pages[who];
		// The whole thing is in the play area, not behind the header chip.
		await expect(p.getByText('Still to pay')).toBeVisible();
		await expect(stepHeading(p)).toContainText('Pay the cost of battle');
		await expect(p.locator('.war-sides .side[data-side="1"]')).toContainText('alice');
		await expect(warBand(p, 'alice’s war on bob')).toBeVisible();
	}
	// Every payer and the opponent each payment is against, in the order they pay: the one thing
	// the heading cannot carry.
	await expect(pages.bob.locator('.owed-line')).toHaveText([
		'carol against bob',
		'bob against alice and carol',
		'alice against bob',
	]);
	// One order for every war step: what can happen, the sides, the casus belli, then your own
	// controls, and who is still to pay under them.
	await expectTopToBottom([
		pages.carol.getByRole('button', { name: /What can happen/ }),
		pages.carol.locator('.war-sides'),
		pages.carol.locator('.quoted-text', { hasText: 'casus belli' }),
		costForm(pages.carol),
		pages.carol.getByText('Still to pay'),
	]);
	// Inside the form, how you pay comes before whom: proposing peace has no opponent.
	await expectTopToBottom([
		costForm(pages.carol).getByText('How you pay'),
		costForm(pages.carol).getByText('Opponent', { exact: true }),
	]);
	// The payer is told it is their turn and given the form; the rest are told who.
	await expect(stepHeading(pages.carol)).toContainText(
		/^Your\s+move(?:\s+·\s+also\s+.+)?\.\s+Pay\s+the\s+cost\s+of\s+battle$/,
	);
	await expect(costForm(pages.carol)).toBeVisible();
	await expectWaitingOn(pages.carol, ['carol'], 'carol');
	for (const who of ['alice', 'bob'] as Who[]) {
		await expect(stepHeading(pages[who])).toContainText('Waiting on carol. Pay the cost of battle');
		// The copy (round 16): carol's own form, drawn and doing nothing, with nothing paid or picked.
		await expect(costForm(pages[who], "carol's")).toBeVisible();
		await expect(
			costForm(pages[who], "carol's").getByRole('button', { name: 'Pay cost', exact: true }),
		).toHaveAttribute('aria-disabled', 'true');
		await expect(costForm(pages[who], "carol's").locator('[aria-pressed="true"]')).toHaveCount(1); // the form's resting "Break an asset"
		await expectFadeSound(pages[who]); // the war-gate takeover, drawn as carol
		await expectWaitingOn(pages[who], ['carol'], who);
	}
	// People already in the war are not offered a side to join.
	await expect(pages.alice.getByRole('button', { name: 'Choose an option' })).toHaveCount(0);
});

test('cost of battle: the surrender checkbox is a box with its words beside it on a phone', async ({ browser }) => {
	const g = await game(browser);
	await warAtCostRow(g);
	expect(await frontPayer(g)).toBe('bob');
	const bob = (await openAll(g)).bob;
	await opponentChip(bob, 'alice');
	await bob.getByRole('button', { name: 'Break an asset' }).click();

	// A checkbox is its own small box, not a row: the global text-field rule must
	// not stretch it. Its words sit to the box's right, inside the phone's width.
	const surrender = bob.getByRole('checkbox', { name: 'Surrender after this payment' });
	const words = bob.getByText('Surrender after this payment');
	await expect(words).toBeVisible();
	const box = await surrender.boundingBox();
	const text = await words.boundingBox();
	const { width } = bob.viewportSize()!;
	expect(box!.width, 'the checkbox is a box, not the full row').toBeLessThanOrEqual(24);
	expect(text!.x, 'the words sit beside the box').toBeGreaterThan(box!.x + box!.width);
	expect(text!.x + text!.width, 'the words are on the phone').toBeLessThanOrEqual(width);
});

test('cost of battle: paying by breaking tears the marginalia, hands the turn on, and refuses the wrong payer', async ({
	browser,
}) => {
	const g = await game(browser);
	await threeWayWar(g);
	const { alice, bob, carol } = await openAll(g);

	// Not alice's turn: refused with a conflict, not a 500, and nothing is spent.
	const aliceHolding = await assetNamed(g, "alice's holding");
	const early = await g.ctx.alice.request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
		data: { opponent_id: g.ids.bob, choice: 'break_asset', marginalia_id: aliceHolding.marginalia[0].id },
	});
	expect(early.status()).toBe(409);
	expect((await assetNamed(g, "alice's holding")).marginalia[0].is_torn).toBe(false);

	// Carol pays through the form: opponent, break an asset, tap the marginalia.
	await opponentChip(carol, 'bob');
	await carol.getByRole('button', { name: 'Break an asset' }).click();
	const pay = carol.getByRole('button', { name: 'Pay cost' });
	await expect(pay).toBeDisabled(); // nothing chosen to tear yet
	await tearMarginalia(carol, "carol's holding");
	await expect(pay).toBeEnabled();
	await pay.click();

	await expect.poll(async () => (await assetNamed(g, "carol's holding")).marginalia[0].is_torn).toBe(true);
	// She is now clear, so the next payer is bob, and everyone is told.
	await expect.poll(() => frontPayer(g)).toBe('bob');
	await expect(stepHeading(bob)).toContainText(/^Your\s+move(?:\s+·\s+also\s+.+)?\.\s+Pay\s+the\s+cost\s+of\s+battle$/);
	await expect(stepHeading(alice)).toContainText('Waiting on bob. Pay the cost of battle');
	await expect(stepHeading(carol)).toContainText('Waiting on bob. Pay the cost of battle');
	await expectWaitingOn(alice, ['bob'], 'alice');
	// Carol has paid, so she is done: bob's own form is the copy she sees (round 16), drawn and doing nothing.
	await expect(costForm(carol, "bob's")).toBeVisible();
	await expect(costForm(carol, "bob's").getByRole('button', { name: 'Pay cost', exact: true })).toHaveAttribute(
		'aria-disabled',
		'true',
	);

	// The post sits on the row being paid (5), not the war's own row (3).
	expect((await postWith(g, 'broke')).row_number).toBe(5);
	// The same payer cannot pay the same opponent twice.
	const twice = await g.ctx.carol.request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
		data: {
			opponent_id: g.ids.bob,
			choice: 'break_asset',
			marginalia_id: (await assetNamed(g, "carol's artifact")).marginalia[0].id,
		},
	});
	expect(twice.status()).toBe(409);
	expect((await assetNamed(g, "carol's artifact")).marginalia[0].is_torn).toBe(false);
});

test('cost of battle: leverage two pays it, and once every cost is paid the row is unblocked for all', async ({
	browser,
}) => {
	const g = await game(browser);
	await threeWayWar(g);
	const { alice, bob, carol } = await openAll(g);

	const pay = async (who: Who, body: Record<string, unknown>) => {
		const res = await g.ctx[who].request.post(`/api/plans/${g.planID}/pay-battle-cost`, { data: body });
		expect(res.status(), `${who} pay failed: ${await res.text()}`).toBe(200);
	};
	const leverage = async (name: string) => (await assetNamed(g, name)).id;

	// carol → bob by leverage: both named assets end up leveraged.
	await pay('carol', {
		opponent_id: g.ids.bob,
		choice: 'leverage_two',
		asset_id_1: await leverage("carol's holding"),
		asset_id_2: await leverage("carol's resource"),
	});
	expect((await assetNamed(g, "carol's holding")).is_leveraged).toBe(true);
	expect((await assetNamed(g, "carol's resource")).is_leveraged).toBe(true);
	expect((await assetNamed(g, "carol's artifact")).is_leveraged).toBe(false);

	// bob owes two costs, one per opponent; paying one leaves him next in line.
	await pay('bob', {
		opponent_id: g.ids.alice,
		choice: 'leverage_two',
		asset_id_1: await leverage("bob's holding"),
		asset_id_2: await leverage("bob's resource"),
	});
	expect(await frontPayer(g)).toBe('bob');
	await expect(stepHeading(bob)).toContainText(/^Your\s+move(?:\s+·\s+also\s+.+)?\.\s+Pay\s+the\s+cost\s+of\s+battle$/);
	await pay('bob', {
		opponent_id: g.ids.carol,
		choice: 'break_asset',
		marginalia_id: (await assetNamed(g, "bob's artifact")).marginalia[0].id,
	});
	expect(await frontPayer(g)).toBe('alice');
	await pay('alice', {
		opponent_id: g.ids.bob,
		choice: 'leverage_two',
		asset_id_1: await leverage("alice's holding"),
		asset_id_2: await leverage("alice's resource"),
	});

	expect((await warState(g)).outstanding_costs).toEqual([]);
	for (const p of [alice, bob, carol]) {
		await expect(p.getByText('Still to pay')).toHaveCount(0);
		await expect(stepHeading(p)).not.toContainText('Pay the cost of battle');
	}
	// An overpayment has nothing left to pay against.
	const extra = await g.ctx.alice.request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
		data: {
			opponent_id: g.ids.bob,
			choice: 'break_asset',
			marginalia_id: (await assetNamed(g, "alice's artifact")).marginalia[0].id,
		},
	});
	expect(extra.status()).toBe(409);
});

test('peace: the bar names the voters, a rejection is announced and returns the gate to the payer', async ({
	browser,
}) => {
	const g = await game(browser);
	await threeWayWar(g);
	const { alice, bob, carol } = await openAll(g);

	// Carol is next to pay, and proposes peace in place of paying (UI). Proposing peace has no
	// opponent, so the chips go while it is picked, and the pick is there again for paying.
	const bobChip = costForm(carol).getByRole('button', { name: 'bob', exact: true });
	const proposeChip = carol.getByRole('button', { name: 'Propose peace' }).first();
	await opponentChip(carol, 'bob');
	await proposeChip.click();
	await expect(bobChip).toHaveCount(0);
	await carol.getByRole('button', { name: 'Break an asset' }).click();
	await expect(bobChip).toHaveAttribute('aria-pressed', 'true');

	// Sent after that switch, the proposal names no opponent.
	await proposeChip.click();
	await carol.getByPlaceholder('Describe the terms you propose…').fill('Both hosts withdraw to the old border.');
	const proposed = carol.waitForRequest((r) => r.url().endsWith('/propose-peace'));
	await carol.getByRole('button', { name: 'Propose peace' }).last().click();
	expect((await proposed).postDataJSON()).toEqual({ terms: 'Both hosts withdraw to the old border.' });

	await expect.poll(async () => (await warState(g)).open_proposal?.proposer_id).toBe(g.ids.carol);

	// The vote is the wait: alice and bob are named, carol (the proposer, who
	// has already accepted) is not, and nobody is told to pay meanwhile.
	for (const p of [alice, bob, carol]) {
		await expect(p.locator('.war-area .terms', { hasText: "carol's peace terms" })).toBeVisible();
		await expect(p.getByText('Still to pay'), 'nobody pays while the terms are on the table').toHaveCount(0);
	}
	// The heading says what is asked, a vote and not a payment, to the voters and
	// to the proposer alike (the row state is still "pay the cost of battle").
	await expect(stepHeading(alice)).toContainText(
		/^Your\s+move(?:\s+·\s+also\s+.+)?\.\s+Vote\s+on\s+the\s+peace\s+proposal$/,
	);
	await expect(stepHeading(carol)).toContainText('Vote on the peace proposal');
	await expect(stepHeading(carol)).not.toContainText('Pay the cost of battle');
	// Each voter sees themselves as "You" and the other by name.
	await expectWaitingOn(alice, ['alice', 'bob'], 'alice');
	await expectWaitingOn(bob, ['alice', 'bob'], 'bob');
	await expectWaitingOn(carol, ['alice', 'bob'], 'carol');
	await expect(costForm(carol)).toHaveCount(0);
	await expect(alice.getByRole('button', { name: 'Accept' })).toBeVisible();
	// The proposer is not a voter on their own terms: they see the first voter's (alice's) screen as a
	// copy, with Accept and Reject drawn and doing nothing (round 16).
	await expect(carol.getByRole('button', { name: 'Accept' })).toHaveAttribute('aria-disabled', 'true');
	await expect(carol.getByRole('button', { name: 'Reject' })).toHaveAttribute('aria-disabled', 'true');
	await expectFadeSound(carol); // the war-gate takeover again, with the proposal's vote
	// The same order in the vote: the terms come after who is fighting and why, and before the answer.
	await expectTopToBottom([
		alice.getByRole('button', { name: /What can happen/ }),
		alice.locator('.war-area .war-sides'),
		alice.locator('.war-area .quoted-text', { hasText: 'casus belli' }),
		alice.locator('.war-area .terms'),
		alice.getByRole('button', { name: 'Accept' }),
	]);
	const sent: string[] = [];
	carol.on('request', (r) => {
		if (r.url().endsWith('/vote-peace')) sent.push(r.url());
	});
	await carol.getByRole('button', { name: 'Accept' }).click({ force: true });
	await afterTwoFrames(carol);
	expect(sent, 'a press in a copy votes for no one').toEqual([]);

	// Bob accepts, alice rejects: the rejection is announced, naming both.
	await bob.getByRole('button', { name: 'Accept' }).click();
	await expectWaitingOn(alice, ['alice'], 'alice');
	await alice.getByRole('button', { name: 'Reject' }).click();

	await expect.poll(async () => (await warState(g)).open_proposal).toBeNull();
	expect((await warState(g)).status).toBe('active');
	await expectLogged(g, 'refused');
	// The gate is back with the payer.
	await expect(stepHeading(carol)).toContainText(
		/^Your\s+move(?:\s+·\s+also\s+.+)?\.\s+Pay\s+the\s+cost\s+of\s+battle$/,
	);
	await expectWaitingOn(alice, ['carol'], 'alice');
});

test('peace: the proposer takes their terms back below a voter’s copy, and gets their form', async ({ browser }) => {
	const g = await game(browser);
	await threeWayWar(g);
	const { alice, carol } = await openAll(g);
	await proposePeace(carol, 'bob', 'A white peace.');

	// carol has voted by proposing, so the screen above is a copy; Withdraw is the viewer's own, below it.
	const own = carol.locator('.own-moves');
	await expect(own.locator('.step-heading')).toContainText('While you wait. Your peace terms');
	await expect(alice.locator('.war-area .terms', { hasText: "carol's peace terms" })).toBeVisible(); // alice has the proposal too
	await expect(alice.getByRole('button', { name: 'Withdraw' })).toHaveCount(0);
	// In the war's sheet there is nothing to press: the play area is settling this war.
	await warBand(carol, 'alice’s war on bob').click();
	const sheet = carol.getByRole('dialog');
	await expect(sheet.getByText('This war is holding up the row.')).toBeVisible();
	await expect(sheet.getByRole('button', { name: 'Withdraw' })).toHaveCount(0);
	await carol.keyboard.press('Escape');

	// The button's own line speaks to the proposer, though the copy above calls nobody "you".
	await expect(own).toContainText('Withdrawing counts as a refusal: you still pay this row');
	await own.getByRole('button', { name: 'Withdraw' }).click();
	await expect(costForm(carol)).toBeVisible();
	// A withdrawal is a refusal: carol pays this row, and can't offer again until the next (RULINGS, Make War).
	await expect(costForm(carol).getByRole('button', { name: 'Propose peace' })).toBeDisabled();
	await expect(costForm(carol)).toContainText("You can't propose peace in this war again until the next row.");
	await expect(carol.getByText(/'s\s+peace\s+terms$/)).toHaveCount(0);
	await expect(carol.getByRole('button', { name: 'Withdraw' })).toHaveCount(0);
	await expect(alice.getByText(/'s\s+peace\s+terms$/)).toHaveCount(0);
	await expect(stepHeading(alice)).toContainText('Waiting on carol. Pay the cost of battle');
});

test('peace: unanimous acceptance ends the war and clears the table', async ({ browser }) => {
	const g = await game(browser);
	await threeWayWar(g);
	const { alice, bob, carol } = await openAll(g);

	await proposePeace(carol, 'bob', 'A white peace.');
	await expect(bob.locator('.war-area .terms', { hasText: "carol's peace terms" })).toBeVisible();
	const proposalID = (await warState(g)).open_proposal!.id;

	await bob.getByRole('button', { name: 'Accept' }).click();
	await expect(bob.getByText('You voted: accept')).toBeVisible();
	expect((await warState(g)).status, 'one vote of two is not enough').toBe('active');
	await alice.getByRole('button', { name: 'Accept' }).click();

	await expect.poll(async () => (await warState(g)).status).toBe('ended');
	const s = await warState(g);
	expect(s.end_reason).toBe('peace');
	expect(s.open_claims).toEqual([]);
	await expectLogged(g, 'agreed to peace terms');

	// Nothing was spent and nothing is owed; the war panel is gone for everyone.
	expect((await assetNamed(g, "carol's holding")).marginalia[0].is_torn).toBe(false);
	for (const p of [alice, bob, carol]) {
		await expect(p.getByText('Still to pay')).toHaveCount(0);
		await expect(p.locator('.war-area .terms', { hasText: "carol's peace terms" })).toHaveCount(0);
		await expect(stepHeading(p)).not.toContainText('Pay the cost of battle');
	}
	// Voting after the war is over is refused.
	const late = await g.ctx.alice.request.post(`/api/plans/${g.planID}/vote-peace`, {
		data: { proposal_id: proposalID, accepted: true },
	});
	expect(late.status()).toBe(409);
});

/** A one-on-one war at the cost row where bob pays first and surrenders on paying. */
async function surrenderedWar(browser: Parameters<typeof seedWarGame>[0]) {
	const g = await game(browser);
	await warAtCostRow(g);
	expect(await frontPayer(g)).toBe('bob');
	const pages = await openAll(g);
	await opponentChip(pages.bob, 'alice');
	await pages.bob.getByRole('button', { name: 'Break an asset' }).click();
	await tearMarginalia(pages.bob, "bob's holding");
	await pages.bob.getByText('Surrender after this payment').click();
	await pages.bob.getByRole('button', { name: 'Pay cost' }).click();
	await expect.poll(async () => (await warState(g)).status).toBe('ended');
	return { g, pages };
}

test('surrender: emptying a side ends the war while the claim stays open for the claimant', async ({ browser }) => {
	const { g, pages } = await surrenderedWar(browser);
	const { alice, bob, carol } = pages;

	const s = await warState(g);
	expect(s.end_reason).toBe('surrender');
	expect(s.participants.find((p) => p.player_id === g.ids.bob)!.surrendered_at_row).not.toBeNull();
	expect(s.open_claims.map((c) => [c.claimant_id, c.surrendered_id])).toEqual([[g.ids.alice, g.ids.bob]]);
	// The surrender was paid for: bob's marginalia was torn first.
	expect((await assetNamed(g, "bob's holding")).marginalia[0].is_torn).toBe(true);
	await expectLogged(g, 'surrendered unconditionally');

	// The war is over but the table is still held on the claim, on every screen.
	for (const p of [alice, bob, carol]) {
		// The band is gone with the war: the panel's own sides say which it was.
		await expectSides(p, 'alice', 'bob');
		await expect(p.getByRole('button', { name: /war on/ })).toHaveCount(0);
		await expect(p.getByText('The war is over.')).toBeVisible();
		await expect(p.getByText('(a side surrendered)')).toBeVisible();
		await expect(stepHeading(p)).toContainText('Take the spoils of war');
	}
	// The claimant's move is hers; the surrendered player and the bystander see alice named.
	await expectWaitingOn(alice, ['alice'], 'alice');
	await expectWaitingOn(bob, ['alice'], 'bob');
	await expectWaitingOn(carol, ['alice'], 'carol');
	// Claimant gets the form; the surrendered player and a bystander are told why
	// the panel is up, in words, and given no form.
	await expect(alice.getByText(SPOILS)).toBeVisible();
	await expect(alice.getByRole('button', { name: 'Take', exact: true })).toBeVisible();
	for (const p of [bob, carol]) {
		// Everyone else sees the claimant's own form as a copy (round 16): drawn, greyed, doing nothing.
		await expect(p.getByText(SPOILS)).toBeVisible();
		await expect(p.getByRole('button', { name: 'Take', exact: true })).toHaveAttribute('aria-disabled', 'true');
		await expect(p.getByText("alice is choosing one of bob's assets to take.")).toHaveCount(0);
	}
	await expectWaitingOn(alice, ['alice'], 'alice');
	await expectWaitingOn(carol, ['alice'], 'carol');
});

test('surrender: the claimant takes an asset of their choice; then the panel and the block lift', async ({
	browser,
}) => {
	const { g, pages } = await surrenderedWar(browser);
	const { alice, bob, carol } = pages;

	const claim = alice.getByRole('button', { name: 'Take', exact: true });
	await expect(claim).toBeDisabled(); // nothing picked
	// The destroyed holding is not on offer; the artifact is.
	const picker = alice.locator('.choices-section', { hasText: SPOILS });
	await expect(picker.locator('.card', { hasText: "bob's artifact" })).toBeVisible();
	await expect(picker.locator('.card', { hasText: "bob's holding" })).toHaveCount(0);
	await alice.locator('.card', { hasText: "bob's artifact" }).getByRole('checkbox').click();
	await expect(claim).toBeEnabled();
	// The others have the spoils on screen before the take, so their going means something.
	for (const p of [bob, carol]) {
		await expect(p.getByText(SPOILS)).toBeVisible();
		await expect(p.getByText('The war is over.')).toBeVisible();
	}
	await claim.click();

	await expect.poll(async () => (await assetNamed(g, "bob's artifact")).owner_id).toBe(g.ids.alice);
	// Only the chosen asset moved.
	expect((await assetNamed(g, "bob's resource")).owner_id).toBe(g.ids.bob);
	expect((await warState(g)).open_claims).toEqual([]);
	await expectLogged(g, 'seized');

	for (const p of [alice, bob, carol]) {
		await expect(p.getByText(SPOILS)).toHaveCount(0);
		await expect(p.getByText('The war is over.')).toHaveCount(0);
		await expect(stepHeading(p)).not.toContainText('Take the spoils of war');
	}
	// Taking twice is refused: the claim is spent.
	const again = await g.ctx.alice.request.post(`/api/plans/${g.planID}/take-surrender-asset`, {
		data: { surrendered_id: g.ids.bob, asset_id: (await assetNamed(g, "bob's resource")).id },
	});
	expect(again.status()).toBe(409);
	expect((await assetNamed(g, "bob's resource")).owner_id).toBe(g.ids.bob);
});

test('surrender: a lone side surrendering to two opponents opens two claims, one asset each', async ({ browser }) => {
	const g = await game(browser);
	// alice alone on side 1; bob and carol on side 2.
	await warAtCostRow(g, { joins: [['carol', 2]], faces: { alice: 2, bob: 3, carol: 1 } });

	// Everyone ahead of alice pays by breaking, in order, until it is her turn.
	const spare = ['holding', 'resource', 'artifact'];
	for (let guard = 0; guard < 6 && (await frontPayer(g)) !== 'alice'; guard++) {
		const s = await warState(g);
		const cost = s.outstanding_costs[0];
		const who = (['bob', 'carol'] as Who[]).find((w) => g.ids[w] === cost.payer_id)!;
		const a = await assetNamed(g, `${who}'s ${spare.shift()}`);
		const res = await g.ctx[who].request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
			data: { opponent_id: cost.opponent_id, choice: 'break_asset', marginalia_id: a.marginalia[0].id },
		});
		expect(res.status(), await res.text()).toBe(200);
	}
	expect(await frontPayer(g)).toBe('alice');
	const sur = await g.ctx.alice.request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
		data: {
			opponent_id: g.ids.bob,
			choice: 'break_asset',
			surrender: true,
			marginalia_id: (await assetNamed(g, "alice's holding")).marginalia[0].id,
		},
	});
	expect(sur.status(), await sur.text()).toBe(200);

	const s = await warState(g);
	expect(s.status).toBe('ended');
	expect(s.open_claims.map((c) => c.claimant_id).sort()).toEqual([g.ids.bob, g.ids.carol].sort());
	expect(s.open_claims.every((c) => c.surrendered_id === g.ids.alice)).toBe(true);

	const { alice, bob, carol } = await openAll(g);
	await expectWaitingOn(bob, ['bob', 'carol'], 'bob');
	await expectWaitingOn(carol, ['bob', 'carol'], 'carol');
	await expectWaitingOn(alice, ['bob', 'carol'], 'alice');

	// Each takes a different asset of alice's; the block holds until both have.
	const take = (who: Who, name: string) =>
		assetNamed(g, name).then((a) =>
			g.ctx[who].request.post(`/api/plans/${g.planID}/take-surrender-asset`, {
				data: { surrendered_id: g.ids.alice, asset_id: a.id },
			}),
		);
	expect((await take('bob', "alice's artifact")).status()).toBe(200);
	expect((await warState(g)).open_claims.map((c) => c.claimant_id)).toEqual([g.ids.carol]);
	await expectWaitingOn(alice, ['carol'], 'alice');
	expect((await take('carol', "alice's resource")).status()).toBe(200);

	expect((await assetNamed(g, "alice's artifact")).owner_id).toBe(g.ids.bob);
	expect((await assetNamed(g, "alice's resource")).owner_id).toBe(g.ids.carol);
	expect((await warState(g)).open_claims).toEqual([]);
	for (const p of [alice, bob, carol]) await expect(stepHeading(p)).not.toContainText('Take the spoils of war');
});

test('surrender: only the claimant may take, and only from the surrendered player', async ({ browser }) => {
	const { g } = await surrenderedWar(browser);
	const take = (who: Who, surrendered: Who, assetName: string) =>
		assetNamed(g, assetName).then((a) =>
			g.ctx[who].request.post(`/api/plans/${g.planID}/take-surrender-asset`, {
				data: { surrendered_id: g.ids[surrendered], asset_id: a.id },
			}),
		);

	// The surrendered player and a bystander have no claim to answer.
	expect((await take('bob', 'bob', "bob's artifact")).status()).toBe(404);
	expect((await take('carol', 'bob', "bob's artifact")).status()).toBe(404);
	// The claimant cannot reach past the surrendered player to someone else's asset.
	expect((await take('alice', 'bob', "carol's artifact")).status()).toBe(403);
	expect((await assetNamed(g, "carol's artifact")).owner_id).toBe(g.ids.carol);
	expect((await assetNamed(g, "bob's artifact")).owner_id).toBe(g.ids.bob);
	expect((await warState(g)).open_claims).toHaveLength(1);
});

test('surrender: a side with an ally left keeps the war going and the surrendered player stops paying', async ({
	browser,
}) => {
	const g = await game(browser);
	await threeWayWar(g);
	expect(await frontPayer(g)).toBe('carol');
	const pay = await g.ctx.carol.request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
		data: {
			opponent_id: g.ids.bob,
			choice: 'break_asset',
			surrender: true,
			marginalia_id: (await assetNamed(g, "carol's holding")).marginalia[0].id,
		},
	});
	expect(pay.status(), await pay.text()).toBe(200);

	const s = await warState(g);
	expect(s.status, "alice is still on the declarers' side").toBe('active');
	expect(s.participants.find((p) => p.player_id === g.ids.carol)!.surrendered_at_row).not.toBeNull();
	expect(s.open_claims.map((c) => [c.claimant_id, c.surrendered_id])).toEqual([[g.ids.bob, g.ids.carol]]);
	expect(
		s.outstanding_costs.some((c) => c.payer_id === g.ids.carol || c.opponent_id === g.ids.carol),
		'a surrendered player neither pays nor is owed',
	).toBe(false);

	const { alice, bob, carol } = await openAll(g);
	await expect(bob.getByText(SPOILS)).toBeVisible();
	await expectWaitingOn(alice, ['bob'], 'alice'); // alice's page has the step first
	// The ended-war note names another player's claim, and the step above is drawn as bob (the claimant), whose own
	// claim it leaves out: alice's step can't show it either way. Her war sheet is drawn as herself, so check there.
	await alice.getByRole('button', { name: /war on/ }).click();
	const sheet = alice.getByRole('dialog');
	await expect(sheet.getByText(/^Under\s+way\s+since\s+row/)).toBeVisible();
	await expect(sheet.getByText("bob is choosing one of carol's assets to take.")).toHaveCount(0); // war still active: no ended-war note
	await alice.goBack();
	await expect(alice.getByRole('dialog')).toHaveCount(0);
	await expect(carol.locator('.war-sides .member', { hasText: 'surrendered' })).toHaveCount(1);
	await expectWaitingOn(alice, ['bob'], 'alice');
});

// Nobody pays while spoils are untaken (RULINGS, Make War), and the claimant of one may be the next to pay in
// the same war: under their picker there is no payment form, only what it waits for, until they take.
test('surrender: a claimant who pays next takes their spoils before a payment form is offered', async ({ browser }) => {
	const g = await game(browser);
	await threeWayWar(g);
	const pay = await g.ctx.carol.request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
		data: {
			opponent_id: g.ids.bob,
			choice: 'break_asset',
			surrender: true,
			marginalia_id: (await assetNamed(g, "carol's holding")).marginalia[0].id,
		},
	});
	expect(pay.status(), await pay.text()).toBe(200);
	expect(await frontPayer(g)).toBe('bob');

	const { alice, bob } = await openAll(g);
	await expect(bob.getByText(SPOILS)).toBeVisible();
	await expect(bob.getByText('The spoils of war are taken first.')).toBeVisible();
	await expect(costForm(bob)).toHaveCount(0);
	// alice's copy of bob's screen draws no form of his either.
	await expect(alice.getByText('The spoils of war are taken first.')).toBeVisible();
	await expect(costForm(alice, 'bob’s')).toHaveCount(0);
	await expect(costForm(alice, "bob's")).toHaveCount(0);

	const taken = await g.ctx.bob.request.post(`/api/plans/${g.planID}/take-surrender-asset`, {
		data: { surrendered_id: g.ids.carol, asset_id: (await assetNamed(g, "carol's resource")).id },
	});
	expect(taken.status(), await taken.text()).toBe(200);
	await expect(costForm(bob)).toBeVisible();
	await expect(costForm(alice, "bob's")).toBeVisible();
});

/** From here this page's reads of the list of wars fail, and what it shows is the last list that loaded. */
async function loseWarList(page: Page) {
	await page.route('**/api/tables/*/wars', (r) =>
		r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"down"}' }),
	);
	return page.waitForResponse((r) => /\/wars$/.test(r.url()) && r.status() === 500);
}

/** carol, who pays first in the three-way war, pays and surrenders: bob takes the spoils, and pays next. */
async function carolSurrenders(g: WarGame) {
	const pay = await g.ctx.carol.request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
		data: {
			opponent_id: g.ids.bob,
			choice: 'break_asset',
			surrender: true,
			marginalia_id: (await assetNamed(g, "carol's holding")).marginalia[0].id,
		},
	});
	expect(pay.status(), await pay.text()).toBe(200);
}

// The panel reads its own war, and the row state comes by push: a list of wars that keeps failing never takes
// the move from the player who must act.
test('a failed list of wars: a claim that opens still reaches the claimant', async ({ browser }) => {
	const g = await game(browser);
	await threeWayWar(g);
	const { bob } = await openAll(g);
	await expect(bob.locator('.war-area .war-sides')).toBeVisible();
	const failed = loseWarList(bob);

	await carolSurrenders(g);
	await failed;
	await expect(bob.getByRole('button', { name: 'Take', exact: true })).toBeVisible();
});

test('a failed list of wars: the spoils once taken, the next payer still gets their form', async ({ browser }) => {
	const g = await game(browser);
	await threeWayWar(g);
	await carolSurrenders(g);
	const { bob } = await openAll(g);
	await expect(bob.getByRole('button', { name: 'Take', exact: true })).toBeVisible();
	const failed = loseWarList(bob);

	const taken = await g.ctx.bob.request.post(`/api/plans/${g.planID}/take-surrender-asset`, {
		data: { surrendered_id: g.ids.carol, asset_id: (await assetNamed(g, "carol's resource")).id },
	});
	expect(taken.status(), await taken.text()).toBe(200);
	await failed;
	await expect(costForm(bob)).toBeVisible();
});

test('a bystander who never joined sees the whole war but is never asked for anything', async ({ browser }) => {
	const g = await game(browser);
	await warAtCostRow(g); // alice v bob, carol outside
	const { carol } = await openAll(g);

	await expect(carol.getByText('Still to pay')).toBeVisible();
	await expect(stepHeading(carol)).toContainText('Waiting on bob. Pay the cost of battle');
	// A copy of bob's own form, drawn and doing nothing: carol is never asked for anything.
	await expect(costForm(carol, "bob's")).toBeVisible();
	await expect(costForm(carol, "bob's").getByRole('button', { name: 'Pay cost', exact: true })).toHaveAttribute(
		'aria-disabled',
		'true',
	);
	await expectWaitingOn(carol, ['bob'], 'carol');
	await expect(carol.locator('.owed-line')).toHaveText(['bob against alice', 'alice against bob']);

	// Not being in the war, carol cannot pay, vote or claim.
	const pay = await g.ctx.carol.request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
		data: {
			opponent_id: g.ids.bob,
			choice: 'break_asset',
			marginalia_id: (await assetNamed(g, "carol's holding")).marginalia[0].id,
		},
	});
	expect(pay.status()).toBe(409);
	expect((await assetNamed(g, "carol's holding")).marginalia[0].is_torn).toBe(false);
});

// The band at the top of Play is the way into a war between payments: one line
// for each live war, opening the war's panel as a sheet.
test('the war band: one line at the top of Play for everyone, opening a sheet where a bystander sees when the war can next be joined', async ({
	browser,
}) => {
	const g = await game(browser);
	await runScene(g);
	await declareWar(g);
	await revealFaces(g, { alice: 2, bob: 2 });
	const own = await g.ctx.alice.request.post('/api/dev/advance-row', { data: { plan_id: g.planID } });
	expect(own.status()).toBe(200);
	const { alice, bob, carol } = await openAll(g);
	const aliceFrames = watchFrames(alice);
	await reloadTable(alice); // the frames are read from a socket opened after we started watching

	// Under way: every player has the band, in war's red, naming the war.
	for (const p of [alice, bob, carol]) {
		const band = warBand(p, 'alice’s war on bob');
		await expect(band).toBeVisible();
		await expect(band).toContainText('under way');
		await expect(band).toHaveCSS('border-top-color', 'rgb(224, 112, 112)');
		expect((await band.boundingBox())!.height).toBeGreaterThanOrEqual(44);
		expect(await p.getByRole('dialog').count()).toBe(0);
	}

	// A bystander opens it: the title, the sides named for their leaders, three chips.
	await warBand(carol, 'alice’s war on bob').click();
	const sheet = carol.getByRole('dialog');
	await expect(sheet.getByRole('heading', { name: 'alice’s war on bob' })).toBeVisible();
	await expect(sheet.getByText('Under way since row 3.')).toBeVisible();
	await expectSides(sheet, 'alice', 'bob');
	// Nothing is owed on this row, so the sheet doesn't say the war is holding it up.
	await expect(sheet.getByText('This war is holding up the row.')).toHaveCount(0);

	// The war is on its own row, so no cost of battle is paid yet: a war under way is
	// joined only in that step, so the two Join chips are faint (a disabled chip is) and
	// one line names the row. Stay out is the one live chip.
	await expect(sheet.getByRole('button', { name: 'Join alice', exact: true })).toBeDisabled();
	await expect(sheet.getByRole('button', { name: 'Join bob', exact: true })).toBeDisabled();
	await expect(sheet.getByRole('button', { name: 'Stay out', exact: true })).toBeEnabled();
	await expect(
		sheet.getByText(
			'You can join at the start of row 4, when the cost of battle is next paid. ' +
				'Joining then is that row’s cost: one payment against each opponent.',
		),
	).toBeVisible();
	await expect(sheet.getByRole('button', { name: /Choose an option|’s side/ })).toHaveCount(0);

	// The server says the same: a join now is refused, naming the row.
	const refused = await g.ctx.carol.request.post(`/api/plans/${g.planID}/join-war`, {
		data: { side: 1, payments: [] },
	});
	expect(refused.status()).toBe(409);
	expect((await refused.json()).error).toContain('start of row 4');
	expect((await warState(g)).participants, 'a refused join adds no one').toHaveLength(2);
	await serverHasCaughtUp(aliceFrames, g.ctx.alice.request, g.gameID);
	await afterTwoFrames(alice);
	await expect(alice.getByRole('dialog')).toHaveCount(0); // the sheet is carol's view only

	// Back (the phone's spelling of the close button) dismisses it.
	await carol.goBack();
	await expect(carol.getByRole('dialog')).toHaveCount(0);
	await expect(carol).toHaveURL(new RegExp(`/table/${g.gameID}$`));
});

// The band exists from the moment the delay vote closes. Until then the war has no
// row, the play area is the vote itself, and its sides say whose war it is.
test('the war band: a war still in its delay vote is only named; the band comes when the vote closes, with "and others"', async ({
	browser,
}) => {
	const g = await game(browser);
	await runScene(g);
	await declareWar(g, ['bob', 'carol']);
	// Two of the three faces are in: the vote is still open.
	await revealFaces(g, { alice: 2, bob: 2 });
	expect(await planRow(g), 'the vote is still open').toBeNull();
	const { alice, bob, carol } = await openAll(g);

	for (const p of [alice, bob, carol]) {
		await expectSides(p, 'alice', 'bob');
		await expect(p.locator('.war-sides .side[data-side="2"]')).toContainText('carol');
		await expect(p.getByRole('button', { name: /war on/ })).toHaveCount(0);
	}

	// The last face closes the vote, and the band appears for everyone without a reload.
	await revealFaces(g, { carol: 2 });
	expect(await planRow(g)).not.toBeNull();
	for (const p of [alice, bob, carol]) {
		await expect(warBand(p, 'alice’s war on bob and others')).toBeVisible();
		await expect(warBand(p, 'alice’s war on bob and others')).toContainText('planned');
	}
	await expect(alice.getByRole('button', { name: /war on/ })).toHaveCount(1);

	// Opened by an enemy, the sheet lists both enemies on the declarer's opponents' side.
	await warBand(bob, 'alice’s war on bob and others').click();
	const sheet = bob.getByRole('dialog');
	await expect(sheet.locator('.side[data-side="2"]')).toContainText('bob');
	await expect(sheet.locator('.side[data-side="2"]')).toContainText('carol');
	await expect(sheet.getByText('You’re not in this war.')).toHaveCount(0);
});

/** A scene and the end of it, as `who`: the table won't offer a plan until the focus player has run one. */
async function sceneAs(g: WarGame, who: Who) {
	const scene = await g.ctx[who].request.post(`/api/tables/${g.gameID}/scenes`, {
		data: {
			situation: 'A quiet moment before the storm.',
			location_custom: 'The Orangery',
			time_elapsed: 'days',
			present_peer_ids: [],
		},
	});
	expect(scene.status(), `scene as ${who}: ${await scene.text()}`).toBe(201);
	const end = await g.ctx[who].request.post(`/api/tables/${g.gameID}/end-scene`, {
		data: { record_line: 'The scene closes.' },
	});
	expect(end.status(), `end-scene as ${who}: ${await end.text()}`).toBe(200);
}

/** Pass the focus on without preparing anything: refresh no assets, which is allowed. */
async function passFocus(g: WarGame, who: Who) {
	const res = await g.ctx[who].request.post(`/api/tables/${g.gameID}/refresh-assets`, { data: { asset_ids: [] } });
	expect(res.status(), `refresh as ${who}: ${await res.text()}`).toBe(200);
}

/** `who` declares war on `enemy` and both reveal `face`, closing the delay vote. Returns the plan's id. */
async function declareAndReveal(g: WarGame, who: Who, face: number, enemy: Who = 'bob') {
	const res = await g.ctx[who].request.post(`/api/tables/${g.gameID}/prepare-plan`, {
		data: { plan_type: 'make_war', enemy_player_ids: [g.ids[enemy]], preparation_notes: NOTES },
	});
	expect(res.status(), `declare as ${who}: ${await res.text()}`).toBe(201);
	const { plan } = await res.json();
	const rd = typeof plan.resolution_data === 'string' ? JSON.parse(plan.resolution_data) : plan.resolution_data;
	for (const name of [who, enemy]) {
		const r = await g.ctx[name].request.post(`/api/reveals/${rd.make_war.delay_reveal_id}/submit`, { data: { face } });
		expect(r.status(), `reveal as ${name}: ${await r.text()}`).toBe(200);
	}
	return plan.id as number;
}

test('the war band: two wars at once are two bands, and each opens its own war', async ({ browser }) => {
	const g = await game(browser);
	// A second Make War can only be declared by someone who outranks the first
	// declarer, so carol (the lowest) declares first and alice (the highest) second,
	// with the focus passed round to each in turn.
	await sceneAs(g, 'alice');
	await passFocus(g, 'alice');
	await sceneAs(g, 'bob');
	await passFocus(g, 'bob');
	await sceneAs(g, 'carol');
	await declareAndReveal(g, 'carol', 3);
	await sceneAs(g, 'alice');
	await declareAndReveal(g, 'alice', 2);
	const { alice, bob } = await openAll(g);

	for (const p of [alice, bob]) {
		await expect(p.getByRole('button', { name: /war on/ })).toHaveCount(2);
		await expect(warBand(p, 'carol’s war on bob')).toBeVisible();
		await expect(warBand(p, 'alice’s war on bob')).toBeVisible();
	}
	// Each band opens its own war, never the other's.
	await warBand(bob, 'carol’s war on bob').click();
	await expect(bob.getByRole('dialog').getByRole('heading', { name: 'carol’s war on bob' })).toBeVisible();
	await bob.keyboard.press('Escape');
	await expect(bob.getByRole('dialog')).toHaveCount(0);
	await warBand(bob, 'alice’s war on bob').click();
	await expect(bob.getByRole('dialog').getByRole('heading', { name: 'alice’s war on bob' })).toBeVisible();
});

// With two wars on a row, the newer is joined only in its own turn to pay (RULINGS, Make War, owner
// 2027-01-01). An outsider's open sheet of the newer war learns that turn has come from the war events,
// without a reload.
for (const how of ['ends in peace', 'is paid off'] as const) {
	test(`the war band: the newer of two wars offers the join once the older ${how}, without a reload`, async ({
		browser,
	}) => {
		const g = await game(browser);
		// bob declares first, so that alice, who outranks him, may declare the second; carol is in neither.
		await sceneAs(g, 'alice');
		await passFocus(g, 'alice');
		await sceneAs(g, 'bob');
		const older = await declareAndReveal(g, 'bob', 3, 'alice');
		await sceneAs(g, 'carol');
		await passFocus(g, 'carol');
		await sceneAs(g, 'alice');
		const newer = await declareAndReveal(g, 'alice', 2);
		for (const id of [older, newer]) {
			const own = await g.ctx.alice.request.post('/api/dev/advance-row', { data: { plan_id: id } });
			expect(own.status(), await own.text()).toBe(200);
		}
		await advanceTo(g, 8);
		const { carol } = await openAll(g);

		await warBand(carol, 'alice’s war on bob').click();
		const sheet = carol.getByRole('dialog');
		await expect(sheet.getByText('You can join once the older war is settled for this row.')).toBeVisible();
		await expect(sheet.getByRole('button', { name: 'Join alice', exact: true })).toBeDisabled();

		// The older war is settled, and the newer war's turn comes: its way in is the play area's.
		g.planID = older;
		if (how === 'ends in peace') {
			const offer = await g.ctx.bob.request.post(`/api/plans/${older}/propose-peace`, { data: { terms: 'A truce.' } });
			expect(offer.status(), await offer.text()).toBe(200);
			const { proposal_id } = await offer.json();
			const vote = await g.ctx.alice.request.post(`/api/plans/${older}/vote-peace`, {
				data: { proposal_id, accepted: true },
			});
			expect(vote.status(), await vote.text()).toBe(200);
		} else {
			for (let i = 0; i < 2; i++) {
				const who = await frontPayer(g);
				const paid = await g.ctx[who].request.post(`/api/plans/${older}/pay-battle-cost`, {
					data: {
						opponent_id: (await warState(g)).outstanding_costs[0].opponent_id,
						choice: 'break_asset',
						marginalia_id: (await assetNamed(g, `${who}'s holding`)).marginalia[0].id,
					},
				});
				expect(paid.status(), await paid.text()).toBe(200);
			}
		}

		await expect(sheet.getByText('This war is holding up the row.')).toBeVisible();
		await expect(sheet.getByText('once the older war is settled')).toHaveCount(0);
		await carol.keyboard.press('Escape');
		await expect(carol.getByRole('button', { name: 'Join alice', exact: true })).toBeEnabled();
	});
}

// Nobody pays while any spoils are untaken (RULINGS, Make War): the newer war's sheet says so in place of
// the payer's form, and the outsider's join line holds, until the claimant takes.
test('the war band: the newer of two wars waits on the older war’s spoils, and says so', async ({ browser }) => {
	const g = await game(browser);
	await sceneAs(g, 'alice');
	await passFocus(g, 'alice');
	await sceneAs(g, 'bob');
	const older = await declareAndReveal(g, 'bob', 3, 'alice');
	await sceneAs(g, 'carol');
	await passFocus(g, 'carol');
	await sceneAs(g, 'alice');
	const newer = await declareAndReveal(g, 'alice', 2);
	// As play runs it: the newer war's plan resolves once the older war has paid its row.
	for (const id of [older, newer]) {
		const own = await g.ctx.alice.request.post('/api/dev/advance-row', { data: { plan_id: id } });
		expect(own.status(), await own.text()).toBe(200);
	}
	g.planID = older;
	for (let due = await warState(g); due.outstanding_costs.length > 0; due = await warState(g)) {
		const who = await frontPayer(g);
		const paid = await g.ctx[who].request.post(`/api/plans/${older}/pay-battle-cost`, {
			data: {
				opponent_id: due.outstanding_costs[0].opponent_id,
				choice: 'break_asset',
				marginalia_id: (await assetNamed(g, `${who}'s artifact`)).marginalia[0].id,
			},
		});
		expect(paid.status(), await paid.text()).toBe(200);
	}
	await advanceTo(g, 7);

	// The claimant in the older war is the one who pays next in the newer: let them pay the older first if they
	// are up, then the other side surrenders to them.
	g.planID = newer;
	const payer = await frontPayer(g);
	g.planID = older;
	const surrendering = payer === 'bob' ? 'alice' : 'bob';
	const pay = async (who: Who, surrender: boolean) => {
		const res = await g.ctx[who].request.post(`/api/plans/${older}/pay-battle-cost`, {
			data: {
				opponent_id: g.ids[who === 'bob' ? 'alice' : 'bob'],
				choice: 'break_asset',
				marginalia_id: (await assetNamed(g, `${who}'s holding`)).marginalia[0].id,
				surrender,
			},
		});
		expect(res.status(), await res.text()).toBe(200);
	};
	if ((await frontPayer(g)) === payer) await pay(payer, false);
	await pay(surrendering, true);

	g.planID = newer;
	expect(await frontPayer(g)).toBe(payer);
	const pages = await openAll(g);
	const { carol } = pages;

	await warBand(carol, 'alice’s war on bob').click();
	const sheet = carol.getByRole('dialog');
	await expect(sheet.getByText('You can join once the spoils of war are taken')).toBeVisible();
	await expect(sheet.getByRole('button', { name: 'Join alice', exact: true })).toBeDisabled();

	const mine = pages[payer];
	await warBand(mine, 'alice’s war on bob').click();
	const own = mine.getByRole('dialog');
	await expect(own.getByText('The spoils of war are taken first.')).toBeVisible();
	await expect(own.getByRole('group', { name: 'Your cost of battle' })).toHaveCount(0);
	// The play area is the spoils alone: the newer war's panel, and its form, don't stack under them.
	await mine.keyboard.press('Escape');
	await expect(mine.getByText(SPOILS)).toBeVisible();
	await expect(mine.locator('.war-area')).toHaveCount(1);
	await expect(costForm(mine)).toHaveCount(0);

	// The payer's list of wars stops loading here, so it goes on naming the older war's claim.
	void loseWarList(mine);
	const asset = await assetNamed(g, `${surrendering}'s resource`);
	const taken = await g.ctx[payer].request.post(`/api/plans/${older}/take-surrender-asset`, {
		data: { surrendered_id: g.ids[surrendering], asset_id: asset.id },
	});
	expect(taken.status(), await taken.text()).toBe(200);

	// Without a reload: the payer's form is back, and carol's way in opens.
	await expect(costForm(mine)).toBeVisible();
	await carol.keyboard.press('Escape');
	await expect(carol.getByRole('button', { name: 'Join alice', exact: true })).toBeEnabled();
});

// While the play area is settling a war (a cost is owed), the sheet opened from its
// band must not hold a second copy of the payment form.
test('the war band: while a cost is owed the sheet points to the play area instead of repeating the form', async ({
	browser,
}) => {
	const g = await game(browser);
	await warAtCostRow(g); // alice v bob, carol outside; bob pays first at row 5
	expect(await frontPayer(g)).toBe('bob');
	const { bob } = await openAll(g);

	await expect(costForm(bob)).toBeVisible(); // the play area's form
	await warBand(bob, 'alice’s war on bob').click();
	const sheet = bob.getByRole('dialog');
	await expect(sheet.getByText('This war is holding up the row.')).toBeVisible();
	await expect(sheet.getByText('Close this sheet to settle it in the play area.')).toBeVisible();
	await expect(sheet.getByRole('group', { name: 'Your cost of battle' })).toHaveCount(0);
	await expect(sheet.getByText('Still to pay')).toHaveCount(0);
	// The sides are still there, and so is the way to close.
	await expect(sheet.locator('.side[data-side="2"]')).toContainText('bob');
	await bob.keyboard.press('Escape');
	await expect(bob.getByRole('dialog')).toHaveCount(0);
	await expect(costForm(bob)).toBeVisible();
});

test('the war band: a war that ends takes an open sheet with it, and a failed refresh leaves the band and sheet as they were', async ({
	browser,
}) => {
	const g = await game(browser);
	await warAtCostRow(g); // alice v bob, carol outside; bob pays first at row 5
	const { carol, bob } = await openAll(g);
	const band = () => warBand(carol, 'alice’s war on bob');
	const sheet = carol.getByRole('dialog');
	const wars = '**/api/tables/*/wars';
	const proposal = async () => (await warState(g)).open_proposal!.id;

	await band().click();
	await expect(sheet).toBeVisible();

	// The war list fails to load (a 5xx, or a redeploy) just as a war event arrives: the read lands nothing,
	// so the band and the sheet stay as the last list that loaded drew them.
	await carol.route(wars, (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"down"}' }));
	// Bob, who is the one paying, loses the list too.
	await bob.route(wars, (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"down"}' }));
	const failedList = carol.waitForResponse((r) => /\/wars$/.test(r.url()) && r.status() === 500);
	const bobsFailed = bob.waitForResponse((r) => /\/wars$/.test(r.url()) && r.status() === 500);
	const propose = await g.ctx.bob.request.post(`/api/plans/${g.planID}/propose-peace`, { data: { terms: 'A pause.' } });
	expect(propose.status()).toBe(200);
	await failedList; // the read the event asked for has failed: look now
	await bobsFailed; // and bob's own, before his panel is looked at
	await afterTwoFrames(carol);
	await afterTwoFrames(bob);
	await expect(sheet, 'a failed list closed the sheet').toBeVisible();
	await expect(band(), 'a failed list took the band').toBeVisible();
	// The war still holds the row, so its panel is in the play area, drawn from the same list.
	await expect(carol.locator('.war-area .war-sides'), 'the war holding the row went with the list').toBeVisible();
	await expect(bob.locator('.war-area .war-sides'), 'the payer’s panel went with the list').toBeVisible();

	// The next fetch succeeds and lists the war as it now stands: the sheet is still the one open.
	await carol.unroute(wars);
	const goodList = carol.waitForResponse((r) => /\/wars$/.test(r.url()) && r.request().method() === 'GET' && r.ok());
	const reject = await g.ctx.alice.request.post(`/api/plans/${g.planID}/vote-peace`, {
		data: { proposal_id: await proposal(), accepted: false },
	});
	expect(reject.status()).toBe(200);
	await goodList; // the list is on the page: look now, not before
	await afterTwoFrames(carol);
	await expect(band()).toBeVisible();
	await expect(sheet).toBeVisible();

	// And a war that really ends, under an open sheet, closes it and its band for good. Bob was refused,
	// so he pays his cost, and the terms are alice's to put in her turn (RULINGS, Make War).
	const paid = await g.ctx.bob.request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
		data: {
			opponent_id: g.ids.alice,
			choice: 'break_asset',
			marginalia_id: (await assetNamed(g, "bob's holding")).marginalia[0].id,
		},
	});
	expect(paid.status(), await paid.text()).toBe(200);
	const again = await g.ctx.alice.request.post(`/api/plans/${g.planID}/propose-peace`, {
		data: { terms: 'A white peace.' },
	});
	expect(again.status(), await again.text()).toBe(200);
	const accept = await g.ctx.bob.request.post(`/api/plans/${g.planID}/vote-peace`, {
		data: { proposal_id: await proposal(), accepted: true },
	});
	expect(accept.status()).toBe(200);
	await expect.poll(async () => (await warState(g)).status).toBe('ended');
	await expect(sheet).toHaveCount(0);
	await expect(carol.getByRole('button', { name: /war on/ })).toHaveCount(0);
});

// A join during the delay vote adds the joiner to the vote (see the test above),
// and the other players' open-step heading names them live.
test("delay vote: a join reaches the other players' clocks without a reload", async ({ browser }) => {
	const g = await game(browser);
	await runScene(g);
	await declareWar(g);
	const { alice, bob } = await openAll(g);
	await expect.poll(() => waitingOnNames(alice)).toContain('bob');

	await joinWar(g, 'carol', 2);

	await expect.poll(() => waitingOnNames(alice)).toContain('carol');
	await expect.poll(() => waitingOnNames(bob)).toContain('carol');
});

// The casus belli is what every step of the war is about, so it is the centred quote under a
// small label (like the decree and the rumor), never a finished line: finished lines sit above
// the open step's heading, and the war's step heading is drawn over the panel (owner ruling,
// 2026-11-30).
test('the casus belli is a centred quote under the step heading, in the takeover and in the war sheet', async ({
	browser,
}) => {
	const g = await game(browser);
	await runScene(g);
	// A note long enough to take several lines at 375px.
	const long = `${NOTES} ${NOTES} ${NOTES}`;
	const res = await g.ctx.alice.request.post(`/api/tables/${g.gameID}/prepare-plan`, {
		data: { plan_type: 'make_war', enemy_player_ids: [g.ids.bob], preparation_notes: long },
	});
	expect(res.status(), await res.text()).toBe(201);
	const { plan } = await res.json();
	const rd = typeof plan.resolution_data === 'string' ? JSON.parse(plan.resolution_data) : plan.resolution_data;
	g.planID = plan.id;
	g.revealID = rd.make_war.delay_reveal_id;
	await revealFaces(g, { alice: 2, bob: 2 });
	expect((await g.ctx.alice.request.post('/api/dev/advance-row', { data: { plan_id: g.planID } })).status()).toBe(200);
	await advanceTo(g, 5);
	const { alice, bob, carol } = await openAll(g);

	for (const p of [alice, bob, carol]) {
		const quote = p.locator('.quoted-text', { hasText: 'casus belli' });
		await expect(quote).toBeVisible();
		await expect(quote.locator('.choices-header')).toContainText("alice's casus belli");
		await expect(quote.locator('.quoted-body')).toContainText('The border has been insulted once too often.');
		// A quote, not a finished line, and under the step heading rather than above it.
		await expect(p.locator('.done-step', { hasText: 'insulted' })).toHaveCount(0);
		const [heading, box] = [await stepHeading(p).boundingBox(), await quote.boundingBox()];
		expect(box!.y, 'the quote sits under the step heading').toBeGreaterThan(heading!.y);
		// Centred, held to its own width, and never wider than the phone: a long note wraps, it does not scroll.
		expect(box!.width).toBeLessThanOrEqual(375);
		expect(
			await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
			'no sideways scroll',
		).toBe(true);
		const body = await quote.locator('.quoted-body').boundingBox();
		expect(body!.width).toBeLessThanOrEqual(320);
		expect(Math.abs(body!.x + body!.width / 2 - 375 / 2), 'centred').toBeLessThan(12);
	}

	// The war sheet (opened from the band) draws it the same way, for a participant and a bystander.
	for (const p of [bob, carol]) {
		await warBand(p, 'alice’s war on bob').click();
		const sheet = p.getByRole('dialog');
		const quote = sheet.locator('.quoted-text', { hasText: 'casus belli' });
		await expect(quote).toBeVisible();
		await expect(quote.locator('.choices-header')).toContainText("alice's casus belli");
		await expect(sheet.locator('.done-step', { hasText: 'insulted' })).toHaveCount(0);
		await p.keyboard.press('Escape');
		await expect(p.getByRole('dialog')).toHaveCount(0);
	}
});

// A war under way is joined only in the cost of battle, and joining there is paying it:
// pick a side, pay against each opponent, one button joins and pays. Here carol joins
// alice's side while bob, who pays first, has already paid alice, so bob owes a payment
// against carol too. The joiner owes nothing more: the join was her payment.
test('cost of battle: an outsider joins and pays in one tap, and the opponent who had paid pays again', async ({
	browser,
}) => {
	const g = await game(browser);
	await warAtCostRow(g, { faces: { alice: 2, bob: 3 } }); // alice v bob, carol outside, row 5
	const { alice, bob, carol } = await openAll(g);

	expect(await frontPayer(g)).toBe('bob');
	const paid = await g.ctx.bob.request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
		data: {
			opponent_id: g.ids.alice,
			choice: 'break_asset',
			marginalia_id: (await assetNamed(g, "bob's holding")).marginalia[0].id,
		},
	});
	expect(paid.status(), await paid.text()).toBe(200);

	// The step is open, so the chips are live; picking prices the join and draws the
	// payment against bob. Nothing is sent by picking.
	await expect(carol.getByText('Still to pay')).toBeVisible();
	const join = carol.getByRole('button', { name: 'Join alice', exact: true });
	await expect(join).toBeEnabled();
	await join.click();
	await expect(
		carol.getByText('Joining now is this row’s cost of battle, paid against each opponent: now bob.'),
	).toBeVisible();
	const pay = carol.getByRole('group', { name: 'Your payment against bob' });
	await expect(pay.getByText('How you pay against bob')).toBeVisible();
	const button = carol.getByRole('button', { name: 'Join alice’s side' });
	await expect(button, 'no payment picked yet').toBeDisabled();
	expect((await warState(g)).participants, 'picking is not joining').toHaveLength(2);

	await pay.locator('.card', { hasText: "carol's holding" }).locator('.m-tap').click();
	await expect(button).toBeEnabled();
	expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	await button.click();

	// One request: in, and the note torn.
	await expect
		.poll(async () => (await warState(g)).participants.map((p) => [p.player_id, p.side]))
		.toContainEqual([g.ids.carol, 1]);
	expect((await assetNamed(g, "carol's holding")).marginalia[0].is_torn).toBe(true);
	await expectLogged(g, 'joined the war');

	// Bob pays once more, against carol; carol is not a payer this row.
	await expect
		.poll(async () => (await warState(g)).outstanding_costs.map((c) => [c.payer_id, c.opponent_id]))
		.toContainEqual([g.ids.bob, g.ids.carol]);
	expect((await warState(g)).outstanding_costs.some((c) => c.payer_id === g.ids.carol)).toBe(false);
	await expect(bob.locator('.owed-line', { hasText: 'carol' })).toBeVisible();
	await expect(carol.getByRole('button', { name: 'Join alice', exact: true })).toHaveCount(0);
	await expect(alice.locator('.side[data-side="1"]')).toContainText('carol');
});

// The play area draws a war's cost of battle as a copy of the first player the game waits on, and draws it
// fresh when that player changes (a copy keeps nothing of the last payer). The outsider's own move, the Join
// chips and the payment under them, sits in the same panel but is the viewer's, not the copy's: it must
// outlast the change. The row state that moves the copy is held back until after carol's taps, as it is when
// she taps just as bob pays.
test('cost of battle: an outsider’s Join pick and payment survive the payer changing, the copy is drawn fresh', async ({
	browser,
}) => {
	const g = await game(browser);
	await warAtCostRow(g, { faces: { alice: 2, bob: 3 } }); // alice v bob, carol outside, row 5
	expect(await frontPayer(g)).toBe('bob');

	const carol = await g.ctx.carol.newPage();
	const held = await slowRowState(carol, 2500);
	await visitTable(carol, g.gameID);
	await expect(carol.getByText('Still to pay')).toBeVisible();

	// carol picks a side and a payment, sending nothing.
	await carol.getByRole('button', { name: 'Join alice', exact: true }).click();
	const pay = carol.getByRole('group', { name: 'Your payment against bob' });
	await pay.locator('.card', { hasText: "carol's holding" }).locator('.m-tap').click();
	const button = carol.getByRole('button', { name: 'Join alice’s side' });
	await expect(button).toBeEnabled();

	// What is drawn now, marked, to see later whether it is the same element or a new one.
	await carol.evaluate(() => {
		for (const sel of ['.own-moves', '.join-pay', '.owed']) document.querySelector(sel)?.setAttribute('data-was', '1');
	});

	// bob pays; the row state that moves the copy to alice is on its way, held.
	const arrives = held();
	const paid = await g.ctx.bob.request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
		data: {
			opponent_id: g.ids.alice,
			choice: 'break_asset',
			marginalia_id: (await assetNamed(g, "bob's holding")).marginalia[0].id,
		},
	});
	expect(paid.status(), await paid.text()).toBe(200);
	await arrives;
	await expect(stepHeading(carol)).toContainText('bob');

	// The copy moves to alice.
	await expect(stepHeading(carol)).toContainText('alice', { timeout: 10_000 });
	await afterTwoFrames(carol);

	// The viewer's own move is the one that was there: same pick, same payment, the same elements.
	await expect(
		carol.getByText('Joining now is this row’s cost of battle, paid against each opponent: now bob.'),
	).toBeVisible();
	await expect(button, 'the payment stays picked').toBeEnabled();
	expect(await carol.locator('.own-moves[data-was], .join-pay[data-was]').count()).toBe(2);
	// The copy of the payer's own screen is drawn fresh.
	expect(await carol.locator('.owed[data-was]').count()).toBe(0);
	await expect(carol.locator('.owed')).toBeVisible();
});

// The pick outlasts the war moving under it, so what the war did meanwhile is checked: a pick that is no
// longer allowed goes, and the line says what joining costs now.
test('cost of battle: an outsider’s payment is dropped when its note is torn, the pick stays', async ({ browser }) => {
	const g = await game(browser);
	await warAtCostRow(g, { faces: { alice: 2, bob: 3 } });
	const carol = await g.ctx.carol.newPage();
	await visitTable(carol, g.gameID);

	await carol.getByRole('button', { name: 'Join alice', exact: true }).click();
	const pay = carol.getByRole('group', { name: 'Your payment against bob' });
	await pay.locator('.card', { hasText: "carol's holding" }).locator('.m-tap').click();
	const button = carol.getByRole('button', { name: 'Join alice’s side' });
	await expect(button).toBeEnabled();

	// The note she picked is torn by something else, before she presses.
	const torn = await g.ctx.carol.request.post('/api/dev/tear-marginalia', {
		data: { asset_id: (await assetNamed(g, "carol's holding")).id, position: 1, player_id: g.ids.carol },
	});
	expect(torn.ok(), await torn.text()).toBeTruthy();
	await expect(button, 'the torn note is no longer a payment').toBeDisabled();
	await expect(pay.locator('.card', { hasText: "carol's holding" })).toHaveCount(0);
	await expect(
		carol.getByText('Joining now is this row’s cost of battle, paid against each opponent: now bob.'),
	).toBeVisible();

	// She pays with another note instead.
	await pay.locator('.card', { hasText: "carol's artifact" }).locator('.m-tap').click();
	await expect(button).toBeEnabled();
	await button.click();
	await expect
		.poll(async () => (await warState(g)).participants.map((p) => [p.player_id, p.side]))
		.toContainEqual([g.ids.carol, 1]);
	expect((await assetNamed(g, "carol's artifact")).marginalia[0].is_torn).toBe(true);
});

/** One of this page's cost-of-battle payments, by API: `who` breaks `asset`'s note against `against`. */
async function payBreak(g: WarGame, who: Who, against: Who, asset: string) {
	const res = await g.ctx[who].request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
		data: {
			opponent_id: g.ids[against],
			choice: 'break_asset',
			marginalia_id: (await assetNamed(g, asset)).marginalia[0].id,
		},
	});
	expect(res.status(), await res.text()).toBe(200);
}

/** A page whose socket goes deaf (a phone asleep: nothing arrives, nothing is replayed), then reconnects. */
async function sleepySocket(page: Page) {
	let deaf = false;
	let current: { close: (o: { code: number; reason: string }) => Promise<void> } | null = null;
	await page.routeWebSocket(/\/ws(\?.*)?$/, (socket) => {
		current = socket;
		const server = socket.connectToServer();
		server.onMessage((m) => {
			if (!deaf) socket.send(m);
		});
		socket.onMessage((m) => server.send(m));
	});
	return {
		sleep: () => {
			deaf = true;
		},
		wake: async () => {
			deaf = false;
			await current!.close({ code: 1001, reason: 'woke' });
		},
	};
}

// The war panel holds its own copy of the war, and re-reads it on a war event. A tab that was away has none
// to replay, so what moves the step under it must make the panel read again: it was the remount of the
// whole panel that did, until only the copy part was rebuilt.
test('cost of battle: a payer whose tab slept through the last payment gets their form on waking', async ({
	browser,
}) => {
	const g = await game(browser);
	await warAtCostRow(g, { faces: { alice: 2, bob: 3 } });
	expect(await frontPayer(g)).toBe('bob');
	const alice = await g.ctx.alice.newPage();
	const socket = await sleepySocket(alice);
	await visitTable(alice, g.gameID);
	await expect(stepHeading(alice)).toContainText('bob');
	await expect(alice.locator('.owed-against')).toHaveCount(2);

	socket.sleep();
	await payBreak(g, 'bob', 'alice', "bob's holding");
	await alice.waitForTimeout(500);
	await socket.wake();

	await expect(stepHeading(alice)).not.toContainText('bob', { timeout: 15_000 });
	await expect(alice.getByRole('group', { name: 'Your cost of battle' })).toBeVisible({ timeout: 10_000 });
	await expect(alice.locator('.owed-against')).toHaveCount(1);
});

test('cost of battle: an outsider’s pick survives her tab waking to a payer who has changed', async ({ browser }) => {
	const g = await game(browser);
	await warAtCostRow(g, { faces: { alice: 2, bob: 3 } });
	const carol = await g.ctx.carol.newPage();
	const socket = await sleepySocket(carol);
	await visitTable(carol, g.gameID);
	await carol.getByRole('button', { name: 'Join alice', exact: true }).click();
	await carol
		.getByRole('group', { name: 'Your payment against bob' })
		.locator('.card', { hasText: "carol's holding" })
		.locator('.m-tap')
		.click();
	await expect(carol.getByRole('button', { name: 'Join alice’s side' })).toBeEnabled();

	socket.sleep();
	await payBreak(g, 'bob', 'alice', "bob's holding");
	await carol.waitForTimeout(500);
	await socket.wake();

	await expect(stepHeading(carol)).toContainText('alice', { timeout: 15_000 });
	await afterTwoFrames(carol);
	await expect(carol.getByRole('button', { name: 'Join alice’s side' })).toBeEnabled();
});

// What one player's panel said belongs to that player's step, not to the next payer's copy.
test('cost of battle: a payment whose answer was lost leaves no error in the next payer’s copy', async ({
	browser,
}) => {
	const g = await game(browser);
	await warAtCostRow(g, { faces: { alice: 2, bob: 3 } });
	const bob = await g.ctx.bob.newPage();
	await visitTable(bob, g.gameID);
	// The server takes the payment; the answer never reaches bob.
	await bob.route(/pay-battle-cost/, async (route) => {
		await route.fetch();
		await route.abort();
	});
	const form = costForm(bob);
	await form.getByRole('button', { name: 'alice', exact: true }).click();
	await tearMarginalia(bob, "bob's holding");
	expectFailedRequest({ status: 'aborted', path: /\/api\/plans\/\d+\/pay-battle-cost$/ });
	// The heading moves on by the socket, which can beat the lost answer: wait for the loss itself, or the
	// test can end before it, and the alert is looked for before it could have been raised.
	const lost = bob.waitForEvent('requestfailed', (r) => /\/pay-battle-cost$/.test(r.url()));
	await form.getByRole('button', { name: 'Pay cost' }).click();
	await expect(stepHeading(bob)).toContainText('alice', { timeout: 10_000 });
	await lost;
	await afterTwoFrames(bob);
	await expect(bob.locator('.plan-panel').getByRole('alert')).toHaveCount(0);
});

test('cost of battle: an outsider’s refused Join shows beside her move, and not in the next payer’s copy', async ({
	browser,
}) => {
	const g = await game(browser);
	await warAtCostRow(g, { faces: { alice: 2, bob: 3 } });
	const carol = await g.ctx.carol.newPage();
	await visitTable(carol, g.gameID);
	await carol.route(/join-war/, (route) =>
		route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'REFUSED BY TEST' }) }),
	);
	await carol.getByRole('button', { name: 'Join alice', exact: true }).click();
	await carol
		.getByRole('group', { name: 'Your payment against bob' })
		.locator('.card', { hasText: "carol's holding" })
		.locator('.m-tap')
		.click();
	expectFailedRequest({ status: 409, path: /\/api\/plans\/\d+\/join-war$/ });
	await carol.getByRole('button', { name: 'Join alice’s side' }).click();
	const refused = carol.getByText('REFUSED BY TEST');
	await expect(refused).toBeVisible();
	// It is drawn with her own move: outside the copy, which is greyed and inert.
	expect(await refused.evaluate((e) => e.closest('.own-moves') != null)).toBe(true);

	await payBreak(g, 'bob', 'alice', "bob's holding");
	await expect(stepHeading(carol)).toContainText('alice', { timeout: 10_000 });
	await afterTwoFrames(carol);
	// Still her own, in normal colours: the nearest copy switch around it is her move's own "off".
	expect(await refused.evaluate((e) => e.closest('[data-watching]')?.getAttribute('data-watching'))).toBe('off');
	await expect(refused).toHaveCount(1); // hers, beside her move, until she acts again
});

test('cost of battle: a picked asset that is leveraged elsewhere drops out of an outsider’s leverage payment', async ({
	browser,
}) => {
	const g = await game(browser);
	await warAtCostRow(g, { faces: { alice: 2, bob: 3 } });
	const carol = await g.ctx.carol.newPage();
	await visitTable(carol, g.gameID);
	await carol.getByRole('button', { name: 'Join alice', exact: true }).click();
	const pay = carol.getByRole('group', { name: 'Your payment against bob' });
	await pay.getByRole('button', { name: 'Leverage two' }).click();
	for (const name of ["carol's holding", "carol's artifact"]) {
		await pay.locator('.card', { hasText: name }).getByRole('checkbox').first().click();
	}
	const button = carol.getByRole('button', { name: 'Join alice’s side' });
	await expect(button).toBeEnabled();

	// Something unrelated changing assets keeps the payment.
	const reread = carol.waitForResponse((r) => /\/assets$/.test(r.url()) && r.request().method() === 'GET');
	const torn = await g.ctx.alice.request.post('/api/dev/tear-marginalia', {
		data: { asset_id: (await assetNamed(g, "alice's resource")).id, position: 1, player_id: g.ids.alice },
	});
	expect(torn.ok(), await torn.text()).toBeTruthy();
	await reread;
	await afterTwoFrames(carol);
	await expect(button).toBeEnabled();

	// One of the two is leveraged for something else: the payment is no longer one the server takes.
	const leveraged = await g.ctx.carol.request.post(
		`/api/dev/assets/${(await assetNamed(g, "carol's artifact")).id}/leverage`,
	);
	expect(leveraged.ok(), await leveraged.text()).toBeTruthy();
	await expect(button).toBeDisabled();
	await expect(pay.locator('.card', { hasText: "carol's artifact" })).toHaveCount(0);
});

/** A payment of whoever is the front payer now, by API, breaking their `n`th note-bearing asset. */
const ASSET_ORDER = ['holding', 'artifact', 'resource', 'peer'];
async function payFront(g: WarGame, used: Record<string, number>, extra: Record<string, unknown> = {}) {
	const c = (await warState(g)).outstanding_costs[0];
	const who = WHO.find((w) => g.ids[w] === c.payer_id)!;
	const asset = ASSET_ORDER[(used[who] = (used[who] ?? -1) + 1)];
	const res = await g.ctx[who].request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
		data: {
			opponent_id: c.opponent_id,
			choice: 'break_asset',
			marginalia_id: (await assetNamed(g, `${who}'s ${asset}`)).marginalia[0].id,
			...extra,
		},
	});
	expect(res.status(), await res.text()).toBe(200);
	return who;
}
/** alice and carol against bob; pay in order until bob is the front payer. */
async function untilBobPays(g: WarGame, used: Record<string, number>) {
	while ((await warState(g)).outstanding_costs[0].payer_id !== g.ids.bob) await payFront(g, used);
}

// A tab that wakes to the same player being waited on, but a war that moved under them, has no change of
// copy to tell its panel; the page's resync does.
test('cost of battle: a copy re-reads on waking when the same player is still waited on', async ({ browser }) => {
	const g = await game(browser);
	await warAtCostRow(g, { faces: { alice: 2, bob: 3 } });
	const alice = await g.ctx.alice.newPage();
	const socket = await sleepySocket(alice);
	await visitTable(alice, g.gameID);
	await expect(alice.getByText('Still to pay')).toBeVisible();
	socket.sleep();
	// carol joins alice's side while alice is away; bob is still the one waited on.
	await joinWar(g, 'carol', 1, [
		{
			opponent_id: g.ids.bob,
			choice: 'break_asset',
			marginalia_id: (await assetNamed(g, "carol's holding")).marginalia[0].id,
		},
	]);
	await alice.waitForTimeout(300);
	await socket.wake();
	await expect(alice.locator('.side[data-side="1"]')).toContainText('carol', { timeout: 10_000 });
});

test('cost of battle: a payer who slept through paying elsewhere wakes to the vote that is now theirs', async ({
	browser,
}) => {
	const g = await game(browser);
	await threeWayWar(g);
	const used: Record<string, number> = {};
	await untilBobPays(g, used);
	const bob = await g.ctx.bob.newPage();
	const socket = await sleepySocket(bob);
	await visitTable(bob, g.gameID);
	await expect(costForm(bob)).toBeVisible();

	// bob pays everything he owes on another device, and the next payer proposes peace: it is bob's to vote on.
	socket.sleep();
	while ((await warState(g)).outstanding_costs[0]?.payer_id === g.ids.bob) await payFront(g, used);
	const next = (await warState(g)).outstanding_costs[0];
	const proposer = WHO.find((w) => g.ids[w] === next.payer_id)!;
	const proposed = await g.ctx[proposer].request.post(`/api/plans/${g.planID}/propose-peace`, {
		data: { terms: 'A pause.' },
	});
	expect(proposed.status(), await proposed.text()).toBe(200);
	await bob.waitForTimeout(300);
	await socket.wake();
	await expect(bob.getByRole('button', { name: 'Accept' })).toBeVisible({ timeout: 10_000 });
	await expect(costForm(bob)).toHaveCount(0);
});

// A page whose list of wars failed holds an older war than the panel's own read. The outsider's payments
// are drawn from the war the panel holds, so the older list must not replace it: a form drawn for a
// joiner the older list does not know would go, and come back empty.
test('cost of battle: an older page list does not wipe an outsider’s payments against two opponents', async ({
	browser,
}) => {
	const names = ['alice', 'bob', 'carol', 'dave'] as const;
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const seeded = await (
		await fixture.post('/api/dev/seed', { data: { phase: 'main_event', players: names, current_row: 1 } })
	).json();
	await fixture.dispose();
	track(seeded.game_id);
	const ids: Record<string, number> = {};
	const ctx: Record<string, BrowserContext> = {};
	for (const [i, n] of names.entries()) {
		ids[n] = seeded.players[i].id;
		ctx[n] = await browser.newContext({ baseURL: E2E, viewport: { width: 375, height: 812 } });
		await ctx[n].request.post(`/api/dev/login?username=${n}`);
	}
	const g = { gameID: seeded.game_id, ids, ctx, planID: 0, revealID: 0 } as unknown as WarGame;
	try {
		await warAtCostRow(g, { faces: { alice: 2, bob: 3 } });
		const carol = await ctx.carol.newPage();
		await visitTable(carol, g.gameID);
		await carol.getByRole('button', { name: 'Join alice', exact: true }).click();
		await carol.waitForTimeout(800);
		// From here the page's own list of wars fails.
		await carol.route(/\/api\/tables\/\d+\/wars$/, (route) =>
			route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"down"}' }),
		);
		// dave joins bob's side: a second opponent for carol's payment.
		const joined = await ctx.dave.request.post(`/api/plans/${g.planID}/join-war`, {
			data: {
				side: 2,
				payments: [
					{
						opponent_id: ids.alice,
						choice: 'break_asset',
						marginalia_id: (await assetNamed(g, "dave's holding")).marginalia[0].id,
					},
				],
			},
		});
		expect(joined.status(), await joined.text()).toBe(200);
		await expect(carol.locator('.join-pay')).toHaveCount(2);
		await carol
			.getByRole('group', { name: 'Your payment against bob' })
			.locator('.card', { hasText: "carol's holding" })
			.locator('.m-tap')
			.click();
		await carol
			.getByRole('group', { name: 'Your payment against dave' })
			.locator('.card', { hasText: "carol's artifact" })
			.locator('.m-tap')
			.click();
		const button = carol.getByRole('button', { name: 'Join alice’s side' });
		await expect(button).toBeEnabled();

		await payBreak(g, 'bob', 'alice', "bob's holding");
		await expect(stepHeading(carol)).toContainText('alice', { timeout: 10_000 });
		await afterTwoFrames(carol);
		await expect(carol.locator('.join-pay')).toHaveCount(2);
		await expect(button).toBeEnabled();
	} finally {
		for (const n of names) await ctx[n].close();
	}
});

// A re-read that fails must not blank the panel, or take the outsider's pick with it.
test('cost of battle: a failed re-read keeps the war and the pick on screen, and asks again', async ({ browser }) => {
	const g = await game(browser);
	await warAtCostRow(g, { faces: { alice: 2, bob: 3 } });
	const carol = await g.ctx.carol.newPage();
	const socket = await sleepySocket(carol);
	await visitTable(carol, g.gameID);
	await carol.getByRole('button', { name: 'Join alice', exact: true }).click();
	await carol
		.getByRole('group', { name: 'Your payment against bob' })
		.locator('.card', { hasText: "carol's holding" })
		.locator('.m-tap')
		.click();
	socket.sleep();
	await payBreak(g, 'bob', 'alice', "bob's holding");
	await carol.waitForTimeout(300);
	let failed = 0;
	await carol.route(/war-state/, (route) => {
		if (failed++ < 1) {
			return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"down"}' });
		}
		return route.fallback();
	});
	expectFailedRequest({ status: 500, path: /\/api\/plans\/\d+\/war-state$/ });
	await socket.wake();
	await expect(stepHeading(carol)).toContainText('alice', { timeout: 15_000 });
	// The read that failed leaves the war and the pick where they were...
	await expect(carol.getByRole('button', { name: 'Join alice’s side' })).toBeEnabled();
	await expect(carol.locator('.own-moves')).toHaveCount(1);
	// ...and it is asked again, so the war is brought up to date.
	await expect(carol.locator('.owed-against')).toHaveCount(1, { timeout: 10_000 });
	await expect(carol.getByRole('button', { name: 'Join alice’s side' })).toBeEnabled();
});

// An error on the payer's own screen is theirs: it goes when the step moves to the next payer.
test('cost of battle: an error shown on the payer’s own screen goes when the step moves on', async ({ browser }) => {
	const g = await game(browser);
	await warAtCostRow(g, { faces: { alice: 2, bob: 3 } });
	const bob = await g.ctx.bob.newPage();
	await visitTable(bob, g.gameID);
	// This payment never reaches the server: bob is told so, and is still the payer.
	await bob.route(/pay-battle-cost/, (route) => route.abort());
	const form = costForm(bob);
	await form.getByRole('button', { name: 'alice', exact: true }).click();
	await tearMarginalia(bob, "bob's holding");
	expectFailedRequest({ status: 'aborted', path: /\/api\/plans\/\d+\/pay-battle-cost$/ });
	await form.getByRole('button', { name: 'Pay cost' }).click();
	await expect(bob.locator('.plan-panel').getByRole('alert')).toBeVisible();

	// He pays from another device; the step moves to alice, and his error does not come along.
	await payBreak(g, 'bob', 'alice', "bob's holding");
	await expect(stepHeading(bob)).toContainText('alice', { timeout: 10_000 });
	await afterTwoFrames(bob);
	await expect(bob.locator('.plan-panel').getByRole('alert')).toHaveCount(0);
});

// Owing two, the payer who has paid one has chosen nobody for the next.
test('cost of battle: after paying one of two opponents, the next payment is not enabled until one is chosen', async ({
	browser,
}) => {
	const g = await game(browser);
	await threeWayWar(g);
	await untilBobPays(g, {});
	const bob = await g.ctx.bob.newPage();
	await visitTable(bob, g.gameID);
	const form = costForm(bob);
	await form
		.getByRole('button', { name: /^(alice|carol)$/ })
		.first()
		.click();
	await tearMarginalia(bob, "bob's holding");
	const owed = bob.locator('.owed-against');
	const before = await owed.count();
	await form.getByRole('button', { name: 'Pay cost' }).click();
	await expect(owed).toHaveCount(before - 1, { timeout: 10_000 });
	await afterTwoFrames(bob);

	await tearMarginalia(bob, "bob's artifact");
	await expect(form.getByRole('button', { name: 'Pay cost' })).toBeDisabled();
});

// Pins what the row moving on does (the takeover goes with the pick); it passes with or without the key's
// move, so it is not this change's evidence.
test('cost of battle: the row moving on takes an outsider’s pick; it does not come back when the cost next falls due', async ({
	browser,
}) => {
	const g = await game(browser);
	await warAtCostRow(g, { faces: { alice: 2, bob: 3 } });
	const carol = await g.ctx.carol.newPage();
	await visitTable(carol, g.gameID);

	await carol.getByRole('button', { name: 'Join alice', exact: true }).click();
	await carol
		.getByRole('group', { name: 'Your payment against bob' })
		.locator('.card', { hasText: "carol's holding" })
		.locator('.m-tap')
		.click();
	await expect(carol.getByRole('button', { name: 'Join alice’s side' })).toBeEnabled();

	// Both costs are paid and the row moves on: the war's takeover, and the pick in it, are gone.
	const pay = async (who: Who, against: Who, asset: string) => {
		const res = await g.ctx[who].request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
			data: {
				opponent_id: g.ids[against],
				choice: 'break_asset',
				marginalia_id: (await assetNamed(g, asset)).marginalia[0].id,
			},
		});
		expect(res.status(), await res.text()).toBe(200);
	};
	// Each payment sends carol's page to read the wars again, and the row state can clear the step before the
	// second answer lands. It has to land before the row is advanced: a list from before that payment still shows a
	// cost owed, so `advanceTo` (which sends only the row state, unlike a real row change) sets off no read, and
	// the late answer then takes the new step down.
	const nothingOwed = carol.waitForResponse(
		async (res) => res.url().endsWith('/wars') && (await res.json()).wars[0].outstanding_costs.length === 0,
	);
	await pay('bob', 'alice', "bob's holding");
	await pay('alice', 'bob', "alice's holding");
	await expect(carol.getByText('Still to pay')).toHaveCount(0);
	await expect(carol.getByText('Joining now is this row’s cost of battle')).toHaveCount(0);
	await (await nothingOwed).finished();
	await afterTwoFrames(carol);

	// The cost falls due again: carol is offered the way in from the start, not with last row's pick.
	await advanceTo(g, 6);
	await expect(carol.getByText('Still to pay')).toBeVisible();
	await expect(carol.getByRole('button', { name: 'Choose an option' })).toBeDisabled();
	await expect(carol.getByRole('group', { name: 'Your payment against bob' })).toHaveCount(0);
});

// The window includes an open peace proposal. The joiner then votes with the rest,
// and the votes already cast stand.
test('cost of battle: joining during an open peace proposal makes the joiner a voter', async ({ browser }) => {
	const g = await game(browser);
	await warAtCostRow(g, { faces: { alice: 2, bob: 3 } });
	const { carol } = await openAll(g);

	expect(await frontPayer(g)).toBe('bob');
	const proposed = await g.ctx.bob.request.post(`/api/plans/${g.planID}/propose-peace`, {
		data: { terms: 'Withdraw to the old border.' },
	});
	expect(proposed.status(), await proposed.text()).toBe(200);
	const awaiting = async () =>
		(await (await g.ctx.alice.request.get(`/api/plans/${g.planID}/war-state`)).json()).open_proposal.awaiting;
	expect(await awaiting()).toEqual([g.ids.alice]);

	// Joining is open with terms on the table.
	await expect(carol.getByText(/'s\s+peace\s+terms/)).toBeVisible();
	await carol.getByRole('button', { name: 'Join bob', exact: true }).click();
	await carol
		.getByRole('group', { name: 'Your payment against alice' })
		.locator('.card', { hasText: "carol's holding" })
		.locator('.m-tap')
		.click();
	await carol.getByRole('button', { name: 'Join bob’s side' }).click();

	await expect.poll(async () => (await awaiting()).sort()).toEqual([g.ids.alice, g.ids.carol].sort());
	const votes = (await (await g.ctx.alice.request.get(`/api/plans/${g.planID}/war-state`)).json()).open_proposal.votes;
	expect(
		votes.map((v: { player_id: number }) => v.player_id),
		'the proposer’s accept stands',
	).toEqual([g.ids.bob]);
	await expect(carol.getByRole('button', { name: 'Accept' })).toBeVisible();
});

// A watcher's tab that sleeps through the step moving on wakes to a page whose resync reads the list of wars with
// the new step in it, and lands it with the row state. The panel's own read follows, and can be slower than the
// page's: the heading must not stand over the old war until it lands (it once did, with the claim in the page's
// list and not in the panel's war). Every frame from the wake is read, with the panel's read held back.
async function framesOfWake(page: Page) {
	await page.evaluate(() => {
		const w = window as unknown as { __wake: string[]; __takes: boolean[] };
		w.__wake = [];
		w.__takes = [];
		const has = (name: string) =>
			[...document.querySelectorAll('.plan-panel button')].some((b) => (b.textContent ?? '').trim() === name);
		const tick = () => {
			const heading = document.querySelector('.step-heading')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
			const form = document.querySelector('[role="group"][aria-label$="cost of battle"]') !== null;
			w.__wake.push(`${heading} | take:${has('Take')} form:${form}`);
			w.__takes.push(has('Take'));
			requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	});
	return {
		seen: async () => [...new Set(await page.evaluate(() => (window as unknown as { __wake: string[] }).__wake))],
		takes: () => page.evaluate(() => (window as unknown as { __takes: boolean[] }).__takes),
	};
}

/** A held read can still be with the server as its test ends, and closing the context then fails the route's fetch. */
const dropRoutes = (page: Page) => page.unrouteAll({ behavior: 'ignoreErrors' });

/**
 * Bob surrenders while alice watches his copy (her tab asleep through it, or live). The panel's reads of the war
 * are slow. With `held`, one read of hers is already out before the surrender, answered by the server then and
 * delivered `first` ms later: an older answer than the page's own list, which lands first. With `fail`, that
 * read fails instead, `first` ms later.
 */
async function watchSurrender(
	browser: Parameters<typeof seedWarGame>[0],
	{ wake, held }: { wake: boolean; held?: { first: number; later: number; fail?: boolean } },
) {
	const g = await game(browser);
	await warAtCostRow(g, { faces: { alice: 2, bob: 3 } });
	expect(await frontPayer(g)).toBe('bob');
	const alice = await g.ctx.alice.newPage();
	const socket = await sleepySocket(alice);
	await visitTable(alice, g.gameID);
	await expect(stepHeading(alice)).toContainText('bob');
	await expect(alice.locator('.owed-against')).toHaveCount(2);
	let reads = 0;
	await alice.route(/\/api\/plans\/\d+\/war-state$/, async (route) => {
		if (!held) {
			await new Promise((r) => setTimeout(r, 600));
			await route.fallback().catch(() => {});
			return;
		}
		if (held.fail && reads === 0) {
			reads++;
			await new Promise((r) => setTimeout(r, held.first));
			await route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"down"}' }).catch(() => {});
			return;
		}
		const response = await route.fetch();
		await new Promise((r) => setTimeout(r, reads++ === 0 ? held.first : held.later));
		await route.fulfill({ response }).catch(() => {});
	});
	const frames = await framesOfWake(alice);
	if (held?.fail) expectFailedRequest({ status: 500, path: /\/api\/plans\/\d+\/war-state$/ });
	if (held) await alice.evaluate(() => window.dispatchEvent(new CustomEvent('uneasy:war.battle_cost_paid')));
	if (wake) socket.sleep();
	const res = await g.ctx.bob.request.post(`/api/plans/${g.planID}/pay-battle-cost`, {
		data: {
			opponent_id: g.ids.alice,
			choice: 'break_asset',
			marginalia_id: (await assetNamed(g, "bob's holding")).marginalia[0].id,
			surrender: true,
		},
	});
	expect(res.status(), await res.text()).toBe(200);
	if (wake) {
		await alice.waitForTimeout(300);
		await socket.wake();
	}
	return { alice, ...frames };
}

test('a watcher waking to the spoils of war gets the Take button in the first frame of the new step', async ({
	browser,
}) => {
	const { alice, seen } = await watchSurrender(browser, { wake: true });
	await expect(alice.getByRole('button', { name: 'Take', exact: true })).toBeVisible({ timeout: 10_000 });
	await alice.waitForTimeout(1000);
	const frames = await seen();
	const bare = frames.filter((f) => /spoils/i.test(f) && f.includes('take:false'));
	expect(bare, `frames:\n${frames.join('\n')}`).toEqual([]);
});

// The panel's own reads land in the order they were sent unless the page has put a later war on screen since: a
// read sent before that is older than what is drawn, and must not put the cost list back.
for (const wake of [false, true]) {
	test(`a read of the war sent before the page's later war went up does not take it down again${wake ? ', after a wake' : ''}`, async ({
		browser,
	}) => {
		const { alice, takes } = await watchSurrender(browser, { wake, held: { first: 2200, later: 2500 } });
		await expect(alice.getByRole('button', { name: 'Take', exact: true })).toBeVisible({ timeout: 10_000 });
		// Past both the held read and the one sent after the surrender.
		await alice.waitForTimeout(4000);
		const drawn = await takes();
		const first = drawn.indexOf(true);
		const gone = drawn.slice(first).filter((t) => !t).length;
		expect(gone, `frames with the Take button gone after it first showed: ${gone}`).toBe(0);
		await dropRoutes(alice);
	});
}

// The same, for a read that fails: a read sent before the page's later war went up is older than what is drawn,
// so its failure says nothing about it either, and no error goes up over a war that is drawn right.
for (const wake of [false, true]) {
	test(`a read of the war that fails after the page's later war went up puts no error over it${wake ? ', after a wake' : ''}`, async ({
		browser,
	}) => {
		const { alice, takes } = await watchSurrender(browser, { wake, held: { first: 2200, later: 7000, fail: true } });
		await expect(alice.getByRole('button', { name: 'Take', exact: true })).toBeVisible({ timeout: 10_000 });
		// Past the failing read, which lands before the read sent after the surrender: were it not dropped for
		// being older than the war on screen, nothing else would drop it (lib/sync/handOff, `inSendOrder`).
		await alice.waitForTimeout(3500);
		// Counted once, not retried: the read sent after the surrender clears an error when it lands.
		expect(await alice.getByText('down').count(), 'the failed read’s error over a war that is drawn right').toBe(0);
		expect((await takes()).slice(-1)).toEqual([true]);
		await dropRoutes(alice);
	});
}

// A tab that was away comes back to a payment of its own: the page's resync reads the wars with the new row state,
// and the panel takes them from there. Its own read of the war is as slow here, and draws nothing first.
test('a tab that wakes to a payment passed on draws the new list with the new heading, at the payer and a watcher', async ({
	browser,
}) => {
	const g = await game(browser);
	await warAtCostRow(g, { faces: { alice: 2, bob: 3 } });
	expect(await frontPayer(g)).toBe('bob');
	const pages = {} as Record<'alice' | 'carol', Page>;
	const sockets = [] as Awaited<ReturnType<typeof sleepySocket>>[];
	for (const n of ['alice', 'carol'] as const) {
		pages[n] = await g.ctx[n].newPage();
		sockets.push(await sleepySocket(pages[n]));
		await visitTable(pages[n], g.gameID);
		await expect(pages[n].locator('.owed-against')).toHaveCount(2);
		await pages[n].route(/\/api\/(tables\/\d+\/wars|plans\/\d+\/war-state)$/, async (route) => {
			await new Promise((r) => setTimeout(r, 600));
			await route.fallback().catch(() => {});
		});
		await recordFrames(pages[n]);
	}
	for (const s of sockets) s.sleep();
	await payBreak(g, 'bob', 'alice', "bob's holding");
	for (const s of sockets) await s.wake();

	for (const [n, whose] of [
		['alice', 'Your'],
		['carol', "alice's"],
	] as const) {
		await expect(pages[n].locator('.owed-against')).toHaveCount(1, { timeout: 15_000 });
		const seen = changes(await framesOf(pages[n]), (f) => f.cost);
		expect.soft(seen, n).toEqual(["2 bob's cost of battle: Pay cost", `1 ${whose} cost of battle: Pay cost`]);
		await dropRoutes(pages[n]);
	}
});

// Two of the panel's reads out, and the newer one fails: the older still answers, and is the newer war than the
// one on screen. It is drawn, not thrown away for an error that stays until the retry, three seconds on.
test('a failed read of the war leaves an older good one, still out, free to land, at two seats', async ({
	browser,
}) => {
	const g = await game(browser);
	await warAtCostRow(g, { faces: { alice: 2, bob: 3 } });
	const pages = {} as Record<'alice' | 'carol', Page>;
	const sockets = [] as Awaited<ReturnType<typeof sleepySocket>>[];
	for (const n of ['alice', 'carol'] as const) {
		pages[n] = await g.ctx[n].newPage();
		sockets.push(await sleepySocket(pages[n]));
		await visitTable(pages[n], g.gameID);
		await expect(pages[n].locator('.owed-against')).toHaveCount(2);
	}
	for (const s of sockets) s.sleep();
	await payBreak(g, 'bob', 'alice', "bob's holding");
	for (const n of ['alice', 'carol'] as const) {
		const page = pages[n];
		let reads = 0;
		await page.route(/\/api\/plans\/\d+\/war-state$/, async (route) => {
			const mine = ++reads;
			if (mine > 2) return void (await route.fallback().catch(() => {}));
			if (mine === 2) {
				await new Promise((r) => setTimeout(r, 200));
				return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"down"}' });
			}
			const response = await route.fetch();
			await new Promise((r) => setTimeout(r, 900));
			await route.fulfill({ response });
		});
		expectFailedRequest({ status: 500, path: /\/api\/plans\/\d+\/war-state$/ });
		const ask = () => page.evaluate(() => window.dispatchEvent(new CustomEvent('uneasy:war.battle_cost_paid')));
		await ask();
		await ask();
		// Both are in well before the retry.
		await expect(page.locator('.owed-against'), n).toHaveCount(1, { timeout: 2000 });
		await expect(page.getByText('down', { exact: true }), n).toHaveCount(0, { timeout: 500 });
		await dropRoutes(page);
	}
});

/** alice with a payment against bob and one against carol, the two ahead of her paid: her form stays after the
 *  first. `pay` taps through it. */
async function twoToPay(browser: Parameters<typeof seedWarGame>[0]) {
	const g = await game(browser);
	await warAtCostRow(g, { enemies: ['bob', 'carol'], faces: { alice: 2, bob: 3, carol: 1 } });
	await payBreak(g, 'carol', 'alice', "carol's holding");
	await payBreak(g, 'bob', 'alice', "bob's holding");
	const alice = await g.ctx.alice.newPage();
	// The hand-off's cap frees a button too: stretched out of the way, so only what a test does can.
	await alice.addInitScript(() => {
		const real = window.setTimeout.bind(window);
		window.setTimeout = ((fn: TimerHandler, ms?: number) => real(fn, ms === 3000 ? 600_000 : ms)) as typeof setTimeout;
	});
	const socket = await sleepySocket(alice);
	await visitTable(alice, g.gameID);
	await expect(alice.locator('.owed-against')).toHaveCount(2);
	const form = alice.getByRole('group', { name: 'Your cost of battle' });
	const pay = async () => {
		await opponentChip(alice, 'bob');
		await tearMarginalia(alice, "alice's holding");
		await form.getByRole('button', { name: 'Pay cost' }).click();
	};
	return { g, alice, socket, pay, button: form.locator('button.primary') };
}

// The answer can be slower than the table: her form moves on to the second payment, and she picks it.
test('a payment answered late leaves the next one’s picks', async ({ browser }) => {
	const { alice, pay, button } = await twoToPay(browser);
	let answer = () => {};
	const held = new Promise<void>((release) => (answer = release));
	await alice.route(/\/pay-battle-cost$/, async (route) => {
		const response = await route.fetch();
		await held;
		await route.fulfill({ response });
	});
	await pay();
	await expect(alice.locator('.owed-against')).toHaveCount(1);
	await opponentChip(alice, 'carol');
	await tearMarginalia(alice, "alice's resource");
	answer();

	await expect(button).toHaveText('Pay cost');
	await expect(button).toBeEnabled();
	await dropRoutes(alice);
});

// The step waits for the wars to be read, so the payer's button works until it moves.
test('the payer’s button works until the new list is drawn: never the old form, free again', async ({ browser }) => {
	const { alice, pay } = await twoToPay(browser);
	// Only the list is slow, so the panel's own read answers first.
	await alice.route(/\/api\/tables\/\d+\/wars$/, async (route) => {
		await new Promise((r) => setTimeout(r, 600));
		await route.fallback().catch(() => {});
	});
	await recordFrames(alice);
	await pay();
	await expect(alice.locator('.owed-against')).toHaveCount(1);
	await expect(alice.getByRole('group', { name: 'Your cost of battle' }).locator('button.primary')).toHaveText(
		'Pay cost',
	);
	expect(changes(await framesOf(alice), (f) => f.cost)).toEqual([
		'2 Your cost of battle: Pay cost',
		'2 Your cost of battle: …',
		'1 Your cost of battle: Pay cost',
	]);
	await dropRoutes(alice);
});

test('the payer’s button comes free when the read the step waits for fails', async ({ browser }) => {
	const { alice, pay, button } = await twoToPay(browser);
	let reads = 0;
	await alice.route(/\/api\/tables\/\d+\/wars$/, async (route) => {
		if (reads++ > 0) return void (await route.fallback().catch(() => {}));
		await route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"down"}' });
	});
	expectFailedRequest({ status: 500, path: /\/api\/tables\/\d+\/wars$/ });
	await pay();
	await expect(button).toHaveText('Pay cost', { timeout: 10_000 });
	await dropRoutes(alice);
});

test('the payer’s button comes free when a reconnect drops the read the step waits for', async ({ browser }) => {
	const { alice, socket, pay, button } = await twoToPay(browser);
	let reads = 0;
	await alice.route(/\/api\/tables\/\d+\/wars$/, async (route) => {
		// The read the move's frame waits for is never answered.
		if (reads++ > 0) await route.fallback().catch(() => {});
	});
	await pay();
	await expect.poll(() => reads).toBeGreaterThan(0);
	await expect(button).toHaveText('…');
	await socket.wake();
	await expect(button).toHaveText('Pay cost', { timeout: 10_000 });
	await dropRoutes(alice);
});
