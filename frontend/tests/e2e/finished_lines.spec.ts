import { test, expect, type Locator, type Page } from './fixtures';
import * as H from './helpers/make_demands';

// A finished step is always one line (owner ruling, 2026-11-30). A line that does
// not fit is cut with an ellipsis and opens on tap, IN PLACE, to the whole text (the
// row stops cutting and wraps; the words are drawn once); one that fits and has
// nothing more to say presses nothing. A note with a line break counts as cut at any
// width. Otherwise whether a line is cut is measured in
// the browser where it renders, so the same line is a button on a phone and plain
// text on a wide screen. A render has no layout, so the unit suite
// (plans/shared/steps.test.ts) reads the wiring; this is the measuring itself.
//
// The subject is a Make Demands that has rolled and is waiting on the draft: its
// finished lines are the preparation line ("bob prepared Make Demands against
// alice's Seek Answers (row 5)", the one that used to wrap), bob's note, and the
// roll's line, which has a detail. Setup goes over the API.

H.cleanupAfterEach();
// What this spec is about comes after a roll, so the roll's sheet is closed as it gets in the way.
test.use({ passRollSheets: true });

/** A Make Demands past its roll, opened as each player on a phone. */
async function demandAfterRoll(browser: Parameters<typeof H.openPages>[0], notes?: string) {
	const f = await H.seedMD();
	if (notes) {
		// prepareDemand fixes its own short note; a given one is sized (noteInTheBand) to fit a desktop column and not a phone's.
		await H.runScene(f, 'bob');
		const md = await H.call(f.api.bob, 'post', `/api/tables/${f.gameID}/prepare-plan`, {
			plan_type: 'make_demands',
			target_plan_id: f.targetID,
			preparation_notes: notes,
		});
		f.demandID = md.plan.id;
	} else {
		await H.prepareDemand(f);
	}
	await H.reachRow(f);
	await H.rollDemand(f, 'make');
	return { f, pages: await H.openPages(browser, f) };
}

/**
 * A note sized for THIS browser's font metrics, never a fixed string: a platform that sets
 * the same words a few pixels wider (Linux's Chromium does: 374px where macOS's 360)
 * would tip a hand-sized note from "fits" to "cut" at the wide column. It is found by
 * measuring, in a throwaway game, the three widths that matter on a wide screen:
 *   - `plain`: the room a line has when it presses nothing,
 *   - `shut`:  the room it has once it is cut, because its own chevron (and the gap
 *              beside it) is drawn in the row and narrows the text,
 *   - the words' own width, by setting candidates in a copy of bob's real line.
 * The note is aimed at the middle of (shut, plain]: past a phone's column, so cut
 * there, and inside the wide column, so plain there. It is also the band a line can
 * be stuck in when it arrives from a narrower window (a button because it is cut,
 * cut because it is a button), which a note nearer either end would never reach.
 */
let bandNote: Promise<string> | undefined;
function noteInTheBand(browser: Parameters<typeof H.openPages>[0]) {
	return (bandNote ??= (async () => {
		const { pages } = await demandAfterRoll(browser);
		const page = pages.alice;
		const prep = page.locator('.done-step', { hasText: 'bob prepared Make Demands' });
		await expect(prep.getByRole('button')).toBeVisible({ timeout: 10_000 });
		// At 375px the preparation line is cut: its chevron and the gap beside it are what a cut line pays.
		const chevron = await prep.evaluate((el) => {
			const row = el.querySelector<HTMLElement>('.done-line')!;
			return (
				el.querySelector<HTMLElement>('.row-mark')!.offsetWidth + (parseFloat(getComputedStyle(row).columnGap) || 0)
			);
		});
		await page.setViewportSize({ width: 1400, height: 900 });
		const note = page.locator('.done-step', { hasText: 'Hand it over' });
		await expect(note.getByRole('button'), 'the short note fits a wide column').toHaveCount(0);
		const found = await note.evaluate((el, chevron) => {
			const text = el.querySelector<HTMLElement>('.done-text')!;
			const plain = text.clientWidth;
			// A copy of the line to measure candidates in, out of the row's flow.
			const copy = text.cloneNode(true) as HTMLElement;
			Object.assign(copy.style, {
				position: 'absolute',
				visibility: 'hidden',
				flex: 'none',
				width: 'max-content',
				overflow: 'visible',
			});
			text.parentElement!.append(copy);
			const copyQuote = copy.querySelector<HTMLElement>('.quote')!;
			const width = (words: string) => {
				copyQuote.textContent = `\u201c${words}\u201d`;
				return copy.getBoundingClientRect().width;
			};
			const aim = plain - chevron / 2;
			const pool =
				'Hand it over, or else, and be quick about it, my lord. I shall not ask a second time, nor a third.'.split(' ');
			let words = '';
			for (const w of pool) {
				const next = words ? `${words} ${w}` : w;
				if (width(next) > aim) break;
				words = next;
			}
			// Words come in 20 to 60px steps; a few narrow letters close the rest of the gap.
			while (width(words) < aim - 3) words += 'i';
			const result = { words, width: width(words), plain, shut: plain - chevron };
			copy.remove();
			return result;
		}, chevron);
		expect(found.words.startsWith('Hand it over'), 'the note keeps the words the specs look for').toBe(true);
		expect(found.width, 'wider than a cut line has').toBeGreaterThan(found.shut);
		expect(found.width, 'narrower than a plain line has').toBeLessThanOrEqual(found.plain);
		return found.words;
	})());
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
			expect(
				await step.evaluate((el, words) => el.textContent!.replace(/\s+/g, ' ').split(words).length - 1, line.words),
				`${what} is drawn once`,
			).toBe(1);
		} else {
			const body = step.locator('.done-detail');
			await expect(body, `${what} opens its detail`).toBeVisible();
			expect((await describeLine(step)).lines, `${what} stays one line`).toBe(1);
		}
		await button.click();
		await expect(button).toHaveAttribute('aria-expanded', 'false');
	}
}

