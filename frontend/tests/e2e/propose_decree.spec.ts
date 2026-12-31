import { test, expect, type Page } from './fixtures';
import {
	cleanupGameAfterEach,
	expectHeading,
	openRecordTab,
	expectWaitingOn,
	stepHeading,
	visitTable,
} from './helpers';
import { expectRollOpen } from './helpers/roll_open';
import {
	seedPD,
	prepareDecree,
	resolveDecree,
	pickCard,
	resolvingDecree,
	openAll,
	act,
	actOK,
	forceRoll,
	decreeState,
	laws,
	assets,
	spareAsset,
	crown,
	expectLog,
	forceAndSettle,
	bankedDice,
	closeContextsAfterEach,
	type PDGame,
} from './helpers/propose_decree';

// What this spec is about comes after a roll, so the roll's sheet is closed as it gets in the way.
test.use({ passRollSheets: true });

// Regression specs for what the 12-plan UX audit fixed in Propose Decree:
//   · the council meeting: the preparer finalizes the text and opens the debate,
//     lower-ranked players join (leveraging one asset) or decline, and the
//     signatory cannot close the debate until each has decided;
//   · passing the decree is automatic — no "pass the decree" click after the dice;
//   · a make: the signatory's addendum, then the preparer enacts and names the
//     resource (no placeholder asset); the law lands under Laws with its addendum;
//   · a mar: the council amends lowest power first, one at a time, and no
//     resource is created;
//   · the final law, amendments and addendum reach the action log (they once
//     didn't), and the "writing the law (being amended)" copy has its space;
//   · who sees what: the actor holds the form, everyone else a waiting line;
//   · a table with a reigning monarch: the monarch signs and sits on the
//     council at any power rank (never audited, ADR-007 Phase C).
//
// The make resolves itself once the law is enacted, since enacting it is a real
// closing act. No spec here asserts the plan's status after enact-law yet: the law
// and the resource are the outcome.
//
// Setup (seed, scene, prepare, fast-forward, forcing the dice, crowning a
// monarch via /api/dev/crown) goes over the API; the subject is the panel and
// the server's gates.
//
// Ranks: with `alice-first` (the default seed) alice is rank 1 — the lone council
// member and signatory — and bob and carol owe a join/decline. With `alice-last`
// bob is rank 1, carol rank 2, alice rank 3: everyone is seated and bob signs.

const track = cleanupGameAfterEach();
closeContextsAfterEach();

const LAW = 'No private armies within the capital.';

/** The proposed text under debate, as the panel shows it (not the prep note above it). */
const debated = (page: Page) =>
	page
		.locator('.quoted-text', { has: page.locator('.choices-header', { hasText: 'proposes' }) })
		.locator('.quoted-body');

async function resolving(browser: Parameters<typeof seedPD>[0], opts: Parameters<typeof resolvingDecree>[1] = {}) {
	const r = await resolvingDecree(browser, opts);
	track(r.g.gameID);
	return r;
}

/** alice-first table: bob joins by leveraging a spare asset, carol declines, roll is called by alice. */
async function rolledDecree(browser: Parameters<typeof seedPD>[0]) {
	const { g, planID } = await resolving(browser);
	await actOK(g, 'alice', planID, 'start-debate', { text: LAW });
	const spare = await spareAsset(g, 'bob');
	await actOK(g, 'bob', planID, 'join-council', { asset_ids: [spare.id] });
	await actOK(g, 'carol', planID, 'decline-council');
	const { roll } = await actOK(g, 'alice', planID, 'call-roll');
	return { g, planID, rollID: roll.id as number, spare };
}

async function lawCount(g: PDGame) {
	return (await laws(g)).length;
}

