import { test, expect, request as pwRequest, type BrowserContext, type Locator, type Page } from './fixtures';
import { cleanupGameAfterEach, expectWaitingOn, stepHeading, visitTable } from './helpers';
import { E2E } from './baseUrl';
import { expectFadeSound } from './helpers/fadeAudit';
import { bringBack, cutSocket, openSockets, watchSockets } from './helpers/sockets';
import * as H from './helpers/make_demands';
import {
	NOTES,
	SECRET_MARKER,
	ALICE_SECRET,
	BOB_SECRET,
	ALICE_UNDERSIDE,
	BOB_UNDERSIDE,
	keepSecretInPanel,
	closeContextsAfterEach,
	seedLiaise,
	prepareLiaison,
	fetchPlan,
	fetchPlans,
	liaiseData,
	fetchAssets,
	asset,
	readableSecrets,
	openAll,
	pickCard,
	section,
	post,
	expectLogged,
	logBodies,
	currentRow,
	type LGame,
	type Who,
} from './helpers/clandestinely_liaise';
import { playTurnScene } from './helpers/turn_scene';

// End-to-end for Clandestinely Liaise — specifically the "Secrets We Keep"
// hand-off, which had the same soft-lock bug class as Propose Duel: a
// two-sided submission step where one player's action wasn't pushed to the
// other, leaving the waiting party stuck on a stale panel.
//
// As with the duel spec, the *setup* (assets, the prep-time delay reveal,
// fast-forwarding the record to the plan's row, resolving, and advancing to
// the secrets phase) is driven over the API — it isn't the subject. The
// bug-prone part is the keep-secret loop: the preparer submits first, the
// partner submits second, and once both are in the liaison auto-advances to
// Things We Share — that transition must reach the preparer's panel live, with
// no manual reload. Pre-fix the hand-off never reached the waiting party at all.

interface PlanRow {
	id: number;
	plan_type: string;
	row_number: number | null;
	resolution_data: string | null;
}

async function fetchLiaisePlan(ctx: BrowserContext, gameID: number): Promise<PlanRow> {
	const res = await ctx.request.get(`/api/tables/${gameID}/plans`);
	expect(res.ok(), `GET plans failed: ${await res.text()}`).toBeTruthy();
	const { plans } = (await res.json()) as { plans: PlanRow[] };
	const cl = plans.find((p) => p.plan_type === 'clandestinely_liaise');
	expect(cl, 'liaise plan not found').toBeTruthy();
	return cl!;
}

// Advance the public record to `targetRow` via the dev fast-forward, which runs
// the real advance (engrailed ranking updates, row.advanced posts) rather than
// writing current_row directly. There is no production row-advance route — see
// adr/FACILITATOR_POWERS_AUDIT.md. Mirrors the helper in propose_duel.spec.ts.
async function advanceToRow(gameID: number, targetRow: number, ctx: BrowserContext) {
	const res = await ctx.request.post('/api/dev/advance-row', {
		data: { game_id: gameID, advance_to: targetRow },
	});
	expect(res.ok(), `advance-row failed: ${await res.text()}`).toBeTruthy();
}

const track = cleanupGameAfterEach();

test('clandestinely liaise: secrets-we-keep hand-off reaches the preparer live', async ({ browser }) => {
	// ── Seed a main_event game with alice (preparer) + bob (partner) ─────────
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const seedRes = await fixture.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob'] },
	});
	expect(seedRes.ok(), `seed failed: ${await seedRes.text()}`).toBeTruthy();
	const { game_id, players } = await seedRes.json();
	track(game_id);
	const bobID: number = players[1].id;
	await fixture.dispose();

	const aliceCtx = await browser.newContext({ baseURL: E2E });
	const bobCtx = await browser.newContext({ baseURL: E2E });
	await aliceCtx.request.post('/api/dev/login?username=alice');
	await bobCtx.request.post('/api/dev/login?username=bob');

	// ── Each player needs a peer: it bears the secret AND is the meeting peer ─
	const mkPeer = async (ctx: BrowserContext, name: string): Promise<number> => {
		const res = await ctx.request.post(`/api/dev/tables/${game_id}/assets`, {
			data: { asset_type: 'peer', name, is_main_character: false, marginalia: ['trusted go-between'] },
		});
		expect(res.ok(), `create peer failed: ${await res.text()}`).toBeTruthy();
		return (await res.json()).asset.id as number;
	};
	const alicePeerID = await mkPeer(aliceCtx, 'Alice Confidant');
	const bobPeerID = await mkPeer(bobCtx, 'Bob Confidant');

	// ── Alice prepares the liaison with bob, naming both meeting peers;
	//    OnPrepare opens a delay reveal ──────────────────────────────────────
	await playTurnScene(aliceCtx.request, game_id);
	const prep = await aliceCtx.request.post(`/api/tables/${game_id}/prepare-plan`, {
		data: {
			plan_type: 'clandestinely_liaise',
			target_player_id: bobID,
			preparer_peer_id: alicePeerID,
			partner_peer_id: bobPeerID,
			preparation_notes: 'A quiet word in the orangery.',
		},
	});
	expect(prep.ok(), `prepare failed: ${await prep.text()}`).toBeTruthy();

	// ── Both submit the delay reveal (face 1 → delay 1) so the plan lands ────
	const planBeforeReveal = await fetchLiaisePlan(aliceCtx, game_id);
	const liaise = JSON.parse(planBeforeReveal.resolution_data ?? '{}').liaise ?? {};
	const revealID: number = liaise.delay_reveal_id;
	expect(revealID, 'delay_reveal_id missing from resolution_data').toBeTruthy();
	for (const ctx of [aliceCtx, bobCtx]) {
		const res = await ctx.request.post(`/api/reveals/${revealID}/submit`, { data: { face: 1 } });
		expect(res.ok(), `reveal submit failed: ${await res.text()}`).toBeTruthy();
	}

	// ── Fast-forward to the plan's row, then resolve it (focus player) ───────
	const planAfterReveal = await fetchLiaisePlan(aliceCtx, game_id);
	expect(planAfterReveal.row_number, 'row_number not set after reveal').toBeTruthy();
	await advanceToRow(game_id, planAfterReveal.row_number!, aliceCtx);

	// The preparer (alice) resolves their own plan. Advancing onto the plan's
	// row auto-kicks-off resolution (plans.go), so this may 409 once the plan
	// is already 'resolving'. Either outcome means the liaison is now resolving.
	const resolveRes = await aliceCtx.request.post(`/api/plans/${planAfterReveal.id}/resolve`);
	if (!resolveRes.ok()) {
		expect(await resolveRes.text(), 'unexpected resolve failure').toContain('not in pending status');
	}

	// ── Advance together_at_last → secrets_we_keep (the preparer drives) ─────
	const advanceRes = await aliceCtx.request.post(`/api/plans/${planAfterReveal.id}/advance-liaise`);
	expect(advanceRes.ok(), `advance-liaise failed: ${await advanceRes.text()}`).toBeTruthy();

	// ── Open both players' tables; the resolving liaise panel auto-renders ───
	const alice = await aliceCtx.newPage();
	const bob = await bobCtx.newPage();
	await Promise.all([visitTable(alice, game_id), visitTable(bob, game_id)]);

	// Both land in the Secrets We Keep phase.
	await expect(section(alice, 'Secrets we keep')).toBeVisible({ timeout: 10_000 });
	await expect(section(bob, 'Secrets we keep')).toBeVisible({ timeout: 10_000 });

	// Preparer (alice) submits FIRST — this is the soft-lock ordering. Her own
	// refetch leaves her at 1/2 submitted, waiting on bob.
	await keepSecretInPanel(alice, 'Alice Confidant', ALICE_SECRET);
	// Alice is no longer owed: she watches the first player still owed (bob), a copy of his own screen,
	// his button drawn greyed out and doing nothing (round 16).
	await expect(stepHeading(alice)).toHaveText(/^Waiting\s+on\s+/);
	await expect(section(alice, 'Secrets we keep').getByRole('button', { name: 'Keep this secret' })).toBeDisabled();

	// Partner (bob) submits SECOND. With both secrets in, the server auto-advances
	// the liaison straight to Things We Share — there is no manual "Advance" click.
	// The phase-change broadcast must drive alice's panel refetch so her panel
	// moves to the next phase live, with no manual reload (the soft-lock this spec
	// guards). Both players land in Things We Share.
	await keepSecretInPanel(bob, 'Bob Confidant', BOB_SECRET);
	await expect(section(alice, 'Things we share')).toBeVisible({ timeout: 10_000 });
	await expect(section(bob, 'Things we share')).toBeVisible({ timeout: 10_000 });

	await aliceCtx.close();
	await bobCtx.close();
});