test('375px: every finished line is one line; the cut ones and those with a detail have a chevron, the rest press nothing', async ({
	browser,
}) => {
	const { pages } = await demandAfterRoll(browser);
	for (const who of ['bob', 'alice', 'carol'] as const) {
		await expect(pages[who].locator('.done-step', { hasText: 'bob prepared Make Demands' })).toBeVisible({
			timeout: 10_000,
		});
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

test('375px: a preparation note keeps its own line breaks once its line is opened, and runs them together shut', async ({
	browser,
}) => {
	// Owner ruling 2026-12-03: a player's words keep their line breaks wherever their whole text is shown.
	// The shut line is one line (nowrap), so the breaks show only once it is opened.
	const notes = 'Hand it over, or else.\nBe quick about it, my lord.\nI shall not ask a second time.';
	const { pages } = await demandAfterRoll(browser, notes);
	const note = pages.alice.locator('.done-step', { hasText: 'Be quick about it' });
	await expect(note).toBeVisible({ timeout: 10_000 });
	const button = note.getByRole('button');
	await expect(button, 'the note is cut at 375px, so it presses').toBeVisible();
	await expect(button).toHaveAttribute('aria-expanded', 'false');
	const words = note.locator('.prep-notes');
	expect(await words.evaluate((el) => getComputedStyle(el).whiteSpace), 'shut, the notes run together').toBe('nowrap');
	expect((await describeLine(note)).lines, 'shut, it is one line').toBe(1);

	await button.click();
	await expect(button).toHaveAttribute('aria-expanded', 'true');
	expect(await words.evaluate((el) => getComputedStyle(el).whiteSpace), 'opened, the breaks are kept').toBe('pre-wrap');
	// Three written lines are drawn as at least three lines, not one run.
	expect((await describeLine(note)).lines).toBeGreaterThanOrEqual(3);
	await expect(note.locator('.prep-notes')).toContainText('I shall not ask a second time.');
});

test('a short preparation note with a line break presses at any width, and opens to its two lines', async ({
	browser,
}) => {
	const { pages } = await demandAfterRoll(browser, 'Hand it over.\nBe quick.');
	const page = pages.alice;
	const note = page.locator('.done-step', { hasText: 'Be quick' });
	const button = note.getByRole('button');
	await expect(button).toBeVisible({ timeout: 10_000 });
	expect((await describeLine(note)).lines, 'shut, it is one line').toBe(1);
	// The words fit here: only the break keeps the line pressable, and no width brings it back.
	await page.setViewportSize({ width: 1400, height: 900 });
	await button.click();
	await expect.poll(async () => (await describeLine(note)).lines).toBe(2);
});

test('a line that is cut on a phone is plain on a wide screen, and follows the window as it is resized', async ({
	browser,
}) => {
	// The play column stops growing at about 424px, so the preparation line is cut there too;
	// bob's note is measured (noteInTheBand) to run past a phone's column and fit a desktop one.
	const words = await noteInTheBand(browser);
	const { pages } = await demandAfterRoll(browser, words);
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
	await expect(note.locator('.done-text')).toContainText(words);
	await expect(note.locator('.done-detail')).toHaveCount(0);
});

test('an open cut line closes when the window grows until it fits, and keeps its focus', async ({ browser }) => {
	// Closing is the choice (an open line that fits has nothing left to show). The button goes
	// with it, so focus it held moves to the line's own step, never to <body>.
	const { pages } = await demandAfterRoll(browser, await noteInTheBand(browser));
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
	const { pages } = await demandAfterRoll(browser, await noteInTheBand(browser));
	const page = pages.alice;
	const note = page.locator('.done-step', { hasText: 'Hand it over' });
	await note.getByRole('button').click();
	await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
	await page.setViewportSize({ width: 1400, height: 900 });
	await expect(note.getByRole('button')).toHaveCount(0);
	expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
});
