import { test, expect, type Browser, type Page } from './fixtures';
import { cleanupGameAfterEach, expectHeading } from './helpers';
import { shot } from './helpers/fadeAudit';
import { changes, framesOf, painted, recordFrames, slowRowState, type Frame } from './helpers/stepFrames';
import {
	seedECGame,
	runScene,
	prepareEC,
	resolveEC,
	offerTrade,
	closeContextsAfterEach,
} from './helpers/exchange_courtiers';

// A step hands over in two socket messages, and the play area must not show the half of it: every
// frame a player sees is the old step or the new one, for the player who tapped and for both
// watchers. The second message is held back here, so frames are always painted between the two.
//
// Set SHOTS_DIR to also write a screenshot of each seat between the two messages and either side.

const PHONE = { width: 375, height: 812 };
const track = cleanupGameAfterEach();
closeContextsAfterEach();

/** How long `row_state.changed` is held back: many frames, and more than any server takes locally. */
const GAP_MS = 400;

type Seat = 'alice' | 'bob' | 'carol';
const SEATS: Seat[] = ['alice', 'bob', 'carol'];

async function openSlowed(g: Awaited<ReturnType<typeof seedECGame>>, rewrite?: Parameters<typeof slowRowState>[2]) {
	const pages = {} as Record<Seat, Page>;
	const held = {} as Record<Seat, () => Promise<void>>;
	for (const n of SEATS) {
		pages[n] = await g.ctx[n].newPage();
		held[n] = await slowRowState(pages[n], GAP_MS, rewrite);
		await pages[n].goto(`/table/${g.gameID}`);
	}
	return { pages, held };
}

/** Runs one hand-off with every seat recording, and returns each seat's frames. */
async function handOff(
	{ pages, held }: Awaited<ReturnType<typeof openSlowed>>,
	name: string,
	act: () => Promise<unknown>,
	arrived: () => Promise<unknown>,
) {
	// Past the last change's own motion, so the recording starts on a step at rest.
	await pages.alice.waitForTimeout(1000);
	for (const n of SEATS) await shot(pages[n], `${name}-1-before-${n}`);
	for (const n of SEATS) await recordFrames(pages[n]);
	const between = SEATS.map((n) => held[n]());
	await act();
	await Promise.all(between);
	for (const n of SEATS) await painted(pages[n]);
	await Promise.all(SEATS.map((n) => shot(pages[n], `${name}-2-between-${n}`)));
	await arrived();
	await pages.alice.waitForTimeout(1000);
	for (const n of SEATS) await shot(pages[n], `${name}-3-after-${n}`);
	const frames = {} as Record<Seat, Frame[]>;
	for (const n of SEATS) frames[n] = await framesOf(pages[n]);
	return frames;
}

/** The hand-off reads as one change: the old step, then the new one, with the heading and the title turning
 *  once at most. `loading` steps (the new step still asking the server what it offers) are the new step. */
function expectOneChange(frames: Record<Seat, Frame[]>, from: string, to: string, name: string) {
	for (const n of SEATS) {
		const who = `${name}, ${n}`;
		const steps = changes(frames[n], (f) => f.step).filter((s) => s !== `${to}(loading)`);
		expect.soft(steps, `${who}: the step on screen`).toEqual([from, to]);
		// What each step is drawn as, faded or not: no frame of a watcher's words bright in a copy's place.
		const looks = changes(
			frames[n].filter((f) => f.step !== `${to}(loading)`),
			(f) => `${f.step} ${f.faded ? 'faded' : 'bright'}`,
		);
		expect.soft(looks.length, `${who}: looks ${looks.join(' > ')}`).toBeLessThanOrEqual(2);
		for (const [part, read] of [
			['who-line', (f: Frame) => f.who],
			['label', (f: Frame) => f.label],
			['title', (f: Frame) => f.title],
		] as const) {
			const seen = changes(frames[n], read);
			expect.soft(seen.length, `${who}: ${part} ${seen.join(' > ')}`).toBeLessThanOrEqual(2);
		}
	}
}

