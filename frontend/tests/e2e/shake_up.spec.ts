import { test, expect, expectFailedRequest, type Page } from './fixtures';
import {
	afterTwoFrames,
	cleanupGameAfterEach,
	expectHeading,
	serverHasCaughtUp,
	stepHeading,
	tableTitle,
	visitTable,
	watchFrames,
} from './helpers';
import { paint, playShakeUpToEnd, playerContext, resolveToken, seedGame } from './helpers/endgame';

// The Shake-Up and the end of the game, read at phone width.
//
// The first spec loads the board the seed gives at row 14, which is the board a
// real table gets: the rolling step with the first roll open. It loads it as each
// of the three seats and checks the table's error boundary shows no fallback.
//
// The next two specs play one spend through the real screens, as the three
// players would: announce, react in sealed rounds (round 21, 2026-12-03), pay or
// abandon. The first plays a TWO-round spend: a pick sealed and taken back, a
// double tap that sends one pick, a second round, then the pay screen. They check
// the behaviour and, with it, what the redesign ruled for the screen: an option
// is a chip and the pick is the bright gold border with no fill, the cost is a
// line with a stepper and one main button, and nothing is framed. The last plays
// a whole Shake-Up out to reach the ended screen, which the seed endpoint has no
// way to produce.

const track = cleanupGameAfterEach();

// What the table's error boundary shows in place of a phase view that threw.
const ERROR_FALLBACK = 'Something went wrong displaying this part of the table.';

test('the seeded Shake-Up board loads for every seat, with no error fallback', async ({ browser }) => {
	// Default seed: the rolling step, zero tokens, first roll open.
	const seeded = await seedGame({
		phase: 'shake_up',
		players: ['alice', 'bob', 'carol'],
	});
	track(seeded.game_id);
	const ctxs = Object.fromEntries(
		await Promise.all(['alice', 'bob', 'carol'].map(async (n) => [n, await playerContext(browser, n)] as const)),
	);
	// The first roller is whoever the server says rolls first (reverse rank).
	const st = await (await ctxs.alice.request.get(`/api/tables/${seeded.game_id}/shake-up`)).json();
	const rollerName = seeded.players.find((p) => p.id === st.current_roller_id)!.display_name;
	// The roller's own button reads "(you)" after the name.
	const rollerOnTheClock = new RegExp(`View ${rollerName}'s retinue( \\(you\\))? — (your|their) move`);
	for (const name of Object.keys(ctxs)) {
		const page = await ctxs[name].newPage();
		await visitTable(page, seeded.game_id);
		await expect(tableTitle(page), `${name} sees the Shake-Up`).toContainText('Shake-Up');
		// The Players bar names the roller only once the view has fetched the
		// Shake-Up state, so that is the sign the board has drawn. If the view threw
		// instead, the fallback shows, and the wait ends on it so the assertion below
		// reports it.
		await expect(
			page.getByText(ERROR_FALLBACK).or(page.getByRole('button', { name: rollerOnTheClock })),
			`${name}'s board draws`,
		).toBeVisible();
		await expect(page.getByText(ERROR_FALLBACK), `${name} sees no error fallback`).toHaveCount(0);
	}
	await Promise.all(Object.values(ctxs).map((c) => c.close()));
});