// ── What the 12-plan UX audit fixed in Clandestinely Liaise ──────────────────
// Three players at 375px: alice prepares, bob is the partner, carol is the
// bystander. Setup runs over the API (helpers/clandestinely_liaise.ts); what a
// player does inside the liaison is driven through the panel.

closeContextsAfterEach();

test('prep: bad meeting peers are refused, then the delay reveal is shared with the bystander and sets the row', async ({
	browser,
}) => {
	const g = await seedLiaise(browser, 'none');
	track(g.gameID);
	const assets = await fetchAssets(g);
	const aliceArtifact = assets.find((a) => a.name === "alice's artifact")!.id;
	const carolPeer = assets.find((a) => a.name === "carol's main character")!.id;
	await playTurnScene(g.ctx.alice.request, g.gameID);
	const prep = (data: Record<string, unknown>) =>
		g.ctx.alice.request.post(`/api/tables/${g.gameID}/prepare-plan`, {
			data: {
				plan_type: 'clandestinely_liaise',
				target_player_id: g.ids.bob,
				preparer_peer_id: g.peers.alice,
				partner_peer_id: g.peers.bob,
				preparation_notes: NOTES,
				...data,
			},
		});

	const REFUSED = 400;
	expect((await prep({ target_player_id: g.ids.alice })).status(), 'liaising with yourself').toBe(REFUSED);
	expect((await prep({ target_player_id: null })).status(), 'no partner').toBe(REFUSED);
	expect((await prep({ preparer_peer_id: null })).status(), 'no own meeting peer').toBe(REFUSED);
	expect((await prep({ partner_peer_id: null })).status(), 'no partner meeting peer').toBe(REFUSED);
	expect((await prep({ partner_peer_id: g.peers.alice })).status(), "partner's peer must be the partner's").toBe(
		REFUSED,
	);
	expect((await prep({ partner_peer_id: carolPeer })).status(), "a third player's peer").toBe(REFUSED);
	expect((await prep({ preparer_peer_id: aliceArtifact })).status(), 'a non-peer asset').toBe(REFUSED);
	expect(
		(await fetchPlans(g)).filter((p) => p.plan_type === 'clandestinely_liaise'),
		'no refused attempt left a plan behind',
	).toHaveLength(0);

	const startRow = await currentRow(g);
	g.planID = await prepareLiaison(g);
	const pages = await openAll(g);

	// The pair settle the time; everyone can read who is meeting whom.
	await expect(pages.alice.getByText('Vote on how many rows the plan should be delayed before resolving.')).toBeVisible(
		{ timeout: 10_000 },
	);
	await expect(pages.bob.getByText('Vote on how many rows the plan should be delayed before resolving.')).toBeVisible();
	await expect(stepHeading(pages.carol)).toHaveText(
		/^Waiting\s+on\s+(alice\s+and\s+bob|bob\s+and\s+alice)\.\s+The\s+delay\s+reveal$/,
	);
	// Both players owe the face, so each reads the other beside "Your move".
	await expect(stepHeading(pages.alice)).toHaveText('Your move · also bob. The delay reveal');
	await expect(stepHeading(pages.bob)).toHaveText('Your move · also alice. The delay reveal');
	await expect(pages.carol.locator('.set-piece')).toContainText("alice's Alice Confidant meets bob's Bob Confidant");
	// The bystander sees the first waiting seat's own ballot (round 16), empty and greyed: the buttons are
	// drawn and do nothing. No face is anyone's yet, and none is shown.
	const carolSubmit = pages.carol.getByRole('button', { name: 'Submit', exact: true });
	await expect(carolSubmit).toHaveAttribute('aria-disabled', 'true');
	await expect(pages.carol.getByRole('button', { name: 'Pick 3' })).toHaveAttribute('aria-disabled', 'true');
	await expect(pages.carol.locator('[aria-pressed="true"]')).toHaveCount(0);
	await pages.carol.getByRole('button', { name: 'Pick 3' }).click({ force: true });
	await expect(pages.carol.locator('[aria-pressed="true"]')).toHaveCount(0);
	// The bystander cannot reveal a face either.
	const revealID = (await liaiseData(g)).delay_reveal_id as number;
	await post(g, 'carol', `/api/reveals/${revealID}/submit`, { face: 3 }, 403);

	// Alice reveals in the panel; her side locks and she waits on bob.
	await pages.alice.getByRole('button', { name: 'Pick 2' }).click();
	await pages.alice.getByRole('button', { name: 'Submit', exact: true }).click();
	await expect(stepHeading(pages.alice)).toContainText('Waiting on bob');
	// Done: alice sees the next waiting seat's (bob's) empty ballot, greyed, with her own locked ballot beside it
	// (round 16), from her own payload. Her 2 is on no chip of the copy, only on her locked ballot.
	const locked = pages.alice.getByRole('group', { name: 'Your locked ballot' });
	await expect(locked.getByRole('button', { name: 'Your pick 2' })).toHaveAttribute('aria-pressed', 'true');
	await expect(locked.getByRole('button', { name: 'Your pick 2' })).toBeDisabled();
	await expect(locked.locator('[aria-pressed="true"]')).toHaveCount(1);
	await expect(pages.alice.getByRole('button', { name: 'Pick 2', exact: true })).toHaveAttribute(
		'aria-disabled',
		'true',
	);
	await expect(pages.alice.locator('[aria-pressed="true"]')).toHaveCount(1); // only the locked one
	// The delay-reveal takeover: bob's copy is faded and alice's own locked ballot, inside it, is not.
	await expectFadeSound(pages.alice);
	// Nobody else is shown alice's face. Carol's page first has to be on the state after alice's submit (the
	// who-line drops her), or "nothing shown" is true of a page that has not heard yet; then no ballot of any
	// kind is locked or picked on it.
	await expect(stepHeading(pages.carol)).toHaveText(/^Waiting\s+on\s+bob\.\s+The\s+delay\s+reveal$/);
	await expect(pages.carol.getByRole('group', { name: 'Your locked ballot' })).toHaveCount(0);
	await expect(pages.carol.locator('[aria-pressed="true"]')).toHaveCount(0);
	expect((await fetchPlan(g)).row_number, 'no row until both faces are in').toBeNull();

	// Bob's face completes the reveal: delay = ceil((2 + 5) / 2) = 4 rows ahead.
	await pages.bob.getByRole('button', { name: 'Pick 5' }).click();
	await pages.bob.getByRole('button', { name: 'Submit', exact: true }).click();
	await expect.poll(async () => (await fetchPlan(g)).row_number, { timeout: 10_000 }).not.toBeNull();
	expect((await fetchPlan(g)).row_number, 'delay ceil((2 + 5) / 2) = 4 rows past the start row').toBe(startRow + 4);
});

