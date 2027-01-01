import { test, expect, expectFailedRequest, request as pwRequest, type Page, type Response } from './fixtures';
import { E2E } from './baseUrl';
import {
	afterTwoFrames,
	cleanupGameAfterEach,
	expectHeading,
	expectWaitingOn,
	stepHeading,
	tableDrawn,
	visitTable,
} from './helpers';
import { answerNext, flakyAnswers, loseNext, relayNext, relayedStatus } from './helpers/lost_answer';
import * as War from './helpers/make_war';

// A war or re-aim form on a page that missed the move that beat it: the server turns the move
// down, and the page must reread and drop what can no longer be sent. Those pages are made
// deaf to the live events, so only the refusal can bring them up to date. The lost-terms test
// is the exception: its answer is lost, not refused, and its page hears the war events.

const track = cleanupGameAfterEach();
War.closeContextsAfterEach();

/** A dead socket: the page hears nothing after it loads. */
const DEAF = '.';

async function game(browser: Parameters<typeof War.seedWarGame>[0]) {
	const g = await War.seedWarGame(browser, { width: 375, height: 812 });
	track(g.gameID);
	return g;
}

async function pageFor(g: War.WarGame, who: War.Who, blind = DEAF): Promise<Page> {
	const page = await g.ctx[who].newPage();
	await flakyAnswers(page, blind);
	await visitTable(page, g.gameID);
	return page;
}

async function post(g: War.WarGame, who: War.Who, route: string, data: object) {
	const res = await g.ctx[who].request.post(`/api/plans/${g.planID}/${route}`, { data });
	expect(res.status(), `${route} by ${who}: ${await res.text()}`).toBe(200);
}

/** `who` pays `against` by breaking `asset`, over the API. */
async function payBreak(g: War.WarGame, who: War.Who, against: War.Who, asset: string, surrender = false) {
	await post(g, who, 'pay-battle-cost', {
		opponent_id: g.ids[against],
		choice: 'break_asset',
		marginalia_id: (await War.assetNamed(g, asset)).marginalia[0].id,
		surrender,
	});
}

const costForm = (page: Page) => page.getByRole('group', { name: 'Your cost of battle' });

async function fillBreak(page: Page, opponent: string, asset: string) {
	await costForm(page).getByRole('button', { name: opponent, exact: true }).click();
	await costForm(page).locator('.card', { hasText: asset }).locator('.m-tap').click();
}

test('the spoils: an asset another claimant took leaves the pick, and Take goes dead', async ({ browser }) => {
	const g = await game(browser);
	// alice alone against bob and carol; everyone ahead of alice pays, then alice surrenders.
	await War.warAtCostRow(g, { joins: [['carol', 2]], faces: { alice: 2, bob: 3, carol: 1 } });
	const spare = ['holding', 'resource', 'artifact'];
	for (let guard = 0; guard < 6 && (await War.frontPayer(g)) !== 'alice'; guard++) {
		const cost = (await War.warState(g)).outstanding_costs[0];
		const who = War.WHO.find((w) => g.ids[w] === cost.payer_id)!;
		const against = War.WHO.find((w) => g.ids[w] === cost.opponent_id)!;
		await payBreak(g, who, against, `${who}'s ${spare.shift()}`);
	}
	await payBreak(g, 'alice', 'bob', "alice's holding", true);

	const bob = await pageFor(g, 'bob');
	const spoils = bob.locator('.choices-section', { hasText: 'surrendered. Pick one of their assets' });
	const artifact = spoils.locator('.card', { hasText: "alice's artifact" });
	const take = spoils.getByRole('button', { name: 'Take', exact: true });
	await artifact.getByRole('checkbox').click();
	await expect(take).toBeEnabled();

	await post(g, 'carol', 'take-surrender-asset', {
		surrendered_id: g.ids.alice,
		asset_id: (await War.assetNamed(g, "alice's artifact")).id,
	});
	await relayNext(bob, /take-surrender-asset/);
	await take.click();

	await expect(bob.getByText('asset does not belong to the surrendered player')).toBeVisible();
	await expect(artifact).toHaveCount(0);
	await expect(take).toBeDisabled();
});

