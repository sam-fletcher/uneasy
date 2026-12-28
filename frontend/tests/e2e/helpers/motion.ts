// The own-move motion (lib/motion/ownMove.ts) in specs. It leaves a picture of the old step in the
// page for a moment and fades a copy's grey in, so a spec that reads right after a tap would find two
// of a thing, or a grey half way. So it is off in every spec (fixtures.ts) except one that records it.

import type { BrowserContext, Page } from '@playwright/test';

/** Turns the own-move animations off in every page of a context that doesn't record them: with no
 *  animation the old picture goes at once, and the grey arrives in one frame. */
export async function stillOwnMoves(context: BrowserContext): Promise<void> {
	await context.addInitScript(() => {
		document.addEventListener('DOMContentLoaded', () => {
			if ('ownMoveSeen' in window) return;
			const style = document.createElement('style');
			style.textContent =
				'.step-ghost, .step-rising, .choice-note.landing, [data-dimming], [data-dimming] * { animation: none !important }';
			document.head.append(style);
		});
	});
}

/** Leaves the own-move motion on in a page and lists which of its animations have started, each named
 *  once. Call it before the page's first navigation; the returned function reads the list, sorted. */
export async function recordMotion(page: Page): Promise<() => Promise<string[]>> {
	await page.addInitScript(() => {
		const seen: string[] = [];
		Object.assign(window, { ownMoveSeen: seen });
		document.addEventListener(
			'animationstart',
			(e) => {
				// Component keyframes carry a scope prefix.
				const name = /(step-rise|step-fade-in|step-leave|copy-dim|name-lands)$/.exec(e.animationName)?.[1];
				if (name && !seen.includes(name)) seen.push(name);
			},
			true,
		);
	});
	return () => page.evaluate(() => [...(window as unknown as { ownMoveSeen: string[] }).ownMoveSeen].sort());
}
