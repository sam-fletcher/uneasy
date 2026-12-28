import { test, expect, type Page } from './fixtures';
import {
	cleanupGameAfterEach,
	expectHeading,
	expectWaitingOn,
	waitingOnNames,
	visitTable,
	reloadTable,
} from './helpers';
import { expectRollOpen } from './helpers/roll_open';
import { answerNext, flakyAnswers, loseNext, relayNext, OFFLINE } from './helpers/lost_answer';
import { holdReads } from './helpers/sockets';
import {
	seedCHGame,
	runScene,
	prepareCH,
	resolveCH,
	castCH,
	forceCH,
	rolledCH,
	openAll,
	artifactOf,
	assetsOf,
	addMarginalia,
	planStatus,
	chronicleData,
	expectPlanLog,
	expectNoHorizontalScroll,
	closeContextsAfterEach,
	type Who,
} from './helpers/chronicle_histories';

// What this spec is about comes after a roll, so the roll's sheet is closed as it gets in the way.
test.use({ passRollSheets: true });

// Regression specs for Chronicle Histories, the knowledge plan with a pre-roll
// scene and no asset reward:
//   · preparation takes only the historical problem (notes), nothing else;
//   · pre-roll: everyone sees the live difficulty meter (max of the preparer's
//     knowledge rank and the artifacts invoked), only the preparer picks, and
//     one submit invokes, posts the scene and casts the dice;
//   · the roll's outcome is applied the moment the dice land: a make owes the
//     preparer exactly `result` options, one at a time; a mar owes every player
//     one option;
//   · break_artifact is depletable (a torn marginalia stays torn, a last one
//     destroys the artifact) and the plan awards no asset of any kind;
//   · who sees what at 375px: the preparer acts, the others see the committed
//     steps, and a bystander never gets a live control.
//
// Setup goes over the API. Dice are forced with /api/dev/force-roll. Seed ranks
// put alice at knowledge rank 2, so the roll's difficulty is 2 unless three
// artifacts are invoked; alice rolls two dice, so a make is result 2 (two
// options) and a mar is result 1.

const track = cleanupGameAfterEach();
closeContextsAfterEach();

const WHO_ALL: Who[] = ['alice', 'bob', 'carol'];
const PHONE = { width: 375, height: 812 };

/** A 4xx, exactly: a 500 can't pass for "the server said no". */
async function expectStatus(res: { status(): number; text(): Promise<string> }, status: number) {
	expect(res.status(), await res.text()).toBe(status);
}

/** Tick an artifact card in the pre-roll / invoke pickers. */
async function pickArtifact(page: Page, name: string) {
	await page.locator('.card', { hasText: name }).getByRole('checkbox').first().click();
}

/** Tick one marginalia line of an artifact card in a break picker. */
async function pickMarginalia(page: Page, artifact: string, text: string) {
	await page.locator('.card', { hasText: artifact }).locator('li', { hasText: text }).getByRole('checkbox').click();
}

async function chooseOption(page: Page, label: string) {
	await page.getByRole('button', { name: label, exact: true }).click();
}

async function resolvingGame(browser: Parameters<typeof seedCHGame>[0], viewport?: { width: number; height: number }) {
	const g = await seedCHGame(browser, viewport);
	track(g.gameID);
	await runScene(g);
	const planID = await prepareCH(g);
	await resolveCH(g, planID);
	return { g, planID };
}

const OPT = {
	break: 'Break an invoked artifact',
	invoke: 'Invoke another artifact',
	echo: "Cut to the present to show history's impact",
	control: 'Take narrative control of a moment',
};

test('preparation: only the historical problem is asked, and it is required', async ({ browser }) => {
	const g = await seedCHGame(browser, PHONE);
	track(g.gameID);
	await runScene(g);
	const alice = await g.ctx.alice.newPage();
	await visitTable(alice, g.gameID);

	await alice.getByText('Chronicle Histories', { exact: true }).click();
	const prepare = alice.getByRole('button', { name: 'Prepare Chronicle Histories' });
	await expect(prepare).toBeVisible();
	await expect(prepare).toBeDisabled();
	await expectNoHorizontalScroll(alice);

	// The server refuses an empty problem with a 400, and a target nobody needs.
	const empty = await g.ctx.alice.request.post(`/api/tables/${g.gameID}/prepare-plan`, {
		data: { plan_type: 'chronicle_histories', preparation_notes: '' },
	});
	await expectStatus(empty, 400);

	await alice
		.getByPlaceholder('What problem are you solving?', { exact: false })
		.fill('Why was the old treaty broken?');
	await expect(prepare).toBeEnabled();
	await prepare.click();

	await expect
		.poll(async () => {
			const res = await g.ctx.alice.request.get(`/api/tables/${g.gameID}/plans`);
			const { plans } = (await res.json()) as {
				plans: { plan_type: string; preparation_notes: string; delay?: number }[];
			};
			return plans.find((p) => p.plan_type === 'chronicle_histories')?.preparation_notes;
		})
		.toBe('Why was the old treaty broken?');
});

