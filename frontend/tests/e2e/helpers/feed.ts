import type { Page } from '@playwright/test';
import { expect } from '../fixtures';

// Where the chat feed has come to rest.

/** Waits until the feed has stopped scrolling (a smooth scroll moves it every frame). */
export const settled = (feed: ReturnType<Page['locator']>) =>
	feed.evaluate(
		(el) =>
			new Promise<void>((done) => {
				let last = -1;
				let still = 0;
				const frame = () => {
					if (el.scrollTop === last) {
						if (++still >= 20) return done();
					} else {
						still = 0;
						last = el.scrollTop;
					}
					requestAnimationFrame(frame);
				};
				frame();
			}),
	);
/** The post is wholly inside the feed once its scroll has settled. `toBeInViewport()` holds at
 *  the first glimpse of any part of a post, so it passes mid-scroll, and for a post whose foot
 *  is cut off. */
export async function expectLanded(feed: ReturnType<Page['locator']>, post: ReturnType<Page['locator']>) {
	await settled(feed);
	await expect
		.poll(() =>
			post.evaluate((el) => {
				const box = el.closest('.feed')!.getBoundingClientRect();
				const at = el.getBoundingClientRect();
				return at.top >= box.top - 1 && at.bottom <= box.bottom + 1;
			}),
		)
		.toBe(true);
}