test('preparation: the decree is written in the plan form and must not be blank', async ({ browser }) => {
	const g = await seedPD(browser, { viewport: { width: 375, height: 812 } });
	track(g.gameID);
	const scene = await g.ctx.alice.request.post(`/api/tables/${g.gameID}/scenes`, {
		data: {
			situation: 'A quiet moment before the storm.',
			location_custom: 'The Council Chamber',
			time_elapsed: 'days',
			present_peer_ids: [],
		},
	});
	expect(scene.ok(), await scene.text()).toBeTruthy();
	const ended = await g.ctx.alice.request.post(`/api/tables/${g.gameID}/end-scene`, {
		data: { record_line: 'The scene closes.' },
	});
	expect(ended.ok(), await ended.text()).toBeTruthy();

	const alice = await g.ctx.alice.newPage();
	await visitTable(alice, g.gameID);
	await alice.getByText('Propose Decree', { exact: true }).click();

	const prepare = alice.getByRole('button', { name: 'Prepare to Propose Decree' });
	await expect(prepare).toBeDisabled();
	await alice.getByPlaceholder('What law are you drafting?').fill('Salt may be traded freely.');
	await expect(prepare).toBeEnabled();
	await prepare.click();

	await expect
		.poll(async () => {
			const res = await g.ctx.alice.request.get(`/api/tables/${g.gameID}/plans`);
			const { plans } = (await res.json()) as { plans: { plan_type: string; preparation_notes: string }[] };
			return plans.find((p) => p.plan_type === 'propose_decree')?.preparation_notes ?? null;
		})
		.toBe('Salt may be traded freely.');

	// And the server won't take a blank decree from anyone calling it directly. The
	// plan commits before the focus passes (to bob, who is the one asked), so the plan
	// can be on the table a moment before bob may call the route at all: he is refused
	// with 403 until the pass lands, then refused with 400 for the blank. A blank
	// decree never creates a plan, so asking again is harmless.
	await expect
		.poll(async () => {
			const blank = await g.ctx.bob.request.post(`/api/tables/${g.gameID}/prepare-plan`, {
				data: { plan_type: 'propose_decree', preparation_notes: '' },
			});
			return blank.status();
		})
		.toBe(400);
});