test('pre-roll: everyone sees the live meter, only the preparer picks, one submit casts the dice', async ({
	browser,
}) => {
	const { g, planID } = await resolvingGame(browser, PHONE);
	const { alice, bob, carol } = await openAll(g);

	// Everyone sees the same starting difficulty, floored by alice's knowledge rank.
	for (const p of [alice, bob, carol]) {
		await expect(p.locator('.piece')).toHaveAttribute('data-value', '2');
		await expect(p.locator('.piece')).toHaveAttribute('data-from', 'easy');
		await expect(p.locator('.piece')).not.toHaveAttribute('data-pushes', /.+/);
	}
	// The others see her own screen as a copy (the heading says on whom and for what): the submit
	// button drawn greyed out, and the scene field not enabled.
	await expectHeading(bob, 'Waiting on alice. Set the scene');
	await expect(bob.getByRole('button', { name: 'Set the scene & gather your dice' })).toBeDisabled();
	await expect(carol.getByPlaceholder('Describe the moment from the past')).toBeDisabled();
	// The record's link only reads, so a copy's opens too (DECISIONS "Laws, rumors and tones while writing").
	const record = (p: Page) => p.locator('.plan-form [data-record-peek]');
	const card = (p: Page) => p.getByRole('group', { name: 'Laws, rumors and tones' });
	await record(carol).click();
	await expect(card(carol)).toBeVisible();
	await record(carol).click();
	await expect(card(carol)).toHaveCount(0);

	// Invoking three artifacts raises the meter past the rank floor, live, for alice.
	await pickArtifact(alice, "alice's artifact");
	await pickArtifact(alice, "bob's artifact");
	await pickArtifact(alice, "carol's artifact");
	await expect(alice.locator('.piece')).toHaveAttribute('data-value', '3');
	await expect(alice.locator('.piece')).toHaveAttribute('data-pushes', 'artifacts:1');
	// Two invocations sit under the floor: the difficulty stays at the rank.
	await pickArtifact(alice, "carol's artifact");
	await expect(alice.locator('.piece')).toHaveAttribute('data-value', '2');
	await expect(alice.locator('.piece')).not.toHaveAttribute('data-pushes', /.+/);

	// The submit needs a scene.
	const cast = alice.getByRole('button', { name: 'Set the scene & gather your dice' });
	await expect(cast).toBeDisabled();
	const sceneBox = alice.getByPlaceholder('Describe the moment from the past');
	await sceneBox.fill('A cold archive, long ago.');
	// Reading the record mid-sentence keeps the words.
	await record(alice).click();
	await expect(card(alice)).toBeVisible();
	await record(alice).click();
	await expect(card(alice)).toHaveCount(0);
	await expect(sceneBox).toHaveValue('A cold archive, long ago.');
	await expectNoHorizontalScroll(alice);
	// bob's screen carries the picker until the cast, so that its going means something.
	await expect(bob.getByText('Invoke artifacts to shed light on')).toBeVisible();
	await cast.click();

	// The roll exists with difficulty 2, and the invocations are recorded.
	await expect.poll(async () => (await chronicleData(g, planID)).invoke_phase_closed).toBe(true);
	const art = await Promise.all((['alice', 'bob'] as Who[]).map((w) => artifactOf(g, w)));
	expect((await chronicleData(g, planID)).invoked_artifact_ids?.sort()).toEqual(art.map((a) => a.id).sort());
	const active = await (await g.ctx.alice.request.get(`/api/tables/${g.gameID}/rolls/active`)).json();
	expect(active.roll.difficulty).toBe(2);

	// The invoke phase is closed for good: the picker is gone for all and the invoked
	// list is shown instead. The meter stays (it is the table's cue to help or
	// interfere), no longer a "starting" one, at the roll's difficulty.
	for (const p of [alice, bob, carol]) {
		await expect(p.getByText('Invoked artifacts')).toBeVisible();
		await expect(p.getByText('Invoke artifacts to shed light on')).toHaveCount(0);
		await expect(p.locator('.piece')).toHaveAttribute('data-value', '2');
		await expect(p.locator('.piece .lab', { hasText: 'Difficulty' })).toBeVisible();
	}
	await expectNoHorizontalScroll(bob);
});

test('pre-roll: only the preparer may cast, and only real artifacts of this game', async ({ browser }) => {
	const { g, planID } = await resolvingGame(browser);
	const bobArtifact = await artifactOf(g, 'bob');
	const notArtifact = (await assetsOf(g)).find((a) => a.asset_type !== 'artifact')!;

	await expectStatus(
		await g.ctx.bob.request.post(`/api/plans/${planID}/cast-roll`, {
			data: { artifact_ids: [bobArtifact.id], scene: 'x' },
		}),
		403,
	);
	await expectStatus(
		await g.ctx.alice.request.post(`/api/plans/${planID}/cast-roll`, {
			data: { artifact_ids: [notArtifact.id], scene: 'x' },
		}),
		400,
	);
	await expectStatus(
		await g.ctx.alice.request.post(`/api/plans/${planID}/cast-roll`, { data: { artifact_ids: [999999], scene: 'x' } }),
		400,
	);
	// None of the refusals closed the phase.
	expect((await chronicleData(g, planID)).invoke_phase_closed ?? false).toBe(false);

	await castCH(g, planID, [bobArtifact.id]);
	// …and the dice can only be cast once.
	await expectStatus(
		await g.ctx.alice.request.post(`/api/plans/${planID}/cast-roll`, { data: { artifact_ids: [], scene: 'again' } }),
		409,
	);
});

