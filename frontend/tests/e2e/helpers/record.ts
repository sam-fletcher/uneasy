// For the specs that jump from the Public Record to the chat.

import type { APIRequestContext, Page } from '@playwright/test';
import { expect } from '../fixtures';

/** Posts enough talk, by `talker`, that what came before it is out of the window a table opens on
 *  (the newest 100), and marks it all read for `reader`: unread posts are loaded however old. */
export async function talkPastTheWindow(
	gameID: number,
	talker: APIRequestContext,
	reader: APIRequestContext,
): Promise<void> {
	for (let i = 0; i < 110; i++) {
		const res = await talker.post(`/api/tables/${gameID}/posts`, { data: { body: `talk ${i}` } });
		expect(res.ok()).toBeTruthy();
	}
	const read = await reader.put(`/api/tables/${gameID}/read-marker`, { data: { last_read_post_id: 1e12 } });
	expect(read.ok()).toBeTruthy();
}

/** Holds every request a jump makes to find its post until the spec releases it, in the order asked. */
export async function holdAnchors(page: Page): Promise<{ release: (n: number) => Promise<void> }> {
	const held: (() => void)[] = [];
	await page.route('**/posts/anchor**', async (route) => {
		await new Promise<void>((go) => held.push(go));
		await route.continue();
	});
	return {
		/** Lets the nth request through, and resolves once the page has had its answer. */
		release: async (n: number) => {
			await expect.poll(() => held.length).toBeGreaterThan(n);
			const answered = page.waitForResponse((r) => r.url().includes('/posts/anchor'));
			held[n]();
			await (await answered).finished();
		},
	};
}
