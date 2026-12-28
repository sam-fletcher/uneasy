import { test, expect, type Locator, type Page } from './fixtures';
import * as H from './helpers/make_demands';

// What this spec is about comes after a roll, so the roll's sheet is closed as it gets in the way.
test.use({ passRollSheets: true });

// The red demand hand (owner, 2026-12-19, docs/decisions/screen-anatomy/a-demand-on-someone-elses-plan.md):
// beside each pick that gives the preparer an asset a "keep assets" winner now receives, and in front of
// the who-line's "demanded from" words. Every hand opens the same card (the Make Demands winner's name and
// the four draws), which only reads, so it opens in a watcher's copy too. Measured here, in a real browser
// at a phone's width: the tap boxes, what they cover, what pressing one does and what closes the card.
// What is drawn where, from every seat, is the unit suite (demandHands.test.ts); the table of which picks
// carry one is assetGains.test.ts.
//
// Spread Rumors: bob (the Make Demands winner) wins keep_assets and perform_steps, so he makes alice's
// choices and keeps what she would gain; alice is the preparer; carol watches.

H.cleanupAfterEach();
test.setTimeout(120_000); // each spec seeds a game and plays a demand through its draft first

const TAKE = '[data-gain="spread_rumors/make/take_asset"]';
const handsIn = (page: Page) => page.locator('[data-gain]');
const card = (page: Page) => page.locator('.asset-peek');
const whoHand = (page: Page) => page.locator('.who-demanded button');

/** Reach the open choice step of alice's Spread Rumors, a make worth two picks, under bob's demand. */
async function rumorsChoosing(f: H.MDFixture, draft: { bob: H.DemandOption[]; alice: H.DemandOption[] }) {
	await H.prepareDemand(f);
	await H.reachRow(f);
	await H.rollDemand(f, 'make');
	await H.draftWants(f, draft);
	await H.completeDemand(f);
	await H.startTarget(f);
	const cast = await H.call(f.api.alice, 'post', `/api/plans/${f.targetID}/sr-cast-roll`, {
		rumor: 'A rumor.',
		how: 'Over the wine.',
	});
	await H.call(f.api.alice, 'post', `/api/rolls/${cast.roll.id}/skip-vote`);
	await makeIt(f, cast.roll.id);
}

/** A rumor's difficulty is higher than two dice reach, so the preparer leverages assets for more, then it is forced to a make. */
async function makeIt(f: H.MDFixture, rollID: number) {
	const { assets } = await H.call(f.api.alice, 'get', `/api/tables/${f.gameID}/assets`);
	const mine = (assets as { id: number; owner_id: number; is_leveraged: boolean }[]).filter(
		(a) => a.owner_id === f.ids.alice && !a.is_leveraged,
	);
	for (const a of mine.slice(0, 3))
		await H.call(f.api.alice, 'post', `/api/rolls/${rollID}/leverage`, { asset_id: a.id });
	await H.call(f.api.alice, 'post', '/api/dev/force-roll', { roll_id: rollID, outcome: 'make' });
}

/** Alice takes the first pick of the draft (higher power rank), so her list is what she gets first. */
const BOB_KEEPS = {
	bob: ['perform_steps', 'keep_assets'],
	alice: ['keep_or_change_target', 'control_leverage'],
} as const;

/**
 * Every pressable thing on the page whose box a tap on the hand would land in instead: sample a grid
 * of points inside each other control's box and ask the page what is on top there. A hand whose tap box
 * stretches over a neighbour (a stretched `::after`, which no element box shows) steals its taps.
 */