test("pre-roll: the roll's difficulty is the higher of the rank and the artifacts invoked", async ({ browser }) => {
	const { g, planID } = await resolvingGame(browser);
	const ids = await Promise.all(WHO_ALL.map(async (w) => (await artifactOf(g, w)).id));
	// Three artifacts beat alice's rank of 2; a repeated id counts once.
	await castCH(g, planID, [...ids, ids[0]]);
	const active = await (await g.ctx.alice.request.get(`/api/tables/${g.gameID}/rolls/active`)).json();
	expect(active.roll.difficulty).toBe(3);
	expect((await chronicleData(g, planID)).invoked_artifact_ids).toEqual(ids);
});

// Owner ruling (2026-11-01): make options are repeatable. The best result is 6,
// so the picker must not retire an option once it has been used.
test('make: the same option can be chosen again, through the UI', async ({ browser }) => {
	const g = await seedCHGame(browser);
	track(g.gameID);
	const { planID, roll } = await rolledCH(g, ['bob', 'carol'], 'make');
	expect(roll.result).toBe(2);
	const { alice } = await openAll(g);

	for (const n of [1, 2]) {
		await chooseOption(alice, OPT.echo);
		await alice.getByPlaceholder('Describe this beat of the scene').fill(`Another turn of the page, ${n}.`);
		await alice.getByRole('button', { name: 'Submit choice' }).click();
		await expect.poll(async () => (await chronicleData(g, planID)).make_choices_done ?? 0).toBe(n);
	}
	expect((await chronicleData(g, planID)).steps?.map((s) => s.option)).toEqual(['echo_present', 'echo_present']);
	await expect(alice.getByRole('button', { name: 'Wrap the scene' })).toBeVisible();
});

// The pick lands, the answer is lost, and the event refreshes the page under a form that still
// holds the pick (its request failed). The same tap again is that pick, not the next one.
test('make: a choice whose answer was lost, tapped again, is not a second choice', async ({ browser }) => {
	const g = await seedCHGame(browser, PHONE);
	track(g.gameID);
	const { planID, roll } = await rolledCH(g, ['bob', 'carol'], 'make');
	expect(roll.result).toBe(2);
	const alice = await g.ctx.alice.newPage();
	await flakyAnswers(alice, '(?!)'); // she hears every live event: the refresh is the point
	await visitTable(alice, g.gameID);

	await chooseOption(alice, OPT.echo);
	await alice.getByPlaceholder('Describe this beat of the scene').fill('The ledger is ripped.');
	await loseNext(alice, /\/make-step$/);
	await alice.getByRole('button', { name: 'Submit choice' }).click();

	// The pick landed: the page has moved on to the second, and the lost answer's line with it.
	await expect(alice.getByText('1 of 2 choices remaining')).toBeVisible();
	await expect(alice.getByRole('button', { name: 'Submit choice' })).toBeEnabled();
	await expect(alice.getByText(OFFLINE)).toHaveCount(0);
	await alice.getByRole('button', { name: 'Submit choice' }).click();

	await expect(alice.getByPlaceholder('Describe this beat of the scene')).toHaveValue('');
	await expect(alice.getByText(OFFLINE)).toHaveCount(0);
	await expect(alice.getByText('1 of 2 choices remaining')).toBeVisible();
	const after = await chronicleData(g, planID);
	expect(after.make_choices_done).toBe(1);
	expect(after.steps).toHaveLength(1);

	// The next pick is a pick.
	await chooseOption(alice, OPT.echo);
	await alice.getByRole('button', { name: 'Submit choice' }).click();
	await expect.poll(async () => (await chronicleData(g, planID)).make_choices_done).toBe(2);
});

// The page counts the picks from a plan it may not have read again yet. A pick sent on that older
// count reads to the server as the one already landed: answered, and recorded nowhere.
test('make: a second choice sent before the page has read the first is a second choice', async ({ browser }) => {
	const g = await seedCHGame(browser, PHONE);
	track(g.gameID);
	const { planID, roll } = await rolledCH(g, ['bob', 'carol'], 'make');
	expect(roll.result).toBe(2);
	const alice = await g.ctx.alice.newPage();
	await flakyAnswers(alice, '.'); // no live event reaches her
	const reads = await holdReads(alice, /\/api\/tables\/\d+\/plans$/);
	await visitTable(alice, g.gameID);
	await expect(alice.getByText('2 of 2 choices remaining')).toBeVisible();
	reads.arm(true);

	const submit = alice.getByRole('button', { name: 'Submit choice' });
	await chooseOption(alice, OPT.echo);
	await submit.click();
	await expect(submit).toBeDisabled(); // answered: the form is empty
	await expect.poll(async () => (await chronicleData(g, planID)).make_choices_done).toBe(1);
	await expect(alice.getByText('2 of 2 choices remaining')).toBeVisible(); // and she has not read it

	await chooseOption(alice, OPT.echo);
	await submit.click();
	await expect.poll(async () => (await chronicleData(g, planID)).make_choices_done).toBe(2);
	reads.arm(false);
	while (reads.held() > 0) reads.release();
});

