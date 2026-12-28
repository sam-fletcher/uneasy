import {
	test,
	expect,
	request as pwRequest,
	type APIRequestContext,
	type BrowserContext,
	type Locator,
	type Page,
} from './fixtures';
import {
	cleanupGameAfterEach,
	expectHeading,
	openRecordTab,
	stepHeading,
	visitTable,
	reloadTable,
	serverHasCaughtUp,
} from './helpers';
import { E2E } from './baseUrl';
import * as sa from './helpers/seek_answers';
import * as H from './helpers/make_demands';

// What this spec is about comes after a roll, so the roll's sheet is closed as it gets in the way.
test.use({ passRollSheets: true });

// End-to-end for Seek Answers — specifically the "ask a player a question"
// sub-flow, which had the same soft-lock bug class as Propose Duel and
// Clandestinely Liaise: a two-sided step where one player's action wasn't
// pushed to the other, leaving the waiting party stuck on a stale panel.
//
// The question text lives in the plan's resolution_data. When the preparer
// asked, the handler only broadcast row_state — which the client uses solely
// to update the "Waiting On" bar, never to refetch the plan — so the target's
// answer/veto UI never appeared until a manual page reload. The fix has
// ask/veto/answer also broadcast plan.choice_applied (the standard cross-client
// "refetch this plan" nudge); this spec guards all three legs of that loop.
//
// As with the duel/liaise specs, the *setup* (prep, fast-forwarding the record
// to the plan's row, casting + resolving the dice, and committing the make/mar
// choice) is driven over the API — it isn't the subject and driving it through
// the UI would dwarf the part that matters. The interactive, bug-prone part —
// preparer asks → target answers/vetoes, each leg reaching the other side live
// with no reload — is driven entirely through the rendered panels for both
// players. Knowledge ranks are seeded so the target (bob) outranks the preparer
// (alice), which is what makes the first question vetoable.

interface PlanRow {
	id: number;
	plan_type: string;
	row_number: number | null;
	status: string;
}

interface RollRow {
	id: number;
	result: number | null;
	outcome: 'make' | 'mar' | null;
	stage?: string;
}

async function fetchSeekPlan(ctx: APIRequestContext, gameID: number): Promise<PlanRow> {
	const res = await ctx.get(`/api/tables/${gameID}/plans`);
	expect(res.ok(), `GET plans failed: ${await res.text()}`).toBeTruthy();
	const { plans } = (await res.json()) as { plans: PlanRow[] };
	const sa = plans.find((p) => p.plan_type === 'seek_answers');
	expect(sa, 'seek_answers plan not found').toBeTruthy();
	return sa!;
}

// The preparer's ask form and the "remaining" sub-flow steps render as plain
// .plan-form blocks (no .choices-section wrapper, unlike the duel's pickers),
// so scope by the step's header text.
function planForm(page: Page, header: string) {
	return page.locator('.plan-form', { hasText: header });
}

interface AssetRow {
	id: number;
	owner_id: number;
	asset_type: string;
	is_destroyed: boolean;
	marginalia: { id: number; is_torn: boolean }[];
}

/**
 * Break as many of the preparer's own resources as the mar penalty demands, so
 * CanComplete stops blocking. A no-op on a make (the required count is 0). Each
 * resource may only be flawed once, and the server caps the requirement at the
 * eligible count, so one pass over the list is always enough.
 */
async function dischargeMarSelfFlaws(ctx: APIRequestContext, gameID: number, planID: number) {
	const planRes = await ctx.get(`/api/plans/${planID}`);
	expect(planRes.ok(), `GET plan failed: ${await planRes.text()}`).toBeTruthy();
	const { plan, resolution_data } = (await planRes.json()) as {
		plan: { preparer_id: number };
		resolution_data?: { seek_answers?: { mar_self_flaws_required?: number } };
	};
	const required = resolution_data?.seek_answers?.mar_self_flaws_required ?? 0;
	if (required === 0) return;

	const assetsRes = await ctx.get(`/api/tables/${gameID}/assets`);
	expect(assetsRes.ok(), `GET assets failed: ${await assetsRes.text()}`).toBeTruthy();
	const { assets } = (await assetsRes.json()) as { assets: AssetRow[] };
	const own = assets.filter((a) => a.owner_id === plan.preparer_id && a.asset_type === 'resource' && !a.is_destroyed);
	expect(own.length, 'the mar penalty is capped at the eligible count').toBeGreaterThanOrEqual(required);

	for (let i = 0; i < required; i++) {
		const intact = (own[i].marginalia ?? []).find((m) => !m.is_torn);
		const res = await ctx.post(`/api/plans/${planID}/break-resource`, {
			// A blank resource names no marginalia — the break destroys it.
			data: { asset_id: own[i].id, marginalia_id: intact?.id ?? 0 },
		});
		expect(res.ok(), `self-flaw failed: ${await res.text()}`).toBeTruthy();
	}
}

const track = cleanupGameAfterEach();
H.cleanupAfterEach();

// Contexts are closed in an afterEach, so a failing assertion can't leak them.
const openContexts: BrowserContext[] = [];
test.afterEach(async () => {
	for (const c of openContexts.splice(0)) await c.close().catch(() => {});
});

