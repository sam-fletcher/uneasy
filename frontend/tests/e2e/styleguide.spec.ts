import { test, expect, type Page } from './fixtures';

// The chip recipe's states, in a real browser.
//
// chip.css is checked in the unit suite by running the cascade over its rules
// (src/lib/components/shared/pieces.test.ts), but that is a model of the
// browser. This is the browser: it opens /dev/styleguide, which needs no login
// and no seeded game, hovers and locks real chips, and reads the colours the
// engine actually painted.
//
// It is the test that would have caught the first version of the recipe, where
// a hover rule out-ranked `.selected` and a hovered selected chip drew a grey
// ring around a gold inset pixel.

/** What `var(token)` resolves to, as the browser's own colour string. */
async function resolve(page: Page, token: string): Promise<string> {
	return page.evaluate((t) => {
		const probe = document.createElement('div');
		probe.style.color = `var(${t})`;
		document.body.appendChild(probe);
		const value = getComputedStyle(probe).color;
		probe.remove();
		return value;
	}, token);
}

/** The pressable chip with this label. The style guide also draws a watcher's
 *  view of the same labels (`theirs`, grey, not pressable), so a bare
 *  getByRole matches both; exclude the theirs specimens. */
const pressable = (page: Page, name: string) =>
	page.getByRole('button', { name, exact: true }).and(page.locator('.chip:not(.theirs)'));

const paint = (chip: ReturnType<Page['getByRole']>) =>
	chip.evaluate((el) => {
		const s = getComputedStyle(el);
		return { border: s.borderTopColor, color: s.color, shadow: s.boxShadow, width: s.width };
	});

test.beforeEach(async ({ page }) => {
	await page.goto('/dev/styleguide');
	await expect(page.getByRole('heading', { name: 'Chips' })).toBeVisible();
});

test('a selected chip keeps its bright gold border at rest and on hover', async ({ page }) => {
	const you = await resolve(page, '--color-you');
	const aid = pressable(page, 'Aid');
	await expect(aid).toHaveAttribute('aria-pressed', 'true');

	const rest = await paint(aid);
	expect(rest.border).toBe(you);
	expect(rest.color).toBe(you);
	expect(rest.shadow).toContain(you); // the second pixel of the 2px border

	await aid.hover();
	const hovered = await paint(aid);
	expect(hovered.border, 'hovering must not repaint a selected chip’s border').toBe(you);
	expect(hovered.shadow).toContain(you);
});

test('an unselected chip lightens its border on hover', async ({ page }) => {
	const interfere = pressable(page, 'Interfere');
	const rest = await paint(interfere);
	expect(rest.border).toBe(await resolve(page, '--color-border-control'));

	await interfere.hover();
	expect((await paint(interfere)).border).toBe(await resolve(page, '--color-border-control-hover'));
});

test('a chosen chip that is locked keeps the gold border and takes faint text', async ({ page }) => {
	const locked = page.getByRole('button', { name: 'Chosen, locked' });
	await expect(locked).toBeDisabled();
	await locked.hover({ force: true });
	const p = await paint(locked);
	expect(p.border).toBe(await resolve(page, '--color-you'));
	expect(p.color).toBe(await resolve(page, '--color-text-faint'));
});

test('choosing a chip never resizes it', async ({ page }) => {
	// The second border pixel is an inset shadow so nothing moves. Compare the
	// chip's laid-out width before and after it becomes the selected one.
	const interfere = pressable(page, 'Interfere');
	const before = (await interfere.boundingBox())!;
	await interfere.click();
	await expect(interfere).toHaveAttribute('aria-pressed', 'true');
	const after = (await interfere.boundingBox())!;
	expect(after.width).toBeCloseTo(before.width, 1);
	expect(after.height).toBeCloseTo(before.height, 1);
});

// A labelled name (its shape, then its name) is a flex box, and a flex box sits on
// the line by its first item's baseline. Its first item used to be the shape, whose
// baseline is its bottom edge, so the name rode 1.8px above "Waiting on" in the
// who-line. These read the browser's own text boxes: the name's text bottom against
// the bottom of the words beside it, in the same who-line.
test('a labelled name sits on the baseline of the words around it in the who-line', async ({ page }) => {
	const lines = await page.evaluate(() => {
		const bottomOf = (el: Node) => {
			const range = document.createRange();
			range.selectNodeContents(el);
			return range.getBoundingClientRect().bottom;
		};
		return [...document.querySelectorAll('.who-line')].flatMap((line) => {
			const faint = line.querySelector('.who-faint');
			if (!faint) return [];
			const faintText = [...faint.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim());
			const base = bottomOf(faintText ?? faint);
			return [...line.querySelectorAll('.player-name-text')].map((name) => bottomOf(name) - base);
		});
	});
	expect(lines.length, 'the style guide draws who-lines with names in them').toBeGreaterThan(0);
	for (const delta of lines) expect(Math.abs(delta), 'name baseline minus the line’s baseline').toBeLessThan(0.5);
});

test('a labelled name keeps its shape centred on the name', async ({ page }) => {
	const offsets = await page.evaluate(() =>
		[...document.querySelectorAll('.player-name.labelled')].map((el) => {
			const shape = el.querySelector('.player-shape')!.getBoundingClientRect();
			const text = el.querySelector('.player-name-text')!.getBoundingClientRect();
			return Math.abs(shape.top + shape.height / 2 - (text.top + text.height / 2));
		}),
	);
	expect(offsets.length).toBeGreaterThan(0);
	for (const off of offsets) expect(off).toBeLessThan(0.5);
});

// A war's sides centre each name in its column, so the shape is in the running text there, and has
// to stay with the first line of a name that wraps.
test('a war side’s shape stays with the first line of a name that wraps', async ({ page }) => {
	// A phone's width, where a long first word does not fit beside its shape.
	await page.setViewportSize({ width: 375, height: 812 });
	const names = await page.locator('.war-sides .player-name-text').evaluateAll((els) =>
		els.map((el) => {
			el.textContent = 'Bartholomew-Ashcombe of the Marches';
			const shape = el.parentElement!.querySelector('.player-shape')!.getBoundingClientRect();
			const lines = el.getClientRects();
			return {
				lines: lines.length,
				offFirstLine: Math.abs(shape.top + shape.height / 2 - (lines[0].top + lines[0].height / 2)),
			};
		}),
	);
	expect(names.length, 'the style guide draws a war’s sides').toBeGreaterThan(0);
	for (const name of names) {
		expect(name.lines, 'the name wraps').toBeGreaterThan(1);
		expect(name.offFirstLine, 'shape centre minus the first line’s').toBeLessThan(0.5);
	}
});