// The answer is lost and no live event tells the page the pick landed: the page reads the table for itself.
// Her words are still in the box, and she rewords them; the pick she means is refused once, and the next tap
// is taken.
test('make: a refused reworded choice refreshes the count, and the next tap is taken', async ({ browser }) => {
	const g = await seedCHGame(browser, PHONE);
	track(g.gameID);
	const { planID, roll } = await rolledCH(g, ['bob', 'carol'], 'make');
	expect(roll.result).toBe(2);
	const alice = await g.ctx.alice.newPage();
	await flakyAnswers(alice, '.');
	await visitTable(alice, g.gameID);

	const submit = alice.getByRole('button', { name: 'Submit choice' });
	const words = alice.getByPlaceholder('Describe this beat of the scene');
	await chooseOption(alice, OPT.echo);
	await words.fill('The ledger is ripped.');
	await loseNext(alice, /\/make-step$/);
	await submit.click();
	await expect(alice.getByText('1 of 2 choices remaining')).toBeVisible();
	await expect(submit).toBeEnabled();
	await expect(alice.getByText(OFFLINE)).toHaveCount(0); // it spoke of the first pick, which landed
	await expect(words).toHaveValue('The ledger is ripped.');

	await words.fill('The ledger is burned.');
	await relayNext(alice, /\/make-step$/);
	await submit.click();
	await expect(alice.getByText('that choice is already recorded')).toBeVisible();
	await expect(alice.getByText('1 of 2 choices remaining')).toBeVisible();

	await submit.click();
	await expect.poll(async () => (await chronicleData(g, planID)).make_choices_done).toBe(2);
	await expect(alice.getByRole('button', { name: 'Wrap the scene' })).toBeVisible(); // the last pick
});

test('make: the outcome is applied on the roll; two options, one at a time, and no asset is gained', async ({
	browser,
}) => {
	const g = await seedCHGame(browser);
	track(g.gameID);
	await addMarginalia(g, 'bob', 'a second, kept note');
	const before = await assetsOf(g);
	const { planID, roll, artifacts } = await rolledCH(g, ['bob', 'carol'], 'make');
	expect(roll.result).toBe(2);
	const [bobArt, carolArt] = artifacts;
	const pages = await openAll(g);
	const { alice, bob, carol } = pages;

	// The budget is on record from the instant the dice landed — before any step.
	await expect.poll(async () => (await chronicleData(g, planID)).make_budget).toBe(2);
	expect((await chronicleData(g, planID)).make_choices_done ?? 0).toBe(0);
	await expect(alice.getByText('2 of 2 choices remaining')).toBeVisible();
	await expectHeading(bob, 'Waiting on alice. Choose a make option');
	await expectPlanLog(alice, ['Chronicle Histories succeeded']);

	// The plan cannot be wrapped with options still owed.
	await expectStatus(await g.ctx.alice.request.post(`/api/plans/${planID}/complete`), 409);
	// Nor can anyone but the preparer choose.
	await expectStatus(
		await g.ctx.bob.request.post(`/api/plans/${planID}/make-step`, { data: { option: 'echo_present' } }),
		403,
	);

	// Step 1 through the UI: tear bob's second note. His artifact survives the tear.
	await chooseOption(alice, OPT.break);
	await expect(alice.getByRole('button', { name: 'Submit choice' })).toBeDisabled();
	await pickMarginalia(alice, "bob's artifact", 'a second, kept note');
	await alice.getByPlaceholder('Describe this beat of the scene').fill('The ledger is ripped.');
	await alice.getByRole('button', { name: 'Submit choice' }).click();

	await expect(alice.getByText('1 of 2 choices remaining')).toBeVisible();
	// The committed step is on every screen, at full strength, with its words.
	// (No reload: the others get it live.)
	for (const p of [alice, bob, carol]) {
		await expect(p.getByText('Resolved so far:')).toBeVisible();
		await expect(p.locator('.resolved-note', { hasText: 'The ledger is ripped.' })).toBeVisible();
	}
	const torn = (await assetsOf(g)).find((a) => a.id === bobArt.id)!;
	expect(torn.is_destroyed).toBe(false);
	expect(torn.marginalia.filter((m) => m.is_torn).map((m) => m.text)).toEqual(['a second, kept note']);

	// Step 2: a narrative option, sent with a stale asset_id as an out-of-date
	// client might. The last step makes the wrap-up button appear.
	await expectStatus(
		await g.ctx.alice.request.post(`/api/plans/${planID}/make-step`, {
			data: { option: 'echo_present', asset_id: bobArt.id, narration: 'The treaty reads differently now.' },
		}),
		200,
	);
	await expect(alice.getByRole('button', { name: 'Wrap the scene' })).toBeVisible();
	await expect(bob.getByRole('button', { name: 'Wrap the scene' })).toBeDisabled(); // alice's screen, as a copy

	// A third option is refused, exactly.
	await expectStatus(
		await g.ctx.alice.request.post(`/api/plans/${planID}/make-step`, { data: { option: 'total_control' } }),
		409,
	);
	const done = await chronicleData(g, planID);
	expect(done.make_choices_done).toBe(2);
	expect(done.steps?.map((s) => s.option)).toEqual(['break_artifact', 'echo_present']);
	expect(done.steps?.[0].asset_id).toBe(bobArt.id);
	// The narrative option records no target even if a stale client sent one.
	expect(done.steps?.[1].asset_id ?? null).toBeNull();

	await alice.getByRole('button', { name: 'Wrap the scene' }).click();
	await expect.poll(() => planStatus(g, planID)).toBe('resolved');

	// No asset was gained, lost or moved: the same assets, the same owners, only
	// bob's one tear differs. Carol's invoked artifact is untouched.
	const after = await assetsOf(g);
	expect(after.map((a) => [a.id, a.owner_id, a.is_destroyed])).toEqual(
		before.map((a) => [a.id, a.owner_id, a.is_destroyed]),
	);
	expect(after.find((a) => a.id === carolArt.id)!.marginalia.every((m) => !m.is_torn)).toBe(true);

	await expectPlanLog(alice, [
		'Chronicle Histories succeeded',
		'The ledger is ripped.',
		"cut to the present to show history's impact",
	]);
});