async function chooseShare(page: Page, option: string) {
	const sec = section(page, 'Things we share');
	await sec.getByRole('button', { name: option, exact: true }).click();
	return sec;
}

/**
 * Update / break take any of the partner's peers: one picker ("Marginalia to tear" / "Marginalia to
 * rewrite") lists each eligible peer as a card, and ticking a note on one names the peer too.
 */
function notePicker(sec: Locator, verb: 'break' | 'update') {
	return sec.locator('.form-label', { hasText: verb === 'break' ? 'Marginalia to tear' : 'Marginalia to rewrite' });
}
async function pickNote(sec: Locator, verb: 'break' | 'update', peerName: string) {
	await notePicker(sec, verb).locator('.card', { hasText: peerName }).getByRole('checkbox').first().click();
}

const submitShare = (sec: Locator) => sec.getByRole('button', { name: 'Submit share choice' }).click();

/** Everything in the action log, joined, as `who` reads it. */
async function logText(g: LGame, who: Who) {
	return (await logBodies(g, who)).join('\n');
}

test('secret meeting: the secret text never reaches a bystander, even written after their page opened', async ({
	browser,
}) => {
	const g = await seedLiaise(browser, 'keep');
	track(g.gameID);
	// Everything carol's open page receives over the WebSocket, so a leak by broadcast
	// is caught as well as one in a response.
	const carolFrames: string[] = [];
	const pages = await openAll(g, (who, page) => {
		if (who === 'carol')
			page.on('websocket', (ws) => ws.on('framereceived', (f) => carolFrames.push(String(f.payload))));
	});
	const { alice, bob, carol } = pages;
	const assets = await fetchAssets(g, 'carol');
	const aliceConfidant = g.peers.alice;
	const bobConfidant = g.peers.bob;
	expect(assets.find((a) => a.id === aliceConfidant)!.secret_count).toBe(0);

	// Positive first: the bystander's table is live, and the heading says what the pair is on.
	await expect(stepHeading(carol)).toHaveText(/^Waiting\s+on\s+.*\.\s+Secrets\s+we\s+keep$/, { timeout: 10_000 });
	await expect(section(alice, 'Secrets we keep')).toBeVisible();
	const framesBefore = carolFrames.length;

	// Alice nominates her Confidant (written while carol's page is open).
	await keepSecretInPanel(alice, 'Alice Confidant', ALICE_SECRET);
	await expect(stepHeading(alice)).toHaveText(/^Waiting\s+on\s+/);
	await expect(section(alice, 'Secrets we keep').getByRole('button', { name: 'Keep this secret' })).toBeDisabled();

	// What is public: that she wrote a secret, on which asset, and that the asset now bears one.
	await expectLogged(g, 'wrote a secret on', 'carol');
	const logged = await logText(g, 'carol');
	expect(logged, 'the log names the holder').toContain('Alice Confidant');
	expect(logged, 'the log never carries the text').not.toContain(SECRET_MARKER);
	await expect
		.poll(async () => (await asset(g, aliceConfidant, 'carol')).secret_count, { message: 'secret existence is public' })
		.toBe(1);
	// ...and the live socket carried the submission to carol's page (so the leak checks below can bite).
	await expect
		.poll(() => carolFrames.slice(framesBefore).some((f) => f.includes('liaise.keep_secret_submitted')), {
			message: 'carol received the keep-secret event live',
		})
		.toBe(true);
	// The wait moved to the one pick still owed, on the actor's page and the bystander's.
	await expectWaitingOn(carol, ['bob'], 'carol');
	await expectWaitingOn(alice, ['bob'], 'alice');

	// What is not: the text. Only its author can read it; neither the partner nor the bystander can.
	const aliceReads = await readableSecrets(g, 'alice', aliceConfidant);
	expect(aliceReads).toHaveLength(1);
	expect(aliceReads[0], 'what alice wrote, behind the line naming who she met').toBe(ALICE_UNDERSIDE);
	expect(await readableSecrets(g, 'bob', aliceConfidant), 'the partner cannot read it yet').toEqual([]);
	expect(await readableSecrets(g, 'carol', aliceConfidant), 'the bystander cannot read it').toEqual([]);

	// Which asset she picked is public the moment she picks (owner ruling 2026-11-01:
	// the holder is public, only the text is gated), on all three read sites.
	const pickAt = async (site: 'list' | 'one' | 'record', who: Who) => {
		let liaise: any;
		if (site === 'list') liaise = await liaiseData(g, who);
		else if (site === 'one') {
			const res = await g.ctx[who].request.get(`/api/plans/${g.planID}`);
			expect(res.status(), `${who} GET plan`).toBe(200);
			liaise = (await res.json()).resolution_data.liaise;
		} else {
			const res = await g.ctx[who].request.get(`/api/tables/${g.gameID}/record`);
			expect(res.status(), `${who} GET record`).toBe(200);
			const found: any[] = [];
			const walk = (n: any) => {
				if (Array.isArray(n)) n.forEach(walk);
				else if (n && typeof n === 'object') {
					if (n.plan_type === 'clandestinely_liaise' && n.id === g.planID) found.push(n);
					Object.values(n).forEach(walk);
				}
			};
			walk(await res.json());
			expect(found.length, 'the liaison is on the record').toBeGreaterThan(0);
			const rd =
				typeof found[0].resolution_data === 'string' ? JSON.parse(found[0].resolution_data) : found[0].resolution_data;
			liaise = rd.liaise;
		}
		return (liaise.kept_secrets as { player_id: number; asset_id: number }[]).find((k) => k.player_id === g.ids.alice)
			?.asset_id;
	};
	for (const site of ['list', 'one', 'record'] as const) {
		expect(await pickAt(site, 'alice'), `${site}: the picker sees her own pick`).toBe(aliceConfidant);
		expect(await pickAt(site, 'bob'), `${site}: the partner sees the pick`).toBe(aliceConfidant);
		expect(await pickAt(site, 'carol'), `${site}: the bystander sees the pick`).toBe(aliceConfidant);
	}

	// Bob's pick completes the phase; both picks become public like the rest of the plan.
	await keepSecretInPanel(bob, 'Bob Confidant', BOB_SECRET);
	await expect(section(alice, 'Things we share')).toBeVisible({ timeout: 10_000 });
	await expect(section(bob, 'Things we share')).toBeVisible();
	await expect(stepHeading(carol)).toHaveText(/^Waiting\s+on\s+.*\.\s+Things\s+we\s+share$/);
	for (const site of ['list', 'one', 'record'] as const) {
		expect(await pickAt(site, 'carol'), `${site}: still public once the phase moves on`).toBe(aliceConfidant);
	}

	// Things We Share: alice reads bob's secret; bob leverages alice's Confidant instead.
	const aliceShare = await chooseShare(alice, "Look at partner's secrets");
	await pickCard(aliceShare, 'Bob Confidant');
	await submitShare(aliceShare);
	const bobShare = await chooseShare(bob, "Leverage partner's asset, bank a die");
	await pickCard(bobShare, 'Alice Confidant');
	await submitShare(bobShare);
	await expectLogged(g, 'looked at the secrets of', 'carol');

	// Alice may now read bob's secret; bob still cannot read hers, and carol reads nothing.
	await expect.poll(async () => (await readableSecrets(g, 'alice', bobConfidant)).length).toBe(1);
	expect(
		(await readableSecrets(g, 'alice', bobConfidant))[0],
		'what bob wrote, behind the line naming who he met',
	).toBe(BOB_UNDERSIDE);
	expect(await readableSecrets(g, 'bob', aliceConfidant), 'bob did not choose to look').toEqual([]);
	expect(await readableSecrets(g, 'carol', aliceConfidant)).toEqual([]);
	expect(await readableSecrets(g, 'carol', bobConfidant)).toEqual([]);
	const visible = await g.ctx.carol.request.get(`/api/tables/${g.gameID}/secrets/visible`);
	expect(visible.status()).toBe(200);
	expect(await visible.text(), 'the bystander has no visible secrets').not.toContain(SECRET_MARKER);

	// Nothing the bystander can read anywhere carries the secret's text.
	expect(await logText(g, 'carol'), 'action log').not.toContain(SECRET_MARKER);
	expect(JSON.stringify(await fetchPlans(g, 'carol')), 'plans').not.toContain(SECRET_MARKER);
	expect(carolFrames.join('\n'), 'WebSocket frames').not.toContain(SECRET_MARKER);
	// Carol's page has to have reached the state where the leak would show: both shares are in, so the
	// plan is at the parting. Until then "no marker on the page" is true of a page that has not caught up.
	await expect(stepHeading(carol)).toHaveText(/^Waiting\s+on\s+.*\.\s+The\s+parting$/);
	await expect(carol.locator('body')).not.toContainText(SECRET_MARKER);
});