test('a peace vote on terms already turned down: the refusal takes the proposal off the screen', async ({
	browser,
}) => {
	const g = await game(browser);
	await War.warAtCostRow(g, { joins: [['carol', 1]], faces: { alice: 2, bob: 3, carol: 1 } });
	await post(g, 'carol', 'propose-peace', { terms: 'The old border.' });

	const alice = await pageFor(g, 'alice');
	const accept = alice.getByRole('button', { name: 'Accept' });
	await expect(accept).toBeVisible();
	await expect(alice.locator('.war-area .terms', { hasText: "carol's peace terms" })).toBeVisible();
	await post(g, 'bob', 'vote-peace', {
		proposal_id: (await War.warState(g)).open_proposal!.id,
		accepted: false,
	});
	await relayNext(alice, /vote-peace/);
	const turnedDown = await War.warState(g);
	await accept.click();

	await expect.poll(() => relayedStatus(alice)).toBe(409);
	await expect(alice.locator('.war-area .terms', { hasText: "carol's peace terms" })).toHaveCount(0);
	await expect(accept).toHaveCount(0);
	// The page takes the refusal's words off with the terms they were about, so they are
	// not asserted on the way past: only that none is left.
	await afterTwoFrames(alice);
	await expect(alice.getByText('proposal is already resolved')).toHaveCount(0);
	expect(await War.warState(g), 'the refused vote changed nothing').toEqual(turnedDown);
});

test('a cost already paid from elsewhere: the refusal takes the payment form away', async ({ browser }) => {
	const g = await game(browser);
	await War.warAtCostRow(g, { joins: [['carol', 1]], faces: { alice: 2, bob: 3, carol: 1 } });
	const carol = await pageFor(g, 'carol');
	await fillBreak(carol, 'bob', "carol's holding");

	await payBreak(g, 'carol', 'bob', "carol's artifact");
	await relayNext(carol, /pay-battle-cost/);
	await costForm(carol).getByRole('button', { name: 'Pay cost' }).click();

	await expect.poll(() => relayedStatus(carol)).toBe(409);
	// bob pays next, so she has no form, and the heading and the player row say so too. The refusal's line
	// was about her payment, and goes with it.
	await expectWaitingOn(carol, ['bob'], 'carol');
	await expectHeading(carol, 'Waiting on bob. Pay the cost of battle');
	await expect(costForm(carol)).toHaveCount(0);
});

test('a payment refused while it is still owed keeps its line and its picks through the load', async ({ browser }) => {
	const g = await game(browser);
	await War.warAtCostRow(g, { joins: [['carol', 1]], faces: { alice: 2, bob: 3, carol: 1 } });
	const carol = await pageFor(g, 'carol');
	await fillBreak(carol, 'bob', "carol's holding");
	const picked = costForm(carol).locator('.card', { hasText: "carol's holding" }).locator('.m-tap');
	const pay = costForm(carol).getByRole('button', { name: 'Pay cost' });

	const loaded = carol.waitForResponse(/\/api\/tables\/\d+\/state$/);
	await answerNext(carol, /pay-battle-cost/, 409, 'not just yet');
	await pay.click();
	await loaded;
	await expect(pay).toBeEnabled(); // busy until the load is on the page
	await expect(carol.getByRole('alert')).toContainText('not just yet');
	await expect(picked).toBeChecked();
});

test('an opponent paid elsewhere: the whole payment is dropped, and nothing while they are owed', async ({
	browser,
}) => {
	const g = await game(browser);
	// bob owes one payment against alice and one against carol, once carol has paid.
	await War.warAtCostRow(g, { joins: [['carol', 1]], faces: { alice: 2, bob: 3, carol: 1 } });
	await payBreak(g, 'carol', 'bob', "carol's holding");
	const bob = await pageFor(g, 'bob');
	const form = costForm(bob);
	const against = form.getByRole('button', { name: 'alice', exact: true });
	const note = (asset: string) => form.locator('.card', { hasText: asset }).getByRole('checkbox');
	const surrender = form.getByRole('checkbox', { name: 'Surrender after this payment' });
	await fillBreak(bob, 'alice', "bob's holding");
	await form.getByText('Surrender after this payment').click();

	// The picked note is torn from elsewhere: only that pick goes, alice being owed still.
	const seeder = await pwRequest.newContext({ baseURL: E2E });
	const holding = await War.assetNamed(g, "bob's holding");
	const torn = await seeder.post('/api/dev/tear-marginalia', {
		data: { asset_id: holding.id, position: 1, player_id: g.ids.bob },
	});
	expect(torn.status(), await torn.text()).toBe(200);
	await seeder.dispose();
	await relayNext(bob, /pay-battle-cost/);
	await form.getByRole('button', { name: 'Pay cost' }).click();
	await expect(form.locator('.card', { hasText: "bob's holding" })).toHaveCount(0);
	await expect(against).toHaveAttribute('aria-pressed', 'true');
	await expect(surrender).toBeChecked();

	// alice is paid from elsewhere: the form stays for carol, with nothing carried over.
	await note("bob's artifact").click();
	await expect(note("bob's artifact")).toBeChecked();
	await payBreak(g, 'bob', 'alice', "bob's resource");
	await relayNext(bob, /pay-battle-cost/);
	await form.getByRole('button', { name: 'Pay cost' }).click();
	await expect(against).toHaveCount(0);
	await expect(note("bob's artifact")).not.toBeChecked();
	await expect(surrender).not.toBeChecked();
});