test('make: breaking the last marginalia destroys the artifact, and a torn line cannot be torn again', async ({
	browser,
}) => {
	const g = await seedCHGame(browser);
	track(g.gameID);
	const { planID, artifacts } = await rolledCH(g, ['carol', 'bob'], 'make');
	const [carolArt] = artifacts;
	const { alice, bob } = await openAll(g);

	const marg = carolArt.marginalia.find((m) => !m.is_torn)!;
	await expect(alice.getByText('2 of 2 choices remaining')).toBeVisible();
	await chooseOption(alice, OPT.break);
	await pickMarginalia(alice, "carol's artifact", marg.text);
	// A one-line artifact torn means destroyed — the picker warns before the pick commits.
	await expect(alice.locator('.plan-panel.resolving .notice[data-tone="warning"]')).toBeVisible();
	await alice.getByPlaceholder('Describe this beat of the scene').fill('Her relic crumbles.');
	await alice.getByRole('button', { name: 'Submit choice' }).click();
	await expect(alice.getByText('1 of 2 choices remaining')).toBeVisible();

	expect((await assetsOf(g)).find((a) => a.id === carolArt.id)!.is_destroyed).toBe(true);
	// A destroyed artifact is not offered again for a break.
	await chooseOption(alice, OPT.break);
	await expect(alice.locator('.card', { hasText: "bob's artifact" })).toBeVisible();
	await expect(alice.locator('.card', { hasText: "carol's artifact" })).toHaveCount(0);

	// The server holds the line on a stale pick: that marginalia is already torn.
	await expectStatus(
		await g.ctx.alice.request.post(`/api/plans/${planID}/make-step`, {
			data: { option: 'break_artifact', asset_id: carolArt.id, marginalia_id: marg.id },
		}),
		409,
	);
	// …and a break needs an artifact that was invoked in this plan.
	const unInvoked = await artifactOf(g, 'alice');
	await expectStatus(
		await g.ctx.alice.request.post(`/api/plans/${planID}/make-step`, {
			data: { option: 'break_artifact', asset_id: unInvoked.id, marginalia_id: unInvoked.marginalia[0].id },
		}),
		400,
	);
	expect((await chronicleData(g, planID)).make_choices_done).toBe(1);

	// Invoke another: alice's own artifact joins the scene (invoked, not gained).
	await chooseOption(alice, OPT.invoke);
	await pickArtifact(alice, "alice's artifact");
	await alice.getByPlaceholder('Describe this beat of the scene').fill('Her own house appears in the record.');
	await alice.getByRole('button', { name: 'Submit choice' }).click();
	await expect(alice.getByRole('button', { name: 'Wrap the scene' })).toBeVisible();
	expect((await chronicleData(g, planID)).invoked_artifact_ids).toContain(unInvoked.id);
	// Everyone reads the scene's list; a destroyed relic stays on it as history.
	await reloadTable(bob);
	await expect(bob.getByText('Invoked artifacts')).toBeVisible();
	await expect(bob.getByText("carol's artifact (carol)")).toBeVisible();
});