test('council: text is finalized first, lower-ranked players join or decline, then the signatory may close', async ({
	browser,
}) => {
	const { g, planID } = await resolving(browser);
	const { alice, bob, carol } = await openAll(g);

	// Kickoff: the preparer is seated at once as the sole member and signatory; the others see
	// the roster, and wait: the game waits on one step at a time, so they decide only once the
	// decree is stated (RULINGS, Propose Decree).
	await expect(alice.locator('.council-list li')).toHaveText(['alice · signatory']);
	await expect(bob.locator('.council-list li')).toHaveText(['alice · signatory']);
	await expect(alice.getByText('The decree', { exact: true })).toBeVisible();
	// bob sees alice's own screen as a copy: the text box and her button, greyed out (round 16).
	await expect(bob.getByText('The decree', { exact: true })).toBeVisible();
	await expect(bob.getByRole('button', { name: 'Open the debate' })).toBeDisabled();
	await expectHeading(alice, 'Your move. State the decree');
	await expectHeading(bob, 'Waiting on alice. State the decree');
	await expectHeading(carol, 'Waiting on alice. State the decree');
	await expect(bob.getByText('Join the council')).toHaveCount(0);
	await expect(bob.locator('.quoted-text')).toHaveCount(0);
	await expect(bob.getByRole('button', { name: 'Open the debate' })).toBeDisabled(); // alice's screen, as a copy
	for (const who of ['bob', 'carol']) {
		await expectWaitingOn({ bob, carol }[who as 'bob' | 'carol'], ['alice'], who, 'including');
	}
	// Joining or declining is refused until the debate is open, and says why.
	const early = await act(g, 'bob', planID, 'decline-council');
	expect(early.status()).toBe(409);
	expect(await early.text()).toContain('has not stated the decree');
	expect(
		(await act(g, 'carol', planID, 'join-council', { asset_ids: [(await spareAsset(g, 'carol')).id] })).status(),
	).toBe(409);

	// Nobody but the preparer opens the debate; a blank text is refused.
	expect((await act(g, 'bob', planID, 'start-debate', { text: LAW })).status()).toBe(403);
	expect((await act(g, 'alice', planID, 'start-debate', { text: '  ' })).status()).toBe(400);

	await alice.getByRole('button', { name: 'Open the debate' }).click();
	// The proposed law now shows to everyone, live, and the joiners' step is open.
	await expect(bob.locator('.quoted-text')).toBeVisible();
	await expect(bob.getByText('Join the council')).toBeVisible();
	await expect(carol.getByText('Join the council')).toBeVisible();
	for (const page of [alice, bob, carol]) await expect(debated(page)).toHaveText(`“${LAW}”`);
	expect((await act(g, 'alice', planID, 'start-debate', { text: LAW })).status()).toBe(409);

	// The signatory can't close the debate while anyone is undecided.
	const endDebate = alice.getByRole('button', { name: 'End the debate' });
	await expect(endDebate).toHaveCount(0); // not drawn until everyone has decided
	// Who is undecided is the heading's who-line: alice owes the debate's close, and they owe their decisions.
	await expect(stepHeading(alice)).toContainText('bob');
	await expect(stepHeading(alice)).toContainText('carol');
	expect((await act(g, 'alice', planID, 'call-roll')).status()).toBe(409);
	// Only the signatory may call it at all.
	expect((await act(g, 'bob', planID, 'call-roll')).status()).toBe(403);

	// The wait names the undecided joiners, not the signatory (who can't act yet).
	await expectWaitingOn(bob, ['bob', 'carol'], 'bob');
	await expectWaitingOn(alice, ['bob', 'carol'], 'alice');

	// alice is not deciding, so she sees ONE joiner's screen, the first waiting (bob's own, as a copy):
	// one picker, not one per undecided player, its buttons greyed out, a press on a card doing nothing.
	await expect(alice.getByText('Join the council')).toHaveCount(1);
	const copyBox = alice.locator('.select-tap').first();
	await copyBox.click({ force: true });
	await expect(copyBox).toHaveAttribute('aria-checked', 'false');
	await expect(alice.getByRole('button', { name: 'Join', exact: true })).toBeDisabled();
	await expect(alice.getByText('End the debate')).toHaveCount(0);

	// bob joins by leveraging one asset, through the picker.
	const spare = await spareAsset(g, 'bob');
	expect(await bankedDice(g, 'bob')).toHaveLength(0);
	await pickCard(bob, spare.name);
	await bob.getByRole('button', { name: 'Join', exact: true }).click();
	await expect(alice.locator('.council-list li')).toHaveCount(2);
	await expect(stepHeading(alice)).toContainText('carol');
	await expect(stepHeading(alice)).not.toContainText('bob');
	// bob has decided, so alice's copy flips to carol's screen live, and bob watches carol's picker too.
	await expect(bob.getByText('Join the council')).toBeVisible();
	await expect(bob.getByRole('button', { name: 'Join', exact: true })).toBeDisabled();
	await expect.poll(async () => (await assets(g)).find((a) => a.id === spare.id)?.is_leveraged).toBe(true);
	// ...and the asset becomes one die to help or interfere on the decree's roll.
	expect((await bankedDice(g, 'bob')).map((d) => d.source)).toEqual(['decree']);
	await expectWaitingOn(alice, ['carol'], 'alice');

	// carol declines: it buys nothing, but it unblocks the table and is shown.
	await carol.getByRole('button', { name: 'Decline' }).click();
	// Nobody is left to decide: carol, no longer owed, sees the signatory's own screen as a copy.
	await expect(carol.getByRole('button', { name: 'End the debate' })).toBeDisabled();
	await expect(alice.getByText('Declined: carol')).toBeVisible();
	await expect(endDebate).toBeEnabled();

	// A decision is made once.
	expect((await act(g, 'bob', planID, 'join-council', { asset_ids: [spare.id] })).status()).toBe(409);
	expect((await act(g, 'carol', planID, 'join-council', { asset_ids: [spare.id] })).status()).toBe(409);
	expect((await act(g, 'carol', planID, 'decline-council')).status()).toBe(409);
	expect((await act(g, 'alice', planID, 'join-council', { asset_ids: [spare.id] })).status()).toBe(409);
	expect((await act(g, 'alice', planID, 'decline-council')).status()).toBe(409);

	// Wait for the page's own answer before calling again: a second call that got there first would roll,
	// and the page's click would be the one refused, with a console error.
	const called = alice.waitForResponse((r) => r.url().endsWith(`/plans/${planID}/call-roll`));
	await endDebate.click();
	expect((await called).status()).toBe(200);
	// The roll is called: a second call is refused.
	expect((await act(g, 'alice', planID, 'call-roll')).status()).toBe(409);

	await expectLog(alice, [
		'opened the council debate on the proposed decree',
		'bob leveraged into the council',
		'carol declined to join the council',
		'alice declared the debate over and calls for the dice roll',
	]);
});