test('a join into a war that has ended: the refusal takes the way in away', async ({ browser }) => {
	const g = await game(browser);
	await War.warAtCostRow(g, { faces: { alice: 2, bob: 3 } });
	const carol = await pageFor(g, 'carol');
	const side = carol.getByRole('button', { name: 'Join alice', exact: true });
	await side.click();
	await carol
		.getByRole('group', { name: 'Your payment against bob' })
		.locator('.card', { hasText: "carol's holding" })
		.locator('.m-tap')
		.click();
	const join = carol.getByRole('button', { name: 'Join alice’s side' });
	await expect(join).toBeEnabled();

	const payer = await War.frontPayer(g);
	await payBreak(g, payer, payer === 'bob' ? 'alice' : 'bob', `${payer}'s holding`, true);
	await relayNext(carol, /join-war/);
	await join.click();

	// The chips, not the main button: that reads "…" while the request is out.
	await expect(side).toHaveCount(0);
});

test('peace terms whose answer was lost are not offered again in a later form', async ({ browser }) => {
	const g = await game(browser);
	await War.warAtCostRow(g, { joins: [['carol', 1]], faces: { alice: 2, bob: 3, carol: 1 } });
	// Deaf to nothing: the war events are how this page learns its proposal landed.
	const carol = await pageFor(g, 'carol', '(?!)');
	const form = costForm(carol);
	const box = carol.getByPlaceholder('Describe the terms you propose…');
	await form.getByRole('button', { name: 'Propose peace' }).click();
	await box.fill('The old border.');
	await loseNext(carol, /propose-peace/);
	await form.getByRole('button', { name: 'Propose peace' }).last().click();
	await expect(carol.locator('.war-area .terms', { hasText: "carol's peace terms" })).toBeVisible();

	await post(g, 'bob', 'vote-peace', {
		proposal_id: (await War.warState(g)).open_proposal!.id,
		accepted: false,
	});
	await expect(stepHeading(carol)).toContainText('Pay the cost of battle');

	// Refused, carol can't offer again this row (RULINGS, Make War): the later form is the next row's.
	const paidWith = new Map<number, number>();
	for (;;) {
		const due = (await War.warState(g)).outstanding_costs[0];
		if (!due) break;
		const who = (['alice', 'bob', 'carol'] as const).find((n) => g.ids[n] === due.payer_id)!;
		const used = paidWith.get(due.payer_id) ?? 0;
		paidWith.set(due.payer_id, used + 1);
		const against = (['alice', 'bob', 'carol'] as const).find((n) => g.ids[n] === due.opponent_id)!;
		await payBreak(g, who, against, `${who}'s ${['holding', 'resource'][used]}`);
	}
	// The row's payments have to be on screen before the record moves, or the page can be left on the old row.
	await expect(stepHeading(carol)).not.toContainText('Pay the cost of battle');
	await War.advanceTo(g, 6);
	await form.getByRole('button', { name: 'Propose peace' }).click();
	await expect(box).toHaveValue('');
});