async function handsTheTapsOfOthers(_page: Page, hand: Locator) {
	return hand.evaluate((el) => {
		el.scrollIntoView({ block: 'center' });
		const stolen: string[] = [];
		for (const other of document.querySelectorAll('button, a[href], input, textarea, select, [role="button"]')) {
			if (other === el || el.contains(other) || other.contains(el)) continue;
			const r = other.getBoundingClientRect();
			if (r.width === 0 || r.height === 0) continue;
			let reachable = 0;
			let taken = 0;
			for (const fx of [0.1, 0.5, 0.9]) {
				for (const fy of [0.2, 0.5, 0.8]) {
					const x = r.left + r.width * fx;
					const y = r.top + r.height * fy;
					if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
					const top = document.elementFromPoint(x, y);
					if (top && (top === other || other.contains(top))) reachable += 1;
					else if (top && (top === el || el.contains(top))) taken += 1;
				}
			}
			// A control nothing can reach at all (a hidden one) has no taps to take.
			if (reachable > 0 && taken > 0) {
				stolen.push(`${other.tagName.toLowerCase()} "${(other.textContent ?? '').trim().slice(0, 24)}"`);
			}
		}
		return stolen;
	});
}

/** Each row with a hand, by how much taller the hand made it than the pick alone: the tap box hangs out
 *  of a short row and never grows it (the HelpMark rule). */
const rowsGrown = (page: Page) =>
	page
		.locator('.beside')
		.evaluateAll((rows) =>
			rows.map(
				(row) => row.getBoundingClientRect().height - row.querySelector('.pick')!.getBoundingClientRect().height,
			),
		);

/** How far the hand's glyph sits off the middle of its tap box, across. */
const offCentre = (hand: Locator) =>
	hand.evaluate((el) => {
		const mid = (r: DOMRect) => r.left + r.width / 2;
		return Math.abs(mid(el.querySelector('.demand-hand')!.getBoundingClientRect()) - mid(el.getBoundingClientRect()));
	});

/** The tap box the page really gives a hand: the largest rectangle of points around its centre that land on it. */
async function tapBox(hand: Locator) {
	return hand.evaluate((el) => {
		el.scrollIntoView({ block: 'center' });
		const r = el.getBoundingClientRect();
		const cx = r.left + r.width / 2;
		const cy = r.top + r.height / 2;
		const lands = (x: number, y: number) => {
			const top = document.elementFromPoint(x, y);
			return !!top && (top === el || el.contains(top));
		};
		// Each way from the centre on its own: a box may hang to one side of its glyph.
		let left = 0;
		while (left < 120 && lands(cx - left - 0.5, cy)) left += 1;
		let right = 0;
		while (right < 120 && lands(cx + right + 0.5, cy)) right += 1;
		const w = left + right;
		// Up and down from the centre on their own: a box may hang below its glyph and not above.
		let up = 0;
		while (up < 80 && lands(cx, cy - up - 0.5)) up += 1;
		let down = 0;
		while (down < 80 && lands(cx, cy + down + 0.5)) down += 1;
		const h = up + down;
		return { w, h };
	});
}

test('the hand: beside the take on every screen, named for the Make Demands winner, with a 44px tap box covering nothing else', async ({
	browser,
}) => {
	const f = await H.seedMD({ target: 'spread_rumors' });
	await rumorsChoosing(f, BOB_KEEPS as never);
	const { alice, bob, carol } = await H.openPages(browser, f);

	for (const [who, page] of [
		['alice', alice],
		['bob', bob],
		['carol', carol],
	] as const) {
		// One hand, on the take, from the chooser's seat, the preparer's, and a bystander's copy.
		await expect(handsIn(page), who).toHaveCount(1);
		const hand = page.locator(`${TAKE} button`);
		await expect(hand, who).toHaveAttribute('aria-label', "About bob's demand");
		expect(await offCentre(hand), `${who}: glyph centred in its box`).toBeLessThanOrEqual(1);
		const box = await tapBox(hand);
		expect(box.w, `${who} tap width`).toBeGreaterThanOrEqual(44);
		expect(box.h, `${who} tap height`).toBeGreaterThanOrEqual(44);
		expect(await handsTheTapsOfOthers(page, hand), `${who}: controls the hand covers`).toEqual([]);
		expect(await rowsGrown(page), `${who}: the row is as tall as the pick`).toEqual([0]);
		// The heading is named by its words, not by the button inside it.
		await expect(page.locator('h2.step-heading'), who).toHaveAccessibleName(/demanded from (you|alice)\. /);
		await expect(page.locator('h2.step-heading'), who).not.toHaveAccessibleName(/About/);
		// Beside the option's row, never inside its buttons.
		await expect(page.locator(`button ${TAKE}`)).toHaveCount(0);
		await expect(page.locator(`.stepper-row ${TAKE}`)).toHaveCount(0);
	}
});