test('join-council: exactly one owned, un-leveraged asset; nobody at or above the preparer', async ({ browser }) => {
	const { g, planID } = await resolving(browser);
	await actOK(g, 'alice', planID, 'start-debate', { text: LAW });
	const mine = await spareAsset(g, 'bob');
	const hers = await spareAsset(g, 'alice');

	expect((await act(g, 'bob', planID, 'join-council', { asset_ids: [] })).status()).toBe(400);
	expect((await act(g, 'bob', planID, 'join-council', { asset_ids: [mine.id, 999999999] })).status()).toBe(400);
	expect((await act(g, 'bob', planID, 'join-council', { asset_ids: [999999999] })).status()).toBe(404);
	expect((await act(g, 'bob', planID, 'join-council', { asset_ids: [hers.id] })).status()).toBe(403);

	// Nothing was spent by the refusals.
	expect((await assets(g)).find((a) => a.id === mine.id)?.is_leveraged).toBe(false);
	await actOK(g, 'bob', planID, 'join-council', { asset_ids: [mine.id] });
	expect((await decreeState(g, planID)).signatory_player_ids).toContain(g.ids.bob);
});

test("make: the signatory's addendum, then the preparer names the resource; the law lands under Laws", async ({
	browser,
}) => {
	const { g, planID, rollID, spare } = await rolledDecree(browser);
	await forceAndSettle(g, planID, rollID, 'make');
	// The joiner's unspent council die doesn't outlive the decree's roll.
	expect(await bankedDice(g, 'bob')).toHaveLength(0);
	const { alice, bob, carol } = await openAll(g);

	// Passing the decree is automatic: straight to the addendum, no "pass" gate.
	await expect(alice.getByText('The addendum', { exact: true })).toBeVisible();
	await expect(alice.getByRole('button', { name: 'Pass the decree' })).toHaveCount(0);
	await expectHeading(bob, 'Waiting on alice. Place the addendum');
	await expectHeading(carol, 'Waiting on alice. Place the addendum');
	await expect(bob.locator('.quoted-text .choices-header')).toHaveText('The law');
	await expect(carol.getByRole('button', { name: 'Place addendum' })).toBeDisabled(); // alice's screen, as a copy
	await expectWaitingOn(bob, ['alice'], 'bob');

	// The steps are ordered, and only the right person may take each.
	expect(
		(
			await act(g, 'alice', planID, 'enact-law', {
				resource_name: 'Salt Tax',
				resource_marginalia: ['Hated by the guilds'],
			})
		).status(),
	).toBe(409);
	expect((await act(g, 'bob', planID, 'set-addendum', { connector: 'and', addendum: 'x' })).status()).toBe(403);
	expect((await act(g, 'alice', planID, 'set-addendum', { addendum: 'salt is exempt' })).status()).toBe(400);
	expect((await act(g, 'alice', planID, 'amend-decree', { text: 'x' })).status()).toBe(409);
	expect(await lawCount(g)).toBe(1); // the seed's sample law only: nothing enacted yet

	// The addendum is required (book p.47): a blank is refused, and the button waits for text.
	expect((await act(g, 'alice', planID, 'set-addendum', { connector: 'and', addendum: '  ' })).status()).toBe(400);
	await expect(alice.getByRole('button', { name: 'Place addendum' })).toBeDisabled();
	// Set SHOTS=<dir> to keep a screenshot of the step as the signatory and as a watcher.
	if (process.env.SHOTS) {
		for (const page of [alice, bob]) await page.setViewportSize({ width: 375, height: 1800 });
		await alice.screenshot({ path: `${process.env.SHOTS}/decree-addendum-alice.png`, fullPage: true });
		await bob.screenshot({ path: `${process.env.SHOTS}/decree-addendum-bob.png`, fullPage: true });
	}

	// The addendum, through the form: pick "but", write the rider.
	await alice.getByRole('button', { name: 'but', exact: true }).click();
	await alice.getByPlaceholder('a simple phrase.').fill('salt is exempt');
	await alice.getByRole('button', { name: 'Place addendum' }).click();

	// Now the preparer enacts; the others wait on her. The enact button stays
	// disabled until the resource has a name and a marginalia.
	const enact = alice.getByRole('button', { name: 'Enact the law' });
	await expect(enact).toBeDisabled();
	await expectHeading(bob, 'Waiting on alice. Enact the law');
	await expect(carol.getByRole('button', { name: 'Enact the law' })).toBeDisabled(); // alice's screen, as a copy
	expect(
		(await act(g, 'bob', planID, 'enact-law', { resource_name: 'Salt Tax', resource_marginalia: ['x'] })).status(),
	).toBe(403);
	expect((await act(g, 'alice', planID, 'enact-law', { resource_marginalia: ['x'] })).status()).toBe(400);
	expect((await act(g, 'alice', planID, 'enact-law', { resource_name: 'Salt Tax' })).status()).toBe(400);
	expect(await lawCount(g)).toBe(1);

	await alice.getByPlaceholder('Name your new resource asset…').fill('The Salt Tax');
	await alice
		.getByPlaceholder('A description, a function, a fun fact, or something more poetic…')
		.fill('Hated by the guilds');
	await expect(enact).toBeEnabled();
	await enact.click();

	// Outcome: the law is on the books with its addendum and the signatory; the
	// resource exists, and belongs to the preparer — not to the signatory or council.
	await expect.poll(() => lawCount(g)).toBe(2);
	const law = (await laws(g)).find((l) => l.origin_plan_id === planID)!;
	expect(law.text).toBe(LAW);
	expect(law.addendum).toBe('but salt is exempt');
	expect(law.signatory_id).toBe(g.ids.alice);
	const resource = (await assets(g)).find((a) => a.name === 'The Salt Tax')!;
	expect(resource.asset_type).toBe('resource');
	expect(resource.owner_id).toBe(g.ids.alice);
	// Joining cost bob his asset; the decree itself took nothing else.
	expect((await assets(g)).find((a) => a.id === spare.id)?.owner_id).toBe(g.ids.bob);
	// Re-enacting is refused.
	expect(
		(await act(g, 'alice', planID, 'enact-law', { resource_name: 'Again', resource_marginalia: ['x'] })).status(),
	).toBe(409);
	expect(await lawCount(g)).toBe(2);

	// The action log carries the assembled law and the named resource, in order
	// (the audit found only "a decree passed" there).
	await expectLog(carol, [
		'declared the debate over',
		'The decree passed. It takes effect once alice places the addendum.',
		"placed the signatory's addendum at the end of the law",
		'but salt is exempt',
		'The decree was enacted, signed by alice',
		`${LAW} but salt is exempt`,
		'The Salt Tax',
		'Hated by the guilds',
	]);

	// Where players read laws: the Public Record's Laws list shows text, addendum
	// and bylines to a bystander as well.
	await openRecordTab(carol, 'Laws');
	const drawer = carol.locator('.laws-rumors .lr-item', { hasText: LAW });
	await expect(drawer).toBeVisible();
	await expect(drawer.getByText('…but salt is exempt')).toBeVisible();
	await expect(drawer.getByText('Proposed by')).toBeVisible();
	await expect(drawer.getByText('Signed by')).toBeVisible();
});

