import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { deferStylesheets, stylesApplied } from './appStyles.js';

const PAGE = `<head>
		<style></style>
		<link href="/a.js" rel="modulepreload">
		<link href="/one.css" rel="stylesheet">
		<link href="/two.css" rel="stylesheet">
	</head>`;

describe('deferStylesheets', () => {
	const out = deferStylesheets(PAGE);

	it('asks for each stylesheet in a way that does not hold back the first paint', () => {
		const sheets = out.match(/<link [^>]*rel="stylesheet"[^>]*>/g)!;
		expect(sheets).toHaveLength(2);
		for (const sheet of sheets) {
			expect(sheet).toContain('media="print"');
			expect(sheet).toContain('data-app-styles');
		}
	});

	// iOS Safari holds the first paint, loading title and all, for a stylesheet or font it
	// ranks above its lowest priority (appStyles.ts). No browser this suite runs shows that.
	it('asks for nothing that Safari would hold the loading title for', () => {
		expect(out).not.toContain('fetchpriority');
		const page = readFileSync(new URL('../../app.html', import.meta.url), 'utf8');
		expect(page).not.toMatch(/fetchpriority|rel="preload"/);
	});

	// A stylesheet can finish, either way, before the app's code is there to hear it.
	it.each(['onload', 'onerror'])('leaves a note on the link from %s, for an app that starts later', (event) => {
		const handler = new RegExp(`${event}="([^"]*)"`).exec(out)![1];
		const sheet = link(false);
		new Function(handler).call(sheet);
		expect(sheet.dataset.settled).toBe('');
	});

	it('puts them ahead of the scripts, in their own order', () => {
		expect(out.indexOf('/one.css')).toBeLessThan(out.indexOf('/two.css'));
		expect(out.indexOf('/two.css')).toBeLessThan(out.indexOf('/a.js'));
		expect(out.indexOf('<style>')).toBeLessThan(out.indexOf('/one.css'));
	});

	it('keeps them in <head> when there is no script to go ahead of', () => {
		const alone = deferStylesheets('<head><link href="/one.css" rel="stylesheet"></head><body></body>');
		expect(alone.indexOf('/one.css')).toBeLessThan(alone.indexOf('</head>'));
	});

	it('leaves a page with no stylesheet as it was', () => {
		const page = '<head><link href="/a.js" rel="modulepreload"></head>';
		expect(deferStylesheets(page)).toBe(page);
	});
});

/** A stylesheet link as far as `stylesApplied` reads one. */
function link(settled: boolean) {
	const target = new EventTarget();
	return Object.assign(target, { dataset: (settled ? { settled: '' } : {}) as DOMStringMap });
}
const pageOf = (...links: ReturnType<typeof link>[]) => ({ querySelectorAll: () => links }) as unknown as Document;

describe('stylesApplied', () => {
	it('waits for each stylesheet still on its way, loaded or failed', async () => {
		const [loads, fails] = [link(false), link(false)];
		let done = false;
		const waiting = stylesApplied(pageOf(link(true), loads, fails)).then(() => (done = true));
		loads.dispatchEvent(new Event('load'));
		await Promise.resolve();
		expect(done).toBe(false);
		fails.dispatchEvent(new Event('error'));
		await waiting;
		expect(done).toBe(true);
	});

	it('does not wait when there is none', async () => {
		await expect(stylesApplied(pageOf())).resolves.toBeUndefined();
	});
});