test('scene to preparing, then a refresh to the next scene: old step, then new, at every seat', async ({ browser }) => {
	const g = await seedECGame(browser, { viewport: PHONE });
	track(g.gameID);
	const res = await g.ctx.alice.request.post(`/api/tables/${g.gameID}/scenes`, {
		data: {
			situation: 'A quiet moment before the storm.',
			location_custom: 'The Orangery',
			time_elapsed: 'days',
			present_peer_ids: [],
		},
	});
	expect(res.ok(), await res.text()).toBeTruthy();
	const table = await openSlowed(g);
	const { alice, bob, carol } = table.pages;
	for (const p of [alice, bob, carol]) await expect(p.locator('.scene-details')).toBeVisible();

	await alice.getByLabel('What happened, in a line?').fill('The scene closes.');
	const ended = await handOff(
		table,
		'scene-to-prep',
		() => alice.getByRole('button', { name: 'End Scene', exact: true }).click(),
		async () => {
			for (const p of [alice, bob, carol]) await expect(p.getByText('Refresh 0 assets', { exact: true })).toBeVisible();
		},
	);
	expectOneChange(ended, 'scene', 'prep', 'scene to preparing');

	// The step-5 hand-off: the focus passes before the row state says the next player sets a scene.
	await alice.getByText('Refresh 0 assets', { exact: true }).click();
	// Alice is at the foot of the preparation step, where Refresh is.
	const scrolled = (p: Page) => p.locator('.scene-panel').evaluate((el) => el.scrollTop);
	await alice.getByRole('button', { name: 'Refresh 0 Assets', exact: true }).scrollIntoViewIfNeeded();
	expect(await scrolled(alice)).toBeGreaterThan(0);
	const passed = await handOff(
		table,
		'prep-to-setup',
		() => alice.getByRole('button', { name: 'Refresh 0 Assets', exact: true }).click(),
		async () => {
			await expectHeading(bob, 'Your move. Set the scene');
		},
	);
	expectOneChange(passed, 'prep', 'setup', 'refresh to scene setup');
	expect(await scrolled(alice), 'the new step opens at its top').toBe(0);
});

/** Exchange Courtiers resolving with bob's offer in: alice accepts, the plan closes, bob sets the next scene. */
async function acceptTheTrade(browser: Browser, name: string, rewrite?: Parameters<typeof slowRowState>[2]) {
	const g = await seedECGame(browser, { viewport: PHONE });
	track(g.gameID);
	await runScene(g);
	const planID = await prepareEC(g);
	await resolveEC(g, planID);
	await offerTrade(g, planID);
	const table = await openSlowed(g, rewrite);
	const { alice, bob, carol } = table.pages;
	const accept = alice.getByRole('button', { name: 'Accept — exchange without rolling' });
	await expect(accept).toBeVisible();
	for (const p of [bob, carol]) await expect(p.locator('.plan-panel.resolving')).toBeVisible();

	const resolved = await handOff(
		table,
		name,
		() => accept.click(),
		async () => {
			await expectHeading(bob, 'Your move. Set the scene');
			await expectHeading(carol, 'Waiting on bob. Set the scene');
		},
	);
	expectOneChange(resolved, 'card', 'setup', name);
}

test('a plan resolving into the next scene: the card, then the setup, at every seat', async ({ browser }) => {
	await acceptTheTrade(browser, 'resolve-to-setup');
});

// A plan whose last sub-step resolves it (Seek Answers, Spread Rumors, Spread Propaganda) tells the table the
// plan changed and then, at once, that it resolved. The read the first sets off answers "resolved": it must not
// take the card while the hand-off is waiting for its row state.
test('a plan changed just before it resolves: the refetch does not take the card early', async ({ browser }) => {
	await acceptTheTrade(browser, 'changed-then-resolved', (msg) =>
		msg.type === 'plan.resolved'
			? [{ type: 'plan.choice_applied', payload: { plan_id: msg.payload.plan_id } }, msg]
			: [msg],
	);
});

// One plan resolving and the next starting can land in the same hand-off (a Make Demands, then the plan it
// targets). The next plan's card must be its own, not the last one's handed new data. The second plan is stood
// in for here: a copy of the first under another id, waiting on the same player, in place of the row state.
test('the next plan resolving in the same hand-off gets a card of its own', async ({ browser }) => {
	const g = await seedECGame(browser, { viewport: PHONE });
	track(g.gameID);
	await runScene(g);
	const planID = await prepareEC(g);
	await resolveEC(g, planID);
	await offerTrade(g, planID);
	const nextID = planID + 100_000;
	const { plan } = await (await g.ctx.alice.request.get(`/api/plans/${planID}`)).json();
	const { row_state: rowState } = await (await g.ctx.alice.request.get(`/api/tables/${g.gameID}`)).json();
	// A watcher's page: the player who acted refetches the whole plan list, which would drop the stand-in.
	const carol = await g.ctx.carol.newPage();
	let resolved = false;
	const held = await slowRowState(carol, GAP_MS, (msg) => {
		if (msg.type === 'plan.resolved') resolved = true;
		if (msg.type !== 'row_state.changed' || !resolved) return [msg];
		return [
			{ type: 'plan.prepared', payload: { plan: { ...plan, id: nextID, status: 'resolving' } } },
			{ type: 'row_state.changed', payload: { row_state: { ...rowState, plan_id: nextID } } },
		];
	});
	await carol.goto(`/table/${g.gameID}`);
	// The card carries everything its panel holds: mark it, and the next plan's must not be the marked one.
	const card = carol.locator('.plan-panel');
	await card.evaluate((el) => el.setAttribute('data-first-plan', ''));

	const between = held();
	const res = await g.ctx.alice.request.post(`/api/plans/${planID}/fair-trade`, { data: { action: 'accept' } });
	expect(res.ok(), await res.text()).toBeTruthy();
	await between;
	await carol.waitForTimeout(GAP_MS * 2);
	await expect(card).toBeVisible();
	await expect(card).not.toHaveAttribute('data-first-plan');
});