test('seek answers: ask → veto → re-ask → answer each reach the other side live', async ({ browser }) => {
	// ── Seed a main_event game with alice (preparer) + bob (target) ──────────
	// The Seek Answers plan is seeded directly onto the current row so no
	// advance-row is needed: advancing fires the engrailed ranking update, which
	// (because alice holds a knowledge plan token) would promote alice to the top
	// of the knowledge track and defeat the rank setup below.
	//
	// Knowledge ranks: bob at rank 1, alice at rank 2 (lower number = higher
	// status), so bob outranks alice and may veto the first question. Difficulty
	// is alice's knowledge rank (2), but make/mar doesn't matter here — the option
	// list is identical and ask_question needs no asset target.
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const seedRes = await fixture.post('/api/dev/seed', {
		data: {
			phase: 'main_event',
			players: ['alice', 'bob'],
			current_row: 5,
			rankings: { knowledge: [1, 0] },
			plans: [{ preparer_idx: 0, plan_type: 'seek_answers', category: 'knowledge', row: 5, row_order: 0 }],
			// This spec asserts the blank-asset break branch (a resource with no
			// marginalia is destroyed outright), so it opts out of the seed's
			// default note. Everything else gets one, so break and tear
			// sub-flows have something to act on.
			starting_marginalia: false,
		},
	});
	expect(seedRes.ok(), `seed failed: ${await seedRes.text()}`).toBeTruthy();
	const { game_id } = await seedRes.json();
	track(game_id);
	await fixture.dispose();

	const aliceCtx = await browser.newContext({ baseURL: E2E });
	const bobCtx = await browser.newContext({ baseURL: E2E });
	openContexts.push(aliceCtx, bobCtx);
	await aliceCtx.request.post('/api/dev/login?username=alice');
	await bobCtx.request.post('/api/dev/login?username=bob');

	const planID = (await fetchSeekPlan(aliceCtx.request, game_id)).id;

	// ── Kick off resolution. Seek Answers opens the pre-roll step with no dice. ─
	const resolveRes = await aliceCtx.request.post(`/api/plans/${planID}/resolve`);
	expect(resolveRes.ok(), `resolve failed: ${await resolveRes.text()}`).toBeTruthy();

	// ── Pre-roll: alice restates her methods and casts the dice ──────────────
	const castRes = await aliceCtx.request.post(`/api/plans/${planID}/seek-cast-roll`, {
		data: { research: 'I cross-referenced the ledgers.', learned: 'The seal looks forged.' },
	});
	expect(castRes.ok(), `cast-roll failed: ${await castRes.text()}`).toBeTruthy();
	const { roll: castRoll } = (await castRes.json()) as { roll: RollRow };

	// Resolve the roll over the API. Skipping the difficulty vote advances to the
	// leverage stage and, when nothing is leverageable, short-circuits straight to
	// a resolved roll. If it's still open (leverage stage), both participants ready
	// up without committing; the last ready triggers auto-resolution server-side.
	const skipRes = await aliceCtx.request.post(`/api/rolls/${castRoll.id}/skip-vote`);
	expect(skipRes.ok(), `skip-vote failed: ${await skipRes.text()}`).toBeTruthy();

	const readActiveRoll = async (): Promise<RollRow> => {
		const res = await aliceCtx.request.get(`/api/tables/${game_id}/rolls/active`);
		expect(res.ok(), `get active roll failed: ${await res.text()}`).toBeTruthy();
		return (await res.json()).roll as RollRow;
	};

	let roll = await readActiveRoll();
	// Ready up any still-unready participant until the roll resolves. Readying the
	// last one auto-resolves server-side, so a participant whose ready lands after
	// resolution gets a harmless "not leverage stage" — tolerate it and stop.
	for (const ctx of [aliceCtx, bobCtx]) {
		if (roll.result != null) break;
		const readyRes = await ctx.request.post(`/api/rolls/${castRoll.id}/ready`, {
			data: { is_ready: true },
		});
		if (!readyRes.ok()) {
			expect(await readyRes.text(), `ready failed: ${await readyRes.text()}`).toContain('leverage stage');
		}
		roll = await readActiveRoll();
	}
	// result drives how many options must be picked (a 2-die roll yields 1 or 2
	// distinct faces); outcome must match the make-choice body.
	expect(roll?.result, 'roll did not resolve').toBeTruthy();
	const result = roll.result!;
	const outcome = roll.outcome!;

	// Commit exactly one ask_question pick; fill any remaining picks (result is
	// 1 or 2) with declare_truth so the only sub-flow left for the UI is the
	// question we're testing.
	const choices = ['ask_question', ...Array(result - 1).fill('declare_truth')];
	const mcRes = await aliceCtx.request.post(`/api/plans/${planID}/make-choice`, {
		data: { result: outcome, choices },
	});
	expect(mcRes.ok(), `make-choice failed: ${await mcRes.text()}`).toBeTruthy();
	for (let i = 0; i < result - 1; i++) {
		const dtRes = await aliceCtx.request.post(`/api/plans/${planID}/declare-truth`, {
			data: { text: `An incidental truth (${i + 1}).` },
		});
		expect(dtRes.ok(), `declare-truth failed: ${await dtRes.text()}`).toBeTruthy();
	}
	// The dice are real, so this can land on a mar — which owes alice
	// (difficulty − result) self-flaws on her own resources before the plan may
	// complete. Discharge them over the API too; only the question loop below is
	// the subject. Her seeded resources are blank, which is a valid break target
	// (breaking destroys them outright — DRAFT_PEERS_AND_BLANK_ASSETS_PLAN D3),
	// so break-resource is posted with no marginalia_id.
	await dischargeMarSelfFlaws(aliceCtx.request, game_id, planID);

	// ── Open both players' tables; the resolving Seek Answers panel renders ───
	const alice = await aliceCtx.newPage();
	const bob = await bobCtx.newPage();
	await Promise.all([visitTable(alice, game_id), visitTable(bob, game_id)]);

	// Alice sees the ask form; bob waits on her.
	const askForm = planForm(alice, 'Ask a player a question');
	await expect(askForm).toBeVisible({ timeout: 10_000 });

	// ── Leg 1: alice asks bob. The question must reach bob's open page live. ──
	const q1 = 'Where were you on the night of the masque?';
	await askForm.getByRole('button', { name: 'bob' }).click();
	await askForm.locator('textarea').fill(q1);
	await askForm.getByRole('button', { name: 'Ask question' }).click();

	// Bob's answer/veto panel appears without a reload (the core regression).
	await expect(bob.getByText('A question for you')).toBeVisible({ timeout: 10_000 });
	await expect(bob.getByText(q1)).toBeVisible();
	// `exact` to avoid matching the "Seek Answers" plan chip in the record rail.
	await expect(bob.getByRole('button', { name: 'Answer', exact: true })).toBeVisible();
	const vetoBtn = bob.getByRole('button', { name: 'Veto (ask another)' });
	await expect(vetoBtn).toBeVisible();
	// Alice's own panel flips to bob's screen, as a copy: his Answer button, greyed out and doing nothing.
	await expect(alice.getByRole('button', { name: 'Answer', exact: true })).toBeDisabled();

	// ── Leg 2: bob vetoes. Alice must be re-prompted to ask again, live. ─────
	await vetoBtn.click();
	const reaskForm = planForm(alice, 'Ask a player a question');
	await expect(reaskForm.getByText(/The\s+last\s+question\s+was\s+vetoed/)).toBeVisible({ timeout: 10_000 });

	// ── Leg 3: alice re-asks. The new question reaches bob live, and because
	//    the first formulation was already vetoed, this one is NOT vetoable. ──
	// The veto locks the target (book: "ask another in its stead"): the chip row
	// collapses to bob, pre-selected and not clickable, so there's nothing to pick.
	const bobChip = reaskForm.getByRole('button', { name: 'bob' });
	await expect(bobChip).toBeDisabled();
	await expect(reaskForm.getByRole('button', { name: /^(alice|bob|carol)$/ })).toHaveCount(1);
	const q2 = 'Then who carried your seal that night?';
	await reaskForm.locator('textarea').fill(q2);
	await reaskForm.getByRole('button', { name: 'Ask question' }).click();

	await expect(bob.getByText(q2)).toBeVisible({ timeout: 10_000 });
	const bobAnswer = bob.getByRole('button', { name: 'Answer', exact: true });
	await expect(bobAnswer).toBeVisible();
	await expect(bob.getByRole('button', { name: 'Veto (ask another)' })).toHaveCount(0);

	// ── Leg 4: bob answers. The answer was the last thing the plan owed, so it
	//    resolves itself live — alice is never handed a "Complete plan" button. ──
	await bob.getByPlaceholder('Answer the question…').fill('My steward, Crane — I never left the hall.');
	await bobAnswer.click();

	await expect
		.poll(async () => (await fetchSeekPlan(aliceCtx.request, game_id)).status, {
			timeout: 10_000,
		})
		.toBe('resolved');
	await expect(alice.locator('.plan-panel.resolving')).toHaveCount(0); // her page has heard
	await expect(alice.getByRole('button', { name: 'Complete plan' })).toHaveCount(0);
});