async function openShakeUp(browser: import('@playwright/test').Browser, tokens: number) {
	const seeded = await seedGame({
		phase: 'shake_up',
		players: ['alice', 'bob', 'carol'],
		shake_up_tokens: tokens,
		shake_up_step: 'spending',
	});
	track(seeded.game_id);
	const ctxs = Object.fromEntries(
		await Promise.all(['alice', 'bob', 'carol'].map(async (n) => [n, await playerContext(browser, n)] as const)),
	);
	// Whoever the server says announces first (reverse rank), and the other two react.
	const st = await (await ctxs.alice.request.get(`/api/tables/${seeded.game_id}/shake-up`)).json();
	const spenderName = seeded.players.find((p) => p.id === st.current_actor)!.display_name;
	const reactorNames = seeded.players.map((p) => p.display_name).filter((n) => n !== spenderName);
	const pages: Record<string, Page> = {};
	const frames: Record<string, string[]> = {};
	for (const n of Object.keys(ctxs)) {
		pages[n] = await ctxs[n].newPage();
		frames[n] = watchFrames(pages[n]);
		await visitTable(pages[n], seeded.game_id);
	}
	/** Before reading one player's page for something another's taps must NOT have put there: whatever the
	 *  server has pushed to it has arrived and been drawn. */
	const caughtUp = async (n: string) => {
		await serverHasCaughtUp(frames[n], ctxs[n].request, seeded.game_id);
		await afterTwoFrames(pages[n]);
	};
	const close = () => Promise.all(Object.values(ctxs).map((c) => c.close()));
	return { id: seeded.game_id, pages, ctxs, spenderName, reactorNames, caughtUp, close };
}

// Announcing takes the tokens panel away above the step, while the step's own box stays: a browser
// anchoring the scroll to that box would jump the page up. Every screen keeps its place.
test('announcing keeps the scroll where it was, for the spender and a reactor', async ({ browser }) => {
	const t = await openShakeUp(browser, 3);
	const spender = t.pages[t.spenderName];
	const both = [spender, t.pages[t.reactorNames[0]]];
	const scroller = (p: Page) => p.locator('.shake-up');
	const tops = () => Promise.all(both.map((p) => scroller(p).evaluate((el) => el.scrollTop)));
	await spender.getByRole('button', { name: /^Bump up a rank/ }).click();
	// Short enough that both screens have somewhere to be scrolled from.
	for (const p of both) await p.setViewportSize({ width: 375, height: 560 });
	for (const p of both) await scroller(p).evaluate((el) => (el.scrollTop = el.scrollHeight));
	const announce = spender.getByRole('button', { name: /^Announce/ });
	await announce.scrollIntoViewIfNeeded();
	const before = await tops();
	for (const top of before) expect(top).toBeGreaterThan(0);
	await announce.click();
	for (const p of both) {
		await expect(p.locator('.spend-phrase')).toBeVisible();
		await afterTwoFrames(p);
	}
	expect(await tops()).toEqual(before);
	await t.close();
});

/** The stepper's buttons on a reactor's screen. */
const more = (p: Page) => p.getByRole('button', { name: 'Increase the move by 1' });
const less = (p: Page) => p.getByRole('button', { name: 'Decrease the move by 1' });
/** The cost line a reactor sees for the live round (a finished round's is `past`). */
const liveLine = (p: Page) => p.locator('.cost-line[data-kind="round"]');

