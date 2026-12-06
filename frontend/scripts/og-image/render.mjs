// Renders the link-preview card (card.html) to static/og-image.png.
//
//   cd frontend && npm run og-image
//
// Re-run it after editing card.html or the tokens it uses, and commit the PNG.
// The card is served from a made-up origin so that app.css's root-relative
// font URLs (/fonts/...) resolve to this checkout's static/fonts, exactly as
// they do on the real site. Nothing goes to the network.
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const frontend = path.resolve(here, '../..');
const ORIGIN = 'http://og-image.local';
const OUT = path.join(frontend, 'static/og-image.png');

/** @type {Record<string, [string, string]>} */
const files = {
	'/': [path.join(here, 'card.html'), 'text/html'],
	'/app.css': [path.join(frontend, 'src/app.css'), 'text/css'],
};

const browser = await chromium.launch();
try {
	// 1200×630 at 1x is the size every chat app expects (the og:image tags in
	// app.html state it), and keeps the file small.
	const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
	await page.route('**/*', async (route) => {
		const { pathname } = new URL(route.request().url());
		const known = files[pathname];
		const file = known?.[0] ?? (pathname.startsWith('/fonts/') ? path.join(frontend, 'static', pathname) : null);
		if (!file) return route.fulfill({ status: 404 });
		const type = known?.[1] ?? 'font/woff2';
		return route.fulfill({ status: 200, contentType: type, body: await readFile(file) });
	});
	await page.goto(`${ORIGIN}/`);
	// Fonts load after the first paint; shooting before they land renders Georgia.
	await page.evaluate(() => document.fonts.ready);
	const loaded = await page.evaluate(() =>
		[...document.fonts].some((f) => f.family.replace(/["']/g, '') === 'IM Fell English' && f.status === 'loaded'),
	);
	if (!loaded) throw new Error('IM Fell English did not load; the card would render in a fallback face');
	await page.locator('#card').screenshot({ path: OUT });
	console.log(`wrote ${path.relative(frontend, OUT)}`);
} finally {
	await browser.close();
}