test('outcomes: break and gift land, both parting 0 resolves a make, and the bystander only watches', async ({
	browser,
}) => {
	const g = await seedLiaise(browser, 'share');
	track(g.gameID);
	const { alice, bob, carol } = await openAll(g);
	const artifact = (await fetchAssets(g)).find((a) => a.name === "alice's artifact")!;
	expect(artifact.owner_id).toBe(g.ids.alice);

	// The bystander watches: the heading says what the pair is on.
	await expect(stepHeading(carol)).toHaveText(/^Waiting\s+on\s+.*\.\s+Things\s+we\s+share$/, { timeout: 10_000 });
	// …and sees the first pair member's own screen, the button drawn greyed out and doing nothing.
	await expect(carol.getByRole('button', { name: 'Submit share choice' })).toBeDisabled();
	await expect(section(alice, 'Things we share')).toBeVisible();

	// Alice breaks one of bob's peers (she may choose any, not only the one he brought); its only
	// marginalia is its last, so she is warned.
	const aliceShare = await chooseShare(alice, "Break partner's peer");
	const bobPeers = notePicker(aliceShare, 'break');
	await expect(bobPeers.locator('.card', { hasText: 'Bob Confidant' })).toBeVisible();
	await expect(bobPeers.locator('.card', { hasText: 'Alice Confidant' }), "only the partner's peers").toHaveCount(0);
	await pickNote(aliceShare, 'break', 'Bob Confidant');
	await expect(aliceShare.locator('.notice')).toBeVisible();
	await submitShare(aliceShare);
	await expect(stepHeading(alice)).toHaveText(/^Waiting\s+on\s+/); // done: she watches the next player's screen
	await expectWaitingOn(bob, ['bob'], 'bob');
	await expectWaitingOn(carol, ['bob'], 'carol');
	// Nothing is applied until both picks are in.
	expect((await asset(g, g.peers.bob, 'carol')).is_destroyed, 'nothing applied before both picks').toBe(false);

	// Bob takes a gift: only non-peer assets of alice's are on offer.
	const bobShare = await chooseShare(bob, 'Take a gift from partner');
	await expect(bobShare.locator('.card', { hasText: "alice's artifact" })).toBeVisible();
	await expect(bobShare.locator('.card', { hasText: 'Alice Confidant' })).toHaveCount(0);
	await pickCard(bobShare, "alice's artifact");
	await submitShare(bobShare);

	// Both picks apply together and the liaison moves on to the parting question.
	for (const page of [alice, bob]) {
		await expect(section(page, 'When will I see you again?')).toBeVisible({ timeout: 10_000 });
	}
	await expect.poll(async () => (await asset(g, g.peers.bob, 'carol')).is_destroyed).toBe(true);
	expect((await asset(g, artifact.id, 'carol')).owner_id, 'the gift changed hands').toBe(g.ids.bob);
	expect((await asset(g, g.peers.alice, 'carol')).is_destroyed, "alice's own Confidant is untouched").toBe(false);
	await expectLogged(g, 'from their partner as a gift.', 'carol');
	await expect(stepHeading(carol)).toHaveText(/^Waiting\s+on\s+.*\.\s+The\s+parting$/);

	// Both reveal 0: no follow-up, and the plan resolves as a make by itself.
	for (const page of [alice, bob]) {
		await page.getByRole('button', { name: 'Part ways' }).click();
		await page.getByRole('button', { name: 'Submit', exact: true }).click();
	}
	await expect.poll(async () => (await fetchPlan(g, 'carol')).status, { timeout: 10_000 }).toBe('resolved');
	const plan = await fetchPlan(g, 'carol');
	expect(plan.result).toBe('make');
	expect((await liaiseData(g, 'carol')).phase).toBe('done');
	expect(
		(await fetchPlans(g)).filter((p) => p.plan_type === 'clandestinely_liaise'),
		'no follow-up scheduled',
	).toHaveLength(1);

	// The log tells it in order: parting, then the shared resolution line.
	await expectLogged(g, 'The clandestine meeting came to an end.', 'carol');
	const log = await logBodies(g, 'carol');
	const parted = log.findIndex((b) => b.includes('The pair parted ways with no future meeting planned.'));
	const ended = log.findIndex((b) => b.includes('The clandestine meeting came to an end.'));
	expect(parted, 'the parting line is logged').toBeGreaterThanOrEqual(0);
	expect(ended, 'the resolution line follows it').toBeGreaterThan(parted);
	expect(
		log.some((b) => b.includes('Clandestinely Liaise succeeded')),
		'the custom line replaces the tautology',
	).toBe(false);

	// Nobody is left owing the liaison anything; the heading no longer names its last phase.
	await expect(stepHeading(carol)).not.toContainText('The parting');
	await expect(stepHeading(alice)).not.toContainText('The parting');
});