test('mar: the council amends lowest power first, one at a time; the law is enacted with no resource', async ({
	browser,
}) => {
	const { g, planID } = await resolving(browser, { powerOrder: 'alice-last' });
	const { alice, bob, carol } = await openAll(g);

	// Everyone outranks the preparer, so everyone is seated and nobody is asked
	// to decide; bob (rank 1) signs.
	await expect(alice.locator('.council-list li')).toHaveCount(3);
	await expect(alice.locator('.council-list li', { hasText: 'signatory' })).toHaveText('bob · signatory');
	expect((await act(g, 'carol', planID, 'join-council', { asset_ids: [1] })).status()).toBe(403);
	expect((await act(g, 'carol', planID, 'decline-council')).status()).toBe(403);

	await actOK(g, 'alice', planID, 'start-debate', { text: LAW });
	// With nobody left to decide, the signatory's "End the debate" is live at once.
	await expect(bob.getByRole('button', { name: 'End the debate' })).toBeEnabled();
	// With the debate open, which is when a joiner's step would show, she is offered none.
	await expect(debated(carol)).toHaveText(`“${LAW}”`);
	await expect(carol.getByText('Join the council')).toHaveCount(0);
	expect((await act(g, 'alice', planID, 'call-roll')).status()).toBe(403);
	await bob.getByRole('button', { name: 'End the debate' }).click();
	// Force the roll the click opened to a mar.
	let rollID = 0;
	await expect
		.poll(async () => {
			const res = await g.ctx.alice.request.get(`/api/tables/${g.gameID}/rolls/active`);
			const body = (await res.json()) as { roll?: { id: number } | null };
			rollID = body.roll?.id ?? 0;
			return rollID;
		})
		.toBeGreaterThan(0);
	await expectRollOpen(alice, bob, carol);
	await forceAndSettle(g, planID, rollID, 'mar');

	// Lowest power first: carol (rank 2), then bob (rank 1). The preparer doesn't amend.
	await expect.poll(async () => (await decreeState(g, planID)).amendment_order).toEqual([g.ids.carol, g.ids.bob]);
	await expectHeading(carol, /^Your\s+move(?:\s+·\s+also\s+.+)?\.\s+Amend\s+the\s+law$/);
	// The others see carol's own amend screen as a copy, her button greyed out.
	await expect(alice.getByRole('button', { name: 'Submit amendment' })).toBeDisabled();
	await expect(bob.getByRole('button', { name: 'Submit amendment' })).toBeDisabled();
	await expect(alice.locator('.quoted-text .choices-header')).toHaveText('The law');
	await expectWaitingOn(alice, ['carol'], 'alice');
	await expect(bob.getByRole('button', { name: 'Submit amendment' })).toBeDisabled(); // carol's screen, as a copy

	// Out of turn, and from the preparer: refused.
	expect((await act(g, 'bob', planID, 'amend-decree', { text: 'bob jumps the queue' })).status()).toBe(409);
	expect((await act(g, 'alice', planID, 'skip-amend')).status()).toBe(409);
	expect((await act(g, 'bob', planID, 'set-addendum', { connector: 'and', addendum: 'early' })).status()).toBe(409);
	expect((await act(g, 'alice', planID, 'enact-law', {})).status()).toBe(409);

	// carol rewrites the body (the editor starts from the current text).
	const AMENDED = "No private armies within the capital, save the Queen's guard.";
	const editor = carol.getByPlaceholder('The amended law…');
	await expect(editor).toHaveValue(LAW);
	await editor.fill(AMENDED);
	await carol.getByRole('button', { name: 'Submit amendment' }).click();

	// Then bob, who works from carol's version, and leaves it be.
	await expect(bob.getByPlaceholder('The amended law…')).toHaveValue(AMENDED);
	// Her stale copy of carol's screen has the same dead button: the amended words say she has moved on.
	await expect(alice.getByPlaceholder('The amended law…')).toHaveValue(AMENDED);
	await expect(alice.getByRole('button', { name: 'Leave unchanged' })).toBeDisabled(); // bob's screen, as a copy
	await bob.getByRole('button', { name: 'Leave unchanged' }).click();

	// bob signs: an addendum, then alice enacts — on a mar there's no resource form.
	await bob.getByPlaceholder('a simple phrase.').fill('the Queen consents');
	await bob.getByRole('button', { name: 'Place addendum' }).click();
	await expect(alice.getByText('The law above takes effect (no resource on a mar).')).toBeVisible();
	await expectHeading(carol, 'Waiting on alice. Enact the law');
	await expect(alice.getByPlaceholder('The amended law…')).toHaveCount(0);

	// NOTE: "Enact the law" on a mar is a click-to-agree gate that the audit flagged
	// (high) and that is still open; if it is removed this spec changes here.
	const resourcesBefore = (await assets(g)).filter((a) => a.asset_type === 'resource').length;
	await alice.getByRole('button', { name: 'Enact the law' }).click();

	await expect.poll(() => lawCount(g)).toBe(2);
	const law = (await laws(g)).find((l) => l.origin_plan_id === planID)!;
	expect(law.text).toBe(AMENDED);
	expect(law.addendum).toBe('and the Queen consents');
	expect(law.signatory_id).toBe(g.ids.bob);
	expect((await assets(g)).filter((a) => a.asset_type === 'resource').length).toBe(resourcesBefore);

	// The log has each hand's contribution and the assembled law.
	await expectLog(bob, [
		'The decree passed but was marred',
		AMENDED,
		"left the decree's text unchanged",
		'the Queen consents',
		'The amended decree was enacted, signed by bob',
		`${AMENDED} and the Queen consents`,
	]);
});