test('a new aim that has been destroyed: the refusal reloads what is offered', async ({ browser }) => {
	const seeder = await pwRequest.newContext({ baseURL: E2E });
	const seed = await (
		await seeder.post('/api/dev/seed', {
			data: { phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: 1 },
		})
	).json();
	const gameID: number = seed.game_id;
	track(gameID);
	const bobID: number = seed.players[1].id;
	const context = await browser.newContext({ baseURL: E2E, viewport: { width: 375, height: 900 } });
	await context.request.post('/api/dev/login?username=alice');
	const { assets } = (await (await context.request.get(`/api/tables/${gameID}/assets`)).json()) as {
		assets: { id: number; owner_id: number; asset_type: string }[];
	};
	const artifact = assets.find((a) => a.owner_id === bobID && a.asset_type === 'artifact')!;
	const scene = await context.request.post(`/api/tables/${gameID}/scenes`, {
		data: { situation: 'A quiet moment.', location_custom: 'The Orangery', time_elapsed: 'days', present_peer_ids: [] },
	});
	expect(scene.status(), await scene.text()).toBe(201);
	await context.request.post(`/api/tables/${gameID}/end-scene`, { data: { record_line: 'The scene closes.' } });
	const prepared = await context.request.post(`/api/tables/${gameID}/prepare-plan`, {
		data: { plan_type: 'spread_rumors', target_asset_id: artifact.id, preparation_notes: 'A debt was never paid.' },
	});
	expect(prepared.status(), await prepared.text()).toBe(201);
	const { plan } = await prepared.json();
	const tear = (assetID: number) =>
		seeder.post('/api/dev/tear-marginalia', { data: { asset_id: assetID, position: 1, player_id: bobID } });
	await tear(artifact.id);
	await context.request.post('/api/dev/advance-row', { data: { game_id: gameID, advance_to: plan.row_number } });
	await context.request.post(`/api/plans/${plan.id}/resolve`);

	const alice = await context.newPage();
	await flakyAnswers(alice, DEAF);
	await visitTable(alice, gameID);
	const panel = alice.locator('.reaim');
	const card = panel.locator('.card', { hasText: "carol's artifact" });
	const reaim = alice.getByRole('button', { name: 'Re-aim this plan' });
	await card.getByRole('checkbox').click();
	await expect(reaim).toBeEnabled();

	const { options } = (await (await context.request.get(`/api/plans/${plan.id}/reaim`)).json()) as {
		options: { target_asset_id: number }[];
	};
	const carols = (await (await context.request.get(`/api/tables/${gameID}/assets`)).json()).assets as {
		id: number;
		name: string;
	}[];
	const picked = carols.find((a) => a.name === "carol's artifact")!;
	expect(options.map((o) => o.target_asset_id)).toContain(picked.id);
	await tear(picked.id);
	await relayNext(alice, /reaim/);
	await reaim.click();

	await expect(alice.getByText('that is not a valid new target for this plan')).toBeVisible();
	await expect(card).toHaveCount(0);
	await expect(reaim).toBeDisabled();
	await context.close();
	await seeder.dispose();
});

// bob has paid and alice proposes; carol joins alice's side, so bob owes again: bob is both a voter
// and the first to pay, and his screen stays his own when the terms go.
for (const first of ['the war is read', 'the refusal arrives']) {
	test(`a vote that a withdrawal beat leaves no refusal beside the payment, when ${first} first`, async ({
		browser,
	}) => {
		const g = await game(browser);
		await War.warAtCostRow(g, { faces: { alice: 2, bob: 3 } });
		await payBreak(g, 'bob', 'alice', "bob's holding");
		await post(g, 'alice', 'propose-peace', { terms: 'The old border.' });
		await War.joinWar(g, 'carol', 1, [
			{
				opponent_id: g.ids.bob,
				choice: 'break_asset',
				marginalia_id: (await War.assetNamed(g, "carol's holding")).marginalia[0].id,
			},
		]);
		const proposal_id = (await War.warState(g)).open_proposal!.id;
		// Deaf to nothing: this page hears the withdrawal, or would, but for the read held back below.
		const bob = await pageFor(g, 'bob', '(?!)');

		let release = () => {};
		const held = new Promise<void>((done) => (release = done));
		const answerFirst = first === 'the refusal arrives';
		await expect(bob.locator('.war-area .terms', { hasText: "alice's peace terms" })).toBeVisible();
		let reread!: Promise<Response>;
		await relayNext(bob, /vote-peace/, async () => {
			if (answerFirst) {
				// Both reads that would take the proposal off the screen: the panel's, and the list the move's
				// frame waits for.
				await bob.route(/\/(wars|war-state)$/, async (read) => {
					await held;
					await read.continue();
				});
			}
			await post(g, 'alice', 'withdraw-peace', { proposal_id });
			if (!answerFirst) {
				await expect(bob.locator('.war-area .terms', { hasText: "alice's peace terms" })).toHaveCount(0);
				// The read the refusal sets off, listened for once the withdrawal's own reads are in.
				await tableDrawn(bob);
				reread = bob.waitForResponse(/\/war-state$/);
			}
		});
		await bob.getByRole('button', { name: 'Accept' }).click();

		const refusal = bob.getByText('proposal is already resolved');
		if (answerFirst) {
			await expect(refusal).toBeVisible();
			release();
		} else {
			// The page has the refusal and has drawn what it makes of it. The relayed status is
			// set before the page is handed the answer; the read that follows a refusal is not.
			await expect.poll(() => relayedStatus(bob)).toBe(409);
			await (await reread).finished();
			await afterTwoFrames(bob);
		}
		await expect(costForm(bob)).toBeVisible();
		await expect(bob.locator('.war-area .terms', { hasText: "alice's peace terms" })).toHaveCount(0);
		await expect(refusal).toHaveCount(0);
	});
}