test("outcomes: a break may aim at the partner's main character, and says so only when it would be lost", async ({
	browser,
}) => {
	const g = await seedLiaise(browser, 'share');
	track(g.gameID);
	const { alice } = await openAll(g);
	const aliceShare = await chooseShare(alice, "Break partner's peer");
	const peers = notePicker(aliceShare, 'break');
	// Bob's main character is offered beside the peer he brought, and alice's own peers are not.
	await expect(peers.locator('.card', { hasText: "bob's main character" })).toBeVisible();
	await expect(peers.locator('.card', { hasText: 'Alice Confidant' })).toHaveCount(0);

	const note = aliceShare.locator('.main-character-note');
	await expect(note, 'no peer chosen yet').toHaveCount(0);
	await pickNote(aliceShare, 'break', 'Bob Confidant');
	await expect(note, 'an ordinary peer').toHaveCount(0);

	// Ticking a note on another peer moves the pick: one tick holds across the cards.
	await pickNote(aliceShare, 'break', "bob's main character");
	await expect(note).toContainText(
		"bob's main character is bob's main character: they'll choose a new one once this plan ends.",
	);
	await expect(aliceShare.getByRole('button', { name: 'Submit share choice' })).toBeEnabled();
});

test('outcomes: update rewrites the chosen peer, and a parting delay schedules the next meeting', async ({
	browser,
}) => {
	const g = await seedLiaise(browser, 'share');
	track(g.gameID);
	const { alice, carol } = await openAll(g);
	await expect(stepHeading(carol)).toHaveText(/^Waiting\s+on\s+.*\.\s+Things\s+we\s+share$/, { timeout: 10_000 });

	const aliceShare = await chooseShare(alice, "Update partner's peer");
	await pickNote(aliceShare, 'update', 'Bob Confidant');
	// Submit stays shut until the replacement text is written.
	await expect(aliceShare.getByRole('button', { name: 'Submit share choice' })).toBeDisabled();
	await aliceShare.getByPlaceholder('The rewritten marginalia…').fill('owes the crown a favour');
	await submitShare(aliceShare);
	await post(
		g,
		'bob',
		`/api/plans/${g.planID}/share-choice`,
		{
			choice: 'look_at_secret',
			target_asset_id: g.peers.alice,
		},
		200,
	);

	await expect(section(alice, 'When will I see you again?')).toBeVisible({ timeout: 10_000 });
	const bobPeer = await asset(g, g.peers.bob, 'carol');
	expect(bobPeer.marginalia.map((m) => m.text)).toEqual(['owes the crown a favour']);
	expect(bobPeer.is_destroyed).toBe(false);
	await expectLogged(g, "rewrote a marginalia on their partner's peer", 'carol');

	// Faces 1 and 2 → ceil(1.5) = 2 rows after the row the liaison is resolving on.
	const row = await currentRow(g);
	const planBefore = await fetchPlans(g);
	await post(g, 'alice', `/api/plans/${g.planID}/redelay-reveal`, { face: 1 }, 200);
	await post(g, 'bob', `/api/plans/${g.planID}/redelay-reveal`, { face: 2 }, 200);
	await expect.poll(async () => (await fetchPlan(g, 'carol')).status, { timeout: 10_000 }).toBe('resolved');
	expect((await fetchPlan(g, 'carol')).result).toBe('make');

	const liaisons = (await fetchPlans(g, 'carol')).filter((p) => p.plan_type === 'clandestinely_liaise');
	expect(planBefore.filter((p) => p.plan_type === 'clandestinely_liaise')).toHaveLength(1);
	expect(liaisons, 'a second meeting is on the record').toHaveLength(2);
	const next = liaisons.find((p) => p.id !== g.planID)!;
	expect(next.status).toBe('pending');
	expect(next.row_number).toBe(row + 2);
	await expectLogged(g, 'The pair arranged to meet again.', 'carol');
	await expectLogged(g, 'The clandestine meeting came to an end.', 'carol');
});

