import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import Notice from './Notice.svelte';
import { declarations } from './cssTestKit';

// A notice inside a watcher's copy (round 16, ruled 2026-12-02): its WORDS go grey with the rest of the
// copied step, and its MARK keeps its tone colour. Live, the words keep their tone (orange for a warning).
// The switch is the watcher-copy rule in app.css; a notice's words are the one thing inside it that is
// drawn in a literal tone, so the switch greys them there.

const css = readFileSync(join(__dirname, '..', '..', '..', 'app.css'), 'utf8');
const notice = readFileSync(join(__dirname, 'Notice.svelte'), 'utf8');
const rule = (selector: string) =>
	Object.fromEntries(
		declarations(css)
			.filter((d) => d.selector === selector)
			.map((d) => [d.prop, d.value]),
	);

const words = createRawSnippet(() => ({ render: () => '<span>This will be your one Explosive Finale plan.</span>' }));
const drawn = (tone: 'warning' | 'danger' | 'success' | 'info') =>
	render(Notice, { props: { tone, children: words } }).body;

describe("a notice's words in a watcher's copy", () => {
	it("take the copy's main text, so they go grey with the rest of the step", () => {
		expect(rule("[data-watching='true'] .notice-text")).toMatchObject({ color: 'var(--color-text)' });
	});

	it("a viewer's own notice inside a copy takes the real tone back, not grey", () => {
		expect(rule("[data-watching='off'] .notice-text")).toMatchObject({ color: 'inherit' });
	});

	it('the mark sits outside the words, so the grey never reaches it', () => {
		for (const tone of ['warning', 'danger', 'success', 'info'] as const) {
			const html = drawn(tone);
			// Svelte adds its scope class beside these, so match the class name alone.
			const mark = html.indexOf('notice-mark');
			const text = html.indexOf('notice-text');
			expect(mark, tone).toBeGreaterThanOrEqual(0);
			expect(text, tone).toBeGreaterThan(mark);
			expect(html.slice(mark, text), tone).not.toContain('notice-text');
		}
	});
});

describe('a notice live', () => {
	it('keeps its tone on its words: a warning is orange, and the words take no colour of their own', () => {
		expect(notice).toMatch(/\.notice\[data-tone='warning'\] \{\s*color: var\(--color-warning\);\s*\}/);
		expect(notice).not.toMatch(/\.notice-text\s*\{[^}]*color\s*:/);
	});

	it('the Explosive Finale notice on the preparation page is a live warning', () => {
		const planPanel = readFileSync(join(__dirname, '..', 'PlanPanel.svelte'), 'utf8');
		expect(planPanel).toMatch(/<Notice tone="warning" live>\s*<span class="finale-warning-head">/);
	});
});