test('mar: every player, the preparer included, chooses exactly one; the plan waits for all', async ({ browser }) => {
	const g = await seedCHGame(browser);
	track(g.gameID);
	await addMarginalia(g, 'bob', 'a second, kept note');
	const before = await assetsOf(g);
	const { planID, roll, artifacts } = await rolledCH(g, ['bob', 'carol'], 'mar');
	expect(roll.result).toBe(1);
	const [bobArt, carolArt] = artifacts;
	const { alice, bob, carol } = await openAll(g);

	// The gate is on record from the dice: three choosers, none yet.
	await expect.poll(async () => (await chronicleData(g, planID)).mar_required_choices).toBe(3);
	for (const p of [alice, bob, carol]) {
		await expect(p.getByText('Submitted so far')).toBeVisible();
		await expect(p.getByText('Your choice')).toBeVisible();
	}
	// The wrap button is the preparer's, and shut until everyone has chosen.
	await expect(alice.getByRole('button', { name: 'Wrap the scene' })).toBeDisabled();
	await expect(alice.getByText('0 of 3 have chosen.')).toBeVisible();
	await expect(bob.getByRole('button', { name: 'Wrap the scene' })).toHaveCount(0); // bob is owed a pick: his own screen
	await expectStatus(await g.ctx.alice.request.post(`/api/plans/${planID}/complete`), 409);

	// Bob tears a line on his own artifact through the UI.
	await chooseOption(bob, OPT.break);
	await pickMarginalia(bob, "bob's artifact", 'a second, kept note');
	await bob.getByRole('button', { name: 'Submit choice' }).click();
	// Bob is done: he now sees the first player still owed, as a copy.
	await expectHeading(bob, /^Waiting\s+on\s+/);
	// The others see it live, no reload.
	await expect(alice.getByText('bob: broke')).toBeVisible();
	await expect(alice.getByText('1 of 3 have chosen.')).toBeVisible();
	await expect(carol.getByText('bob: broke')).toBeVisible();
	// One choice per player, exactly.
	await expectStatus(
		await g.ctx.bob.request.post(`/api/plans/${planID}/mar-choice`, { data: { choice: 'echo_present' } }),
		409,
	);

	// Carol picks a narrative option; alice (the preparer) chooses too.
	await chooseOption(carol, OPT.echo);
	await carol.getByRole('button', { name: 'Submit choice' }).click();
	await expectHeading(carol, /^(Waiting\s+on\s+|Your\s+move)/);
	await expect(alice.getByText('2 of 3 have chosen.')).toBeVisible();
	await expectStatus(await g.ctx.alice.request.post(`/api/plans/${planID}/complete`), 409);
	await chooseOption(alice, OPT.control);
	await alice.getByRole('button', { name: 'Submit choice' }).click();

	await expect(alice.getByText('Every player has chosen.')).toBeVisible();
	await alice.getByRole('button', { name: 'Wrap the scene' }).click();
	await expect.poll(() => planStatus(g, planID)).toBe('resolved');

	const d = await chronicleData(g, planID);
	expect(d.steps?.map((s) => [s.player_id, s.option])).toEqual([
		[expect.any(Number), 'break_artifact'],
		[expect.any(Number), 'echo_present'],
		[expect.any(Number), 'total_control'],
	]);
	expect(new Set(d.steps?.map((s) => s.player_id)).size).toBe(3);

	// A mar awards nothing either: same assets, same owners, one tear on bob's.
	const after = await assetsOf(g);
	expect(after.map((a) => [a.id, a.owner_id, a.is_destroyed])).toEqual(
		before.map((a) => [a.id, a.owner_id, a.is_destroyed]),
	);
	expect(after.find((a) => a.id === bobArt.id)!.marginalia.filter((m) => m.is_torn)).toHaveLength(1);
	expect(after.find((a) => a.id === carolArt.id)!.marginalia.every((m) => !m.is_torn)).toBe(true);
	await expectPlanLog(alice, [
		'broke',
		"cut to the present to show history's impact",
		'took narrative control of a moment',
	]);
});

test("mar: a depleted artifact is gone from the next chooser's picker, and make-step is refused", async ({
	browser,
}) => {
	const g = await seedCHGame(browser);
	track(g.gameID);
	const { planID, artifacts } = await rolledCH(g, ['carol', 'bob'], 'mar');
	const [carolArt] = artifacts;
	const { bob, carol } = await openAll(g);

	// Make-path routes don't apply to a mar.
	await expectStatus(
		await g.ctx.alice.request.post(`/api/plans/${planID}/make-step`, { data: { option: 'echo_present' } }),
		409,
	);

	// Bob destroys carol's one-line artifact.
	const marg = carolArt.marginalia.find((m) => !m.is_torn)!;
	await chooseOption(bob, OPT.break);
	await pickMarginalia(bob, "carol's artifact", marg.text);
	await bob.getByRole('button', { name: 'Submit choice' }).click();
	// Bob is done: he now sees the first player still owed, as a copy.
	await expectHeading(bob, /^Waiting\s+on\s+/);

	// Carol's own picker no longer offers it.
	await reloadTable(carol);
	await expect(carol.getByText('bob: broke')).toBeVisible();
	await chooseOption(carol, OPT.break);
	await expect(carol.locator('.card', { hasText: "bob's artifact" })).toBeVisible();
	await expect(carol.locator('.card', { hasText: "carol's artifact" })).toHaveCount(0);
	// A stale client is held to the same rule.
	await expectStatus(
		await g.ctx.carol.request.post(`/api/plans/${planID}/mar-choice`, {
			data: { choice: 'break_artifact', asset_id: carolArt.id, marginalia_id: marg.id },
		}),
		409,
	);
	// A break needs both ids and a real choice name.
	await expectStatus(
		await g.ctx.carol.request.post(`/api/plans/${planID}/mar-choice`, { data: { choice: 'break_artifact' } }),
		400,
	);
	await expectStatus(
		await g.ctx.carol.request.post(`/api/plans/${planID}/mar-choice`, { data: { choice: 'sack_the_archive' } }),
		400,
	);

	// Carol invokes alice's artifact instead, through the picker: the scene grows
	// by one, and the step is recorded against carol with that artifact.
	const aliceArt = await artifactOf(g, 'alice');
	await chooseOption(carol, OPT.invoke);
	await pickArtifact(carol, "alice's artifact");
	// Wait for the server's answer before reading the plan: until it lands, carol's
	// screen still says "Your move", so the heading alone can't tell us it's done.
	const [submit] = await Promise.all([
		carol.waitForResponse(
			(r) => r.request().method() === 'POST' && r.url().includes(`/api/plans/${planID}/mar-choice`),
		),
		carol.getByRole('button', { name: 'Submit choice' }).click(),
	]);
	expect(submit.status(), await submit.text()).toBe(200);
	await expectHeading(carol, /^(Waiting\s+on\s+|Your\s+move)/);
	const d = await chronicleData(g, planID);
	expect(d.invoked_artifact_ids).toContain(aliceArt.id);
	expect(d.steps?.find((x) => x.option === 'invoke_another')?.asset_id).toBe(aliceArt.id);
});

