import { test, expect, type Locator, type Page } from './fixtures';
import * as H from './helpers/make_demands';

// A finished step is always one line (owner ruling, 2026-11-30). A line that does
// not fit is cut with an ellipsis and opens on tap, IN PLACE, to the whole text (the
// row stops cutting and wraps; the words are drawn once); one that fits and has
// nothing more to say presses nothing. Whether a line is cut is measured in
// the browser where it renders, so the same line is a button on a phone and plain
// text on a wide screen. A render has no layout, so the unit suite
// (plans/shared/steps.test.ts) reads the wiring; this is the measuring itself.
//
// The subject is a Make Demands that has rolled and is waiting on the draft: its
// finished lines are the preparation line ("bob prepared Make Demands against
// alice's Seek Answers (row 5)", the one that used to wrap), bob's note, and the
// roll's line, which has a detail. Setup goes over the API.

H.cleanupAfterEach();

/** A Make Demands past its roll, opened as each player on a phone. */
async function demandAfterRoll(browser: Parameters<typeof H.openPages>[0], notes?: string) {
	const f = await H.seedMD();
	if (notes) {
		// prepareDemand fixes its own short note; this one is sized to fit a desktop column and not a phone's.
		await H.runScene(f, 'bob');
		const md = await H.call(f.api.bob, 'post', `/api/tables/${f.gameID}/prepare-plan`, {
			plan_type: 'make_demands', target_plan_id: f.targetID, preparation_notes: notes,
		});
		f.demandID = md.plan.id;
	} else {
		await H.prepareDemand(f);
	}
	await H.reachRow(f);
	await H.rollDemand(f, 'make');
	return { f, pages: await H.openPages(browser, f) };
}

const steps = (page: Page) => page.locator('.done-step');

/** What a finished line is, as drawn: one line or more, cut or not, pressable or not. */
async function describeLine(step: Locator) {
	return step.evaluate((el) => {
		const text = el.querySelector<HTMLElement>('.done-line .done-text')!;
		const lineHeight = parseFloat(getComputedStyle(text).lineHeight);
		return {
			words: text.textContent!.replace(/\s+/g, ' ').trim(),
			lines: Math.round(text.getBoundingClientRect().height / lineHeight),
			cut: text.scrollWidth > text.clientWidth,
			pressable: !!el.querySelector('button.tap-row'),
			chevron: !!el.querySelector('.row-mark.caret'),
		};
	});
}

async function expectRuleHolds(page: Page) {
	const all = await steps(page).all();
	expect(all.length, 'there are finished lines to look at').toBeGreaterThanOrEqual(3);
	for (const step of all) {
		const line = await describeLine(step);
		const what = `"${line.words}"`;
		expect(line.lines, `${what} is one line`).toBe(1);
		if (line.cut) {
			expect(line.pressable, `${what} is cut, so it presses`).toBe(true);
			expect(line.chevron, `${what} is cut, so it has a chevron`).toBe(true);
		}
		expect(line.pressable, `${what}: a chevron and a button go together`).toBe(line.chevron);
		if (!line.pressable) continue;
		// Opened, a cut line wraps in place to its whole text, drawn once; a line that merely has
		// a detail keeps its one line and opens the detail beneath.
		const button = step.locator('button.tap-row');
		await button.click();
		await expect(button).toHaveAttribute('aria-expanded', 'true');
		const text = step.locator('.done-text');
		if (line.cut) {
			await expect(text, `${what} still carries its whole text`).toHaveText(line.words);
			expect(await text.evaluate((el) => el.scrollWidth <= el.clientWidth), `${what} no longer cuts`).toBe(true);
			expect((await describeLine(step)).lines, `${what} wraps to show all of it`).toBeGreaterThan(1);
			expect(await step.evaluate((el, words) => el.textContent!.replace(/\s+/g, ' ').split(words).length - 1, line.words), `${what} is drawn once`).toBe(1);
		} else {
			const body = step.locator('.done-detail');
			await expect(body, `${what} opens its detail`).toBeVisible();
			expect((await describeLine(step)).lines, `${what} stays one line`).toBe(1);
		}
		await button.click();
		await expect(button).toHaveAttribute('aria-expanded', 'false');
	}
}

test('375px: every finished line is one line; the cut ones and those with a detail have a chevron, the rest press nothing', async ({ browser }) => {
	const { pages } = await demandAfterRoll(browser);
	for (const who of ['bob', 'alice', 'carol'] as const) {
		await expect(pages[who].locator('.done-step', { hasText: 'bob prepared Make Demands' })).toBeVisible({ timeout: 10_000 });
		await expectRuleHolds(pages[who]);
	}
});

