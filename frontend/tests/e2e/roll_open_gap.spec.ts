import { test, expect, type BrowserContext, type Page } from './fixtures';
import { cleanupGameAfterEach } from './helpers';
import * as sa from './helpers/seek_answers';

// The gap above an OPEN dice roll on a plan's card. The roll is drawn inside the finished lines' list
// (ResolvingCard's .done-steps), and that list has no gap above the roll, so an open roll ("Waiting on
// alice", "Your move") sat flush under the line above it while every other open step had the step gap
// (16px). The distance is measured from the page, since a unit test cannot see layout: from the bottom of
// the card's last finished line to the top of its open step's heading. It must match the same distance
// above the pre-roll step, an open step that is not a roll, on the same card. A finished roll is one of
// the finished lines and stays flush with them.
//
// Seek Answers is only the vehicle: a plan with a roll everyone is in.

const track = cleanupGameAfterEach();
const opened: BrowserContext[] = [];
test.afterEach(async () => {
	for (const c of opened.splice(0)) await c.close().catch(() => {});
});

/** The distance, in CSS pixels, from the bottom of the card's last finished line to the top of its open heading. */
const gapAboveOpenStep = (page: Page) =>
	page.evaluate(() => {
		const card = document.querySelector('.plan-panel.resolving');
		if (!card) throw new Error('no resolving card on the page');
		const lines = card.querySelectorAll(':scope > .done-steps > .done-step');
		const last = lines[lines.length - 1];
		const heading = card.querySelector('h2.step-heading');
		if (!last || !heading) throw new Error('the card has no finished line or no open heading');
		return heading.getBoundingClientRect().top - last.getBoundingClientRect().bottom;
	});

for (const width of [375, 1280]) {
	test(`at ${width}px, an open roll sits the step gap below the finished lines, as an open step that is not a roll does`, async ({
		browser,
	}) => {
		const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
		for (const p of [t.alice.page, t.bob.page]) await p.setViewportSize({ width, height: 812 });
		await sa.openTables(t);

		// The pre-roll step is open and is not a roll: its heading has the step gap above it.
		await expect(sa.methodsField(t.alice.page)).toBeVisible({ timeout: 10_000 });
		await expect(t.bob.page.locator('.plan-panel.resolving h2.step-heading')).toBeVisible();
		const preRoll = { alice: await gapAboveOpenStep(t.alice.page), bob: await gapAboveOpenStep(t.bob.page) };
		expect(preRoll.alice).toBeCloseTo(16, 0);
		expect(preRoll.bob).toBeCloseTo(16, 0);

		// Alice posts the pre-roll and casts: the open step is now the roll. Bob watches it.
		await sa.castFromUI(t, 'I have learned the holdfast sits on an old smugglers road.');
		await expect(t.alice.page.locator('.done-steps section.roll-step')).toBeVisible();
		await expect(t.bob.page.locator('.done-steps section.roll-step')).toBeVisible();

		// The open roll's heading sits the same distance below the finished lines, for the roller and the watcher.
		const roll = { alice: await gapAboveOpenStep(t.alice.page), bob: await gapAboveOpenStep(t.bob.page) };
		expect(roll.alice).toBeCloseTo(preRoll.alice, 0);
		expect(roll.bob).toBeCloseTo(preRoll.bob, 0);
	});
}

test('a finished roll stays one of the finished lines, flush with the line above it', async ({ browser }) => {
	const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
	await sa.openTables(t);
	const roll = await sa.castFromUI(t, 'I have learned the holdfast sits on an old smugglers road.');
	await sa.forceRoll(t.alice.ctx.request, roll.id, { outcome: 'make', result: 2 });

	// The roll is now a finished line under the preparation line, with no gap between them (as before).
	await expect(t.alice.page.locator('.done-steps section.roll-step')).toHaveCount(0);
	const flush = await t.alice.page.evaluate(() => {
		// The finished lines, in order: the preparation line, then the roll's line (it sits in its copy's switch).
		const lines = document.querySelectorAll('.plan-panel.resolving > .done-steps .done-step');
		if (lines.length < 2) throw new Error(`expected the preparation line and the roll, got ${lines.length}`);
		return lines[1].getBoundingClientRect().top - lines[0].getBoundingClientRect().bottom;
	});
	expect(flush).toBeCloseTo(0, 0);
});