test('the card: the same four draws from the option and from the who-line, in a watcher’s copy too, and opening it picks nothing', async ({
	browser,
}) => {
	const f = await H.seedMD({ target: 'spread_rumors' });
	await rumorsChoosing(f, BOB_KEEPS as never);
	const { alice, bob, carol } = await H.openPages(browser, f);

	const countsBefore = await bob.locator('.stepper-count').allInnerTexts();
	let first = '';
	for (const [who, page] of [
		['bob', bob],
		['alice', alice],
		['carol', carol],
	] as const) {
		await expect(card(page)).toHaveCount(0);
		await page.locator(`${TAKE} button`).click();
		await expect(card(page), who).toBeVisible();
		await expect(card(page).locator('[data-peek-title]')).toContainText("bob's demand");
		// Its arrow aims at the glyph, which sits in the middle of its tap box.
		const middle = async (at: Locator) => {
			const r = (await at.boundingBox())!;
			return r.x + r.width / 2;
		};
		expect(
			Math.abs((await middle(card(page).locator('.arrow'))) - (await middle(page.locator(`${TAKE} .demand-hand`)))),
			`${who}: arrow to glyph`,
		).toBeLessThanOrEqual(2);
		const words = (await card(page).locator('li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
		expect(words, who).toEqual([
			'Choices after the roll bob',
			'Keeps the assets bob',
			'Leverage on the roll alice',
			'The target alice',
		]);
		first ||= words.join('|');
		expect(words.join('|'), `${who} reads what everyone reads`).toBe(first);
		// No sentence in it, and the card sits inside the phone's width.
		await expect(card(page).locator('p')).toHaveCount(0);
		const at = (await card(page).boundingBox())!;
		expect(at.x).toBeGreaterThanOrEqual(0);
		expect(at.x + at.width).toBeLessThanOrEqual(375);
		// The same hand again closes it, as an asset's name does.
		await page.locator(`${TAKE} button`).click();
		await expect(card(page), who).toHaveCount(0);
	}
	// Nothing was picked, on the chooser's screen or anyone's.
	expect(await bob.locator('.stepper-count').allInnerTexts()).toEqual(countsBefore);
	await expect(bob.getByText('Total picks: 0')).toBeVisible();

	// A pick that can take no more still has its hand, and it opens.
	const more = bob.locator('.stepper-row').filter({ hasText: 'Reveal' }).getByRole('button').last();
	await expect(more).toBeEnabled();
	while (await more.isEnabled()) await more.click();
	await expect(bob.locator(`.beside:has(${TAKE}) .stepper-row button`).last()).toBeDisabled();
	await bob.locator(`${TAKE} button[data-demand-peek]`).click();
	await expect(card(bob)).toBeVisible();
	await bob.keyboard.press('Escape');

	// The who-line's hand opens the same card, and Escape closes it.
	for (const page of [bob, alice, carol]) {
		await expect(whoHand(page)).toHaveCount(1);
		await whoHand(page).click();
		await expect(card(page)).toBeVisible();
		expect((await card(page).locator('li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()).join('|')).toBe(
			first,
		);
		await page.keyboard.press('Escape');
		await expect(card(page)).toHaveCount(0);
	}
});

test('the who-line’s hand: a tap box of at least 44 by 24 that covers no other control, and the red words still wrap whole', async ({
	browser,
}) => {
	const f = await H.seedMD({ target: 'spread_rumors' });
	await rumorsChoosing(f, BOB_KEEPS as never);
	const { alice, bob, carol } = await H.openPages(browser, f);
	for (const [who, page] of [
		['bob', bob],
		['alice', alice],
		['carol', carol],
	] as const) {
		const hand = whoHand(page);
		const box = await tapBox(hand);
		expect(box.w, `${who} tap width`).toBeGreaterThanOrEqual(44);
		expect(box.h, `${who} tap height`).toBeGreaterThanOrEqual(24);
		expect(await handsTheTapsOfOthers(page, hand), `${who}: controls the hand covers`).toEqual([]);
		// The hand, "demanded from" and the name are one nowrap piece.
		const piece = page.locator('.who-demanded').first();
		const rects = await piece.evaluate((el) => Array.from(el.getClientRects()).length);
		expect(rects, `${who}: one piece, on one line`).toBe(1);
	}
	// With the longest names the game allows (20 characters) the line wraps, and the red piece moves down whole:
	// the hand, "demanded from" and the name are never split, and the hand keeps its tap box and covers nothing.
	await carol.evaluate(() => {
		for (const el of document.querySelectorAll('h2 .player-name-text, h2 .who-demanded .player-name'))
			el.textContent = 'Wilhelmina-Frederica';
	});
	const piece = carol.locator('.who-demanded').first();
	expect(await piece.evaluate((el) => Array.from(el.getClientRects()).length), 'one piece, never split').toBe(1);
	const wrapped = await carol.locator('h2 .who-line').evaluate((el) => el.getBoundingClientRect().height);
	expect(wrapped, 'the line wrapped onto a second line').toBeGreaterThan(30);
	const hand = whoHand(carol);
	const box = await tapBox(hand);
	expect(box.w).toBeGreaterThanOrEqual(44);
	expect(box.h).toBeGreaterThanOrEqual(24);
	expect(await handsTheTapsOfOthers(carol, hand)).toEqual([]);
});

test('the card closes when the step it was opened from goes', async ({ browser }) => {
	const f = await H.seedMD({ target: 'spread_rumors' });
	await rumorsChoosing(f, BOB_KEEPS as never);
	const { carol } = await H.openPages(browser, f);

	await carol.locator(`${TAKE} button`).click();
	await expect(card(carol)).toBeVisible();

	// Bob makes alice's two picks (neither takes an asset, so the plan resolves with no consent step).
	await H.call(f.api.bob, 'post', `/api/plans/${f.targetID}/make-choice`, {
		result: 'make',
		choices: ['reveal_source', 'reveal_source'],
	});
	await expect(card(carol)).toHaveCount(0);
	await expect(handsIn(carol)).toHaveCount(0);
});

test('a hand beside a one-line heading hangs out of it: the row does not grow and nothing is covered', async ({
	browser,
}) => {
	// The rumor is about carol's asset, so the take from them needs their yes.
	const f = await H.seedMD({ target: 'spread_rumors', rumorOn: 'carol' });
	await rumorsChoosing(f, BOB_KEEPS as never);
	const { plans } = await H.call(f.api.alice, 'get', `/api/tables/${f.gameID}/plans`);
	const targetID = (plans as { id: number; target_asset_id: number }[]).find(
		(p) => p.id === f.targetID,
	)!.target_asset_id;
	const { assets } = await H.call(f.api.alice, 'get', `/api/tables/${f.gameID}/assets`);
	const list = assets as { id: number; owner_id: number; is_main_character: boolean }[];
	const owner = list.find((a) => a.id === targetID)!.owner_id;
	const loot = list.find((a) => a.owner_id === owner && !a.is_main_character)!.id;
	await H.call(f.api.bob, 'post', `/api/plans/${f.targetID}/request-take-consent`, {
		choices: ['take_asset', 'reveal_source'],
		result: 'make',
		take_asset_ids: [loot],
	});
	const pages = await H.openPages(browser, f);
	for (const [who, page] of Object.entries(pages)) {
		const hand = page.locator('[data-gain="spread_rumors/step/take_consent"] button');
		await expect(hand, who).toHaveCount(1);
		expect(await rowsGrown(page), who).toEqual([0]);
		// The hand's box starts just after the heading's words, not out at the row's right end.
		const gap = await hand.evaluate((el) => {
			const words = document.createRange();
			words.selectNodeContents(el.closest('.beside')!.querySelector('.choices-header')!);
			return el.getBoundingClientRect().left - words.getBoundingClientRect().right;
		});
		expect(gap, `${who}: from the words to the hand's box`).toBeGreaterThanOrEqual(0);
		expect(gap, `${who}: from the words to the hand's box`).toBeLessThanOrEqual(8);
		expect(await offCentre(hand), `${who}: glyph centred in its box`).toBeLessThanOrEqual(1);
		const box = await tapBox(hand);
		expect(box.w, `${who} tap width`).toBeGreaterThanOrEqual(44);
		expect(box.h, `${who} tap height`).toBeGreaterThanOrEqual(24);
		expect(await handsTheTapsOfOthers(page, hand), `${who}: controls the hand covers`).toEqual([]);
	}
});

test('beside a chip the glyph is centred in its tap box', async ({ browser }) => {
	const f = await H.seedMD({ target: 'make_introductions', power: [1, 0, 2] });
	await H.prepareDemand(f);
	await H.reachRow(f);
	await H.rollDemand(f, 'make');
	await H.draftWants(f, BOB_KEEPS as never);
	await H.completeDemand(f);
	await H.startTarget(f);
	await H.call(f.api.alice, 'post', `/api/plans/${f.targetID}/finalize-peers`, { names: ['Lady Vell', 'Master Oren'] });
	const { roll } = await H.call(f.api.alice, 'get', `/api/tables/${f.gameID}/rolls/active`);
	await H.call(f.api.alice, 'post', `/api/rolls/${roll.id}/skip-vote`);
	await H.call(f.api.alice, 'post', '/api/dev/force-roll', { roll_id: roll.id, result: 1 });
	const { bob } = await H.openPages(browser, f);

	const hand = bob.locator('.chip-row [data-gain="make_introductions/mar/broken_journey"] button');
	await expect(hand).toHaveCount(1);
	expect(await offCentre(hand)).toBeLessThanOrEqual(1);
});

test('when the preparer keeps the assets themself there is no hand beside any pick', async ({ browser }) => {
	const f = await H.seedMD({ target: 'spread_rumors' });
	// Alice drafts first: she takes keep_assets and control_leverage; bob takes perform_steps, so he still
	// stands in, and the keep_or_change_target decision is his to make.
	await H.prepareDemand(f);
	await H.reachRow(f);
	await H.rollDemand(f, 'make');
	await H.draftWants(f, {
		alice: ['keep_assets', 'control_leverage'],
		bob: ['perform_steps', 'keep_or_change_target'],
	});
	await H.completeDemand(f);
	await H.startTarget(f);
	const cast = await H.call(f.api.alice, 'post', `/api/plans/${f.targetID}/sr-cast-roll`, {
		rumor: 'A rumor.',
		how: 'Over the wine.',
	});
	await H.call(f.api.alice, 'post', `/api/rolls/${cast.roll.id}/skip-vote`);
	await H.call(f.api.bob, 'post', `/api/plans/${f.targetID}/demand-retarget`, { keep: true });
	await makeIt(f, cast.roll.id);
	const { alice, bob, carol } = await H.openPages(browser, f);
	for (const page of [alice, bob, carol]) {
		await expect(page.getByText('Total picks')).toBeVisible();
		await expect(handsIn(page)).toHaveCount(0);
	}
});

// Make Introductions: a newcomer delayed on a mar arrives on a later row, in no plan, where only "keep
// assets" follows bob's demand. The hand there opens a card that says so.
test('the card on a delayed newcomer’s arrival: N/A for every draw but the assets', async ({ browser }) => {
	const f = await H.seedMD({ target: 'make_introductions', power: [1, 0, 2] });
	await H.prepareDemand(f);
	await H.reachRow(f);
	await H.rollDemand(f, 'make');
	await H.draftWants(f, {
		bob: ['keep_assets', 'keep_or_change_target'],
		alice: ['perform_steps', 'control_leverage'],
	});
	await H.completeDemand(f);
	await H.startTarget(f);
	const { alice } = await H.openPages(browser, f);

	const names = alice.getByPlaceholder('Name, title, role…');
	await expect(names).toHaveCount(2);
	await names.nth(0).fill('Lady Ashby');
	await names.nth(1).fill('Sir Oswin');
	await alice.getByRole('button', { name: 'Name peers & roll' }).click();
	const activeRoll = async () => (await H.call(f.api.alice, 'get', `/api/tables/${f.gameID}/rolls/active`)).roll;
	await expect.poll(async () => (await activeRoll())?.plan_id).toBe(f.targetID);
	const roll = await activeRoll();
	await H.call(f.api.alice, 'post', `/api/rolls/${roll.id}/skip-vote`);
	// The mar may need more dice than the two base ones.
	const { assets } = await H.call(f.api.alice, 'get', `/api/tables/${f.gameID}/assets`);
	const mine = (assets as { id: number; owner_id: number; is_leveraged: boolean }[]).filter(
		(a) => a.owner_id === f.ids.alice && !a.is_leveraged,
	);
	for (const a of mine.slice(0, Math.max(0, roll.difficulty - 2)))
		await H.call(f.api.alice, 'post', `/api/rolls/${roll.id}/leverage`, { asset_id: a.id });
	await H.call(f.api.alice, 'post', '/api/dev/force-roll', { roll_id: roll.id, outcome: 'mar' });

	const rows = async (hand: Locator) => {
		await hand.click();
		await expect(card(alice)).toBeVisible();
		const words = (await card(alice).locator('li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
		await hand.click();
		await expect(card(alice)).toHaveCount(0);
		return words;
	};
	// The "Delayed" pick is on the introduction itself, so its card has the real draws.
	expect(await rows(alice.locator('[data-gain="make_introductions/mar/delayed"] button'))).toContain(
		'Leverage on the roll alice',
	);

	await alice.getByRole('button', { name: 'Broken journey', exact: true }).click();
	await alice
		.getByPlaceholder('A description, a function, a fun fact, or something more poetic…')
		.fill('A herald of the old court.');
	await alice.getByPlaceholder('The mark of an arduous journey…').fill('Lamed by a fall on the road.');
	await alice.getByRole('button', { name: 'Resolve peer' }).click();
	await expect(alice.getByText('(1 remaining):')).toBeVisible();
	await alice.getByRole('button', { name: 'Delayed', exact: true }).click();
	await alice.getByRole('button', { name: 'Resolve peer' }).click();

	const delayedTo = async () => {
		const { rows: record } = await H.call(f.api.alice, 'get', `/api/tables/${f.gameID}/record`);
		return (record as { row_number: number; arrivals: unknown[] }[]).find((r) => r.arrivals.length)?.row_number ?? 0;
	};
	await expect.poll(delayedTo).toBeGreaterThan(0);
	await H.call(f.api.alice, 'post', '/api/dev/advance-row', { game_id: f.gameID, row: await delayedTo() });
	await expect(alice.getByRole('button', { name: 'They arrive' })).toBeVisible();

	expect(await rows(alice.locator('[data-gain="make_introductions/mar/delayed"] button'))).toEqual([
		'Choices after the roll N/A',
		'Keeps the assets bob',
		'Leverage on the roll N/A',
		'The target N/A',
	]);
});