test('guards: only the pair act, in order, once, and only on each other', async ({ browser }) => {
	const g = await seedLiaise(browser, 'together');
	track(g.gameID);
	const url = (route: string) => `/api/plans/${g.planID}/${route}`;
	const assets = await fetchAssets(g);
	const idOf = (name: string) => assets.find((a) => a.name === name)!.id;

	// Together at Last: later steps are not open yet; only the preparer advances.
	await post(g, 'alice', url('keep-secret'), { asset_id: g.peers.alice }, 409);
	await post(g, 'alice', url('share-choice'), { choice: 'leverage_partner', target_asset_id: g.peers.bob }, 409);
	await post(g, 'alice', url('redelay-reveal'), { face: 1 }, 409);
	await post(g, 'bob', url('advance-liaise'), {}, 403);
	await post(g, 'carol', url('advance-liaise'), {}, 403);
	await post(g, 'alice', url('advance-liaise'), {}, 200);
	await post(g, 'alice', url('advance-liaise'), {}, 409); // not again: both secrets must be in first

	// Secrets We Keep: seat-holders only, their own assets only, once each.
	await post(g, 'carol', url('keep-secret'), { asset_id: idOf("carol's artifact") }, 403);
	await post(g, 'alice', url('keep-secret'), { asset_id: g.peers.bob }, 403);
	await post(g, 'alice', url('keep-secret'), {}, 400);
	await post(g, 'alice', url('share-choice'), { choice: 'leverage_partner', target_asset_id: g.peers.bob }, 409);
	await post(g, 'alice', url('keep-secret'), { asset_id: idOf("alice's resource") }, 200);
	await post(g, 'alice', url('keep-secret'), { asset_id: g.peers.alice }, 409);
	expect((await asset(g, g.peers.alice, 'carol')).secret_count, 'the refused duplicate wrote nothing').toBe(0);
	expect((await asset(g, idOf("alice's resource"), 'carol')).secret_count).toBe(1);
	await post(g, 'bob', url('keep-secret'), { asset_id: g.peers.bob }, 200);

	// Things We Share: a spectator cannot pick; every option aims at the partner's assets.
	const share = (who: Who, data: Record<string, unknown>, status: number) =>
		post(g, who, url('share-choice'), data, status);
	await share('carol', { choice: 'leverage_partner', target_asset_id: g.peers.bob }, 403);
	await share('alice', { choice: 'bogus' }, 400);
	await share('alice', { choice: 'leverage_partner' }, 400);
	await share('alice', { choice: 'leverage_partner', target_asset_id: idOf("alice's artifact") }, 403);
	await share('alice', { choice: 'leverage_partner', target_asset_id: idOf("carol's artifact") }, 403);
	await share('alice', { choice: 'take_gift', target_asset_id: g.peers.bob }, 400); // a gift is not a peer
	await share('alice', { choice: 'break_peer', target_asset_id: idOf("bob's artifact") }, 400); // not a peer
	const bobConfidantMarg = (await asset(g, g.peers.bob)).marginalia[0].id;
	// Any of the partner's peers is a target, the main character too, but the note must be on that peer.
	await share(
		'alice',
		{ choice: 'break_peer', target_asset_id: idOf("bob's main character"), target_marginalia_id: bobConfidantMarg },
		400,
	); // a note of another peer
	await share('alice', { choice: 'break_peer', target_asset_id: g.peers.bob }, 400); // needs a marginalia
	await share(
		'alice',
		{ choice: 'update_peer', target_asset_id: g.peers.bob, target_marginalia_id: bobConfidantMarg },
		400,
	); // needs text
	await share('alice', { choice: 'leverage_partner', target_asset_id: idOf("bob's holding") }, 200);

	// The pair's second pick completes the phase; the picks are final from then on, and
	// the parting reveal is theirs alone.
	await share('bob', { choice: 'leverage_partner', target_asset_id: idOf("alice's holding") }, 200);
	await share('alice', { choice: 'leverage_partner', target_asset_id: idOf("bob's artifact") }, 409);
	await post(g, 'carol', url('redelay-reveal'), { face: 1 }, 403);
	await post(g, 'alice', url('redelay-reveal'), { face: 7 }, 400);
	await post(g, 'alice', url('redelay-reveal'), { face: 3 }, 200);
	await post(g, 'bob', url('redelay-reveal'), { face: 3 }, 200);
	expect((await fetchPlan(g, 'carol')).status).toBe('resolved');
	await post(g, 'alice', url('redelay-reveal'), { face: 3 }, 409); // nothing left to reveal
});

// keep-secret goes through the shared secret helper, which broadcasts secret.created, so
// the other player's open page learns the asset now bears a secret with no reload.
test('secret meeting: the partner can look at a freshly kept secret without reloading', async ({ browser }) => {
	const g = await seedLiaise(browser, 'keep');
	track(g.gameID);
	const { alice } = await openAll(g);
	await expect(section(alice, 'Secrets we keep')).toBeVisible({ timeout: 10_000 });

	await post(g, 'bob', `/api/plans/${g.planID}/keep-secret`, { asset_id: g.peers.bob }, 200);
	await post(g, 'alice', `/api/plans/${g.planID}/keep-secret`, { asset_id: g.peers.alice }, 200);
	await expect(section(alice, 'Things we share')).toBeVisible({ timeout: 10_000 });

	const sec = await chooseShare(alice, "Look at partner's secrets");
	await expect(sec.locator('.card', { hasText: 'Bob Confidant' })).toBeVisible();
});