test('a Withdraw that a rejection beat leaves no refusal under the next terms', async ({ browser }) => {
	const g = await game(browser);
	await War.warAtCostRow(g, { faces: { alice: 2, bob: 3 } }); // bob pays first
	await post(g, 'bob', 'propose-peace', { terms: 'The old border.' });
	const proposal_id = (await War.warState(g)).open_proposal!.id;
	const bob = await pageFor(g, 'bob', '(?!)');
	await expect(bob.locator('.war-area .terms', { hasText: "bob's peace terms" })).toBeVisible();
	let reread!: Promise<Response>;
	await relayNext(bob, /withdraw-peace/, async () => {
		await post(g, 'alice', 'vote-peace', { proposal_id, accepted: false });
		await expect(bob.locator('.war-area .terms', { hasText: "bob's peace terms" })).toHaveCount(0);
		await tableDrawn(bob);
		reread = bob.waitForResponse(/\/war-state$/);
	});
	await bob.getByRole('button', { name: 'Withdraw' }).click();
	// The page has the refusal and has drawn what it makes of it, before the next terms go up (as in the
	// vote test above: the status alone is set before the page has the answer).
	await expect.poll(() => relayedStatus(bob)).toBe(409);
	await (await reread).finished();
	await afterTwoFrames(bob);

	// Bob was refused, so he pays his cost (RULINGS, Make War), and the next terms are alice's.
	await payBreak(g, 'bob', 'alice', "bob's holding");
	await post(g, 'alice', 'propose-peace', { terms: 'The new border.' });
	await expect(bob.getByRole('button', { name: 'Accept' })).toBeVisible();
	await expect(bob.getByText('proposal is already resolved')).toHaveCount(0);
});

// A page that missed its own player's offer and its refusal: the refusal of the second bars the form where
// it stands, with Propose peace still picked.
test('peace: a pick that turns out to be barred has a dead button and says only that', async ({ browser }) => {
	const g = await game(browser);
	await War.warAtCostRow(g, { faces: { alice: 2, bob: 3 } }); // bob pays first
	const bob = await pageFor(g, 'bob');
	await costForm(bob).getByRole('button', { name: 'Propose peace' }).click();
	await bob.getByPlaceholder('Describe the terms you propose…').fill('The new border.');
	const send = bob.getByRole('button', { name: 'Propose peace' }).last();
	await expect(send).toBeEnabled();

	await post(g, 'bob', 'propose-peace', { terms: 'The old border.' });
	await post(g, 'alice', 'vote-peace', { proposal_id: (await War.warState(g)).open_proposal!.id, accepted: false });

	expectFailedRequest({ status: 409, path: /\/api\/plans\/\d+\/propose-peace$/ });
	await send.click();
	await expect(costForm(bob)).toContainText("can't propose peace in this war again until the next row.");
	await expect(send).toBeDisabled();
	await expect(costForm(bob)).not.toContainText('Open a vote on terms');
});