test('a two-round spend: announce, sealed picks, a pick taken back, a second round, then pay', async ({ browser }) => {
	const g = await openShakeUp(browser, 3);
	const spender = g.pages[g.spenderName];
	const [reactA, reactB] = g.reactorNames.map((n) => g.pages[n]);

	await expect(tableTitle(spender)).toContainText('Shake-Up');
	await expectHeading(spender, 'Your move. Spend a token');
	// A reactor sees the spender's own screen, grey (round 16: one screen for everyone): the same
	// form, in the spender's words, with its options and its Announce button greyed out and inert.
	const copyOfAnnounce = reactA.locator('[data-watching="true"] .announce-form');
	await expect(copyOfAnnounce.getByText('Pick one option. It costs one token.')).toHaveCount(0); // the deleted line (2026-12-03)
	await expect(copyOfAnnounce.getByRole('group', { name: 'Option to spend a token on' })).toBeVisible();
	await expect(copyOfAnnounce.getByRole('button', { name: /^Take a peer asset/ })).toHaveAttribute(
		'aria-disabled',
		'true',
	);
	await expect(copyOfAnnounce.getByRole('button', { name: /^Announce/ })).toBeDisabled();
	await expect(spender.getByRole('group', { name: 'Option to spend a token on' })).toBeVisible();
	// One heading, and the decision's order (round 21, one explainer since 2026-12-04): the act track,
	// then About the Shake-Up (shut), which holds What can happen? as its sub-heading.
	await expect(spender.locator('.shake-up h2, .shake-up h3.step')).toHaveCount(0);
	await expect(spender.getByRole('button', { name: 'About the Shake-Up' })).toHaveAttribute('aria-expanded', 'false');
	await expect(spender.getByRole('button', { name: 'What can happen?' })).toHaveCount(0);
	const y = (l: import('@playwright/test').Locator) => l.evaluate((el) => el.getBoundingClientRect().top);
	expect(await y(spender.locator('.act-tracker'))).toBeLessThan(
		await y(spender.getByRole('button', { name: 'About the Shake-Up' })),
	);

	// Opened: the token line is drawn once, above the tabs; each tab draws its own list only.
	const about = spender.getByRole('button', { name: 'About the Shake-Up' });
	await about.click();
	await expect(spender.getByRole('heading', { name: 'What can happen?' })).toBeVisible();
	await expect(spender.getByText('Each option costs 1 token.')).toHaveCount(1);
	await expect(spender.getByText('Claim a new title')).toHaveCount(0); // the Power list, not the Esteem tab
	await spender.locator('.shake-up').getByRole('tab', { name: 'Power' }).click();
	await expect(spender.getByText('Claim a new title')).toBeVisible();
	await expect(spender.getByText('Each option costs 1 token.')).toHaveCount(1);
	await about.click();

	// The options are chips. Picking one gives it the bright gold border and its
	// words, in the same fill as the chips beside it: a pick is never a fill.
	const you = await resolveToken(spender, '--color-you');
	const take = spender.getByRole('button', { name: 'Take a peer asset' });
	const bump = spender.getByRole('button', { name: /^Bump up a rank/ });
	await expect(take).toHaveAttribute('aria-pressed', 'false');
	// The choice screen draws TOKENS FOR <act> as pips, the chooser first. Nothing is going until an option
	// is picked; then the chooser's own row shows the one token announcing spends. A watcher's copy never does.
	const going = (p: Page) => p.locator('.pip-row[data-kinds*="going"]');
	await expect(spender.getByRole('heading', { name: /^Tokens for Esteem$/i })).toBeVisible();
	await expect(spender.locator('.pip-row').first()).toHaveAttribute('data-kinds', 'full,full,full');
	await expect(going(spender)).toHaveCount(0);
	await take.click();
	await expect(going(spender)).toHaveCount(1);
	await expect(spender.locator('.pip-row').first()).toHaveAttribute('data-kinds', 'full,full,going');
	await g.caughtUp(g.reactorNames[0]);
	await expect(going(reactA), 'a copy draws no draft selection').toHaveCount(0);
	await take.click(); // taken back
	await expect(going(spender)).toHaveCount(0);
	await take.click();
	await expect(take).toHaveAttribute('aria-pressed', 'true');
	const picked = await paint(take);
	const other = await paint(bump);
	expect(picked.borderColor, 'the picked option wears bright gold').toBe(you);
	expect(other.borderColor, 'the others do not').not.toBe(you);
	expect(picked.background, 'the pick adds no fill').toBe(other.background);
	expect(parseFloat(picked.radius), 'a chip is fully rounded').toBeGreaterThan(20);
	expect((await take.boundingBox())!.height).toBeGreaterThanOrEqual(44);

	// Then the target, and the main button announces it.
	await spender.getByRole('checkbox').first().click();
	const announce = spender.getByRole('button', { name: /^Announce/ });
	await expect(announce).toBeEnabled();
	// The button names the cost, on one line at phone width.
	await expect(announce).toHaveText('Announce: spend 1 token');
	expect((await announce.boundingBox())!.height, 'one line').toBe(44);
	await announce.click();

	// Everyone sees the open spend, announced, under THE CHOICE.
	for (const page of [spender, reactA, reactB]) {
		await expect(page.locator('.spend-panel')).toBeVisible();
		await expect(page.locator('.spend-phrase')).toContainText('announced: Take a peer asset');
	}
	await expect(stepHeading(spender)).toHaveText(/^Waiting\s+on\s+.*\.\s+React\s+to\s+the\s+choice$/);
	await expectHeading(reactA, /^Your\s+move.*\.\s+React\s+to\s+the\s+choice$/);

	// The reactor's sections, in the decided order, and no "round" until a second one opens.
	const subs = await reactA.locator('.spend-panel .sub-heading').allTextContents();
	expect(subs.map((t) => t.trim().toLowerCase())).toEqual(['the choice', 'tokens for esteem', 'change the cost']);
	await expect(reactA.locator('.spend-panel')).not.toContainText(/\bround\b/i);
	// Round 1: the line is centred on 0 and reaches the reactor's three tokens; the spender (two left
	// after announcing) has a pip over 1 and 2 and CAN'T AFFORD over 3.
	await expect(liveLine(reactA)).toHaveAttribute('data-centre', '0');
	await expect(liveLine(reactA)).toHaveAttribute('data-reach', '3');
	await expect(liveLine(reactA)).toHaveAttribute('data-pips', '1,2');
	await expect(liveLine(reactA)).toHaveAttribute('data-cant-afford', '3');
	// The main button is one line, whatever it says: at 343px in the body.
	const main = (p: Page) => p.locator('.react-controls .main .action-btn');
	await expect(main(reactA)).toHaveText('Let it stand');
	expect((await main(reactA).boundingBox())!.height, 'one line').toBe(44);
	// Every control is a 44px target at phone width: the main button and both ends of the stepper.
	for (const b of [main(reactA), less(reactA), more(reactA)]) {
		const box = (await b.boundingBox())!;
		expect(box.height).toBeGreaterThanOrEqual(44);
		expect(box.width).toBeGreaterThanOrEqual(44);
	}

	// The stepper: − from 0 is a counteract (dashed), + is a raise (solid); the button names what it does.
	await less(reactA).click();
	await expect(main(reactA)).toHaveText('Counteract up to 1 raise');
	await expect(liveLine(reactA)).toHaveAttribute('data-moves', 'dashed:0..-1');
	await more(reactA).click();
	await more(reactA).click();
	await expect(main(reactA)).toHaveText('Raise by 1');
	await more(reactA).click();
	await expect(main(reactA)).toHaveText('Raise by 2');
	await expect(liveLine(reactA)).toHaveAttribute('data-moves', 'solid:0..2');
	await expect(liveLine(reactA)).toHaveAttribute('data-ring', '0');
	await expect(liveLine(reactA)).toHaveAttribute('data-land', '2');
	// The spender's copy of A's screen draws nothing of the move being set: it is A's, unsent.
	await g.caughtUp(g.spenderName);
	await expect(spender.locator('.cost-line[data-kind="round"]')).not.toHaveAttribute('data-moves', /.+/);

	// A double tap on the main button sends ONE pick.
	const picks: string[] = [];
	reactA.on('request', (r) => {
		if (r.method() === 'POST' && r.url().endsWith('/shake-up/pick')) picks.push(r.postData() ?? '');
	});
	await main(reactA).dblclick();
	await expect(main(reactA)).toHaveText('Ready ✓ (tap to undo)');
	expect(picks, 'a double tap sends one pick').toHaveLength(1);
	// The reactor keeps THEIR OWN live screen (not a copy), −/+ shut, their move still on the line, and the game now
	// waits on the other reactor only.
	await expect(reactA.locator('.shake-up [data-watching="true"]')).toHaveCount(0);
	await expect(less(reactA)).toBeDisabled();
	await expect(more(reactA)).toBeDisabled();
	await expect(reactA.locator('.react-controls .picked')).toHaveText('You picked: raise by 2.');
	await expect(liveLine(reactA)).toHaveAttribute('data-moves', 'solid:0..2');
	await expect(stepHeading(reactA)).toHaveText(/^Waiting\s+on\s+.*\.\s+React\s+to\s+the\s+choice$/);
	// The done button is a green OUTLINE (owner, 2026-12-04): no fill, a green border, green words.
	// (polled: the button's colour transitions in)
	const green = await resolveToken(reactA, '--color-success');
	await expect
		.poll(() => paint(main(reactA).first()).then((p) => p.borderColor), { message: 'the green border' })
		.toBe(green);
	const done = await paint(main(reactA).first());
	expect(done.color, 'the words are green too').toBe(green);
	expect(done.background, 'and nothing is filled').toBe('rgba(0, 0, 0, 0)');
	// Sealed: the others see only that A has picked (the server never sends the pick).
	const st = (await g.ctxs[g.spenderName].request.get(`/api/tables/${g.id}/shake-up`).then((r) => r.json())).open_spend;
	expect(st.my_pick, 'the spender holds no pick').toBeNull();
	expect(st.picked_ids).toHaveLength(1);
	expect(st.rounds).toEqual([]);
	// The spender's copy has moved on to the next waiting reactor (B), and shows nothing of A's pick.
	await expectHeading(
		spender,
		new RegExp(`^Waiting\\s+on\\s+${g.reactorNames[1]}\\.\\s+React\\s+to\\s+the\\s+choice$`),
	);
	await expect(spender.locator('[data-watching="true"] .react-controls')).toBeVisible();
	await expect(spender.locator('.cost-line[data-kind="round"]')).not.toHaveAttribute('data-moves', /.+/);
	await expect(spender.getByText('Ready ✓')).toHaveCount(0);

	// Tapping the green button takes the pick back and reopens the controls, keeping what was set.
	await main(reactA).click();
	await expect(main(reactA)).toHaveText('Raise by 2');
	await expect(more(reactA)).toBeEnabled();
	expect(
		(await g.ctxs[g.spenderName].request.get(`/api/tables/${g.id}/shake-up`).then((r) => r.json())).open_spend
			.picked_ids,
	).toHaveLength(0);
	await main(reactA).click();
	await expect(main(reactA)).toHaveText('Ready ✓ (tap to undo)');

	// B counteracts 1 of that raise: the last pick resolves the round, both sides spent, a second round opens.
	await less(reactB).click();
	await main(reactB).click();
	await expect
		.poll(
			async () =>
				(await g.ctxs[g.spenderName].request.get(`/api/tables/${g.id}/shake-up`).then((r) => r.json())).open_spend
					.round,
		)
		.toBe(2);
	for (const page of [reactA, reactB]) {
		// Now "round" is said: a grey ROUND 1 over the finished line, ROUND 2 over the live one.
		await expect(page.locator('.round-label')).toHaveText(['Round 1', 'Round 2']);
		await expect(page.locator('.cost-line[data-kind="past"]')).toHaveAttribute('data-land', '1');
		await expect(liveLine(page)).toHaveAttribute('data-centre', '1');
		await expect(main(page)).toHaveText('Let it stand');
		await expect(page.locator('.react-controls .word.left')).toHaveText('Lower');
	}
	// A spent 2 of 3 and B spent 1: A's reach is the one token left.
	await expect(liveLine(reactA)).toHaveAttribute('data-reach', '1');
	await expect(liveLine(reactB)).toHaveAttribute('data-reach', '2');

	// Round 2: both let it stand. The window closes and the cost stands at 1 extra.
	await main(reactA).click();
	await main(reactB).click();

	// The spender chooses: pay the extra, or abandon. THE EXTRA COST runs 0 to what she holds (2), her
	// pip over the 1; the finished rounds are not on her screen.
	const pay = spender.getByRole('button', { name: 'Pay 1 more' });
	await expect(pay).toBeVisible();
	await expect(spender.getByRole('button', { name: 'Abandon' })).toBeVisible();
	await expect(stepHeading(spender)).toHaveText(/^Your\s+move\.\s+Pay\s+or\s+abandon\s+the\s+choice$/);
	const payLine = spender.locator('.cost-line[data-kind="pay"]');
	await expect(payLine).toHaveAttribute('data-lo', '0');
	await expect(payLine).toHaveAttribute('data-hi', '2');
	await expect(payLine).toHaveAttribute('data-pips', '1');
	await expect(payLine).toHaveAttribute('data-land', '1');
	await expect(spender.locator('.cost-line[data-kind="past"]')).toHaveCount(0);
	await expect(spender.locator('.notice')).toHaveCount(0); // the orange "raised cost" notice is gone
	// One main button in the step: Pay is it, Abandon is a plain one.
	await expect(spender.locator('.spend-panel .action-btn.primary')).toHaveCount(1);
	// Everyone else watches a copy of it.
	for (const page of [reactA, reactB]) {
		await expect(page.locator('[data-watching="true"]').getByRole('button', { name: 'Pay 1 more' })).toBeVisible();
		await expect(page.locator('.react-controls')).toHaveCount(0);
	}

	await pay.click();
	for (const page of [spender, reactA, reactB]) {
		await expect(page.locator('.spend-panel')).toHaveCount(0);
	}
	await g.close();
});