test('parting: one player revealing 0 cancels the follow-up for both', async ({ browser }) => {
	const g = await seedLiaise(browser, 'redelay');
	track(g.gameID);
	const { carol } = await openAll(g);
	// The heading first: it proves the page has drawn the step. A bystander is shown the reveal as a
	// watcher's copy (the six faces and "Part ways", none picked, Submit off), never as a live picker
	// and never with anyone's face. Asked before the page draws, "no such section" passes for nothing.
	await expect(stepHeading(carol)).toHaveText(/^Waiting\s+on\s+.*\.\s+The\s+parting$/, { timeout: 10_000 });
	const parting = section(carol, 'When will I see you again?');
	const revealID = (await liaiseData(g)).redelay_reveal_id as number;
	expect(revealID, 'redelay_reveal_id missing from resolution_data').toBeTruthy();
	const expectNothingShownToCarol = async (why: string) => {
		await expect(parting, why).toBeVisible();
		await expect(
			parting.locator('xpath=ancestor-or-self::*[@data-watching="true"]').first(),
			`${why}: a copy`,
		).toBeAttached();
		await expect(parting.locator('[aria-pressed="true"]'), `${why}: no face picked`).toHaveCount(0);
		await expect(parting.getByRole('button', { name: 'Submit' }), `${why}: Submit off`).toBeDisabled();
		// What carol can fetch: no face in the reveal, and none in the plan.
		const res = await g.ctx.carol.request.get(`/api/reveals/${revealID}`);
		expect(res.ok(), `GET reveal failed: ${await res.text()}`).toBeTruthy();
		const entries = ((await res.json()) as { entries: { face: number | null }[] }).entries;
		expect(
			entries.map((e) => e.face),
			`${why}: faces in the reveal carol fetches`,
		).toEqual(entries.map(() => null));
		expect(JSON.stringify(await liaiseData(g, 'carol')), `${why}: the plan carol fetches`).not.toMatch(/"face"/);
	};
	await expectNothingShownToCarol('before anyone has submitted');

	await post(g, 'alice', `/api/plans/${g.planID}/redelay-reveal`, { face: 3 }, 200);
	expect((await fetchPlan(g, 'carol')).status, 'one face in: still open').toBe('resolving');
	await expect(parting.getByText('1 of 2 submitted')).toBeVisible();
	await expectNothingShownToCarol('after alice submitted a 3');
	await post(g, 'bob', `/api/plans/${g.planID}/redelay-reveal`, { face: 0 }, 200);

	await expect.poll(async () => (await fetchPlan(g, 'carol')).status, { timeout: 10_000 }).toBe('resolved');
	expect((await fetchPlan(g, 'carol')).result).toBe('make');
	expect(
		(await fetchPlans(g)).filter((p) => p.plan_type === 'clandestinely_liaise'),
		'no follow-up',
	).toHaveLength(1);
	await expectLogged(g, 'The pair parted ways with no future meeting planned.', 'carol');
	expect(await logText(g, 'carol')).not.toContain('The pair arranged to meet again.');
	await expectLogged(g, 'The clandestine meeting came to an end.', 'carol');
});

/**
 * A liaison under a made Make Demands whose perform_steps winner is bob: alice prepares it with
 * carol, bob demands against it. So bob stands in for alice's seat, alice is the locked-out
 * preparer and carol the partner. The liaison is resolving, at the step before Secrets We Keep.
 */
async function liaisonWithStandIn(browser: Parameters<typeof seedLiaise>[0]) {
	// Alice outranks bob on the power track, as in the Make Demands specs. A liaison's own
	// difficulty is 0, so the demand's is clamped up to 1.
	const g = await seedLiaise(browser, 'none', undefined, {
		current_row: 1,
		rankings: { power: [1, 0, 2], knowledge: [0, 1, 2] },
	});
	track(g.gameID);
	// The partner is carol this time, so she needs a meeting peer (bob's is unused).
	const res = await g.ctx.carol.request.post(`/api/dev/tables/${g.gameID}/assets`, {
		data: { asset_type: 'peer', name: 'Carol Confidant', is_main_character: false, marginalia: ['trusted go-between'] },
	});
	expect(res.ok(), `create peer failed: ${await res.text()}`).toBeTruthy();
	const carolPeer: number = (await res.json()).asset.id;
	g.planID = await prepareLiaison(g, { target_player_id: g.ids.carol, partner_peer_id: carolPeer });
	const revealID = (await liaiseData(g)).delay_reveal_id as number;
	// Faces 4 and 4: the liaison lands on row 5, as in the Make Demands specs.
	await post(g, 'alice', `/api/reveals/${revealID}/submit`, { face: 4 }, 200);
	await post(g, 'carol', `/api/reveals/${revealID}/submit`, { face: 4 }, 200);

	const f: H.MDFixture = {
		gameID: g.gameID,
		api: { alice: g.ctx.alice.request, bob: g.ctx.bob.request, carol: g.ctx.carol.request },
		ids: g.ids,
		targetID: g.planID,
		demandID: 0,
		row: (await fetchPlan(g)).row_number!,
	};
	await H.prepareDemand(f);
	await H.reachRow(f).catch(() => {});
	await H.rollDemand(f, 'make');
	await H.draftWants(f, {
		bob: ['perform_steps', 'control_leverage'],
		alice: ['keep_assets', 'keep_or_change_target'],
	});
	await H.completeDemand(f);
	await H.startTarget(f);
	await expect.poll(async () => (await fetchPlan(g)).status, { message: 'the liaison is resolving' }).toBe('resolving');
	return { g, carolPeer };
}