test('monarch: the crown-bearer signs and sits on the council even at the lowest power rank', async ({ browser }) => {
	// carol is power rank 3 and alice (rank 1) prepares; with no throne alice would sign.
	const g = await seedPD(browser);
	track(g.gameID);
	await crown(g, 'carol');
	const planID = await prepareDecree(g, LAW);
	await resolveDecree(g, planID);
	const { alice, bob, carol } = await openAll(g);

	// carol is seated without leveraging and holds the pen; bob (below alice, no
	// crown) still owes a decision.
	const pd = await decreeState(g, planID);
	expect(pd.signatory_id).toBe(g.ids.carol);
	expect([...pd.signatory_player_ids].sort()).toEqual([g.ids.alice, g.ids.carol].sort());
	await expect(alice.locator('.council-list li')).toHaveCount(2);
	await expect(carol.getByText('carol · signatory')).toBeVisible();
	// A seated monarch can't also leverage in; alice is a higher power but not the signatory.
	expect(
		(await act(g, 'carol', planID, 'join-council', { asset_ids: [(await spareAsset(g, 'carol')).id] })).status(),
	).toBe(409);

	await actOK(g, 'alice', planID, 'start-debate', { text: LAW });
	await expect(bob.getByText('Join the council')).toBeVisible();
	// Not drawn before everyone has decided: the server refuses it until then (round 16). Each page is
	// waited on first (its heading names bob), or its absence is true of a page that has not caught up.
	await expect(stepHeading(carol)).toContainText('bob');
	// The one "Join the council" on the monarch's page is in her copy of bob's screen: none is hers.
	await expect(carol.getByText('Join the council')).toHaveCount(1);
	await expect(carol.locator('[data-watching="true"]').getByText('Join the council')).toHaveCount(1);
	await expect(carol.getByRole('button', { name: 'End the debate' })).toHaveCount(0);
	await expect(stepHeading(alice)).toContainText('bob');
	await expect(alice.getByRole('button', { name: 'End the debate' })).toHaveCount(0);
	await bob.getByRole('button', { name: 'Decline' }).click();
	expect((await act(g, 'alice', planID, 'call-roll')).status()).toBe(403);
	await expect(carol.getByRole('button', { name: 'End the debate' })).toBeEnabled();
	await carol.getByRole('button', { name: 'End the debate' }).click();

	let rollID = 0;
	await expect
		.poll(async () => {
			const res = await g.ctx.alice.request.get(`/api/tables/${g.gameID}/rolls/active`);
			rollID = ((await res.json()) as { roll?: { id: number } | null }).roll?.id ?? 0;
			return rollID;
		})
		.toBeGreaterThan(0);
	await forceAndSettle(g, planID, rollID, 'make');

	// The monarch signs; the preparer enacts and keeps the resource.
	await expect(carol.getByText('The addendum', { exact: true })).toBeVisible();
	await expectHeading(alice, 'Waiting on carol. Place the addendum');
	expect((await act(g, 'alice', planID, 'set-addendum', { connector: 'and', addendum: 'alice signs' })).status()).toBe(
		403,
	);
	await carol.getByPlaceholder('a simple phrase.').fill("by the crown's leave");
	await carol.getByRole('button', { name: 'Place addendum' }).click();
	await expect(alice.getByRole('button', { name: 'Enact the law' })).toBeVisible();
	await actOK(g, 'alice', planID, 'enact-law', {
		resource_name: 'Crown Charter',
		resource_marginalia: ['Sealed in wax'],
	});

	await expect.poll(() => lawCount(g)).toBe(2);
	const law = (await laws(g)).find((l) => l.origin_plan_id === planID)!;
	expect(law.signatory_id).toBe(g.ids.carol);
	expect(law.addendum).toBe("and by the crown's leave");
	expect((await assets(g)).find((a) => a.name === 'Crown Charter')?.owner_id).toBe(g.ids.alice);
	await expectLog(bob, ['The decree was enacted, signed by carol']);
});