// ── What the 12-plan UX audit fixed in Seek Answers ──────────────────────────
//
//   - the Buffet ("What can happen") is previewable by everyone before any dice,
//     and its mar copy says what a mar costs the preparer: one of their own
//     resources broken per point the roll fell short (#29)
//   - the make/mar picks run on the shared Stepper: capped per option at its live
//     target count, the exact total enforced, 44px targets (#29, audit finding 3)
//   - a mar committed with no picks is still a committed choice: the wait moves
//     on to the self-flaw penalty instead of falling back to "choosing options" (#27)
//   - hidden information: a secret the preparer learns never reaches a bystander,
//     through any response, the log, the live WebSocket, or the rendered page
//
// Setup (seed, forcing the dice, the sub-flow steps) goes over the API; the
// subject is what each player *sees and can do* in the rendered panels.

const SECRET = 'The ledger was burned by the steward, not the fire.';
const MESSAGE = 'I trace the seal back through three years of ledgers.';

test('seek answers pre-roll: preparer narrates, others wait, the Buffet is previewable by a bystander', async ({
	browser,
}) => {
	const t = await sa.setUp(browser, track, openContexts);
	const { alice, bob, carol } = t;
	await sa.openTables(t);

	// ── Pre-roll: no dice yet. The preparer is asked, and the button says it opens the roll.
	// Everyone else sees her screen as a copy (the heading says whose move it is), and how hard the roll is. ──
	await expect(sa.methodsField(alice.page)).toBeVisible({ timeout: 10_000 });
	await expect(alice.page.getByRole('button', { name: 'Post & open the roll', exact: true })).toBeDisabled();
	await expect(alice.page.getByRole('button', { name: 'Submit', exact: true })).toHaveCount(0);
	for (const p of [alice, bob, carol]) {
		await expect(p.page.locator('.piece')).toHaveAttribute('data-track', 'knowledge');
	}
	for (const p of [bob, carol]) {
		await expect(stepHeading(p.page)).toHaveText('Waiting on alice. Describe what was learned', { timeout: 10_000 });
		// The actor's own form, greyed. The boxes are empty here because this seeded plan has no
		// preparation note and resolution has no live drafts.
		await expect(sa.methodsField(p.page)).toHaveValue('');
		await expect(sa.learnedField(p.page)).toHaveValue('');
		await expect(p.page.getByRole('button', { name: 'Post & open the roll', exact: true })).toBeDisabled();
	}

	// Both fields are needed: the research alone leaves the button shut.
	await sa.methodsField(alice.page).fill('Through the account books.');
	await expect(alice.page.getByRole('button', { name: 'Post & open the roll', exact: true })).toBeDisabled();

	// Only the preparer may cast the dice.
	const forged = await bob.ctx.request.post(`/api/plans/${t.planID}/seek-cast-roll`, {
		data: { research: 'x', learned: 'y' },
	});
	expect(forged.status(), 'only the preparer may cast').toBe(403);

	// ── The Buffet: collapsed by default, open to the bystander before any dice ──
	const toggle = carol.page.getByRole('button', { name: 'What can happen' });
	await expect(toggle).toBeVisible();
	await expect(toggle).toHaveAttribute('aria-expanded', 'false');
	await toggle.click();
	await expect(toggle).toHaveAttribute('aria-expanded', 'true');
	await expect(carol.page.getByText('Pick options equal to the dice result (repeatable):')).toBeVisible();
	for (const opt of Object.values(sa.OPT)) {
		await expect(carol.page.getByText(opt).first()).toBeVisible();
	}
	// The mar tab carries the cost: the preparer's own resources, one per point short.
	await carol.page.getByRole('tab', { name: 'Mar' }).click();
	await expect(
		carol.page.getByText(
			'the preparer also breaks one of their own resource assets for each point the roll fell short of the difficulty',
		),
	).toBeVisible();
	await expect(carol.page.getByRole('tab', { name: 'Mar' })).toHaveAttribute('aria-selected', 'true');

	// ── Alice casts from her panel; the narration reaches the log, the form goes away for all ──
	const roll = await sa.castFromUI(t, MESSAGE);
	expect(roll.result, 'dice are cast but not yet rolled out').toBeNull();
	for (const p of [alice, bob, carol]) {
		await expect(sa.methodsField(p.page)).toHaveCount(0, { timeout: 10_000 });
	}
	await expect
		.poll(async () => (await (await bob.ctx.request.get(`/api/tables/${t.gameID}/posts`)).text()).includes(MESSAGE), {
			timeout: 10_000,
		})
		.toBe(true);
	// A second cast is refused once the dice exist.
	const again = await alice.ctx.request.post(`/api/plans/${t.planID}/seek-cast-roll`, {
		data: { research: 'again', learned: 'again' },
	});
	expect(again.status()).toBe(409);
});

// The mar penalty's line. \s+, not a space: getByText(regex) reads the raw text, line breaks included, and
// Prettier wraps this sentence wherever it likes.
const marOwedLine = (whose: string) =>
	new RegExp(
		String.raw`After\s+this\s+step,\s+also\s+describe\s+a\s+flaw\s+in\s+\(break\)\s+\d+\s+of\s+${whose}\s+own\s+resource\s+assets`,
	);
// Alice reads "your"; a watcher's copy of her screen names her (design principle 10).
const MAR_OWED_LINE = marOwedLine('your');
const MAR_OWED_LINE_COPY = marOwedLine("alice's");

