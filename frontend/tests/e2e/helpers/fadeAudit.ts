import { expect, type Page } from '../fixtures';

// The browser half of the watcher's-copy guards (the stylesheet half is `watchingCopy.test.ts`, "the
// recipe in app.css"). A copy is muted by `filter: grayscale()` + `opacity` on the topmost boxes that hold
// no part of the viewer's own (app.css, [data-watching]). Real CSS on a real page is the only place the
// selector can be checked, so this walks the DOM and reports what breaks the rules:
//
//   - a faded box that holds an own part (the who-line `[data-own]`, an `off` block): a child can't undo
//     its parent's fade, so the own part would be muted
//   - an own part inside a faded box, for the same reason
//   - a faded box inside a faded box: the copy would be muted twice
//   - a word in a copy with no faded box over it: it would read as live (a `display: contents` child
//     takes no filter, which is how this happens)
//   - a `position: fixed` box under a faded one: a filter makes it the containing block, so the box
//     would be pinned to the copy and not the screen
//
// It looks at what is drawn now, so open the step you mean to check first.
export async function fadeAudit(page: Page): Promise<{ faded: number; problems: string[] }> {
	return page.evaluate(() => {
		const OWN = "[data-watching='off'], [data-own]";
		const isFaded = (el: Element) => getComputedStyle(el).filter.startsWith('grayscale');
		const path = (el: Element) => {
			const bits: string[] = [];
			for (let e: Element | null = el; e && bits.length < 4; e = e.parentElement) {
				bits.unshift(e.tagName.toLowerCase() + (e.classList[0] ? '.' + e.classList[0] : ''));
			}
			return bits.join(' > ');
		};
		const problems: string[] = [];
		const all = [...document.querySelectorAll('*')];
		const faded = all.filter(isFaded);
		const fadedAncestor = (el: Element) => {
			for (let e = el.parentElement; e; e = e.parentElement) if (isFaded(e)) return e;
			return null;
		};

		for (const el of faded) {
			if (el.querySelector(OWN)) problems.push(`faded box holds an own part: ${path(el)}`);
			if (fadedAncestor(el)) problems.push(`faded twice: ${path(el)}`);
		}
		for (const el of document.querySelectorAll(OWN)) {
			if (isFaded(el) || fadedAncestor(el)) problems.push(`own part is faded: ${path(el)}`);
		}
		for (const el of all) {
			if (getComputedStyle(el).position === 'fixed' && (isFaded(el) || fadedAncestor(el))) {
				problems.push(`fixed box under a faded one: ${path(el)}`);
			}
		}
		// Every drawn word inside a copy (and not in an own part) sits under exactly one faded box.
		for (const copy of document.querySelectorAll("[data-watching='true']")) {
			const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
			for (let n = walker.nextNode(); n; n = walker.nextNode()) {
				const parent = n.parentElement;
				if (!parent || !n.textContent?.trim()) continue;
				if (parent.closest(OWN) || parent.closest('.sr-only, script, style')) continue;
				if (!parent.getClientRects().length || getComputedStyle(parent).visibility === 'hidden') continue;
				if (!isFaded(parent) && !fadedAncestor(parent)) {
					problems.push(`word in a copy with no fade: "${n.textContent.trim().slice(0, 30)}" in ${path(parent)}`);
				}
			}
		}
		return { faded: faded.length, problems: [...new Set(problems)] };
	});
}

/** The page shows a copy, and the fade on it breaks none of the rules above. */
export async function expectFadeSound(page: Page): Promise<void> {
	const { faded, problems } = await fadeAudit(page);
	expect(problems, 'a watcher copy was not faded exactly once, or an own part was').toEqual([]);
	expect(faded, 'a copy has at least one faded box').toBeGreaterThan(0);
}

/** The fade a copy sits under, as the browser computes it (the tokens' values). */
export async function fadeOf(loc: ReturnType<Page['locator']>): Promise<{ filter: string; opacity: string }> {
	return loc.evaluate((el) => {
		for (let e: Element | null = el; e; e = e.parentElement) {
			const cs = getComputedStyle(e);
			if (cs.filter.startsWith('grayscale')) return { filter: cs.filter, opacity: cs.opacity };
		}
		return { filter: 'none', opacity: '1' };
	});
}

/** Keeps a screenshot when SHOTS_DIR is set (the PR's before/after). */
export async function shot(page: Page, label: string): Promise<void> {
	const dir = process.env.SHOTS_DIR;
	if (dir) await page.screenshot({ path: `${dir}/${label}.png` });
}