for (const outcome of ['make', 'mar'] as const) {
	test(`375px, ${outcome}: preparer, other player and bystander each see what is theirs`, async ({ browser }) => {
		const g = await seedCHGame(browser, PHONE);
		track(g.gameID);
		// Only bob's artifact is invoked, so carol is genuinely uninvolved: no
		// artifact of hers is in the scene, and she is neither preparer nor invoked.
		await rolledCH(g, ['bob'], outcome);
		const { alice, bob, carol } = await openAll(g);

		for (const p of [alice, bob, carol]) {
			await expect(p.getByText(outcome === 'make' ? 'Make options' : 'Mar options', { exact: true })).toBeVisible();
			await expect(p.getByText('Invoked artifacts')).toBeVisible();
			await expectNoHorizontalScroll(p);
		}
		// The waiting bar names the people who owe something, and not the others.
		if (outcome === 'make') {
			await expect(alice.getByRole('button', { name: 'Submit choice' })).toBeVisible();
			// Non-preparers see her screen as a copy: the controls greyed out, never live.
			for (const p of [bob, carol]) {
				await expectHeading(p, 'Waiting on alice. Choose a make option');
				const echo = p.getByRole('button', { name: OPT.echo, exact: true });
				await echo.click({ force: true });
				await expect(echo).toHaveAttribute('aria-pressed', 'false'); // a press on a copy picks nothing
				await expect(p.getByRole('button', { name: 'Submit choice' })).toBeDisabled(); // drawn greyed out, not dropped (round 16)
			}
		} else {
			// Everyone gets their own live picker.
			for (const p of [alice, bob, carol]) {
				await expect(p.getByRole('button', { name: OPT.echo, exact: true })).toBeEnabled();
			}
			await expect(alice.getByRole('button', { name: 'Wrap the scene' })).toBeDisabled();
		}
		// Tap targets: the option chips are at least 44px tall.
		const h = await alice.getByRole('button', { name: OPT.echo, exact: true }).boundingBox();
		expect(h!.height).toBeGreaterThanOrEqual(44);
	});
}

test('the auto-applied outcome reaches open panels live, without a reload', async ({ browser }) => {
	const g = await seedCHGame(browser, PHONE);
	track(g.gameID);
	await runScene(g);
	const planID = await prepareCH(g);
	await resolveCH(g, planID);
	const { alice, bob } = await openAll(g);
	const bobArt = await artifactOf(g, 'bob');
	const rollID = await castCH(g, planID, [bobArt.id]);
	await expect(bob.getByText('Invoked artifacts')).toBeVisible();
	await expectRollOpen(alice, bob);
	await forceCH(g, rollID, 'make');
	// No reload: the preparer's choices and the others' heading arrive live.
	await expect(alice.getByText('2 of 2 choices remaining')).toBeVisible();
	await expectHeading(bob, 'Waiting on alice. Choose a make option');
});

test("another player's mar choice reaches open panels and the clocks without a reload", async ({ browser }) => {
	const g = await seedCHGame(browser);
	track(g.gameID);
	const { planID } = await rolledCH(g, ['bob', 'carol'], 'mar');
	const { alice, carol } = await openAll(g);
	await expect(alice.getByText('Submitted so far')).toBeVisible();
	// Both pages' clocks name bob while he has still to choose.
	for (const p of [alice, carol]) await expect.poll(() => waitingOnNames(p)).toContain('bob');
	await expectStatus(
		await g.ctx.bob.request.post(`/api/plans/${planID}/mar-choice`, { data: { choice: 'echo_present' } }),
		200,
	);
	// bob has chosen, so the clocks must stop naming him and still name alice.
	for (const p of [alice, carol]) {
		await expect.poll(() => waitingOnNames(p)).not.toContain('bob');
	}
	await expect.poll(() => waitingOnNames(alice)).toContain('carol');
});

test("the Buffet's Mar tab says every player chooses, the preparer included", async ({ browser }) => {
	const { g } = await resolvingGame(browser, PHONE);
	const alice = await g.ctx.alice.newPage();
	await visitTable(alice, g.gameID);
	await alice.getByText('What can happen').click();
	await alice.getByRole('tab', { name: 'Mar', exact: true }).click();
	await expect(alice.getByText('Every player, the preparer included, chooses one of these instead')).toBeVisible();
	await expect(alice.getByText('Every OTHER player')).toHaveCount(0);
});

test('the Buffet words the take-control option as the player whose character it is deciding', async ({ browser }) => {
	const { g } = await resolvingGame(browser, PHONE);
	const alice = await g.ctx.alice.newPage();
	await visitTable(alice, g.gameID);
	await alice.getByText('What can happen').click();
	await expect(alice.getByText("decides how they act; if you can't agree, drop this option").first()).toBeVisible();
	await expect(alice.getByText("requires that player's consent")).toHaveCount(0);
	await expectNoHorizontalScroll(alice);
});