test('seek answers mar: Stepper picks, the bystander sees the committed state, and no secret reaches them', async ({
	browser,
}) => {
	const t = await sa.setUp(browser, track, openContexts);
	const { alice, bob, carol } = t;

	// Everything carol's open page receives over the WebSocket, so a secret leaked by a
	// broadcast is caught as well as one in a response.
	const carolFrames: string[] = [];
	carol.page.on('websocket', (ws) => ws.on('framereceived', (f) => carolFrames.push(String(f.payload))));
	await sa.openTables(t);
	// Wait for carol's socket to register before bob writes, or secret.created is
	// broadcast to no one and the bystander check passes vacuously.
	await expect.poll(() => carolFrames.some((f) => f.includes('presence.snapshot'))).toBe(true);

	const assets = await sa.listAssets(alice.ctx.request, t.gameID);
	const bobHolding = assets.find((a) => a.asset_type === 'holding' && a.name.startsWith('bob'))!;
	const bobResource = assets.find((a) => a.asset_type === 'resource' && a.name.startsWith('bob'))!;
	const aliceResource = assets.find((a) => a.asset_type === 'resource' && a.name.startsWith('alice'))!;
	const carolResource = assets.find((a) => a.asset_type === 'resource' && a.name.startsWith('carol'))!;

	// Bob writes a secret on his holding once every table is open, so the live event has
	// watchers. Existence is public; the text is not.
	const wrote = await bob.ctx.request.post(`/api/assets/${bobHolding.id}/secrets`, { data: { text: SECRET } });
	expect(wrote.ok(), `write secret: ${await wrote.text()}`).toBeTruthy();

	const roll = await sa.castFromUI(t, MESSAGE);
	expect(roll.difficulty).toBeGreaterThanOrEqual(3);
	// A mar at result 2: two picks, and the preparer owes (difficulty − 2) self-flaws.
	await sa.forceRoll(alice.ctx.request, roll.id, { outcome: 'mar', result: 2 });

	await expect(alice.page.getByText('choose exactly 2')).toBeVisible({ timeout: 10_000 });
	// The line gives the number owed: the shortfall, capped by the resources she can still flaw.
	await expect(alice.page.getByText(MAR_OWED_LINE)).toBeVisible();
	// Bystanders see her own screen as a copy: the same options, and a press on one does nothing.
	for (const p of [bob, carol]) {
		await expect(stepHeading(p.page)).toHaveText('Waiting on alice. Choose the options', { timeout: 10_000 });
		await expect(p.page.getByRole('button', { name: 'Apply choices' })).toBeDisabled(); // drawn greyed out, not dropped (round 16)
		const declareMore = sa.more(p.page, sa.OPT.declareTruth);
		const declareCount = p.page.locator('.stepper-row', { has: declareMore }).locator('.stepper-count');
		const declareBefore = await declareCount.textContent();
		await declareMore.click({ force: true });
		await expect(declareCount).toHaveText(declareBefore!); // a press on a copy counts nothing
		await expect(p.page.getByRole('button', { name: 'Apply choices' })).toBeDisabled();
		await expect(p.page.getByText(MAR_OWED_LINE_COPY)).toBeVisible();
	}

	// ── The shared Stepper: capped per option, exact total, 44px targets ──
	const a = alice.page;
	const apply = a.getByRole('button', { name: 'Apply choices' });
	const total = a.locator('.choices-note', { hasText: 'Total picks:' });
	await expect(apply).toBeDisabled();
	await expect(total).toContainText('0 / 2');
	const box = await sa.more(a, sa.OPT.declareTruth).boundingBox();
	expect(box!.width).toBeGreaterThanOrEqual(44);
	expect(box!.height).toBeGreaterThanOrEqual(44);

	// Only bob's holding carries a secret alice can't read, so "learn the secrets" has one
	// target; a second pick is shut with the reason, though the budget has room.
	await sa.more(a, sa.OPT.revealSecret).click();
	await expect(total).toContainText('1 / 2');
	await expect(sa.more(a, sa.OPT.revealSecret)).toBeDisabled();
	await expect(a.getByText('all targets picked')).toBeVisible();
	await expect(apply).toBeDisabled();
	// A declare-truth is uncapped, so it can fill the budget; then every + shuts.
	await sa.more(a, sa.OPT.declareTruth).click();
	await expect(total).toContainText('2 / 2');
	await expect(sa.more(a, sa.OPT.declareTruth)).toBeDisabled();
	await expect(sa.more(a, sa.OPT.askQuestion)).toBeDisabled();
	await expect(apply).toBeEnabled();
	// Stepping down reopens it, and swapping a pick for another keeps the total exact.
	await sa.fewer(a, sa.OPT.declareTruth).click();
	await expect(total).toContainText('1 / 2');
	await expect(apply).toBeDisabled();
	// Breaking a resource has two targets (bob's and carol's: never the preparer's own on a mar).
	await sa.more(a, sa.OPT.breakResource).click();
	await expect(total).toContainText('2 / 2');
	await expect(apply).toBeEnabled();

	await apply.click();

	// ── Committed: the picks persist in the panel for every viewer; the wait moves on ──
	// "Choices applied:" exists only once the commit is made (the greyed picker never shows it).
	for (const p of [alice, bob, carol]) {
		const applied = p.page.locator('.choices-summary', { hasText: 'Choices applied:' });
		await expect(applied).toBeVisible({ timeout: 10_000 });
		await expect(applied.getByText(`${sa.OPT.revealSecret} × 1`)).toBeVisible();
		await expect(applied.getByText(`${sa.OPT.breakResource} × 1`)).toBeVisible();
		await expect(p.page.locator('.choices-note', { hasText: 'Total picks:' })).toHaveCount(0);
	}
	for (const p of [bob, carol]) {
		// Two kinds of pick are owed at once, so the heading names what they share.
		await expect(stepHeading(p.page)).toHaveText('Waiting on alice. Carry out the picks');
		await expect(p.page.getByRole('button', { name: 'Apply choices' })).toHaveCount(0);
		await expect(p.page.getByRole('button', { name: 'Reveal secrets' })).toBeDisabled(); // alice's sub-flow, as a copy
	}
	await expect(alice.page.getByRole('button', { name: 'Reveal secrets' })).toBeVisible();
	const plan = await sa.getPlan(alice.ctx.request, t.planID);
	// Alice owns one resource, so a penalty of (difficulty − 2) is capped at one (ruled: correct as built).
	expect(
		plan.resolution_data?.seek_answers?.mar_self_flaws_required,
		'penalty capped at the one eligible resource',
	).toBe(Math.min(roll.difficulty - 2, 1));

	// ── The steps, in the order the panel lists them ──
	const reveal = await alice.ctx.request.post(`/api/plans/${t.planID}/reveal-secret`, {
		data: { asset_id: bobHolding.id },
	});
	expect(reveal.ok(), `reveal-secret: ${await reveal.text()}`).toBeTruthy();
	// Learned by alice: she can read it now, and the table is told which asset, not what.
	await expect
		.poll(async () => (await alice.ctx.request.get(`/api/assets/${bobHolding.id}/secrets`)).text(), { timeout: 10_000 })
		.toContain(SECRET);
	const brk = await alice.ctx.request.post(`/api/plans/${t.planID}/break-resource`, {
		data: { asset_id: bobResource.id, marginalia_id: bobResource.marginalia[0].id },
	});
	expect(brk.ok(), `break-resource: ${await brk.text()}`).toBeTruthy();

	// A bystander's open panel hears about these steps live: the "Resolved so far" list
	// names the asset to every viewer, and never what was written under it.
	for (const p of [bob, carol]) {
		const list = p.page.locator('.resolved-so-far');
		await expect(list.getByText("Learned the secrets of bob's holding")).toBeVisible({ timeout: 10_000 });
		// The destroyed resource stays in the live asset list (flagged), so the line
		// names it, as a reload does.
		await expect(list.getByText(`Broke ${bobResource.name}`)).toBeVisible();
	}

	// The penalty is the one thing left owed: not resolved, alice is the one waited on.
	expect(await sa.planStatus(alice.ctx.request, t.planID)).toBe('resolving');
	await expect(stepHeading(carol.page)).toHaveText('Waiting on alice. Pay the mar penalty');
	await expect(a.getByText('Describe a flaw in your own resource assets')).toBeVisible();
	await expect(a.getByText(`The plan marred by ${roll.difficulty - 2}`)).toBeVisible();
	const pen = await alice.ctx.request.post(`/api/plans/${t.planID}/break-resource`, {
		data: { asset_id: aliceResource.id, marginalia_id: aliceResource.marginalia[0].id },
	});
	expect(pen.ok(), `penalty: ${await pen.text()}`).toBeTruthy();

	// Nothing else is owed: the plan resolves itself, with no "Complete plan" to click.
	await expect.poll(() => sa.planStatus(alice.ctx.request, t.planID), { timeout: 10_000 }).toBe('resolved');
	await expect(alice.page.locator('.plan-panel.resolving')).toHaveCount(0); // her page has heard
	await expect(alice.page.getByRole('button', { name: 'Complete plan' })).toHaveCount(0);
	const after = await sa.listAssets(alice.ctx.request, t.gameID);
	const broken = (id: number) => {
		const x = after.find((y) => y.id === id)!;
		return x.is_destroyed || x.marginalia[0].is_torn;
	};
	expect(broken(bobResource.id), "bob's resource broken").toBe(true);
	expect(broken(aliceResource.id), "alice's own resource broken").toBe(true);
	expect(broken(carolResource.id), "carol's resource, never picked, is untouched").toBe(false);

	// ── Hidden information ──
	const aliceSees = await sa.everythingVisibleTo(alice.ctx.request, t, [bobHolding.id]);
	expect(aliceSees.includes(SECRET), 'the learner reads the secret').toBe(true);
	const carolSees = await sa.everythingVisibleTo(carol.ctx.request, t, [bobHolding.id]);
	await serverHasCaughtUp(carolFrames, carol.ctx.request, t.gameID); // everything pushed to her is in
	// The leak paths were exercised: the secret's creation and the grant to alice both
	// went out over carol's socket, as events without the text.
	expect(
		carolFrames.some((f) => f.includes('secret.created')),
		'secret.created reached carol',
	).toBe(true);
	expect(
		carolFrames.some((f) => f.includes('secret.visibility_grant')),
		'the grant reached carol',
	).toBe(true);
	// carol may read the secrets endpoint but gets none: the exact status and an empty list.
	const carolRead = await carol.ctx.request.get(`/api/assets/${bobHolding.id}/secrets`);
	expect(carolRead.status()).toBe(200);
	expect((await carolRead.json()).secrets).toEqual([]);
	// (booleans, so a failure doesn't dump every response into the report)
	expect(carolFrames.join('\n').includes(SECRET), 'secret text broadcast to a bystander').toBe(false);
	expect(carolSees.includes(SECRET), 'secret text reached a bystander').toBe(false);
	expect(carolSees, "the secret's existence is public").toContain('"secret_count":1');
	await reloadTable(carol.page);
	// The reloaded Where picker lists the asset that carries the secret: its glyph before the
	// name, then its intact-note count ("1"). The picker passes no known-secret count, so it
	// draws no secret eye; existence is checked on the secrets API above.
	// The glyph-first order is the one asset card (ca99a875, PR #225), which replaced the old name-first row.
	await expect(carol.page.getByRole('button', { name: "Holding bob's holding 1" })).toBeVisible({ timeout: 10_000 });
	// Secret text is only drawn inside an opened card, so open the one that holds it: she is told there is one.
	await carol.page.getByRole('button', { name: /^View bob's retinue/ }).click();
	const bobsRetinue = carol.page.getByRole('dialog');
	await bobsRetinue.locator('.card button.header', { hasText: "bob's holding" }).click();
	await expect(bobsRetinue).toContainText(/1\s+secret,\s+hidden\s+from\s+you/);
	expect((await carol.page.content()).includes(SECRET), "secret text rendered in a bystander's page").toBe(false);
	// The log tells the table what happened to the board, never what was written.
	const posts = await (await carol.ctx.request.get(`/api/tables/${t.gameID}/posts`)).text();
	expect(posts).toContain('Seek Answers marred');
	expect(posts).toContain('learned the secrets of');
});

test('seek answers mar: a zero-pick commit is a committed choice, so the wait moves to the self-flaw', async ({
	browser,
}) => {
	const t = await sa.setUp(browser, track, openContexts);
	const { alice, bob, carol } = t;
	await sa.openTables(t);

	const roll = await sa.castFromUI(t, MESSAGE);
	await sa.forceRoll(alice.ctx.request, roll.id, { outcome: 'mar', result: 1 });
	await expect(alice.page.getByText('choose exactly 1')).toBeVisible({ timeout: 10_000 });
	for (const p of [bob, carol]) {
		await expect(stepHeading(p.page)).toHaveText('Waiting on alice. Choose the options', { timeout: 10_000 });
	}
	const aliceID = (await sa.getPlan(alice.ctx.request, t.planID)).plan.preparer_id;

	// A hand-built commit with nothing picked (the picker never offers one).
	const res = await alice.ctx.request.post(`/api/plans/${t.planID}/make-choice`, {
		data: { result: 'mar', choices: [] },
	});
	expect(res.ok(), `zero-pick commit: ${await res.text()}`).toBeTruthy();

	// The choice is recorded though it lists nothing, and the penalty is still owed:
	// the plan stays open with alice, and only alice, waited on. (difficulty − 1 is owed;
	// alice has a single resource, so it is capped at one.)
	const body = await sa.getPlan(alice.ctx.request, t.planID);
	expect(body.resolution_data?.choice_submitted).toBe(true);
	expect(body.resolution_data?.make_mar_choices ?? []).toHaveLength(0);
	expect(body.plan.status).toBe('resolving');
	expect(body.resolution_data?.seek_answers?.mar_self_flaws_required).toBe(1);
	await expect
		.poll(() => sa.actingIDs(bob.ctx.request, t.gameID), { timeout: 10_000 })
		.toMatchObject({ ids: [aliceID] });

	// Discharging the penalty is then the last thing owed, and the plan resolves on it. That
	// only happens because the commit counts (a plan whose choice is not committed is never closed).
	const assets = await sa.listAssets(alice.ctx.request, t.gameID);
	const mine = assets.find((a) => a.asset_type === 'resource' && a.name.startsWith('alice'))!;
	const pen = await alice.ctx.request.post(`/api/plans/${t.planID}/break-resource`, {
		data: { asset_id: mine.id, marginalia_id: mine.marginalia[0].id },
	});
	expect(pen.ok(), `penalty: ${await pen.text()}`).toBeTruthy();
	await expect.poll(() => sa.planStatus(alice.ctx.request, t.planID), { timeout: 10_000 }).toBe('resolved');
});

test('seek answers make: a question and its answer are told to the whole table, live, not just the target', async ({
	browser,
}) => {
	// Unlike a secret, a question's answer is public by design: the log and the panel's
	// "Resolved so far" give it to every viewer. The bystander's open page hears the
	// question when it is asked (plan.choice_applied) and the answer when it lands.
	const t = await sa.setUp(browser, track, openContexts, [0, 1, 2]);
	const { alice, bob, carol } = t;
	await sa.openTables(t);
	const roll = await sa.castFromUI(t, MESSAGE);
	await sa.forceRoll(alice.ctx.request, roll.id, { outcome: 'make', result: 2 });
	await expect(alice.page.getByText('choose exactly 2')).toBeVisible({ timeout: 10_000 });
	const commit = await alice.ctx.request.post(`/api/plans/${t.planID}/make-choice`, {
		data: { result: 'make', choices: ['declare_truth', 'ask_question'] },
	});
	expect(commit.ok(), `commit: ${await commit.text()}`).toBeTruthy();
	const Q = 'Who paid for the forged seal?';
	const A = "The treasurer, out of the orphans' fund.";
	const ask = await alice.ctx.request.post(`/api/plans/${t.planID}/ask-question`, {
		data: { target_id: t.ids.bob, question: Q },
	});
	expect(ask.ok(), `ask: ${await ask.text()}`).toBeTruthy();
	// The question pauses the plan: the game waits on one step at a time, so only bob is owed, and
	// alice's declared truth waits behind his answer (RULINGS, Seek Answers).
	await expect(stepHeading(carol.page)).toHaveText('Waiting on bob. Answer the question', { timeout: 10_000 });
	await expect(stepHeading(alice.page)).toHaveText('Waiting on bob. Answer the question');
	await expect(stepHeading(bob.page)).toHaveText(/^Your\s+move(?:\s+·\s+also\s+.+)?\.\s+Answer\s+the\s+question$/);
	await expect(alice.page.getByPlaceholder('Declare something true about the world…')).toHaveCount(0);
	const early = await alice.ctx.request.post(`/api/plans/${t.planID}/declare-truth`, {
		data: { text: 'The seal is warm.' },
	});
	expect(early.status()).toBe(409);
	expect(await early.text()).toContain('a question is out');
	await expect(carol.page.getByText(Q)).toBeVisible();
	await expect(carol.page.getByRole('button', { name: 'Answer', exact: true })).toBeDisabled(); // bob's screen, as a copy
	await expect(bob.page.getByRole('button', { name: 'Answer', exact: true })).toBeVisible({ timeout: 10_000 });
	// Bob ranks below alice on knowledge here, so he has no veto: not offered, and refused.
	await expect(bob.page.getByRole('button', { name: 'Veto (ask another)' })).toHaveCount(0);
	const veto = await bob.ctx.request.post(`/api/plans/${t.planID}/veto-question`);
	expect(veto.status()).toBe(409);

	// Nobody but the target may answer.
	const wrong = await carol.ctx.request.post(`/api/plans/${t.planID}/answer-question`, { data: { answer: 'me' } });
	expect(wrong.status()).toBe(403);
	const ans = await bob.ctx.request.post(`/api/plans/${t.planID}/answer-question`, { data: { answer: A } });
	expect(ans.ok(), `answer: ${await ans.text()}`).toBeTruthy();
	// Answered: alice's truth is owed again, and then the plan is done.
	await expect(stepHeading(carol.page)).toHaveText('Waiting on alice. Declare a truth', { timeout: 10_000 });
	const dt = await alice.ctx.request.post(`/api/plans/${t.planID}/declare-truth`, {
		data: { text: 'The seal is warm.' },
	});
	expect(dt.ok(), `declare-truth: ${await dt.text()}`).toBeTruthy();

	await expect.poll(() => sa.planStatus(alice.ctx.request, t.planID), { timeout: 10_000 }).toBe('resolved');
	await expect
		.poll(async () => (await (await carol.ctx.request.get(`/api/tables/${t.gameID}/posts`)).text()).includes(A), {
			timeout: 10_000,
		})
		.toBe(true);
});

// Owner's ruling, 2026-12-13: a truth known to the table, what the preparer learned before the roll
// included, is listed on the Public Record's Rumors tab under its own heading, and lights that
// tab's dot for everyone but whoever wrote it.
test('seek answers make: a truth and an answer join the Rumors tab live, new to everyone but the writer', async ({
	browser,
}) => {
	const t = await sa.setUp(browser, track, openContexts, [0, 1, 2]);
	const { alice, bob, carol } = t;
	await sa.openTables(t);
	// What the preparer learns is a truth too, so that field, and not the research's, carries the
	// record's link.
	const record = alice.page.locator('.pre-roll [data-record-peek]');
	await expect(record).toHaveCount(1, { timeout: 10_000 });
	const top = async (l: Locator) => (await l.boundingBox())!.y;
	expect(await top(record)).toBeGreaterThan(await top(sa.learnedField(alice.page)));
	const roll = await sa.castFromUI(t, MESSAGE);
	await sa.forceRoll(alice.ctx.request, roll.id, { outcome: 'make', result: 2 });
	await expect(alice.page.getByText('choose exactly 2')).toBeVisible({ timeout: 10_000 });
	const commit = await alice.ctx.request.post(`/api/plans/${t.planID}/make-choice`, {
		data: { result: 'make', choices: ['declare_truth', 'ask_question'] },
	});
	expect(commit.ok(), `commit: ${await commit.text()}`).toBeTruthy();

	const chipDot = (page: Page) =>
		page
			.getByRole('navigation', { name: 'Public Record' })
			.getByRole('button', { name: /Rumors/ })
			.getByRole('img', { name: 'new rumors' });
	const entries = (page: Page) => page.locator('.laws-rumors .lr-item');
	const truths = (page: Page) => page.locator('.laws-rumors section[aria-label="Truths"] .lr-item');
	// Everyone reads the seeded rumor first, so any dot from here on is a truth's.
	for (const p of [alice, bob, carol]) {
		await openRecordTab(p.page, 'Rumors');
		await expect(entries(p.page).first()).toBeVisible();
		await expect(truths(p.page)).toContainText([MESSAGE]); // the cast's truth is in, and read with it
		await openRecordTab(p.page, 'Events');
		await expect(chipDot(p.page)).toHaveCount(0);
	}

	// Alice hears her own truth and asks for her marker again, which has moved with it.
	const reread = alice.page.waitForResponse((r) => r.url().endsWith('/rumors') && r.request().method() === 'GET');
	const dt = await alice.ctx.request.post(`/api/plans/${t.planID}/declare-truth`, {
		data: { text: 'The seal is warm.' },
	});
	expect(dt.ok(), `declare-truth: ${await dt.text()}`).toBeTruthy();
	await expect(chipDot(carol.page)).toBeVisible({ timeout: 10_000 });
	await reread;
	await expect(chipDot(alice.page)).toHaveCount(0);
	await openRecordTab(carol.page, 'Rumors');
	await expect(truths(carol.page)).toContainText([MESSAGE, 'The seal is warm.']);
	await expect(truths(carol.page).first()).toContainText(/Learned\s+by\s*alice\s*on\s+Row\s+\d+/);
	// The group is headed by a gold sub-heading with its own total beside it and no "?" (the capitals are
	// the recipe's). One rumor and two truths, so neither total can pass for the other.
	const heading = carol.page.locator('.laws-rumors section[aria-label="Truths"] h4.sub-heading');
	await expect(heading).toHaveText('Truths');
	await expect(heading).toHaveCSS('text-transform', 'uppercase');
	await expect(carol.page.locator('.laws-rumors section[aria-label="Truths"] .lr-group-count')).toHaveText('2');
	await expect(carol.page.locator('.laws-rumors section[aria-label="Rumors"] .record-heading .count')).toHaveText('1');
	await expect(truths(carol.page).last().getByRole('img', { name: 'new' })).toBeVisible();
	await openRecordTab(carol.page, 'Events');
	await expect(chipDot(carol.page)).toHaveCount(0);

	const ask = await alice.ctx.request.post(`/api/plans/${t.planID}/ask-question`, {
		data: { target_id: t.ids.bob, question: 'Who paid for the forged seal?' },
	});
	expect(ask.ok(), `ask: ${await ask.text()}`).toBeTruthy();
	await openRecordTab(bob.page, 'Rumors');
	const ans = await bob.ctx.request.post(`/api/plans/${t.planID}/answer-question`, {
		data: { answer: 'The treasurer.' },
	});
	expect(ans.ok(), `answer: ${await ans.text()}`).toBeTruthy();
	// The answer is new to the asker.
	await expect(chipDot(alice.page)).toBeVisible({ timeout: 10_000 });
	await openRecordTab(alice.page, 'Rumors');
	await expect(entries(alice.page).last()).toContainText('Who paid for the forged seal? — The treasurer.');
	// It survives a reload: the state load carries the truths too.
	await reloadTable(carol.page);
	await openRecordTab(carol.page, 'Rumors');
	await expect(truths(carol.page)).toHaveCount(3);
	await expect(carol.page.locator('.laws-rumors section[aria-label="Truths"] .lr-group-count')).toHaveText('3');

	// Each may edit what they typed and no more: alice what she learned and declared, bob his answer,
	// whose button reached his open page with it, and carol nothing.
	const editable = (page: Page) =>
		truths(page).filter({ has: page.getByRole('button', { name: 'Edit', exact: true }) });
	await expect(editable(alice.page)).toHaveText([/I\s+trace\s+the\s+seal/, /The\s+seal\s+is\s+warm\./]);
	await expect(editable(bob.page)).toHaveText([/The\s+treasurer\./]);
	await expect(editable(carol.page)).toHaveCount(0);

	// An answer is rewritten under its question, and the truth keeps its place.
	const answer = truths(bob.page).last();
	await answer.getByRole('button', { name: 'Edit' }).click();
	const field = answer.getByRole('textbox', { name: 'Truth text' });
	await expect(field).toHaveValue('The treasurer.');
	await expect(answer).toContainText('Who paid for the forged seal?');
	await field.fill('The chancellor.');
	await answer.getByRole('button', { name: 'Save' }).click();
	await expect(field).toHaveCount(0);
	await expect(truths(carol.page)).toContainText([MESSAGE, 'The seal is warm.', 'The chancellor.']);
	await expect(truths(carol.page).last().getByRole('img', { name: 'new' })).toBeVisible();
	await expect(answer).toContainText('The chancellor.'); // the socket has brought bob his own edit back
	await expect(answer.getByRole('img', { name: 'new' })).toHaveCount(0);
});

test('seek answers make: a pick with no valid target is carried by the forfeit hatch, and the plan resolves', async ({
	browser,
}) => {
	// No asset at this table holds a secret, so "learn the secrets" has nothing to act on. The
	// picker shuts that option ("no valid targets"); a stale client can still commit it, and
	// then the step offers the way out instead of wedging the row.
	const t = await sa.setUp(browser, track, openContexts, [0, 1, 2]);
	const { alice, carol } = t;
	await sa.openTables(t);
	const roll = await sa.castFromUI(t, MESSAGE);
	await sa.forceRoll(alice.ctx.request, roll.id, { outcome: 'make', result: 2 });
	await expect(alice.page.getByText('choose exactly 2')).toBeVisible({ timeout: 10_000 });
	await expect(sa.more(alice.page, sa.OPT.revealSecret)).toBeDisabled();
	await expect(alice.page.getByText('no valid targets')).toBeVisible();
	// A make owes no flaw, so the picks say nothing about one.
	await expect(alice.page.getByText(/also\s+describe\s+a\s+flaw/)).toHaveCount(0);

	const commit = await alice.ctx.request.post(`/api/plans/${t.planID}/make-choice`, {
		data: { result: 'make', choices: ['reveal_secret', 'reveal_secret'] },
	});
	expect(commit.ok(), `commit: ${await commit.text()}`).toBeTruthy();

	// The empty picker says why, and the note says what that means for the pick: once each.
	await expect(alice.page.getByText("No asset's secrets remain to learn.")).toBeVisible({ timeout: 10_000 });
	await expect(alice.page.getByText('This pick has no valid target.')).toBeVisible();
	await expect(stepHeading(carol.page)).toHaveText("Waiting on alice. Learn an asset's secrets", { timeout: 10_000 });
	// carol sees alice's own screen as a copy; pressing her Skip does nothing (the plan stays resolving below).
	await carol.page.getByRole('button', { name: 'Skip — no valid targets' }).click({ force: true });
	expect(await sa.planStatus(alice.ctx.request, t.planID)).toBe('resolving');
	// Only the preparer may forfeit.
	const stolen = await carol.ctx.request.post(`/api/plans/${t.planID}/seek-forfeit-step`, {
		data: { step: 'reveal_secret' },
	});
	expect(stolen.status()).toBe(403);
	await alice.page.getByRole('button', { name: 'Skip — no valid targets' }).click();
	await expect.poll(() => sa.planStatus(alice.ctx.request, t.planID), { timeout: 10_000 }).toBe('resolved');
});

// A zero-pick commit still counts as "choices made" (the server's committed marker, not the
// picked options), so the panel moves on to the self-flaw penalty instead of reverting.
test('seek answers mar: after a zero-pick commit the panels move on to the self-flaw', async ({ browser }) => {
	const t = await sa.setUp(browser, track, openContexts);
	const { alice, bob, carol } = t;
	await sa.openTables(t);
	const roll = await sa.castFromUI(t, MESSAGE);
	await sa.forceRoll(alice.ctx.request, roll.id, { outcome: 'mar', result: 1 });
	await expect(alice.page.getByText('choose exactly 1')).toBeVisible({ timeout: 10_000 });
	const res = await alice.ctx.request.post(`/api/plans/${t.planID}/make-choice`, {
		data: { result: 'mar', choices: [] },
	});
	expect(res.ok(), `zero-pick commit: ${await res.text()}`).toBeTruthy();

	await expect(alice.page.getByText('Describe a flaw in your own resource assets')).toBeVisible({ timeout: 10_000 });
	for (const p of [bob, carol]) {
		await expect(stepHeading(p.page)).toHaveText('Waiting on alice. Pay the mar penalty', { timeout: 10_000 });
	}
});

/** Pays alice's one-resource mar penalty from her own screen: tear the note, press Break. */
async function breakOwnResource(t: sa.Table) {
	const { page } = t.alice;
	const mine = (await sa.listAssets(t.alice.ctx.request, t.gameID)).find(
		(a) => a.asset_type === 'resource' && a.owner_id === t.ids.alice,
	)!;
	await page
		.locator('.card', { hasText: mine.name })
		.locator('li', { hasText: mine.marginalia[0].text })
		.getByRole('checkbox')
		.click();
	await page.getByRole('button', { name: 'Break your resource' }).click();
	await expect.poll(() => sa.planStatus(t.alice.ctx.request, t.planID), { timeout: 10_000 }).toBe('resolved');
	await expect(page.locator('.plan-panel.resolving')).toHaveCount(0); // her page has heard
}

// Every die cancelled: a result of 0 owes no options (p.53), so there is nothing to choose and the
// mar penalty is the next step.
test('seek answers mar: a roll of 0 goes straight to the self-flaw, and the plan ends from the screen', async ({
	browser,
}) => {
	const t = await sa.setUp(browser, track, openContexts);
	const { alice, bob, carol } = t;
	await sa.openTables(t);
	const roll = await sa.castFromUI(t, MESSAGE);
	await sa.forceRollToZero(t, roll.id);

	await expect(alice.page.getByText('Describe a flaw in your own resource assets')).toBeVisible({ timeout: 10_000 });
	await expect(alice.page.getByRole('button', { name: 'Apply choices' })).toHaveCount(0);
	for (const p of [bob, carol]) {
		await expect(stepHeading(p.page)).toHaveText('Waiting on alice. Pay the mar penalty', { timeout: 10_000 });
	}
	expect((await sa.actingIDs(bob.ctx.request, t.gameID)).ids).toEqual([t.ids.alice]);
	await breakOwnResource(t);
});

// The same roll settled by a server that left the picker to the player, so the choice was never
// recorded: its button works, and says there is nothing to pick.
test('seek answers mar: a game parked at the picker with a result of 0 gets out from the screen', async ({
	browser,
}) => {
	const t = await sa.setUp(browser, track, openContexts);
	const { alice, bob } = t;
	await sa.openTables(t);
	const roll = await sa.castFromUI(t, MESSAGE);
	await sa.forceRollToZero(t, roll.id);
	const forgot = await alice.ctx.request.post('/api/dev/forget-choice', { data: { plan_id: t.planID } });
	expect(forgot.ok(), `forget-choice: ${await forgot.text()}`).toBeTruthy();

	const none = 'The result is 0, so there are no options to pick.';
	await expect(alice.page.getByText(none)).toBeVisible({ timeout: 10_000 });
	await expect(alice.page.locator('.stepper-row')).toHaveCount(0);
	await expect(bob.page.getByText(none)).toBeVisible({ timeout: 10_000 });
	await expect(bob.page.getByRole('button', { name: 'Skip — nothing to pick' })).toBeDisabled();

	await alice.page.getByRole('button', { name: 'Skip — nothing to pick' }).click();
	await expect(alice.page.getByText('Describe a flaw in your own resource assets')).toBeVisible({ timeout: 10_000 });
	await breakOwnResource(t);
});

// make-choice before the pre-roll step is done is refused with a 409, like Spread Propaganda
// (it used to commit a make with no dice, and 500 on a mar).
test('seek answers pre-roll: a choice before the dice are cast is refused with a 4xx', async ({ browser }) => {
	const t = await sa.setUp(browser, track, openContexts);
	const mar = await t.alice.ctx.request.post(`/api/plans/${t.planID}/make-choice`, {
		data: { result: 'mar', choices: ['declare_truth'] },
	});
	expect(mar.status(), 'a mar before the pre-roll').toBe(409);
	const make = await t.alice.ctx.request.post(`/api/plans/${t.planID}/make-choice`, {
		data: { result: 'make', choices: ['declare_truth'] },
	});
	expect(make.status(), 'a make before the pre-roll').toBe(409);
});

// break-resource, reveal-secret and declare-truth save their progress; a bystander
// sees each step land live, with no reload.
test('seek answers make: a bystander sees each step land live, with no reload', async ({ browser }) => {
	const t = await sa.setUp(browser, track, openContexts, [0, 1, 2]);
	const { alice, carol } = t;
	await sa.openTables(t);
	const roll = await sa.castFromUI(t, MESSAGE);
	await sa.forceRoll(alice.ctx.request, roll.id, { outcome: 'make', result: 2 });
	await expect(alice.page.getByText('choose exactly 2')).toBeVisible({ timeout: 10_000 });
	const assets = await sa.listAssets(alice.ctx.request, t.gameID);
	const bobResource = assets.find((a) => a.asset_type === 'resource' && a.name.startsWith('bob'))!;
	const commit = await alice.ctx.request.post(`/api/plans/${t.planID}/make-choice`, {
		data: { result: 'make', choices: ['break_resource', 'declare_truth'] },
	});
	expect(commit.ok(), `commit: ${await commit.text()}`).toBeTruthy();
	await expect(carol.page.locator('.choices-header', { hasText: 'Break a resource' })).toBeVisible({ timeout: 10_000 });

	const brk = await alice.ctx.request.post(`/api/plans/${t.planID}/break-resource`, {
		data: { asset_id: bobResource.id, marginalia_id: bobResource.marginalia[0].id },
	});
	expect(brk.ok(), `break-resource: ${await brk.text()}`).toBeTruthy();
	await expect(carol.page.locator('.resolved-so-far').getByText(`Broke ${bobResource.name}`)).toBeVisible({
		timeout: 10_000,
	});
	await expect(carol.page.locator('.choices-header', { hasText: 'Break a resource' })).toHaveCount(0);
});

// Make Demands' perform_steps winner drives the choices in the preparer's stead; the preparer
// is told who is choosing rather than shown a picker the server would refuse.
test('seek answers under perform_steps: the preparer sees the picker greyed out, with a wait line in the heading', async ({
	browser,
}) => {
	const f = await H.seedMD({ target: 'seek_answers' });
	await H.prepareDemand(f);
	await H.reachRow(f);
	await H.rollDemand(f, 'make');
	await H.draftWants(f, {
		bob: ['perform_steps', 'keep_assets'],
		alice: ['control_leverage', 'keep_or_change_target'],
	});
	await H.completeDemand(f);
	await H.startTarget(f);
	const cast = await H.call(f.api.alice, 'post', `/api/plans/${f.targetID}/seek-cast-roll`, {
		research: 'By candlelight.',
		learned: 'I read the ledgers.',
	});
	await H.call(f.api.alice, 'post', `/api/rolls/${cast.roll.id}/skip-vote`);
	await H.call(f.api.alice, 'post', '/api/dev/force-roll', { roll_id: cast.roll.id, result: 2 });
	const { alice } = await H.openPages(browser, f);
	await expectHeading(alice, 'Waiting on bob demanded from you. Choose the options');
	await expect(alice.getByRole('button', { name: 'Apply choices' })).toBeDisabled(); // drawn greyed out, not dropped (round 16)
});
