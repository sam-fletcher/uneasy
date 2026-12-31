import { test, expect } from './fixtures';
import { cleanupGameAfterEach, visitTable } from './helpers';
import { E2E } from './baseUrl';
import { expectFadeSound, shot } from './helpers/fadeAudit';
import { seedECGame, runScene, closeContextsAfterEach, PEER } from './helpers/exchange_courtiers';

// Round 16: a watcher's view of the preparation step is a copy of the preparer's own screen,
// drawn AS the preparer through copyContext (PlanPanel's screenCopyOf). It must stay inert:
// a watcher's tab never emits a prep draft and never submits, however it is poked. (The
// markup of every form is compared in prepCopy.test.ts; this is the browser half.)

const track = cleanupGameAfterEach();
closeContextsAfterEach();

const DRAFT_EVENT = 'uneasy:prepare_plan_draft';

test("a watcher's copy of a preparation form mirrors the preparer and never emits or submits", async ({ browser }) => {
	const g = await seedECGame(browser, { viewport: { width: 375, height: 812 } });
	track(g.gameID);
	await runScene(g);

	// Count the draft events each tab sends (the app turns these into WebSocket frames).
	for (const n of ['alice', 'bob'] as const) {
		await g.ctx[n].addInitScript((ev) => {
			(window as unknown as { __drafts: number }).__drafts = 0;
			window.addEventListener(ev, () => {
				(window as unknown as { __drafts: number }).__drafts++;
			});
		}, DRAFT_EVENT);
	}
	const alice = await g.ctx.alice.newPage();
	const bob = await g.ctx.bob.newPage();
	await visitTable(alice, g.gameID);
	await visitTable(bob, g.gameID);
	const drafts = (p: typeof alice) => p.evaluate(() => (window as unknown as { __drafts: number }).__drafts);

	// alice opens the row and fills the form; bob sees her form, in her words.
	await alice.getByText('Exchange Courtiers', { exact: true }).click();
	await bob
		.getByRole('button', { name: /Exchange Courtiers/ })
		.first()
		.waitFor();
	await alice.locator('.difficulty-row', { hasText: 'bob' }).click();
	await alice.locator('.card', { hasText: PEER.bob }).getByRole('checkbox').click();
	const aliceNotes = alice.getByPlaceholder('How will you bring them into your retinue?');
	await aliceNotes.fill('Sweet words and a better stipend.');

	const bobNotes = bob.getByPlaceholder('How will you bring them into your retinue?');
	await expect(bobNotes).toHaveValue('Sweet words and a better stipend.'); // the relayed draft
	expect(await drafts(alice), 'the preparer does emit (so the count below means something)').toBeGreaterThan(0);
	await shot(bob, 'prep-watcher');
	await shot(alice, 'prep-actor');
	await expectFadeSound(bob);

	// bob's chips are the preparer's: everyone but alice.
	await expect(bob.locator('.difficulty-row')).toHaveText([/bob/, /carol/]);

	// What makes it a copy, not a form that happens to be quiet: the step is switched on (copyGuard
	// is on it), the text box is readonly so a tap raises no keyboard, and the button is drawn
	// natively enabled like the preparer's own (the grey and the stillness are the guard's).
	const watching = (loc: typeof aliceNotes) =>
		loc.evaluate((e) => e.closest('[data-watching]')?.getAttribute('data-watching'));
	const isReadOnly = (loc: typeof aliceNotes) => loc.evaluate((e) => (e as HTMLTextAreaElement).readOnly);
	expect(await watching(aliceNotes), "the preparer's own step is live").toBe('false');
	expect(await watching(bobNotes), "the watcher's step is a guarded copy").toBe('true');
	expect(await isReadOnly(aliceNotes), "the preparer's own box is editable").toBe(false);
	expect(await isReadOnly(bobNotes), "the copy's box is readonly").toBe(true);
	await expect(bobNotes).toHaveAttribute('aria-disabled', 'true');
	const isDisabled = (p: typeof alice) =>
		p.getByRole('button', { name: 'Prepare to Exchange Courtiers' }).evaluate((e) => (e as HTMLButtonElement).disabled);
	expect(await isDisabled(alice), "the preparer's button is enabled by a full form").toBe(false);
	expect(await isDisabled(bob), 'a copy is not natively disabled').toBe(false);

	// bob pokes every control in the copy. Nothing changes, nothing is sent, nothing is submitted.
	await bob.locator('.difficulty-row', { hasText: 'carol' }).click({ force: true });
	await bobNotes.click({ force: true });
	await bob.keyboard.type('hello', { delay: 5 });
	const prepare = bob.getByRole('button', { name: 'Prepare to Exchange Courtiers' });
	await expect(prepare).toBeVisible();
	await prepare.click({ force: true });
	const cardBox = bob.locator('.card', { hasText: PEER.bob }).getByRole('checkbox');
	const picked = await cardBox.getAttribute('aria-checked');
	await cardBox.click({ force: true });
	expect(await cardBox.getAttribute('aria-checked'), 'a card in the copy does not toggle').toBe(picked);
	await expect(bobNotes).toHaveValue('Sweet words and a better stipend.');
	expect(await drafts(bob), 'a watcher emits no draft').toBe(0);

	const plans = (await (await g.ctx.alice.request.get(`/api/tables/${g.gameID}/plans`)).json()) as {
		plans: { plan_type: string }[];
	};
	expect(
		plans.plans.filter((p) => p.plan_type === 'exchange_courtiers'),
		'a watcher submits nothing',
	).toHaveLength(0);
});