test('375px: the preparation line is cut, opens to the whole of it, and shuts again', async ({ browser }) => {
	const { pages } = await demandAfterRoll(browser);
	const alice = pages.alice;
	const prep = alice.locator('.done-step', { hasText: 'bob prepared Make Demands' });
	await expect(prep).toBeVisible({ timeout: 10_000 });

	const text = prep.locator('.done-text');
	expect(await text.evaluate((el) => el.scrollWidth > el.clientWidth), 'the line is cut with an ellipsis').toBe(true);
	expect(await text.evaluate((el) => getComputedStyle(el).textOverflow)).toBe('ellipsis');
	const button = prep.getByRole('button');
	await expect(button).toHaveAttribute('aria-expanded', 'false');
	expect((await button.boundingBox())!.height, 'a cut line keeps the 44px tap target').toBeGreaterThanOrEqual(44);

	// The whole text a tap away: the row itself stops cutting and wraps, and says it once.
	await button.click();
	await expect(text).toContainText("bob prepared Make Demands against alice's Seek Answers");
	await expect(text).toContainText('(row 5)');
	expect(await text.evaluate((el) => el.scrollWidth <= el.clientWidth), 'nothing is cut now').toBe(true);
	expect((await describeLine(prep)).lines).toBeGreaterThan(1);
	await expect(prep.locator('.done-detail'), 'no second copy beneath').toHaveCount(0);

	// A keyboard reaches and works it: it is a real button.
	await button.press('Enter');
	await expect(button).toHaveAttribute('aria-expanded', 'false');
	expect((await describeLine(prep)).lines, 'shut, it is one line again').toBe(1);
});

test('a line that is cut on a phone is plain on a wide screen, and follows the window as it is resized', async ({ browser }) => {
	// The play column stops growing at about 424px, so the preparation line is cut there too;
	// bob's note is sized to run past a phone's column and fit a desktop one.
	const { pages } = await demandAfterRoll(browser, 'Hand it over, or else, and be quick about it, my lord.');
	const page = pages.alice;
	const note = page.locator('.done-step', { hasText: 'Hand it over' });
	await expect(note.getByRole('button')).toBeVisible({ timeout: 10_000 });
	expect((await describeLine(note)).cut).toBe(true);

	await page.setViewportSize({ width: 1400, height: 900 });
	await expect(note.getByRole('button'), 'it fits, so it presses nothing').toHaveCount(0);
	await expect(note).not.toHaveClass(/disclosure/);
	const wide = await describeLine(note);
	expect(wide.cut).toBe(false);
	expect(wide.lines).toBe(1);
	expect(wide.chevron).toBe(false);

	await page.setViewportSize({ width: 375, height: 812 });
	await expect(note.getByRole('button')).toBeVisible();
	await note.getByRole('button').click();
	await expect(note.locator('.done-text')).toContainText('Hand it over, or else, and be quick about it, my lord.');
	await expect(note.locator('.done-detail')).toHaveCount(0);
});

test('an open cut line closes when the window grows until it fits, and keeps its focus', async ({ browser }) => {
	// Closing is the choice (an open line that fits has nothing left to show). The button goes
	// with it, so focus it held moves to the line's own step, never to <body>.
	const { pages } = await demandAfterRoll(browser, 'Hand it over, or else, and be quick about it, my lord.');
	const page = pages.alice;
	const note = page.locator('.done-step', { hasText: 'Hand it over' });
	const button = note.getByRole('button');
	await button.click();
	await expect(button).toHaveAttribute('aria-expanded', 'true');
	await button.focus();
	await expect(button).toBeFocused();

	await page.setViewportSize({ width: 1400, height: 900 });
	await expect(note.getByRole('button')).toHaveCount(0);
	await expect(note).not.toHaveClass(/disclosure/);
	expect((await describeLine(note)).lines).toBe(1);
	expect(await page.evaluate(() => document.activeElement?.classList.contains('done-step'))).toBe(true);

	// And back on a phone it is shut: the open state did not outlive the room.
	await page.setViewportSize({ width: 375, height: 812 });
	await expect(note.getByRole('button')).toHaveAttribute('aria-expanded', 'false');
});

test('a cut line that is not focused closes without touching focus', async ({ browser }) => {
	const { pages } = await demandAfterRoll(browser, 'Hand it over, or else, and be quick about it, my lord.');
	const page = pages.alice;
	const note = page.locator('.done-step', { hasText: 'Hand it over' });
	await note.getByRole('button').click();
	await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
	await page.setViewportSize({ width: 1400, height: 900 });
	await expect(note.getByRole('button')).toHaveCount(0);
	expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
});