test('a tab still on round 1 taps its pick after round 2 opened: refused, and it lands on the round-2 screen', async ({
	browser,
}) => {
	const g = await openShakeUp(browser, 3);
	const spender = g.pages[g.spenderName];
	const [nameA, nameB] = g.reactorNames;
	const a = g.pages[nameA];
	await spender.getByRole('button', { name: /^Bump up a rank/ }).click();
	await spender.getByRole('button', { name: /^Announce/ }).click();
	await expect(a.locator('.react-controls')).toBeVisible();
	await expect(a.locator('.round-label')).toHaveCount(0);

	// Freeze A's tab on round 1: every refresh it makes is answered with the round-1 snapshot.
	const snapshot = `/api/tables/${g.id}/shake-up`;
	const stale = await (await g.ctxs[nameA].request.get(snapshot)).text();
	await a.route('**/api/tables/*/shake-up', (r) =>
		r.request().method() === 'GET'
			? r.fulfill({ status: 200, contentType: 'application/json', body: stale })
			: r.continue(),
	);

	// Round 1 resolves without it: B raises 1, A (over the API) counteracts 1. Both sides spent, tokens left: round 2.
	const sp = JSON.parse(stale).open_spend;
	const pick = (name: string, move: number) =>
		g.ctxs[name].request.post(`/api/tables/${g.id}/shake-up/pick`, { data: { spend_id: sp.spend.id, round: 1, move } });
	expect((await pick(nameB, 1)).status()).toBe(200);
	expect((await pick(nameA, -1)).status()).toBe(200);
	expect((await (await g.ctxs[nameA].request.get(snapshot)).json()).open_spend.round).toBe(2);
	await expect(a.locator('.round-label')).toHaveCount(0); // the tab has not heard

	// It taps Let it stand for round 1. The server refuses it, and the screen shows the server's round 2.
	await a.unroute('**/api/tables/*/shake-up');
	expectFailedRequest({ status: 409, path: /\/api\/tables\/\d+\/shake-up\/pick$/ });
	await a.locator('.react-controls .main .action-btn').click();
	await expect(a.getByText(/already\s+resolved/)).toBeVisible();
	await expect(a.locator('.round-label')).toHaveText(['Round 1', 'Round 2']);
	await expect(a.locator('.react-controls .main .action-btn')).toHaveText('Let it stand');
	await g.close();
});

