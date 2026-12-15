import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import RecordHeading from './RecordHeading.svelte';
import { declarations, styleOf } from './shared/cssTestKit';
import { text } from '#lib/testing/html.js';

// The heading each Public Record tab starts with, as the owner's drawings have it: the words as
// written at the heading size, the count beside it small, and the "?" (DECISIONS, Screen anatomy,
// "Laws and rumors explained"). The three tabs draw this one component, so they cannot differ.

const SOURCE = readFileSync(join(__dirname, 'RecordHeading.svelte'), 'utf8');
const css = declarations(styleOf(SOURCE));
const rule = (sel: string, prop: string) => css.find((d) => d.selector === sel && d.prop === prop)?.value;
const draw = (props: { title: string; count?: number }) => render(RecordHeading, { props }).body;

describe('RecordHeading', () => {
	it('says the title as written, with the count after it, then the "?"', () => {
		const html = draw({ title: 'Laws', count: 2 });
		expect(html).toMatch(/<h3[^>]*>Laws<\/h3>/);
		expect(text(html)).toBe('Laws 2');
		expect(html.indexOf('Laws')).toBeLessThan(html.indexOf('aria-label="Help: the Public Record"'));
	});

	it('draws no count when the list has none (Events, an empty list)', () => {
		expect(draw({ title: 'Events' })).not.toContain('class="count');
	});

	it('is the heading size, weight 400, deep gold: the drawing, not the 12px sub-heading', () => {
		expect(rule('h3', 'font-size')).toBe('var(--text-heading)');
		expect(rule('h3', 'font-weight')).toBe('400');
		expect(rule('h3', 'color')).toBe('var(--color-text-gold)');
		expect(draw({ title: 'Rumors', count: 1 })).not.toContain('sub-heading');
		expect(css.some((d) => d.prop === 'text-transform')).toBe(false);
	});

	it('draws the count small and secondary', () => {
		expect(rule('.count', 'font-size')).toBe('var(--text-small)');
		expect(rule('.count', 'color')).toBe('var(--color-text-secondary)');
	});

	it('is 44px tall, the "?"’s tap box', () => {
		expect(rule('.record-heading', 'min-height')).toBe('var(--size-tap)');
	});
});
