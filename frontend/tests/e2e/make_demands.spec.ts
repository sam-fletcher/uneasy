import { test, expect, expectFailedRequest, type Page } from './fixtures';
import {
	expectHeading,
	expectWaitingOn,
	openPane,
	openRecordTab,
	stepHeading,
	visitTable,
	waitingOnNames,
} from './helpers';
import { E2E } from './baseUrl';
import { answerNext, flakyAnswers, relayNext } from './helpers/lost_answer';
import * as H from './helpers/make_demands';

// What this spec is about comes after a roll, so the roll's sheet is closed as it gets in the way.
test.use({ passRollSheets: true });

// Regression specs for what the 12-plan UX audit and the Make Demands audit
// fixed in Make Demands (an overlay plan attached to another plan):
//
//  - attaching: a demand picks a pending plan of someone else's, lands on its
//    row right before it, and needs a motivation;
//  - the demand's own narration, before its roll (ruled 2026-12-03): the demander says
//    why their character wants control, the others watch a copy, and only then does the
//    roll open. (Not "pre-roll": in this plan's code that means the leverage and
//    keep-or-change windows on the TARGET plan's roll.);
//  - the demand's own roll: the actor can call or skip the difficulty vote,
//    everyone else just waits;
//  - the draft of the four options: alternating picks, higher power rank first;
//    options that would do nothing against the target are greyed with a reason
//    while a live one remains, and are never blocked once only duds are left,
//    so the forced last pick can always be taken;
//  - control_leverage: "leverage none — let the roll fail" is a real
//    submission, and it holds the target's roll open until it is made;
//    against plans with no roll of the preparer's own, the option is a dud;
//  - keep_or_change_target: the roll waits on the winner, who settles it either
//    way and may re-aim;
//  - perform_steps: the demander acts after the roll, in the preparer's place,
//    while the preparer and a bystander see who is acting.
//
// Ruled by the owner on 2026-11-03 and pinned in the Go suite rather than here
// (handler/plan_make_demands_rulings_integration_test.go): keep_or_change_target is
// live only on four plans; Propose Duel and Clandestinely Liaise wait for its
// Make Demands winner before their first step; a draft pick logs at the default
// level. The draft picker blocks an inert card in the UI only; the server still
// accepts it, because the last card must always be takeable.
//
// Setup (seeding, preparing, reaching the row, forcing dice, the draft) goes
// over the API; every assertion about what a player sees is made in a real page.

H.cleanupAfterEach();

const card = (page: Page, label: string) => page.getByRole('button', { name: new RegExp(`^${label}`) });
/** Any of the draft's four option cards (a player who is not picking sees them greyed out). */
const draftCards = (page: Page) =>
	page.getByRole('button', { name: /^(Control leverage|Keep or change target|Keep assets|Perform steps)/ });
/** A draft option's card title, by option id. */
const OPTION_LABEL = {
	control_leverage: 'Control leverage',
	keep_or_change_target: 'Keep or change target',
	keep_assets: 'Keep assets',
	perform_steps: 'Perform steps',
} as const;