// Make Demands' perform_steps winner stands in for the preparer on the Liaise panel
// and the preparer is locked out (the audit's Liaise fix, 031e43c). Alice prepares a
// liaison with carol and bob demands against it, so bob is the winner, alice the
// locked-out preparer and carol the partner. A retarget winner settles a liaison's
// aim before its first step (`pendingAimSettler`); that wait is not asserted here.
//
// A demand on a liaison used to compute difficulty 0 and never got its roll; the
// difficulty is now clamped to 1–6 (owner ruling, 2026-11-01).
test('perform_steps: the demand winner acts for the preparer, who is locked out of every step', async ({ browser }) => {
	const { g, carolPeer } = await liaisonWithStandIn(browser);
	// Moving the meeting on is a step, so it is the winner's: the locked-out preparer is refused.
	await post(g, 'alice', `/api/plans/${g.planID}/advance-liaise`, {}, 403);
	await post(g, 'bob', `/api/plans/${g.planID}/advance-liaise`, {}, 200);

	const { alice, bob, carol } = await openAll(g);
	const url = (route: string) => `/api/plans/${g.planID}/${route}`;
	const bobSec = section(bob, 'Secrets we keep');
	await expect(bobSec).toBeVisible({ timeout: 10_000 });

	// The winner is offered alice's side. Alice is a watcher: she sees the first waiting player's own
	// screen (a copy, round 16), its button drawn greyed out and doing nothing, and no line of her own.
	await expect(bobSec.getByText("Pick one of alice's assets to hold the secret of this meeting")).toBeVisible();
	await expect(section(alice, 'Secrets we keep').getByText('is nominating on your behalf')).toHaveCount(0);
	await expect(section(alice, 'Secrets we keep').getByRole('button', { name: 'Keep this secret' })).toBeDisabled();
	await expect(section(carol, 'Secrets we keep').getByRole('button', { name: 'Keep this secret' })).toBeVisible();
	await post(g, 'alice', url('keep-secret'), { asset_id: g.peers.alice }, 403);

	// The partner nominates; the table now waits on whoever holds the preparer's seat, not alice.
	await post(g, 'carol', url('keep-secret'), { asset_id: carolPeer }, 200);
	await expectWaitingOn(alice, ['bob'], 'alice');
	await expectWaitingOn(carol, ['bob'], 'carol');

	// Bob nominates one of alice's assets, recorded under alice's seat.
	await keepSecretInPanel(bob, 'Alice Confidant', ALICE_SECRET);
	await expect(section(alice, 'Things we share')).toBeVisible({ timeout: 10_000 });
	expect((await liaiseData(g, 'alice')).kept_secrets.map((k: { player_id: number }) => k.player_id).sort()).toEqual(
		[g.ids.alice, g.ids.carol].sort(),
	);
	expect((await asset(g, g.peers.alice, 'carol')).secret_count, "the secret sits on alice's asset").toBe(1);

	// Things We Share: the winner picks for alice's seat, aimed at alice's partner; alice cannot.
	await expect(section(alice, 'Things we share').getByText('is making your pick for you')).toHaveCount(0);
	await post(g, 'alice', url('share-choice'), { choice: 'leverage_partner', target_asset_id: carolPeer }, 403);
	const bobShare = await chooseShare(bob, "Leverage partner's asset, bank a die");
	await pickCard(bobShare, 'Carol Confidant');
	await submitShare(bobShare);
	await post(g, 'carol', url('share-choice'), { choice: 'leverage_partner', target_asset_id: g.peers.alice }, 200);
	await expect(section(bob, 'When will I see you again?')).toBeVisible({ timeout: 10_000 });

	// The parting reveal is the winner's for alice's seat too; the liaison then resolves as a make.
	await post(g, 'alice', url('redelay-reveal'), { face: 0 }, 403);
	await post(g, 'bob', url('redelay-reveal'), { face: 0 }, 200);
	await post(g, 'carol', url('redelay-reveal'), { face: 0 }, 200);
	await expect.poll(async () => (await fetchPlan(g, 'alice')).status, { timeout: 10_000 }).toBe('resolved');
	expect((await fetchPlan(g, 'alice')).result).toBe('make');
});

// "Look at partner's secrets" is picked by bob for alice's seat, and the secrets go to ALICE. So
// the picker lists every asset of carol's that holds a secret, whatever bob can read, and marks
// the ones alice already reads in full — without hiding them, because wasting the look on
// purpose is the demander's call (owner, 2026-12-08). The mark follows a grant live.
test("perform_steps: the stand-in's look picker lists every asset with a secret and marks what the preparer reads", async ({
	browser,
}) => {
	const { g, carolPeer } = await liaisonWithStandIn(browser);
	const url = (route: string) => `/api/plans/${g.planID}/${route}`;
	const carol = g.ctx.carol.request;
	// A holding of carol's with a secret on its underside. Alice is let read it (it is taken to her and
	// back, as a plan's take would), so alice reads it in full; bob does not.
	const holding = async (name: string, secret: string) => {
		const res = await carol.post(`/api/dev/tables/${g.gameID}/assets`, {
			data: { asset_type: 'holding', name, is_main_character: false, marginalia: ['a quiet corner'] },
		});
		expect(res.ok(), `create ${name} failed: ${await res.text()}`).toBeTruthy();
		const id: number = (await res.json()).asset.id;
		const wrote = await carol.post(`/api/assets/${id}/secrets`, { data: { text: secret } });
		expect(wrote.status(), `write the secret on ${name}: ${await wrote.text()}`).toBe(201);
		return id;
	};
	const aliceLearns = async (id: number) => {
		for (const to of [g.ids.alice, g.ids.carol]) {
			const res = await carol.post('/api/dev/take-asset', { data: { asset_id: id, player_id: to } });
			expect(res.ok(), `take ${id}: ${await res.text()}`).toBeTruthy();
		}
	};
	const ledger = await holding('Carol Ledger', 'The ledger balances only in pencil.');
	const vault = await holding('Carol Vault', 'The vault key is under the third stair.');
	await aliceLearns(ledger);

	const cellar = await holding('Carol Cellar', 'The third barrel holds only water.');

	await post(g, 'bob', url('advance-liaise'), {}, 200);
	// bob's phone is one whose socket the spec can cut (helpers/sockets.ts).
	const bob = await g.ctx.bob.newPage();
	await bob.clock.install();
	await watchSockets(bob);
	await visitTable(bob, g.gameID);
	await expect.poll(() => openSockets(bob)).toBe(1);
	await post(g, 'carol', url('keep-secret'), { asset_id: carolPeer, text: BOB_SECRET }, 200);
	await keepSecretInPanel(bob, 'Alice Confidant', ALICE_SECRET);
	const share = await chooseShare(bob, "Look at partner's secrets");
	const mark = 'alice already reads every secret here';
	const ledgerCard = share.locator('.card', { hasText: 'Carol Ledger' });
	const vaultCard = share.locator('.card', { hasText: 'Carol Vault' });

	// Both are listed, though bob reads neither; only the one alice reads in full is marked.
	await expect(ledgerCard).toContainText(mark);
	await expect(vaultCard).toBeVisible();
	await expect(vaultCard).not.toContainText(mark);

	// A grant lands mid-step: alice now reads the vault too, and the mark appears with no reload.
	await aliceLearns(vault);
	await expect(vaultCard).toContainText(mark);

	// A grant made while bob's phone was away marks its asset once it is back, and leaves the pick alone.
	const cellarCard = share.locator('.card', { hasText: 'Carol Cellar' });
	await expect(cellarCard).not.toContainText(mark);
	await ledgerCard.getByRole('checkbox').click();
	await cutSocket(bob);
	await aliceLearns(cellar);
	await expect(cellarCard).not.toContainText(mark);
	await bringBack(bob);
	await expect(cellarCard).toContainText(mark, { timeout: 15_000 });
	await expect(ledgerCard.getByRole('checkbox')).toBeChecked();

	// A marked asset stays pickable: the pick goes through, and the look is alice's.
	await expect(share.getByRole('button', { name: 'Submit share choice' })).toBeEnabled();
	await submitShare(share);
	await expect
		.poll(async () => (await liaiseData(g)).share_submitter_ids, { message: "the pick is recorded for alice's seat" })
		.toEqual([g.ids.alice]);
});