test('phone width: the join and decline buttons are real tap targets and nothing overflows', async ({ browser }) => {
	const { g, planID } = await resolving(browser, { viewport: { width: 375, height: 812 } });
	const { alice, bob, carol } = await openAll(g);
	// The preparer's step is first, alone: bob's join waits for the stated decree.
	await expect(alice.getByRole('button', { name: 'Open the debate' })).toBeVisible();
	const box = await alice.getByRole('button', { name: 'Open the debate' }).boundingBox();
	expect(box!.height).toBeGreaterThanOrEqual(44);
	await expect(bob.getByRole('button', { name: 'Open the debate' })).toBeDisabled(); // her screen, as a copy
	for (const page of [alice, bob, carol]) {
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
		);
		expect(overflow, 'before the debate').toBeLessThanOrEqual(0);
	}

	await actOK(g, 'alice', planID, 'start-debate', { text: LAW });
	await expect(bob.getByText('Join the council')).toBeVisible();
	// Join only appears once an asset is picked, so measure it after ticking one.
	await pickCard(bob, (await spareAsset(g, 'bob')).name);
	for (const name of ['Join', 'Decline']) {
		const box = await bob.getByRole('button', { name, exact: true }).boundingBox();
		expect(box!.height, `${name} is too short to tap`).toBeGreaterThanOrEqual(44);
	}
	for (const page of [alice, bob, carol]) {
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
		);
		expect(overflow, 'after the debate').toBeLessThanOrEqual(0);
	}
});