test('a spend the spender cannot afford is abandoned, and says so', async ({ browser }) => {
	// One token each: announcing burns the spender's, so a raise by anyone cannot be paid.
	const g = await openShakeUp(browser, 1);
	const spender = g.pages[g.spenderName];
	const [reactA, reactB] = g.reactorNames.map((n) => g.pages[n]);

	// A bump option needs no target.
	await spender.getByRole('button', { name: /^Bump up a rank/ }).click();
	await spender.getByRole('button', { name: /^Announce/ }).click();
	await expect(reactA.locator('.spend-panel')).toBeVisible();

	// CAN'T AFFORD is already at 1: she holds nothing, so any raise reaches it.
	await expect(liveLine(reactA)).toHaveAttribute('data-cant-afford', '1');
	await more(reactA).click();
	await reactA.locator('.react-controls .main .action-btn').click();
	await reactB.locator('.react-controls .main .action-btn').click();

	// The loss is a notice in the danger colour, and Abandon is the only way on; her line runs on to
	// CAN'T AFFORD, which is the large figure.
	const forced = spender.locator('.notice', { hasText: 'The spend must be abandoned' });
	await expect(forced).toBeVisible();
	await expect(forced).toHaveAttribute('data-tone', 'danger');
	await expect(spender.locator('.cost-line[data-kind="pay"]')).toHaveAttribute('data-cant-afford', '1');
	await expect(spender.getByRole('button', { name: /^Pay/ })).toHaveCount(0);
	await spender.getByRole('button', { name: 'Abandon' }).click();
	await expect(spender.locator('.spend-panel')).toHaveCount(0);
	await g.close();
});

