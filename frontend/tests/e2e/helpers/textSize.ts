import type { Page } from '../fixtures';

/** Sets the browser's default text size, as its settings screen does (16 is the usual one). Not a
 *  zoom: the screen stays as wide, and the words in it grow. */
export async function setTextSize(page: Page, px: number) {
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('Page.enable');
	await cdp.send('Page.setFontSizes', { fontSizes: { standard: px, fixed: px } });
}
