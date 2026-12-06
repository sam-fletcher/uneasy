import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/*
 * Guards the link preview in app.html: the card a chat app draws when someone
 * pastes the site's URL. Nothing else would notice it breaking, because chat
 * apps are the only readers of these tags and they fail silently (a bare URL
 * instead of a card).
 *
 * It lives in src/lib/ only because Vitest's include covers src/lib and
 * src/routes; what it reads is src/app.html and static/.
 */

const FRONTEND = join(__dirname, '../..');
const html = readFileSync(join(__dirname, '../app.html'), 'utf8');

function meta(attr: 'property' | 'name', key: string): string {
	const m = html.match(new RegExp(`<meta\\s+${attr}="${key}"\\s+content="([^"]*)"`));
	if (!m) throw new Error(`app.html has no <meta ${attr}="${key}">`);
	return m[1];
}

describe('link preview tags in app.html', () => {
	it('names an image that ships in static/, at the size the tags state', () => {
		const url = new URL(meta('property', 'og:image'));
		const file = join(FRONTEND, 'static', url.pathname);
		expect(existsSync(file), `${url.pathname} is missing from static/`).toBe(true);
		// A PNG's width and height are the big-endian words at bytes 16 and 20.
		const png = readFileSync(file);
		expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
		expect(png.readUInt32BE(16)).toBe(Number(meta('property', 'og:image:width')));
		expect(png.readUInt32BE(20)).toBe(Number(meta('property', 'og:image:height')));
	});

	it('names the image by an absolute https URL, which crawlers require', () => {
		expect(meta('property', 'og:image')).toMatch(/^https:\/\//);
	});

	it('has no og:url, so an invite link opens as pasted, not as the homepage', () => {
		// Facebook and Messenger treat og:url as the page's real address. One
		// static file can only name one, which for /join/<code> is the wrong one.
		expect(html).not.toMatch(/<meta property="og:url"/);
	});

	it('keeps the title free of separators iMessage would cut at', () => {
		const title = meta('property', 'og:title');
		expect(title).not.toMatch(/ [-–—|] /);
		expect(html).toContain(`<title>${title}</title>`);
	});

	it("keeps the description within WhatsApp's cut, and the same in both tags", () => {
		const description = meta('property', 'og:description');
		expect(description.length).toBeLessThanOrEqual(80);
		expect(meta('name', 'description')).toBe(description);
	});
});