test('the ended screen is "Final standings": one heading, no who-line, and the recap with the final board', async ({
	browser,
}) => {
	const seeded = await seedGame({
		phase: 'shake_up',
		players: ['alice', 'bob', 'carol'],
		shake_up_tokens: 0,
		shake_up_step: 'rolling',
	});
	track(seeded.game_id);
	const ctxs = Object.fromEntries(
		await Promise.all(['alice', 'bob', 'carol'].map(async (n) => [n, await playerContext(browser, n)] as const)),
	);
	// Mid-game the seeded retinues hold assets one tear from destruction, so the chips carry the
	// red at-risk badge. That is what makes the assertion after the end bite.
	const during = await ctxs.alice.newPage();
	await visitTable(during, seeded.game_id);
	await expect(
		during.getByRole('navigation', { name: 'Players' }).locator('.corner-mark[data-tone="act"]'),
	).not.toHaveCount(0);
	await during.close();

	await playShakeUpToEnd((n) => ctxs[n].request, seeded.game_id, seeded.players);

	const page = await ctxs.alice.newPage();
	await visitTable(page, seeded.game_id);
	await expect(tableTitle(page)).toHaveText('Game Over');

	// One heading, the table page's, with no who-line (nobody is owed anything), and
	// none of the view's own ("Game Over", "Final Rankings").
	await expect(stepHeading(page)).toHaveText('Final standings');
	await expect(page.locator('.step-heading .who-line')).toHaveCount(0);
	await expect(page.locator('.ended h2, .ended h3, .ended h4')).toHaveCount(0);
	await expect(page.getByText('The public record is sealed. Thank you for playing.')).toBeVisible();

	// The recap the Prologue's closing ends on: the board, a row per player (assets by
	// type, a › to the retinue), then Laws and Rumors. Nothing is sorted by total.
	const recap = page.getByRole('region', { name: 'How the table stands' });
	await expect(recap).toBeVisible();
	const rows = recap.locator('.recap-row');
	await expect(rows).toHaveCount(3);
	await expect(rows.first().locator('.tally-count')).toHaveCount(4);
	const names = (await rows.locator('.player-name-text').allTextContents()).map((t) => t.replace('You', 'alice'));
	expect(names, 'seat order, not sorted by total').toEqual(['alice', 'bob', 'carol']);
	await rows.nth(1).click();
	await expect(page.getByRole('dialog')).toBeVisible();
	await page.keyboard.press('Escape');

	// Nothing can be broken once the game has ended, so no chip carries the at-risk badge.
	await expect(page.getByRole('navigation', { name: 'Players' }).locator('.corner-mark[data-tone="act"]')).toHaveCount(
		0,
	);

	// Laws and Rumors open their tabs on the Public Record.
	await page.locator('.record-pair .record-row').nth(1).click();
	await expect(
		page.getByRole('navigation', { name: 'Public Record' }).getByRole('button', { name: /Rumors/ }),
	).toHaveAttribute('aria-current', 'page');

	await Promise.all(Object.values(ctxs).map((c) => c.close()));
});