// Propose Decree applies its outcome the instant the dice land; open panels
// get it live, so the signatory is handed the addendum without a reload.
test('make: the signatory is handed the addendum live, with no reload', async ({ browser }) => {
	const { g, rollID } = await rolledDecree(browser);
	const { alice, bob } = await openAll(g);
	await expectRollOpen(alice);
	await forceRoll(g, rollID, 'make');
	await expect(alice.getByText('The addendum', { exact: true })).toBeVisible();
	await expectHeading(bob, 'Waiting on alice. Place the addendum');
});

// The audit found the finalized text vanishing once the roll started, leaving
// only the stale prep draft. It is on screen through the roll now; pin that,
// using a finalized text that differs from the prep draft.
test('roll: the finalized decree text, not the prep draft, is on screen while the dice are open', async ({
	browser,
}) => {
	const FINAL = 'No private armies, and no sworn banners.';
	const { g, planID } = await resolving(browser, { notes: 'No private armies.' });
	await actOK(g, 'alice', planID, 'start-debate', { text: FINAL });
	await actOK(g, 'bob', planID, 'decline-council');
	await actOK(g, 'carol', planID, 'decline-council');
	await actOK(g, 'alice', planID, 'call-roll');
	const { bob } = await openAll(g);
	await expectRollOpen(bob);
	await expect(bob.getByText(FINAL).first()).toBeVisible();
});