// The number guests roll against is blue, since a high one is the host's gain (owner,
// 2026-12-31). The rule reaches into the piece's number, so only a browser can see it apply.
test("Host Festivity's guest difficulty is blue, and no other form's is", async ({ browser }) => {
	const g = await seedECGame(browser, { viewport: { width: 375, height: 812 } });
	track(g.gameID);
	await runScene(g);
	const alice = await g.ctx.alice.newPage();
	await visitTable(alice, g.gameID);
	const number = alice.locator('.plan-row.open .piece .num.is-value');
	const colorOf = (token: string) =>
		alice.evaluate((t) => {
			const probe = document.body.appendChild(document.createElement('span'));
			probe.style.color = `var(${t})`;
			const color = getComputedStyle(probe).color;
			probe.remove();
			return color;
		}, token);

	await alice.getByText('Host Festivity', { exact: true }).click();
	await expect(number).toHaveCSS('color', await colorOf('--color-highlight'));
	await alice.getByText('Seek Answers', { exact: true }).click();
	await expect(number).toHaveCSS('color', await colorOf('--color-leveraged'));
});

// The words under an opened row's scale name whoever outranks you, and a name may be 20
// characters with nowhere to break: at 320px they wrap inside the card.
test('a long unbroken name under an opened Make Demands row stays inside the card at 320px', async ({ browser }) => {
	const long = 'W'.repeat(20);
	const ctx = await browser.newContext({ viewport: { width: 320, height: 1200 } });
	await ctx.request.post(`${E2E}/api/dev/login?username=${long}`);
	await ctx.request.post(`${E2E}/api/dev/login?username=alice`);
	const seeded = await ctx.request.post(`${E2E}/api/dev/seed`, {
		data: {
			phase: 'main_event',
			players: ['alice', long],
			current_row: 1,
			rankings: { power: [1, 0] },
			plans: [{ preparer_idx: 1, plan_type: 'propose_decree', category: 'power', row: 7, row_order: 0 }],
		},
	});
	expect(seeded.ok(), `seed failed: ${await seeded.text()}`).toBeTruthy();
	const { game_id: gameID } = (await seeded.json()) as { game_id: number };
	track(gameID);
	const post = async (path: string, data: object) => {
		const res = await ctx.request.post(`${E2E}/api/tables/${gameID}/${path}`, { data });
		expect(res.ok(), `${path} failed: ${await res.text()}`).toBeTruthy();
	};
	await post('scenes', {
		situation: 'A quiet moment.',
		location_custom: 'The Orangery',
		time_elapsed: 'days',
		present_peer_ids: [],
	});
	await post('end-scene', { record_line: 'The moment passes.' });

	const alice = await ctx.newPage();
	await visitTable(alice, gameID);
	await alice.getByText('Make Demands', { exact: true }).click();
	const row = alice.locator('.difficulty-row', { hasText: 'Propose Decree' });
	await row.click();
	const words = row.locator('.piece .words');
	await expect(words).toContainText('outranks you');
	const edge = async (l: typeof row) => {
		const box = (await l.boundingBox())!;
		return box.x + box.width;
	};
	expect(await edge(words)).toBeLessThanOrEqual(await edge(row));
	await ctx.close();
});
