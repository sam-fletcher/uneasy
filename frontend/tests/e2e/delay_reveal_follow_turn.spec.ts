import { test, expect, request as pwRequest, type Browser, type BrowserContext, type Page } from './fixtures';
import { E2E } from './baseUrl';
import { cleanupGameAfterEach, expectHeading, expectWaitingOn, reloadTable, visitTable } from './helpers';
import { playTurnScene } from './helpers/turn_scene';

// What this spec is about comes after a roll, so the roll's sheet is closed as it gets in the way.
test.use({ passRollSheets: true });

// Make War and Clandestinely Liaise land by a simultaneous delay reveal, so the
// preparer's turn is held open until the faces are in. On a turn that follows a
// resolved plan the server once went on answering "prepare a plan" over the open
// reveal: nobody was given the face picker and the game could not move. Each plan
// is declared here on exactly such a turn, at 375px: alice has resolved Make
// Introductions, bob holds the turn after it and declares against carol, and
// alice only watches.

const track = cleanupGameAfterEach();
const PHONE = { width: 375, height: 812 };
const WHO = ['alice', 'bob', 'carol'] as const;
type Who = (typeof WHO)[number];

const opened: BrowserContext[] = [];
test.afterEach(async () => {
	for (const c of opened.splice(0)) await c.close().catch(() => {});
});

interface Table {
	gameID: number;
	ids: Record<Who, number>;
	ctx: Record<Who, BrowserContext>;
}

async function api(ctx: BrowserContext, method: 'get' | 'post', path: string, data?: object) {
	const res = await ctx.request[method](path, data ? { data } : undefined);
	expect(res.ok(), `${method.toUpperCase()} ${path} → ${await res.text()}`).toBeTruthy();
	return res.json();
}

/** A table at bob's preparation step, on the turn that follows alice's resolved plan. */
async function followingTurn(browser: Browser): Promise<Table> {
	const seeder = await pwRequest.newContext({ baseURL: E2E });
	const seed = await seeder.post('/api/dev/seed', { data: { phase: 'main_event', players: [...WHO] } });
	expect(seed.ok(), `seed: ${await seed.text()}`).toBeTruthy();
	const seeded = await seed.json();
	await seeder.dispose();
	const gameID: number = seeded.game_id;
	track(gameID);

	const t: Table = { gameID, ids: {} as Table['ids'], ctx: {} as Table['ctx'] };
	for (const [i, who] of WHO.entries()) {
		t.ctx[who] = await browser.newContext({ baseURL: E2E, viewport: PHONE });
		opened.push(t.ctx[who]);
		await t.ctx[who].request.post(`/api/dev/login?username=${who}`);
		t.ids[who] = seeded.players[i].id;
	}
	const { alice, bob } = t.ctx;

	// Alice prepares, the row advances to the plan's, and it plays out.
	await playTurnScene(alice.request, gameID);
	const { plan } = await api(alice, 'post', `/api/tables/${gameID}/prepare-plan`, {
		plan_type: 'make_introductions',
		peer_count: 1,
		preparation_notes: 'A useful person.',
	});
	await api(alice, 'post', '/api/dev/advance-row', { game_id: gameID, advance_to: plan.row_number });
	const named = await api(alice, 'post', `/api/plans/${plan.id}/finalize-peers`, { names: ['Lady Ashby'] });
	// One peer is a difficulty of 3, one more than the two base dice: leverage an asset.
	const { assets } = await api(alice, 'get', `/api/tables/${gameID}/assets`);
	const mine = (assets as { id: number; owner_id: number }[]).find((a) => a.owner_id === t.ids.alice)!;
	await api(alice, 'post', `/api/rolls/${named.roll.id}/skip-vote`);
	await api(alice, 'post', `/api/rolls/${named.roll.id}/leverage`, { asset_id: mine.id });
	await api(alice, 'post', '/api/dev/force-roll', { roll_id: named.roll.id, outcome: 'make' });
	const { plans } = await api(alice, 'get', `/api/tables/${gameID}/plans`);
	const rd = JSON.parse(
		(plans as { id: number; resolution_data: string }[]).find((p) => p.id === plan.id)!.resolution_data,
	);
	await api(alice, 'post', `/api/plans/${plan.id}/introductions-arrival`, {
		draft_id: rd.make_introductions.drafts[0].id,
		name: 'Lady Ashby',
		marginalia: 'Holds the northern road.',
	});

	// Bob holds the turn that follows it: the scene, then the preparation step.
	await playTurnScene(bob.request, gameID);
	return t;
}