test('pre-roll: the piece has no "lower is better" note, and the scene field says it goes to the chat', async ({
	browser,
}) => {
	const { g } = await resolvingGame(browser, PHONE);
	const { alice } = await openAll(g);
	await expect(alice.locator('.piece')).toBeVisible();
	await expect(alice.locator('.plan-panel.resolving')).not.toContainText(/is\s+better/i);
	await expect(alice.getByText('Set the scene (this goes to the chat)')).toBeVisible();
	await alice.screenshot({ path: 'test-results/chronicle-preroll-375.png', fullPage: true });
});

test('make: with nothing invoked, "Break an invoked artifact" is disabled with a hint, and the summary is optional', async ({
	browser,
}) => {
	const g = await seedCHGame(browser, PHONE);
	track(g.gameID);
	const { planID } = await rolledCH(g, [], 'make');
	const { alice } = await openAll(g);

	const breakChip = alice.getByRole('button', { name: OPT.break, exact: true });
	await expect(breakChip).toHaveAttribute('aria-disabled', 'true');
	await expect(alice.getByText('Needs an invoked artifact that still has a marginalia to tear').first()).toBeVisible();
	// A tap does nothing: no picker opens.
	await breakChip.click({ force: true });
	await expect(alice.getByText('Invoked artifact to break')).toHaveCount(0);
	await expectNoHorizontalScroll(alice);
	await alice.screenshot({ path: 'test-results/chronicle-make-375.png', fullPage: true });

	// No summary typed: still submittable, as the server allows.
	await chooseOption(alice, OPT.echo);
	await expect(alice.getByText('(optional, you can expand in the chat)')).toBeVisible();
	await alice.getByRole('button', { name: 'Submit choice' }).click();
	await expect.poll(async () => (await chronicleData(g, planID)).make_choices_done ?? 0).toBe(1);
});

test("mar: with nothing invoked, break is unavailable with a hint; a bystander mirror's chips are not dimmed by it", async ({
	browser,
}) => {
	const g = await seedCHGame(browser, PHONE);
	track(g.gameID);
	await rolledCH(g, [], 'mar');
	const { alice, bob } = await openAll(g);
	for (const p of [alice, bob]) {
		await expect(p.getByRole('button', { name: OPT.break, exact: true })).toHaveAttribute('aria-disabled', 'true');
		await expect(p.getByText('Needs an invoked artifact that still has a marginalia to tear').first()).toBeVisible();
	}
	await bob.screenshot({ path: 'test-results/chronicle-mar-375.png', fullPage: true });
});

test("make: a bystander's mirrored chips are not dimmed by the unavailable-break rule", async ({ browser }) => {
	const g = await seedCHGame(browser, PHONE);
	track(g.gameID);
	await rolledCH(g, ['bob'], 'make');
	const { bob } = await openAll(g);
	const echo = bob.getByRole('button', { name: OPT.echo, exact: true });
	await expect(echo).toBeVisible();
	expect(await echo.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
});

test('make: a choice refused after the scene was wrapped elsewhere moves the heading on', async ({ browser }) => {
	const g = await seedCHGame(browser, PHONE);
	track(g.gameID);
	const { planID } = await rolledCH(g, ['bob', 'carol'], 'make');
	const alice = await g.ctx.alice.newPage();
	await flakyAnswers(alice, '.'); // no live event reaches her
	await visitTable(alice, g.gameID);
	await chooseOption(alice, OPT.echo);
	const submit = alice.getByRole('button', { name: 'Submit choice' });
	await expect(submit).toBeEnabled();

	// Both choices and the wrap happen on another device; her tap here is too late.
	for (const option of ['total_control', 'total_control']) {
		await expectStatus(await g.ctx.alice.request.post(`/api/plans/${planID}/make-step`, { data: { option } }), 200);
	}
	await expectStatus(await g.ctx.alice.request.post(`/api/plans/${planID}/complete`), 200);
	await relayNext(alice, /\/make-step$/);
	await submit.click();

	await expectWaitingOn(alice, ['bob'], 'alice');
	await expect(alice.getByText('choices remaining')).toHaveCount(0);
});

// The line is about the pick it was sent from: kept through a load that leaves that pick in front, gone once
// the load shows the pick landed and only its answer was lost.
test('make: a refusal stays through the load, and a lost last choice leaves no line over the wrap', async ({
	browser,
}) => {
	const g = await seedCHGame(browser, PHONE);
	track(g.gameID);
	const { planID } = await rolledCH(g, ['bob', 'carol'], 'make');
	const first = { data: { option: 'total_control' } };
	await expectStatus(await g.ctx.alice.request.post(`/api/plans/${planID}/make-step`, first), 200);
	const alice = await g.ctx.alice.newPage();
	await flakyAnswers(alice, '.'); // no live event reaches her
	await visitTable(alice, g.gameID);
	await chooseOption(alice, OPT.echo);
	const submit = alice.getByRole('button', { name: 'Submit choice' });
	await expect(submit).toBeEnabled();

	await answerNext(alice, /\/make-step$/, 409, 'not just yet');
	const loaded = alice.waitForResponse(/\/api\/tables\/\d+\/state$/);
	await submit.click();
	await loaded;
	await expect(submit).toBeEnabled(); // busy until the load is on the page
	await expect(alice.getByRole('alert').filter({ hasText: 'not just yet' })).toBeVisible();

	await loseNext(alice, /\/make-step$/);
	await submit.click();
	await expect(alice.getByRole('button', { name: 'Wrap the scene' })).toBeVisible();
	await expect(alice.getByRole('alert')).toHaveCount(0);
});
