// Renders the shareable poster (poster.html) to static/share-image.png.
//
//   cd frontend && npm run share-image
//
// Re-run it after editing poster.html or the tokens it uses, and commit the
// PNG. It is served at /share-image.png, and the README shows it.
//
// Served from a made-up origin, like scripts/og-image, so app.css's
// root-relative font URLs (/fonts/...) resolve to this checkout's
// static/fonts. Nothing goes to the network.
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const frontend = path.resolve(here, '../..');
const ORIGIN = 'http://share-image.local';
const OUT = path.resolve(process.argv[2] ?? path.join(frontend, 'static/share-image.png'));

/** @type {Record<string, [string, string]>} */
const files = {
	'/': [path.join(here, 'poster.html'), 'text/html'],
	'/app.css': [path.join(frontend, 'src/app.css'), 'text/css'],
};

const browser = await chromium.launch();
try {
	// 1080×1920 is a phone screen's shape (9:16) at the width chat apps and
	// stories keep, so nothing is scaled up or cropped on the way.
	const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
	await page.route('**/*', async (route) => {
		const { pathname } = new URL(route.request().url());
		const known = files[pathname];
		const file = known?.[0] ?? (pathname.startsWith('/fonts/') ? path.join(frontend, 'static', pathname) : null);
		if (!file) return route.fulfill({ status: 404 });
		const type = known?.[1] ?? 'font/woff2';
		// A file that can't be read is a 404, so the font fails and the check
		// below names it, rather than the request never being answered.
		const body = await readFile(file).catch(() => null);
		if (!body) return route.fulfill({ status: 404 });
		return route.fulfill({ status: 200, contentType: type, body });
	});
	await page.goto(`${ORIGIN}/`);
	// Fonts load after the first paint; shooting before they land renders Georgia.
	await page.evaluate(() => document.fonts.ready);
	// Every face the poster uses, by style: a missing italic would otherwise
	// pass as Spectral and render the margins and caption in a fake slant.
	const missing = await page.evaluate(() => {
		const want = [
			['IM Fell English', 'normal'],
			['Spectral', 'normal'],
			['Spectral', 'italic'],
		];
		const loaded = [...document.fonts]
			.filter((f) => f.status === 'loaded')
			.map((f) => `${f.family.replace(/["']/g, '')} ${f.style}`);
		return want.map(([family, style]) => `${family} ${style}`).filter((face) => !loaded.includes(face));
	});
	if (missing.length) throw new Error(`fonts did not load: ${missing.join(', ')}`);
	await page.locator('#poster').screenshot({ path: OUT });
	console.log(`wrote ${path.relative(frontend, OUT)}`);
} finally {
	await browser.close();
}