test('attaching: bob picks alices pending plan, gives a motivation, and the demand lands right before it', async ({
	browser,
}) => {
	const f = await H.seedMD();
	await H.runScene(f, 'bob');
	const { bob } = await H.openPages(browser, f);

	await bob.getByText('Make Demands', { exact: true }).click();
	const prepare = bob.getByRole('button', { name: 'Prepare to Make Demands' });
	await expect(prepare).toBeDisabled();

	// Only plans that could be demanded against are offered: alice's, not bob's own.
	// Each is a row of the app's own list, not a native select.
	await expect(bob.locator('select')).toHaveCount(0);
	const cards = bob.locator('.option-card');
	await expect(cards).toHaveCount(1);
	await expect(cards.first()).toContainText('Seek Answers');
	await expect(cards.first()).toContainText(/Row\s+5\s*alice/);
	// Shut, it says what the demand would roll at; open, it shows the piece that explains it.
	await expect(cards.first()).toContainText('Diff.');
	expect((await cards.first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
	await expect(cards.first()).toHaveAttribute('aria-pressed', 'false');
	await cards.first().click();
	await expect(cards.first()).toHaveAttribute('aria-pressed', 'true');
	await expect(cards.first().getByRole('img', { name: /^Difficulty / })).toBeVisible();
	await expect(prepare).toBeDisabled(); // a reason is required too
	await bob.getByPlaceholder('Why are you getting involved?').fill('The ledgers are mine.');
	await expect(prepare).toBeEnabled();
	await prepare.click();

	// Outcome: a pending demand aimed at the target, on the target's row and
	// ahead of it in the row's order, so it resolves first.
	await expect.poll(async () => (await H.plansOf(f)).some((p) => p.plan_type === 'make_demands')).toBe(true);
	const demand = (await H.plansOf(f)).find((p) => p.plan_type === 'make_demands')!;
	const target = await H.planOf(f, f.targetID);
	expect(demand.preparer_id).toBe(f.ids.bob);
	expect(demand.targeted_plan_id).toBe(f.targetID);
	expect(demand.status).toBe('pending');
	expect(demand.row_number).toBe(target.row_number);
	expect(demand.row_order).toBeLessThan(target.row_order);
});

test('the narration comes before the roll: bob says why, alice and carol watch his screen, then the roll opens', async ({
	browser,
}) => {
	const f = await H.seedMD();
	await H.prepareDemand(f);
	await H.reachRow(f);
	const pages = await H.openPages(browser, f);

	// No roll yet, and the table waits on the demander alone.
	expect((await H.call(f.api.alice, 'get', `/api/tables/${f.gameID}/rolls/active`)).roll).toBeNull();
	await expectHeading(pages.bob, /^Your\s+move\.\s+State\s+the\s+demand$/);
	await expectHeading(pages.alice, 'Waiting on bob. State the demand');
	await expectHeading(pages.carol, 'Waiting on bob. State the demand');
	for (const n of H.PLAYERS) await expectWaitingOn(pages[n], ['bob'], n);

	// The demander's own form; everyone else's is a copy of it, greyed and doing nothing.
	const post = (page: Page) => page.getByRole('button', { name: 'Post & open the roll' });
	await expect(pages.bob.getByText('Explain why your character wants this')).toBeVisible();
	await expect(post(pages.bob)).toBeDisabled(); // until there are words
	for (const n of ['alice', 'carol'] as const) {
		await expect(pages[n].getByText('Explain why your character wants this')).toBeVisible();
		await expect(post(pages[n])).toBeDisabled();
	}
	// The difficulty stands over a real step now, for every viewer.
	for (const n of H.PLAYERS) await expect(pages[n].getByText('What can happen')).toBeVisible();

	// Only the demander may post it, and nothing about it can be done early.
	const early = await f.api.alice.post(`/api/plans/${f.demandID}/demand-narrate`, { data: { narration: 'Mine.' } });
	expect(early.status()).toBe(403);
	for (const [route, body] of [
		['make-choice', { result: 'make', choices: [] }],
		['draft-choice', { option: 'keep_assets' }],
		['counter-demand', { defer: true }],
		['complete', {}],
	] as const) {
		const res = await f.api.bob.post(`/api/plans/${f.demandID}/${route}`, { data: body });
		expect(res.status(), `${route} before the narration`).toBeLessThan(500);
		expect(res.ok(), `${route} before the narration is refused`).toBe(false);
	}

	const words = 'The ledgers were always mine; I am taking the inquiry back.';
	await pages.bob.getByRole('textbox').fill(words);
	await expect(post(pages.bob)).toBeEnabled();
	await post(pages.bob).click();

	// The roll opens for everyone, with the narration on the record before it.
	for (const n of H.PLAYERS) await expect(pages[n].getByRole('button', { name: 'Skip vote' })).toBeVisible();
	await expect.poll(() => H.postsText(f)).toContain(words);
	expect(((await H.postsText(f)).match(/taking the inquiry back/g) ?? []).length).toBe(1);
	expect((await H.call(f.api.alice, 'get', `/api/tables/${f.gameID}/rolls/active`)).roll).not.toBeNull();
});

test('a double tap on the narration posts it once and opens one roll', async () => {
	const f = await H.seedMD();
	await H.prepareDemand(f);
	await H.reachRow(f);
	const send = () =>
		f.api.bob.post(`/api/plans/${f.demandID}/demand-narrate`, { data: { narration: 'Twice-tapped words.' } });
	const codes = (await Promise.all([send(), send(), send()])).map((r) => r.status()).sort();
	expect(codes).toEqual([200, 409, 409]);
	expect(((await H.postsText(f)).match(/Twice-tapped words/g) ?? []).length).toBe(1);
});

test('a pick refused on a page that missed the last one reads the draft again, and its reason goes with the pick it was about', async ({
	browser,
}) => {
	const f = await H.seedMD({ target: 'seek_answers' });
	await H.prepareDemand(f);
	await H.reachRow(f);
	await H.rollDemand(f, 'make');
	const pages = await H.openPages(browser, f);
	const first = await H.firstPicker(f);
	const second = first === 'alice' ? 'bob' : 'alice';
	const page = pages[first];
	const socket = await H.sleepySocket(page);
	const pick = page.getByRole('button', { name: 'Pick option' });
	await card(page, 'Perform steps').click();
	await expect(pick).toBeEnabled();

	// The same player picks from somewhere else while this page is asleep.
	socket.sleep();
	await H.call(f.api[first], 'post', `/api/plans/${f.demandID}/draft-choice`, { option: 'keep_assets' });
	expectFailedRequest({ status: 409, path: /\/api\/plans\/\d+\/draft-choice$/ });
	await pick.click();

	// The load shows the pick already taken: the other player's turn, with nothing said about this one.
	const why = page.getByRole('alert').filter({ hasText: 'it is not your turn to pick' });
	await expect(page.getByText('1 of 4 picked.')).toBeVisible();
	await expect(why).toHaveCount(0);
	await socket.wake();
	await expect(card(page, 'Keep assets')).toBeDisabled();

	// The other player picks: the turn is this one's again, and the old refusal does not come back.
	await H.call(f.api[second], 'post', `/api/plans/${f.demandID}/draft-choice`, { option: 'control_leverage' });
	await expect(page.getByText('2 of 4 picked.')).toBeVisible();
	await expect(why).toHaveCount(0);
});

test('the demands roll: the actor may skip the vote, everyone else waits on them', async ({ browser }) => {
	const f = await H.seedMD();
	await H.prepareDemand(f);
	await H.reachRow(f);
	await H.narrateDemand(f);
	const pages = await H.openPages(browser, f);

	// bob is the actor on the demand's own roll and the table waits on him.
	await expect(pages.bob.getByRole('button', { name: 'Skip vote' })).toBeVisible();
	await expect(pages.bob.getByRole('button', { name: 'Call difficulty vote' })).toBeVisible();
	for (const n of ['alice', 'carol'] as const) {
		// Everyone else sees bob's own two buttons, greyed out and doing nothing (round 16).
		await expect(pages[n].getByRole('button', { name: 'Skip vote' })).toBeDisabled();
		await expectWaitingOn(pages[n], ['bob'], n);
		await expect(stepHeading(pages[n])).toContainText(/difficulty\s+vote/i);
	}

	await pages.bob.getByRole('button', { name: 'Skip vote' }).click();
	for (const n of H.PLAYERS) {
		await expect(pages[n].getByRole('button', { name: 'Skip vote' })).toHaveCount(0);
		await expect(stepHeading(pages[n])).not.toContainText(/difficulty\s+vote/i);
	}
	const { roll } = await H.call(f.api.alice, 'get', `/api/tables/${f.gameID}/rolls/active`);
	expect(roll.stage).not.toBe('decide_vote');
});

test('the draft: duds are greyed with a reason while a live option remains, and the forced last pick is open', async ({
	browser,
}) => {
	// Seek Answers awards nothing and has no aim to redirect, so two of the four
	// options do nothing against it; control_leverage and perform_steps do.
	const f = await H.seedMD({ target: 'seek_answers' });
	await H.prepareDemand(f);
	await H.reachRow(f);
	await H.rollDemand(f, 'make');
	const pages = await H.openPages(browser, f);
	const first = await H.firstPicker(f);
	const second = first === 'alice' ? 'bob' : 'alice';
	const [pick, other] = [pages[first], pages[second]];

	await expectHeading(pick, /^Your\s+move(?:\s+·\s+also\s+.+)?\.\s+Draft\s+pick$/);
	await expectHeading(other, `Waiting on ${first}. Draft pick`);
	await expectHeading(pages.carol, `Waiting on ${first}. Draft pick`);
	// Everyone who is not picking sees the picker's own screen as a copy: the same four cards and the
	// Pick button. A press on a card picks nothing, so the button stays greyed out (round 16).
	for (const watcher of [pages.carol, other]) {
		await expect(draftCards(watcher)).toHaveCount(4);
		await draftCards(watcher).first().click({ force: true });
		await expect(draftCards(watcher).first()).toHaveAttribute('aria-pressed', 'false'); // a press on a copy picks nothing
		await expect(watcher.getByRole('button', { name: 'Pick option' })).toBeDisabled();
		await expect(card(watcher, 'Keep or change target')).toContainText(
			'Seek Answers isn’t aimed at anything a demand could redirect.',
		);
		await expect(card(watcher, 'Control leverage')).toContainText('Choose how many of');
	}
	await expect(draftCards(pick)).toHaveCount(4);
	await expect(pick.getByRole('button', { name: 'Pick option' })).toBeVisible();

	// Duds are shown, greyed, with the reason; the live ones are not.
	const dud = card(pick, 'Keep or change target');
	await expect(dud).toHaveAttribute('aria-disabled', 'true');
	await expect(dud).toContainText('Seek Answers isn’t aimed at anything a demand could redirect.');
	await expect(card(pick, 'Keep assets')).toHaveAttribute('aria-disabled', 'true');
	await expect(card(pick, 'Keep assets')).toContainText('gives its preparer no assets to keep.');
	await expect(card(pick, 'Control leverage')).toHaveAttribute('aria-disabled', 'false');
	await expect(card(pick, 'Perform steps')).toHaveAttribute('aria-disabled', 'false');
	await expect(pick.getByText("None of what's left does anything against this plan")).toHaveCount(0);

	// Tapping a dud selects nothing; tapping a live card does, and a later tap
	// on a dud doesn't clear that live pick.
	const submit = pick.getByRole('button', { name: 'Pick option' });
	// (aria-disabled, not disabled, so a tap still reaches the handler.)
	await dud.dispatchEvent('click');
	await expect(submit).toBeDisabled();
	await card(pick, 'Control leverage').click();
	await expect(submit).toBeEnabled();
	await dud.dispatchEvent('click');
	await expect(card(pick, 'Control leverage')).toHaveAttribute('aria-pressed', 'true');
	await submit.click();

	await expect.poll(async () => draftOf(f)).toEqual([[first, 'control_leverage']]);
	// The draft keeps all four cards (ruled 2026-12-02): the taken one stays where it is, greyed and
	// disabled, saying who took it. The watcher's copy of the next picker's screen says the same, and
	// the picker's own pick reads "Taken by you" on their screen.
	await expect(draftCards(pages.carol)).toHaveCount(4);
	await expect(card(pages.carol, 'Control leverage')).toContainText(`Taken by ${first}`);
	await expect(card(pages.carol, 'Control leverage')).toBeDisabled();

	// The second picker takes the other live option; now only duds remain.
	await expectHeading(other, /^Your\s+move(?:\s+·\s+also\s+.+)?\.\s+Draft\s+pick$/);
	await card(other, 'Perform steps').click();
	await other.getByRole('button', { name: 'Pick option' }).click();
	await expect.poll(async () => (await draftOf(f)).length).toBe(2);

	// First picker again: only duds are left, so none is blocked and they're told so.
	await expect(pick.getByText("None of what's left does anything against this plan — pick whichever.")).toBeVisible();
	await expect(card(pick, 'Keep or change target')).toHaveAttribute('aria-disabled', 'false');
	await expect(card(pick, 'Keep assets')).toHaveAttribute('aria-disabled', 'false');
	await card(pick, 'Keep assets').click();
	await pick.getByRole('button', { name: 'Pick option' }).click();

	// The final pick is forced: the second picker takes the last card, dud or not. Until the third pick
	// reaches them their screen is a copy of the first picker's, with the same note and cards, and a press on
	// a copy picks nothing. The count says it has arrived (the heading can still read "Your move" over a copy).
	await expect(other.getByText('3 of 4 picked.')).toBeVisible();
	await expect(other.getByText("None of what's left does anything against this plan — pick whichever.")).toBeVisible();
	await expect(card(other, 'Keep or change target')).toHaveAttribute('aria-disabled', 'false');
	await card(other, 'Keep or change target').click();
	await other.getByRole('button', { name: 'Pick option' }).click();

	await expect
		.poll(async () => draftOf(f))
		.toEqual([
			[first, 'control_leverage'],
			[second, 'perform_steps'],
			[first, 'keep_assets'],
			[second, 'keep_or_change_target'],
		]);
});

/** The demand's draft picks as [pickerName, option], in order. */
async function draftOf(f: H.MDFixture): Promise<[string, string][]> {
	const { resolution_data } = await H.call(f.api.alice, 'get', `/api/plans/${f.demandID}`);
	const picks: { player_id: number; option: string }[] = resolution_data?.make_demands?.draft_choices ?? [];
	const names = Object.fromEntries(Object.entries(f.ids).map(([n, id]) => [id, n]));
	return picks.map((c) => [names[c.player_id], c.option]);
}

/**
 * Bob wins control_leverage over alice's Seek Answers (alice keeps perform_steps and, as the
 * preparer, retarget, so only the leverage gate is in play; the two live
 * options are drafted before the duds), the demand is done and
 * alice has cast her roll. Returns the open roll's id, at the leverage stage.
 */
async function leverageHeld(
	f: H.MDFixture,
	aliceSpends: number[] = [],
	wants: Parameters<typeof H.draftWants>[1] = {
		bob: ['control_leverage', 'keep_assets'],
		alice: ['perform_steps', 'keep_or_change_target'],
	},
): Promise<number> {
	await H.prepareDemand(f);
	await H.reachRow(f);
	await H.rollDemand(f, 'make', aliceSpends);
	await H.draftWants(f, wants);
	await H.completeDemand(f);
	await H.startTarget(f);
	const cast = await H.call(f.api.alice, 'post', `/api/plans/${f.targetID}/seek-cast-roll`, {
		research: 'By candlelight.',
		learned: 'I read the ledgers.',
	});
	await H.call(f.api.alice, 'post', `/api/rolls/${cast.roll.id}/skip-vote`);
	return cast.roll.id;
}

/** Whether the target plan has stored the winner's decision (the flag the roll's hold waits on). */
async function decisionStored(
	f: H.MDFixture,
	flag: 'demand_leverage_finalized' | 'demand_retarget_finalized',
): Promise<boolean> {
	const p = await H.planOf(f, f.targetID);
	return JSON.parse(p.resolution_data ?? '{}')[flag] === true;
}

async function rollOf(f: H.MDFixture) {
	return (await H.call(f.api.alice, 'get', `/api/tables/${f.gameID}/rolls/active`)).roll;
}

test('control leverage: "leverage none" is offered to the winner alone and is a real submission; the preparer cannot leverage for themself', async ({
	browser,
}) => {
	const f = await H.seedMD({ target: 'seek_answers' });
	const rollID = await leverageHeld(f);
	const pages = await H.openPages(browser, f);
	const { alice, bob, carol } = pages;

	// Only the winner gets the control; zero is a first-class choice, offered
	// even before anything is picked.
	const none = bob.getByRole('button', { name: 'Leverage none — let the roll fail' });
	await expect(none).toBeVisible();
	await expect(none).toBeEnabled();
	await expect(bob.getByText('Leveraging none is a real move: it can guarantee the roll fails.')).toBeVisible();
	for (const p of [alice, carol]) {
		// The demand is one finished line (DemandLine), not prose in the step.
		await expect(p.getByText(/bob's\s+demand:\s+.*sets\s+alice's\s+leverage/)).toBeVisible();
		await expect(p.getByRole('button', { name: 'Leverage none — let the roll fail' })).toHaveCount(0);
	}

	// The preparer is locked out of leveraging their own assets (the 403 is the
	// explicit "taken over" refusal, not a generic one).
	const assets = (await H.call(f.api.alice, 'get', `/api/tables/${f.gameID}/assets`)).assets as {
		id: number;
		owner_id: number;
	}[];
	const mine = assets.find((a) => a.owner_id === f.ids.alice)!;
	const own = await f.api.alice.post(`/api/rolls/${rollID}/leverage`, { data: { asset_id: mine.id } });
	expect(own.status()).toBe(403);
	expect(await own.text()).toContain('control_leverage winner has taken over');
	// Neither can anyone else make the decision for bob.
	const carolTries = await f.api.carol.post(`/api/plans/${f.targetID}/demand-leverage`, { data: { asset_ids: [] } });
	expect(carolTries.status()).toBe(403);

	await none.click();
	await expect(bob.getByText('Your leverage decision is in — the roll is no longer held for you.')).toBeVisible();
	for (const n of H.PLAYERS) await H.call(f.api[n], 'post', `/api/rolls/${rollID}/ready`, { is_ready: true });

	// The roll ran with none of alice's assets behind it.
	await expect.poll(async () => (await rollOf(f)).result, { timeout: 10_000 }).not.toBeNull();
	const after = (await H.call(f.api.alice, 'get', `/api/tables/${f.gameID}/assets`)).assets as {
		owner_id: number;
		is_leveraged: boolean;
	}[];
	expect(after.filter((a) => a.owner_id === f.ids.alice && a.is_leveraged)).toEqual([]);
	await expect.poll(() => H.postsText(f)).toContain('bob leveraged none of their assets');
});

// The decision is made once (book p.67), and only a non-leveraged asset gives a die (p.19). A page
// that missed the decision is refused, reads again and finds no form left to send.
test('control leverage: a leveraged asset cannot be picked, and a page that missed the decision reads it on the refusal', async ({
	browser,
}) => {
	const f = await H.seedMD({ target: 'seek_answers' });
	const spent = await H.assetOf(f.api.alice, f.gameID, f.ids.alice);
	await leverageHeld(f, [spent]);
	const { bob } = await H.openPages(browser, f);
	const socket = await H.sleepySocket(bob);

	const spentCard = bob.locator('.demand-form').getByRole('checkbox', { disabled: true });
	await expect(spentCard).toHaveCount(1);
	await expect(spentCard).toBeDisabled();
	const none = bob.getByRole('button', { name: 'Leverage none — let the roll fail' });
	await expect(none).toBeEnabled();

	socket.sleep();
	const { assets } = await H.call(f.api.alice, 'get', `/api/tables/${f.gameID}/assets`);
	const free = (assets as { id: number; owner_id: number }[]).find(
		(a) => a.owner_id === f.ids.alice && a.id !== spent,
	)!;
	await H.call(f.api.bob, 'post', `/api/plans/${f.targetID}/demand-leverage`, { asset_ids: [free.id] });

	// The page has heard none of it, so it still offers "none", which is no longer the decision.
	expectFailedRequest({ status: 409, path: /\/api\/plans\/\d+\/demand-leverage$/ });
	await none.click();
	await expect(bob.getByRole('alert')).toContainText('already settled');
	await expect(bob.getByText('Your leverage decision is in')).toBeVisible();
	await expect(none).toHaveCount(0);
	await expect(spentCard).toHaveCount(0);
});

// A refusal can drop the pick it refused, which leaves "Leverage none" under the finger that was
// on "Leverage 1 asset". That is the other final decision (book p.67), so it waits for a choice.
test('control leverage: a refused leverage does not turn the button into a final none', async ({ browser }) => {
	const f = await H.seedMD({ target: 'seek_answers' });
	await leverageHeld(f);
	const { bob } = await H.openPages(browser, f);
	const socket = await H.sleepySocket(bob);
	const { assets } = await H.call(f.api.alice, 'get', `/api/tables/${f.gameID}/assets`);
	const picked = (assets as { id: number; owner_id: number; name: string }[]).find((a) => a.owner_id === f.ids.alice)!;
	// The picker's checkbox has no name of its own, so find the card by what it says.
	const card = bob.locator('.demand-form .card').filter({ hasText: picked.name }).getByRole('checkbox');

	await card.click();
	socket.sleep();
	await H.call(f.api.alice, 'post', `/api/dev/assets/${picked.id}/leverage`);
	expectFailedRequest({ status: 409, path: /\/api\/plans\/\d+\/demand-leverage$/ });
	await bob.getByRole('button', { name: 'Leverage 1 asset' }).click();

	await expect(bob.getByRole('alert')).toContainText('already leveraged');
	await expect(card).toBeDisabled();
	const none = bob.getByRole('button', { name: 'Leverage none — let the roll fail' });
	await expect(none).toBeDisabled();
	expect(await decisionStored(f, 'demand_leverage_finalized')).toBe(false);

	// Touching a choice makes "none" the player's own again.
	const other = bob.locator('.demand-form').getByRole('checkbox', { disabled: false }).first();
	await other.click();
	await other.click();
	await expect(none).toBeEnabled();
	await none.click();
	await expect.poll(() => decisionStored(f, 'demand_leverage_finalized')).toBe(true);
	await socket.wake();
	await expect(bob.getByText('Your leverage decision is in')).toBeVisible();
});

// A winner holding the roll resolves it with their Ready if the server lets them, and so skips the
// very decision the roll was held for. The server refuses it; the roll panel shows the decision
// they owe where the button would be.
test('a held winner cannot ready before deciding: the roll panel names the decision and the server refuses the ready', async ({
	browser,
}) => {
	const f = await H.seedMD({ target: 'seek_answers' });
	const rollID = await leverageHeld(f);
	const { alice, bob } = await H.openPages(browser, f);

	await expect(
		bob.getByText('The roll waits for your Make Demands choice: how many of alice’s assets go onto the roll.'),
	).toBeVisible();
	// The preparer's roll panel is the ordinary one.
	await expect(alice.getByText('Make Demands choice')).toHaveCount(0);

	const early = await f.api.bob.post(`/api/rolls/${rollID}/ready`, { data: { is_ready: true } });
	expect(early.status()).toBe(409);
	expect((await rollOf(f)).result).toBeNull();

	await bob.getByRole('button', { name: 'Leverage none — let the roll fail' }).click();
	await expect.poll(() => decisionStored(f, 'demand_leverage_finalized')).toBe(true);
	// Decided: the reminder goes, and the ordinary Pass (their Ready) is theirs again.
	await expect(bob.getByText('Make Demands choice')).toHaveCount(0);
	await expect(bob.getByRole('button', { name: 'Pass' })).toBeVisible();
	const ready = await f.api.bob.post(`/api/rolls/${rollID}/ready`, { data: { is_ready: true } });
	expect(ready.status()).toBe(200);
});

test("control leverage against a plan with no roll of the preparer's own is a dud: greyed in the draft, named a dud afterwards, refused, and it holds nothing up", async ({
	browser,
}) => {
	// Propose Duel has no preparer roll (its final roll is built from the bouts),
	// so leverage control has nothing to attach to. This power order puts alice
	// first in the draft, which leaves bob the forced last pick.
	const f = await H.seedMD({ target: 'propose_duel', power: [0, 2, 1] });
	await H.prepareDemand(f);
	await H.reachRow(f);
	await H.rollDemand(f, 'make');
	expect(await H.firstPicker(f)).toBe('alice');
	const pages = await H.openPages(browser, f);
	const { alice, bob, carol } = pages;

	// A live option remains, so the dud is greyed with its reason and the rest are open.
	const dud = card(alice, 'Control leverage');
	await expect(dud).toHaveAttribute('aria-disabled', 'true');
	await expect(dud).toContainText('Propose Duel has no dice roll of its preparer’s own to leverage into.');
	for (const live of ['Keep or change target', 'Keep assets', 'Perform steps']) {
		await expect(card(alice, live)).toHaveAttribute('aria-disabled', 'false');
	}

	// Alice, bob, alice: three live picks. What is left is the dud, so bob's
	// forced last pick is open to him — not blocked — and he is told why.
	await H.draftWants(
		f,
		{ alice: ['keep_or_change_target', 'keep_assets'], bob: ['perform_steps', 'control_leverage'] },
		3,
	);
	await expect(bob.getByText("None of what's left does anything against this plan — pick whichever.")).toBeVisible();
	await expect(card(bob, 'Control leverage')).toHaveAttribute('aria-disabled', 'false');
	// The demand done, carol has the turn, and her page asks for scene ideas. startTarget
	// plays that turn over the API, so the answer comes first: a request still out when
	// the turn passes is refused, and the console guard fails that.
	const ideas = carol.waitForResponse('**/scene-ideas');
	await card(bob, 'Control leverage').click();
	await bob.getByRole('button', { name: 'Pick option' }).click();
	await expect
		.poll(async () => (await draftOf(f)).map((c) => c[1]))
		.toEqual(['keep_or_change_target', 'perform_steps', 'keep_assets', 'control_leverage']);

	await H.completeDemand(f);
	await ideas;
	await H.startTarget(f);

	// Everyone sees the demand's finished line, which leaves out the draw that does nothing here
	// (leverage control, on a duel with no roll of the preparer's own).
	for (const p of [alice, bob, carol]) {
		await expect(p.getByText(/bob's\s+demand:/)).toBeVisible();
		await expect(p.getByText(/bob's\s+demand:\s+.*leverage/)).toHaveCount(0);
	}
	// Nobody waits on the winner (there is no roll to leverage on), so bob sees the first waiting
	// player's screen as a copy, and the finished line above has already said the option drew a dud
	// (round 16: no screen of his own). No "leverage none" button either way.
	await expect(bob.getByRole('button', { name: 'Leverage none — let the roll fail' })).toHaveCount(0);
	// The server agrees, with a specific refusal rather than a failure.
	const res = await f.api.bob.post(`/api/plans/${f.targetID}/demand-leverage`, { data: { asset_ids: [] } });
	expect(res.status()).toBe(409);
	expect(await res.text()).toContain('leverage control is inert');
	// And nobody is kept waiting on bob for it: the wait names alice, the duelist.
	// (alice and carol are the duellists, so both are asked something; bob is not.)
	await expectWaitingOn(alice, ['alice'], 'alice', 'including');
	await expectWaitingOn(carol, ['alice'], 'carol', 'including');
	for (const p of [alice, carol]) await expect.poll(() => waitingOnNames(p)).not.toContain('bob');
});

/**
 * Bob wins keep_or_change_target over alice's Spread Rumors (aimed at bob's
 * holding), alice keeps the rest, and alice has stated the rumor and skipped
 * the vote, so the roll is open. Returns the roll id.
 */
async function retargetHeld(
	f: H.MDFixture,
	wants: Parameters<typeof H.draftWants>[1] = {
		bob: ['keep_or_change_target', 'keep_assets'],
		alice: ['control_leverage', 'perform_steps'],
	},
): Promise<number> {
	await H.prepareDemand(f);
	await H.reachRow(f);
	await H.rollDemand(f, 'make');
	await H.draftWants(f, wants);
	await H.completeDemand(f);
	await H.startTarget(f);
	const cast = await H.call(f.api.alice, 'post', `/api/plans/${f.targetID}/sr-cast-roll`, {
		rumor: 'A rumor.',
		how: 'Over the wine.',
	});
	await H.call(f.api.alice, 'post', `/api/rolls/${cast.roll.id}/skip-vote`);
	return cast.roll.id;
}

async function targetOf(f: H.MDFixture) {
	const p = await H.planOf(f, f.targetID);
	const rd = JSON.parse(p.resolution_data ?? '{}');
	return {
		asset: p.target_asset_id as number | null,
		player: p.target_player_id as number | null,
		settled: rd.demand_retarget_finalized === true,
	};
}

test('keep or change target: the winner is asked either way, the roll waits on them, and re-aiming moves the plan for everyone', async ({
	browser,
}) => {
	const f = await H.seedMD({ target: 'spread_rumors' });
	await retargetHeld(f);
	const pages = await H.openPages(browser, f);
	const { alice, bob, carol } = pages;
	const before = await targetOf(f);
	expect(before.settled).toBe(false);
	const carolsAsset = await assetNamed(f, "carol's holding");
	expect(before.asset).not.toBe(carolsAsset);

	// Wait state: the table is told the roll waits on bob; only bob is asked.
	for (const p of [alice, carol]) {
		// A line that doesn't fit is cut and is a button, named by the whole line.
		await expect(p.getByRole('button', { name: /bob's\s+demand:\s+.*chooses\s+the\s+target/ })).toBeVisible();
		// The who-line names the chooser with the demand's words: bob, demanded from the plan's
		// preparer (alice, "you" on her own screen). The others are still owed their Ready, so the
		// line may read "Your move · also bob …" instead of "Waiting on bob …".
		await expect(stepHeading(p)).toHaveText(
			p === alice ? /\bbob\s+demanded\s+from\s+you\b/ : /\bbob\s+demanded\s+from\s+alice\b/,
		);
		await expect(p.getByRole('button', { name: 'Re-aim this plan' })).toHaveCount(0);
		await expect(p.getByRole('button', { name: 'Keep the current target' })).toHaveCount(0);
	}
	await expect(
		bob.getByText(
			'Keeping the target is as much your call as re-aiming it — but the table needs to hear which, so the roll waits on you.',
		),
	).toBeVisible();
	await expect(bob.getByRole('button', { name: 'Keep the current target' })).toBeEnabled();

	// Bob re-aims through the form: a different player, then one of their assets.
	await bob
		.locator('.demand-form', { hasText: 'Keep or change the target' })
		.getByRole('button', { name: 'carol' })
		.click();
	await bob.locator('.card', { hasText: "carol's holding" }).getByRole('checkbox').click();
	await bob.getByRole('button', { name: 'Re-aim this plan' }).click();

	await expect.poll(() => targetOf(f)).toEqual({ asset: carolsAsset, player: f.ids.carol, settled: true });
	await expect(
		bob.getByText("You've settled where this plan is aimed — the roll is no longer held for you."),
	).toBeVisible();
	// ...and the new aim reaches the others without a reload.
	for (const p of [alice, carol]) await expect(p.getByText("about carol's holding")).toBeVisible();
	await expect.poll(() => H.postsText(f)).toContain("bob re-aimed alice's Spread Rumors under their demand.");
});

test('keep or change target: "keep the current target" settles it without moving the plan', async ({ browser }) => {
	const f = await H.seedMD({ target: 'spread_rumors' });
	await retargetHeld(f);
	const { bob } = await H.openPages(browser, f);
	const before = await targetOf(f);

	await bob.getByRole('button', { name: 'Keep the current target' }).click();
	await expect.poll(() => targetOf(f)).toEqual({ ...before, settled: true });
	await expect(
		bob.getByText("You've settled where this plan is aimed — the roll is no longer held for you."),
	).toBeVisible();
	await expect.poll(() => H.postsText(f)).toContain("bob let alice's Spread Rumors stand exactly as aimed.");

	// Only bob may settle it.
	const carolTries = await f.api.carol.post(`/api/plans/${f.targetID}/demand-retarget`, { data: { keep: true } });
	expect(carolTries.status()).toBe(403);
});

async function assetNamed(f: H.MDFixture, name: string): Promise<number> {
	const { assets } = await H.call(f.api.alice, 'get', `/api/tables/${f.gameID}/assets`);
	const a = (assets as { id: number; name: string }[]).find((x) => x.name === name);
	expect(a, name).toBeTruthy();
	return a!.id;
}

/**
 * Bob wins perform_steps (and keep_assets) over alice's Seek Answers; alice
 * keeps leverage and retarget, so neither pre-roll gate applies. The roll is
 * forced to a make with two distinct faces, so two picks are owed. Returns the
 * plan with the choice step open.
 */
async function performStepsOpen(f: H.MDFixture) {
	await H.prepareDemand(f);
	await H.reachRow(f);
	await H.rollDemand(f, 'make');
	await H.draftWants(f, {
		bob: ['perform_steps', 'keep_assets'],
		alice: ['control_leverage', 'keep_or_change_target'],
	});
	await H.completeDemand(f);
	await H.startTarget(f);
	// The pre-roll is still the preparer's: perform_steps starts after the dice.
	const cast = await H.call(f.api.alice, 'post', `/api/plans/${f.targetID}/seek-cast-roll`, {
		research: 'By candlelight.',
		learned: 'I read the ledgers.',
	});
	await H.call(f.api.alice, 'post', `/api/rolls/${cast.roll.id}/skip-vote`);
	await H.call(f.api.alice, 'post', '/api/dev/force-roll', { roll_id: cast.roll.id, result: 2 });
}

test("perform steps: the roll stays the preparer's, then the winner takes over the choices and everyone is told who is acting", async ({
	browser,
}) => {
	const f = await H.seedMD({ target: 'seek_answers' });
	await performStepsOpen(f);
	const { alice, bob, carol } = await H.openPages(browser, f);

	// Everyone sees the demand in effect.
	for (const p of [alice, bob, carol])
		await expect(p.getByText(/bob's\s+demand:\s+bob\s+makes\s+alice's\s+choices/)).toBeVisible();
	// The who-line says the winner acts in the preparer's place ("demanded from alice", "from you" on
	// alice's own screen); no sentence in the step does.
	for (const [p, who] of [
		[alice, 'alice'],
		[carol, 'carol'],
	] as const) {
		await expectWaitingOn(p, ['bob'], who);
	}
	await expect(alice.locator('.who-demanded')).toContainText('demanded from you');
	await expect(carol.locator('.who-demanded')).toContainText('demanded from alice');
	await expect(bob.locator('.who-demanded')).toContainText('demanded from alice');
	await expectWaitingOn(bob, ['bob'], 'bob');
	await expectHeading(carol, 'Waiting on bob demanded from alice. Choose the options');
	await expect(carol.getByRole('button', { name: 'Apply choices' })).toBeDisabled(); // drawn greyed out, not dropped (round 16)

	// Only bob can act: alice, though it is her plan, is refused.
	const refused = await f.api.alice.post(`/api/plans/${f.targetID}/make-choice`, {
		data: { result: 'make', choices: ['declare_truth', 'declare_truth'] },
	});
	expect(refused.status()).toBe(403);

	// Bob picks through the page: two declared truths, then writes them.
	const more = bob.getByRole('button', { name: 'More Declare something true about the world' });
	await more.click();
	await more.click();
	await expect(bob.getByText('Total picks: 2 / 2')).toBeVisible();
	await bob.getByRole('button', { name: 'Apply choices' }).click();
	// The click returns once it is dispatched, not once the choices are saved. The
	// plan is already 'resolving' while the choice is open, so that is no signal:
	// wait for the commit itself, or declare-truth can reach the server first and
	// find no picks to declare against.
	await expect.poll(async () => (await H.resolutionOf(f, f.targetID)).choice_submitted).toBe(true);
	const picks = ((await H.resolutionOf(f, f.targetID)).make_mar_choices ?? []) as { option: string }[];
	expect(picks.map((c) => c.option)).toEqual(['declare_truth', 'declare_truth']);
	for (const text of ['The seal was forged.', 'The duke never left.']) {
		await H.call(f.api.bob, 'post', `/api/plans/${f.targetID}/declare-truth`, { text });
	}

	// Outcome: the plan is done, and the truths were declared in bob's name.
	await expect.poll(async () => (await H.planOf(f, f.targetID)).status, { timeout: 10_000 }).toBe('resolved');
	await expect.poll(() => H.postsText(f)).toContain('The seal was forged.');
	await expect.poll(() => H.postsText(f)).toContain('The duke never left.');

	// Whoever typed a truth may edit it: bob the two he declared in alice's place, alice only what
	// she learned.
	const editable = (p: Page) =>
		p.locator('.laws-rumors section[aria-label="Truths"] .lr-item', {
			has: p.getByRole('button', { name: 'Edit', exact: true }),
		});
	for (const p of [alice, bob]) await openRecordTab(p, 'Rumors');
	await expect(editable(bob)).toHaveText([/The\s+seal\s+was\s+forged\./, /The\s+duke\s+never\s+left\./]);
	// Her own truth has been there since the cast: wait for bob's last before counting what she may edit.
	await expect(alice.locator('.laws-rumors section[aria-label="Truths"]')).toContainText(/The\s+duke\s+never\s+left\./);
	await expect(editable(alice)).toHaveText([/I\s+read\s+the\s+ledgers\./]);
});

// The preparer is told who is choosing, not shown a picker the server would refuse.
test('perform steps: the preparer sees the picker greyed out, with a wait line in the heading', async ({ browser }) => {
	const f = await H.seedMD({ target: 'seek_answers' });
	await performStepsOpen(f);
	const { alice } = await H.openPages(browser, f);
	await expectHeading(alice, 'Waiting on bob demanded from you. Choose the options');
	await expect(alice.getByRole('button', { name: 'Apply choices' })).toBeDisabled(); // drawn greyed out, not dropped (round 16)
});

test('a marred demand: the target preparer places the counter-demand, the demander waits, and placing it ends the plan', async ({
	browser,
}) => {
	const f = await H.seedMD({ target: 'seek_answers' });
	await H.prepareDemand(f);
	await H.reachRow(f);
	await H.rollDemand(f, 'mar');
	const { alice, bob, carol } = await H.openPages(browser, f);

	// Only alice — whose plan was demanded against — is asked.
	await expect(alice.getByText('The demand was marred. You may place a free counter-demand')).toBeVisible();
	for (const p of [bob, carol]) {
		await expectHeading(p, 'Waiting on alice. The counter-demand');
		// alice's own screen, as a copy: her button drawn greyed out (round 16).
		await expect(p.getByRole('button', { name: 'Place counter-demand' })).toBeDisabled();
	}
	await expect(bob.getByRole('button', { name: 'Complete plan' })).toHaveCount(0);

	// bob's only unresolved plan is the demand itself, which can't be countered, so she defers.
	const place = alice.getByRole('button', { name: 'Place counter-demand' });
	await expect(place).toBeDisabled();
	await alice.getByRole('button', { name: /^Defer/ }).click();
	await place.click();

	// Placing it is the last step: the demand completes itself, no click to agree.
	await expect.poll(async () => (await H.planOf(f, f.demandID)).status, { timeout: 10_000 }).toBe('resolved');
	// bob's page has left the counter step (her greyed button was on it), so what it lacks now is what it drew since.
	await expect(bob.getByRole('button', { name: 'Place counter-demand' })).toHaveCount(0);
	await expect(bob.getByRole('button', { name: 'Complete plan' })).toHaveCount(0);
	// A marred demand wins nobody any of the four options.
	expect((await H.planOf(f, f.demandID)).result).toBe('mar');
});

// The banner must not promise keep_assets spoils a plan can never produce; the
// draft card for the same option says Seek Answers gives its preparer no assets.
test('perform steps: the banner does not promise spoils from a plan that awards none', async ({ browser }) => {
	const f = await H.seedMD({ target: 'seek_answers' });
	await performStepsOpen(f);
	const { alice, bob, carol } = await H.openPages(browser, f);
	for (const p of [alice, bob, carol]) {
		await expect(p.getByText(/bob's\s+demand:/)).toBeVisible();
		await expect(p.getByText(/bob's\s+demand:.*keeps\s+the\s+assets/)).toHaveCount(0);
	}
});

// ── Overlay forms follow what the server will accept ──────────────────────────

test('overlay: a preparer who won keep-or-change-target is offered it, with no roll held for them', async ({
	browser,
}) => {
	// Spread Rumors: one of the four plans where the option is live.
	const f = await H.seedMD({ target: 'spread_rumors' });
	await H.prepareDemand(f);
	await H.reachRow(f);
	await H.rollDemand(f, 'make');
	await H.draftWants(f, {
		bob: ['control_leverage', 'keep_assets'],
		alice: ['perform_steps', 'keep_or_change_target'],
	});
	await H.completeDemand(f);
	await H.startTarget(f);
	const cast = await H.call(f.api.alice, 'post', `/api/plans/${f.targetID}/sr-cast-roll`, {
		rumor: 'A rumor.',
		how: 'Over the wine.',
	});
	await H.call(f.api.alice, 'post', `/api/rolls/${cast.roll.id}/skip-vote`);
	const { alice } = await H.openPages(browser, f);
	await expect(alice.getByRole('button', { name: 'Re-aim this plan' })).toBeVisible();
	await expect(alice.getByText('so the roll waits on you')).toHaveCount(0);
	await expect(alice.getByRole('button', { name: 'Leverage none — let the roll fail' })).toHaveCount(0);
});

test('overlay: on a plan with nothing to re-aim, keep-or-change-target is a dud — no form, no hold', async ({
	browser,
}) => {
	const f = await H.seedMD({ target: 'seek_answers' });
	await leverageHeld(f); // alice, the preparer, holds keep_or_change_target; the plan is Seek Answers
	const { alice, bob } = await H.openPages(browser, f);
	for (const page of [alice, bob]) {
		await expect(page.getByRole('button', { name: 'Re-aim this plan' })).toHaveCount(0);
		await expect(page.getByRole('button', { name: 'Keep the current target' })).toHaveCount(0);
	}
});

test('overlay: once the dice have landed, the leverage form is gone', async ({ browser }) => {
	const f = await H.seedMD({ target: 'seek_answers' });
	const rollID = await leverageHeld(f, [], {
		bob: ['control_leverage', 'perform_steps'],
		alice: ['keep_assets', 'keep_or_change_target'],
	});
	const { bob } = await H.openPages(browser, f);
	const form = bob.locator('.demand-form', { hasText: 'Leverage on the roll' });
	await bob.getByRole('button', { name: 'Leverage none — let the roll fail' }).click();
	// The click returns before the decision reaches the server, and bob's own ready is refused until
	// it has: wait for it to land, so the readies below are the ones that resolve the roll.
	await expect.poll(() => decisionStored(f, 'demand_leverage_finalized')).toBe(true);
	await expect(form.getByText('Your leverage decision is in')).toBeVisible(); // settled, the form still up
	for (const n of H.PLAYERS) await H.call(f.api[n], 'post', `/api/rolls/${rollID}/ready`, { is_ready: true });
	await expect.poll(async () => (await rollOf(f)).result).not.toBeNull();
	await expect(form).toHaveCount(0);
});

test('overlay: once the dice have landed, the retarget form is gone — the server no longer takes it', async ({
	browser,
}) => {
	const f = await H.seedMD({ target: 'spread_rumors' });
	const rollID = await retargetHeld(f, {
		bob: ['keep_or_change_target', 'perform_steps'],
		alice: ['control_leverage', 'keep_assets'],
	});
	const { bob } = await H.openPages(browser, f);
	const adjust = bob.getByText('You may still adjust it until');
	await bob.getByRole('button', { name: 'Keep the current target' }).click();
	await expect.poll(() => decisionStored(f, 'demand_retarget_finalized')).toBe(true);
	await expect(adjust).toBeVisible();
	for (const n of H.PLAYERS) await H.call(f.api[n], 'post', `/api/rolls/${rollID}/ready`, { is_ready: true });
	await expect.poll(async () => (await rollOf(f)).result).not.toBeNull();
	// "Keep" again is only a repeat of the stored call; a new aim is refused.
	const repeat = await f.api.bob.post(`/api/plans/${f.targetID}/demand-retarget`, { data: { keep: true } });
	expect(repeat.status()).toBe(200);
	const late = await f.api.bob.post(`/api/plans/${f.targetID}/demand-retarget`, {
		data: { target_asset_id: await H.assetOf(f.api.bob, f.gameID, f.ids.carol) },
	});
	expect(late.status()).toBe(409);
	await expect(adjust).toHaveCount(0);
	await expect(bob.getByRole('button', { name: 'Re-aim this plan' })).toHaveCount(0);
});

// A pick whose card has left the picker must leave the send too, or every tap is refused alike.
test('keep or change target: a picked asset that changes hands is not sent with the re-aim', async ({ browser }) => {
	const f = await H.seedMD({ target: 'spread_rumors' });
	await retargetHeld(f);
	const { bob } = await H.openPages(browser, f);
	const holding = await assetNamed(f, "carol's holding");
	const form = bob.locator('.demand-form');
	const card = form.locator('.card').filter({ hasText: "carol's holding" });
	await form.getByRole('button', { name: 'carol' }).click();
	await card.getByRole('checkbox').click();
	await expect(card.getByRole('checkbox')).toBeChecked();

	await H.call(f.api.alice, 'post', '/api/dev/take-asset', { asset_id: holding, player_id: f.ids.alice });
	await expect(card).toHaveCount(0);

	// Answered here, not by the server: what matters is what the page sends.
	let sent: unknown;
	await bob.route('**/demand-retarget', async (route) => {
		sent = route.request().postDataJSON();
		await route.fulfill({ json: {} });
	});
	await bob.getByRole('button', { name: 'Re-aim this plan' }).click();
	await expect.poll(() => sent).toEqual({ target_player_id: f.ids.carol, target_asset_id: null });
});

// ── Server rules ──────────────────────────────────────────────────────────────

test('one demand per target: a second demand against the same plan is refused', async () => {
	// carol outranks bob in power, so the shield doesn't turn her away first.
	const f = await H.seedMD({ target: 'seek_answers', power: [2, 1, 0] });
	await H.prepareDemand(f);
	await H.runScene(f, 'carol');
	const res = await f.api.carol.post(`/api/tables/${f.gameID}/prepare-plan`, {
		data: { plan_type: 'make_demands', target_plan_id: f.targetID, preparation_notes: 'Me too.' },
	});
	expect(res.status()).toBe(400);
	expect(await res.text()).toContain('another demand already targets that plan');
	expect((await H.plansOf(f)).filter((p) => p.plan_type === 'make_demands')).toHaveLength(1);
});

test("a counter-demand may only be aimed at the demander's plans", async () => {
	const f = await H.seedMD({ target: 'seek_answers' });
	await H.prepareDemand(f);
	await H.reachRow(f);
	await H.rollDemand(f, 'mar');
	// alice's only other plan is her own, which isn't bob's to be countered.
	const res = await f.api.alice.post(`/api/plans/${f.demandID}/counter-demand`, {
		data: { target_plan_id: f.targetID },
	});
	expect(res.status()).toBe(400);
	expect(await res.text()).toContain('a counter-demand may only target a plan prepared by bob');
	// Nothing was recorded, so she can still defer.
	await H.call(f.api.alice, 'post', `/api/plans/${f.demandID}/counter-demand`, { target_plan_id: null });
});

test('retarget before the roll exists: the winner can settle it in the window between draft and cast', async ({
	browser,
}) => {
	const f = await H.seedMD({ target: 'spread_rumors' });
	await H.prepareDemand(f);
	await H.reachRow(f);
	await H.rollDemand(f, 'make');
	await H.draftWants(f, {
		bob: ['keep_or_change_target', 'keep_assets'],
		alice: ['control_leverage', 'perform_steps'],
	});
	await H.completeDemand(f);
	await H.startTarget(f); // alice has not yet stated the rumor: there is no roll
	const carolsHolding = await assetNamed(f, "carol's holding");
	const res = await f.api.bob.post(`/api/plans/${f.targetID}/demand-retarget`, {
		data: { target_player_id: f.ids.carol, target_asset_id: carolsHolding },
	});
	expect(res.status(), await res.text()).toBe(200);
	expect(await targetOf(f)).toEqual({ asset: carolsHolding, player: f.ids.carol, settled: true });
	const { alice } = await H.openPages(browser, f);
	await expect(alice.getByText("about carol's holding")).toBeVisible();
});

// Finished lines sit above the open step's heading, never under it (owner ruling, 2026-11-30), so
// the draft draws no line per pick: its cards already say what is taken, and "N of 4 picked" keeps
// the count. Checked at 375px with 0, 2 and 4 picks, as the picker and as a watcher.
test('the draft draws no finished line for its picks, at 0, 2 and 4 picks', async ({ browser }) => {
	const f = await H.seedMD({ target: 'seek_answers' });
	await H.prepareDemand(f);
	await H.reachRow(f);
	await H.rollDemand(f, 'make');
	const pages = await H.openPages(browser, f);
	const wants = {
		bob: ['control_leverage', 'keep_assets'],
		alice: ['perform_steps', 'keep_or_change_target'],
	} as const;
	const draft = (page: Page) => page.locator('.choices-section', { hasText: 'The draft' });
	const first = await H.firstPicker(f);
	const second = first === 'alice' ? 'bob' : 'alice';

	await expect(draft(pages[first])).toContainText('0 of 4 picked.');
	await expect(draft(pages[first]).locator('.done-step')).toHaveCount(0);
	await expect(draft(pages.carol)).toContainText('0 of 4 picked.'); // her page has drawn the draft first
	await expect(draft(pages.carol).locator('.done-step')).toHaveCount(0);

	await H.draftWants(f, { alice: [...wants.alice], bob: [...wants.bob] }, 2);
	for (const page of [pages[first], pages[second], pages.carol]) {
		await expect(draft(page)).toContainText('2 of 4 picked.');
		await expect(draft(page).locator('.done-step')).toHaveCount(0);
		await expect(draft(page)).not.toContainText(/\s+picked\s+(Control\s+leverage|Perform\s+steps)/);
	}
	// Every page keeps the four cards, the taken ones greyed and disabled, saying who took them (ruled
	// 2026-12-02). The next picker is first, so each page is first's screen or a copy of it: first's pick
	// reads "Taken by you" on first's own screen and "Taken by <first>" on the copies (design principle
	// 10), and second's reads "Taken by <second>".
	const mine = OPTION_LABEL[wants[first][0]];
	const theirs = OPTION_LABEL[wants[second][0]];
	for (const page of [pages[first], pages[second], pages.carol]) {
		await expect(draftCards(page)).toHaveCount(4);
		await expect(card(page, mine)).toBeDisabled();
		await expect(card(page, mine)).toContainText(page === pages[first] ? 'Taken by you' : `Taken by ${first}`);
		await expect(card(page, theirs)).toBeDisabled();
		await expect(card(page, theirs)).toContainText(`Taken by ${second}`);
	}

	// The same two drafters pick again, each their second option: four picks, the draft is complete
	// (and the step moves on, so what is left to see is that no pick ever became a line).
	await H.call(f.api[first], 'post', `/api/plans/${f.demandID}/draft-choice`, { option: wants[first][1] });
	await H.call(f.api[second], 'post', `/api/plans/${f.demandID}/draft-choice`, { option: wants[second][1] });
	for (const page of [pages[first], pages[second], pages.carol]) {
		await expect(stepHeading(page)).not.toContainText('Draft pick'); // the step has moved on, so there is a page to read
		await expect(page.locator('.done-step', { hasText: ' picked ' })).toHaveCount(0);
	}
});

/**
 * Alice prepares a liaison with carol, bob wins keep_or_change_target over it,
 * and it has started resolving: its scene is open with alice and carol in it.
 * Returns the fixture and the assets bob could bring as the new partner.
 */
async function liaisonUnderDemand(): Promise<{ f: H.MDFixture; bobsPeer: number }> {
	const f: H.MDFixture = { ...(await H.seedTable()), targetID: 0, demandID: 0, row: 0 };
	const peerOf = async (who: H.Name) =>
		(
			await H.call(f.api[who], 'post', `/api/dev/tables/${f.gameID}/assets`, {
				asset_type: 'peer',
				name: `${who}'s confidant`,
				is_main_character: false,
				marginalia: ['trusted go-between'],
			})
		).asset.id as number;
	const [alices, bobs, carols] = [await peerOf('alice'), await peerOf('bob'), await peerOf('carol')];

	await H.runScene(f, 'alice');
	const { plan } = await H.call(f.api.alice, 'post', `/api/tables/${f.gameID}/prepare-plan`, {
		plan_type: 'clandestinely_liaise',
		target_player_id: f.ids.carol,
		preparer_peer_id: alices,
		partner_peer_id: carols,
		preparation_notes: 'A quiet word.',
	});
	const reveal = (await H.resolutionOf(f, plan.id)).liaise.delay_reveal_id;
	for (const who of ['alice', 'carol'] as const) {
		await H.call(f.api[who], 'post', `/api/reveals/${reveal}/submit`, { face: 6 });
	}
	f.targetID = plan.id;
	f.row = (await H.planOf(f, plan.id)).row_number;

	await H.prepareDemand(f);
	await H.reachRow(f);
	await H.rollDemand(f, 'make');
	await H.draftWants(f, {
		bob: ['keep_or_change_target', 'keep_assets'],
		alice: ['control_leverage', 'perform_steps'],
	});
	await H.completeDemand(f);
	await H.startTarget(f);
	return { f, bobsPeer: bobs };
}

test('keep or change target: a re-aimed liaison seats the new partner in its scene, live', async ({ browser }) => {
	const { f, bobsPeer } = await liaisonUnderDemand();
	const { assets } = await H.call(f.api.alice, 'get', `/api/tables/${f.gameID}/assets`);
	const mainOf = (id: number) =>
		(assets as { owner_id: number; is_main_character: boolean; name: string }[]).find(
			(a) => a.owner_id === id && a.is_main_character,
		)!.name;
	const pages = await H.openPages(browser, f);
	const { bob, carol } = pages;
	for (const p of [bob, carol]) await openPane(p, 'Chat');
	const chat = (p: Page) => p.getByRole('complementary', { name: 'Chat' });
	const speakingAs = (p: Page) => chat(p).getByRole('button', { name: /Speaking as/ });
	const options = (p: Page) => chat(p).locator('.persona-menu').getByRole('option');

	// Before: the meeting is alice's and carol's, so carol speaks as her character and bob cannot.
	await speakingAs(carol).click();
	await expect(options(carol).filter({ hasText: mainOf(f.ids.carol) })).toHaveCount(1);
	await carol.keyboard.press('Escape');
	await expect(chat(bob).getByRole('textbox')).toBeVisible();
	await expect(speakingAs(bob)).toHaveCount(0);

	await H.call(f.api.bob, 'post', `/api/plans/${f.targetID}/demand-retarget`, {
		target_player_id: f.ids.bob,
		partner_peer_id: bobsPeer,
	});

	// No reload: bob is offered his character and speaks as them.
	await speakingAs(bob).click();
	await options(bob)
		.filter({ hasText: mainOf(f.ids.bob) })
		.click();
	await chat(bob).getByRole('textbox').fill('I kept the appointment instead.');
	await chat(bob).getByRole('button', { name: 'Send' }).click();
	await expect(chat(bob).getByText('I kept the appointment instead.')).toBeVisible();

	// Carol's screen drops her character from the choices and keeps bob's line.
	await expect(chat(carol).getByText('I kept the appointment instead.')).toBeVisible();
	if (await speakingAs(carol).count()) {
		await speakingAs(carol).click();
		await expect(options(carol).filter({ hasText: mainOf(f.ids.carol) })).toHaveCount(0);
	}
});

test('draft: a pick refused on a page that missed the draft’s turn moves the heading on with the cards', async ({
	browser,
}) => {
	const f = await H.seedMD({ target: 'seek_answers' });
	await H.prepareDemand(f);
	await H.reachRow(f);
	await H.rollDemand(f, 'make');
	const who = await H.firstPicker(f);
	const other = who === 'alice' ? 'bob' : 'alice';
	const context = await browser.newContext({ baseURL: E2E, viewport: { width: 375, height: 812 } });
	await context.request.post(`/api/dev/login?username=${who}`);
	const page = await context.newPage();
	await flakyAnswers(page, '.'); // no live message reaches this page
	await visitTable(page, f.gameID);
	await card(page, OPTION_LABEL.control_leverage).click();
	const pick = page.getByRole('button', { name: 'Pick option' });
	await expect(pick).toBeEnabled();

	// Refused while the turn is still this page's: the card it chose and the reason come through the load.
	await answerNext(page, /draft-choice/, 409, 'not just yet');
	const loaded = page.waitForResponse(/\/api\/tables\/\d+\/state$/);
	await pick.click();
	await loaded;
	await expect(pick).toBeEnabled(); // busy until the load is on the page
	await expect(page.getByRole('alert').filter({ hasText: 'not just yet' })).toBeVisible();
	await expect(card(page, OPTION_LABEL.control_leverage)).toHaveAttribute('aria-pressed', 'true');

	// The turn is taken on another device; the tap here is one too late.
	await H.call(f.api[who], 'post', `/api/plans/${f.demandID}/draft-choice`, { option: 'perform_steps' });
	await relayNext(page, /draft-choice/);
	await pick.click();

	await expectWaitingOn(page, [other], who);
	await expectHeading(page, `Waiting on ${other}. Draft pick`);
	await expect(pick).toBeDisabled(); // the other player's screen, as a copy
	await expect(page.getByRole('alert')).toHaveCount(0); // the reason was about a pick the table is past
	await context.close();
});

test('the prep list explains each difficulty: the gap says "you" only to the preparer, and a bare 1 says why', async ({
	browser,
}) => {
	const liaison = (preparer_idx: number, row: number) => ({
		preparer_idx,
		plan_type: 'clandestinely_liaise',
		category: 'esteem',
		row,
		row_order: 0,
	});
	// Power: bob, alice, carol. So bob's liaison has a gap of 1 over alice, and carol's none.
	const f = { ...(await H.seedTable({ power: [1, 0, 2], plans: [liaison(1, 5), liaison(2, 6)] })) };
	await H.runScene(f as H.MDFixture, 'alice');
	const { alice, bob } = await H.openPages(browser, f as H.MDFixture);

	await alice.getByText('Make Demands', { exact: true }).click();
	const gapped = (page: Page) => page.locator('.difficulty-row', { hasText: 'Row 5' });
	await gapped(alice).click();
	await expect(gapped(alice)).toContainText('outranks you');
	await expect(gapped(alice).locator('.row-note')).toHaveCount(0);
	// The watcher's copy follows the pick, and names her.
	await expect(gapped(bob)).toContainText('outranks alice', { timeout: 10_000 });
	await expect(gapped(bob)).not.toContainText('outranks you');

	const level = alice.locator('.difficulty-row', { hasText: 'Row 6' });
	await level.click();
	await expect(level.locator('.row-note')).toBeVisible();
});
