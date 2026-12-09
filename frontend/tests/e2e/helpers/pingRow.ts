import type { Page } from '../fixtures';
import { stepHeading } from '../helpers';

/** "Ping me when it's my move" (WatcherPingRow): the watcher's one row above a copy. */
export const pingRow = (page: Page) => page.getByRole('link', { name: /Ping me when it's my move/ });

/** How level the row sits with the step under it: the horizontal distance from its leading bell to the who-line's
 *  left edge (0 when they line up), and the space from the row's rule to the who-line's top. Both are the
 *  play area's own in every phase, so they are the same wherever a copy is drawn. */
export async function pingRowLevel(page: Page): Promise<{ dx: number; gap: number }> {
	const lead = (await pingRow(page).locator('.ping-glyph').boundingBox())!;
	const row = (await pingRow(page).boundingBox())!;
	const who = (await stepHeading(page).locator('[data-own]').boundingBox())!;
	return { dx: Math.round(who.x - lead.x), gap: Math.round(who.y - (row.y + row.height)) };
}

/** The row is one line: the words are shorter than two lines of their own type (one line is about 1.5 times its
 *  font size; two are at least 2.4). */
export async function pingRowIsOneLine(page: Page): Promise<boolean> {
	const words = pingRow(page).locator('.ping-text');
	const height = (await words.boundingBox())!.height;
	const fontSize = await words.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
	return height < fontSize * 2;
}