async function openAll(t: Table): Promise<Record<Who, Page>> {
	const pages = {} as Record<Who, Page>;
	for (const who of WHO) {
		pages[who] = await t.ctx[who].newPage();
		await visitTable(pages[who], t.gameID);
	}
	await expectHeading(pages.bob, /^Your\s+move\b.*Prepare\s+a\s+plan/);
	return pages;
}

const ballot = (page: Page) => page.getByRole('button', { name: 'Submit', exact: true });
const face = (page: Page, n: number) => page.getByRole('button', { name: `Pick ${n}`, exact: true });

/** Both seats that owe a face have a live ballot; alice has none to press. */
async function expectRevealOpen(pages: Record<Who, Page>) {
	for (const who of ['bob', 'carol'] as const) {
		await expect(face(pages[who], 2), `${who} has the picker`).not.toHaveAttribute('aria-disabled', 'true');
		await expectWaitingOn(pages[who], ['bob', 'carol'], who);
	}
	await expectHeading(pages.alice, /^Waiting\s+on\s+(bob\s+and\s+carol|carol\s+and\s+bob)\.\s+The\s+delay\s+reveal$/i);
	// The watcher's copy of the ballot is drawn greyed and takes no press.
	await expect(ballot(pages.alice)).toHaveAttribute('aria-disabled', 'true');
}

async function submitFace(page: Page, n: number) {
	await face(page, n).click();
	await ballot(page).click();
}

async function reveal(t: Table, pages: Record<Who, Page>) {
	// Live, from the frame of bob's preparation, and again from a fresh read.
	await expectRevealOpen(pages);
	for (const who of WHO) await reloadTable(pages[who]);
	await expectRevealOpen(pages);

	await submitFace(pages.carol, 2);
	await expectWaitingOn(pages.carol, ['bob'], 'carol');
	await expectWaitingOn(pages.alice, ['bob'], 'alice');
	await reloadTable(pages.bob);
	await expect(face(pages.bob, 2), 'bob still has the picker').not.toHaveAttribute('aria-disabled', 'true');
	await submitFace(pages.bob, 2);

	// The plan has its row, bob's turn is over, and carol sets the next scene.
	for (const who of WHO) {
		await expectWaitingOn(pages[who], ['carol'], who);
		await expect(ballot(pages[who])).toHaveCount(0);
	}
	await expectHeading(pages.carol, /^Your\s+move\b.*Set\s+the\s+scene/i);
	await playTurnScene(t.ctx.carol.request, t.gameID);
	await expectHeading(pages.carol, /^Your\s+move\b.*Prepare\s+a\s+plan/i);
}

test('a war declared on the turn after a resolved plan gets its delay reveal', async ({ browser }) => {
	const t = await followingTurn(browser);
	const pages = await openAll(t);

	const bob = pages.bob;
	await bob.getByText('Make War', { exact: true }).click();
	await bob.getByRole('button', { name: 'carol', exact: true }).click();
	await bob.getByPlaceholder('Casus belli, opening move, rally cry, et cetera').fill('The northern road is mine.');
	await bob.getByRole('button', { name: 'Prepare Make War' }).click();

	await reveal(t, pages);
});

test('a liaison prepared on the turn after a resolved plan gets its delay reveal', async ({ browser }) => {
	const t = await followingTurn(browser);
	const peer = async (who: Who, name: string) =>
		(
			await api(t.ctx[who], 'post', `/api/dev/tables/${t.gameID}/assets`, {
				asset_type: 'peer',
				name,
				is_main_character: false,
				marginalia: ['trusted go-between'],
			})
		).asset.id as number;
	const mine = await peer('bob', 'Bob Confidant');
	const theirs = await peer('carol', 'Carol Confidant');
	const pages = await openAll(t);

	await api(t.ctx.bob, 'post', `/api/tables/${t.gameID}/prepare-plan`, {
		plan_type: 'clandestinely_liaise',
		target_player_id: t.ids.carol,
		preparer_peer_id: mine,
		partner_peer_id: theirs,
		preparation_notes: 'A quiet word in the orangery.',
	});

	await reveal(t, pages);
});
