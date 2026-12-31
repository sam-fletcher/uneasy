import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/*
 * The loading title is written in app.html, ahead of app.css and every component
 * (docs/style/loading-title.md), so it cannot use their tokens or classes. These hold
 * its copies of them to the originals; loading_title.spec.ts checks what it does.
 */

const read = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');
const html = read('app.html');
const appCss = read('app.css');
const style = html.match(/<style>([\s\S]*?)<\/style>/)![1];

/** A token's colour, following var() to the hex it names. */
function token(name: string): string {
	const value = appCss.match(new RegExp(`^\\s*${name}:\\s*([^;]+);`, 'm'))![1].trim();
	const next = value.match(/^var\((--[\w-]+)\)$/);
	return next ? token(next[1]) : value;
}

/** The colour `property` is given in the first rule for `selector`. */
function colour(selector: string, property: string): string {
	const rule = style.slice(style.indexOf(`${selector} {`)).split('}')[0];
	return rule.match(new RegExp(`(?<![\\w-])${property}:\\s*(#[0-9a-f]+)`))![1];
}

describe("the loading title's copies of the app's colours", () => {
	it('paints the page, the title and the long-wait line as the app would', () => {
		expect(colour('html', 'background')).toBe(token('--color-bg'));
		expect(colour('#loading-title', 'color')).toBe(token('--color-accent'));
		expect(colour('#loading-stalled', 'color')).toBe(token('--color-text-secondary'));
		expect(colour('#loading-stalled a', 'color')).toBe(token('--color-accent'));
	});
});

describe('a browser that cannot read :has()', () => {
	// Every rule that takes the title and the long-wait line away needs :has(), so anywhere
	// else they would stay over the app for good. No browser this suite runs lacks it.
	const supported = /@supports selector\(:has\(\*\)\) \{(?:[^{}]*\{[^{}]*\})*\s*\}/;
	const elsewhere = style.replace(supported, '').replace(/\/\*[\s\S]*?\*\//g, '');

	it.each(['#loading-title', '#loading-stalled'])('never shows %s', (selector) => {
		const displays = [...elsewhere.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
			.filter(([, list]) => list.split(',').some((one) => one.trim() === selector))
			.map(([, , body]) => body.match(/(?<![\w-])display:\s*([\w-]+)/)?.[1])
			.filter(Boolean);
		expect(displays).toEqual(['none']);
		expect(style.match(supported)![0]).toContain(`${selector} {`);
	});
});

describe('the classes it steps aside for', () => {
	it.each([
		['update-banner', 'lib/components/UpdateBanner.svelte'],
		['connection-notice', 'lib/components/table/ConnectionNotice.svelte'],
	])('.%s is still what %s draws', (name, file) => {
		expect(style).toContain(`.${name}`);
		expect(read(file)).toContain(`class="${name}"`);
	});
});
