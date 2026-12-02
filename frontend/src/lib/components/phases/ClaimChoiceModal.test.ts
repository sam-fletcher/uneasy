import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { declarations, styleOf } from '../shared/cssTestKit';

/*
 * A take step is a finished step from the start (ruled 2026-12-01): it wears
 * the done tick, drawn by the same rule a done disclosure step uses, and it
 * stays a plain row. The modal renders its claim steps only in the browser (the
 * cards are seeded in $effect), so these checks read what the component emits
 * and what its stylesheet declares, the way disclosure.test.ts does.
 */

const SRC = readFileSync(join(__dirname, 'ClaimChoiceModal.svelte'), 'utf8');
const CSS = declarations(styleOf(SRC));

/** The take row's markup, from its opening tag to its closing one. */
function takeRow(): string {
	const start = SRC.indexOf('<section class="step take');
	expect(start).toBeGreaterThan(-1);
	return SRC.slice(start, SRC.indexOf('</section>', start));
}

describe('a take step wears the done tick', () => {
	it('the take row is a done step, and its marker is the tick', () => {
		const row = takeRow();
		expect(row).toMatch(/^<section class="step take done">/);
		expect(row).toMatch(/<span class="step-marker">✓<\/span>/);
	});

	it('the tick comes before the track code, so the title lines up with the card rows', () => {
		const row = takeRow();
		expect(row.indexOf('step-marker')).toBeLessThan(row.indexOf('track-code'));
	});

	it('the marker is painted by the done step\'s rule alone: no second copy', () => {
		const fills = CSS.filter((d) => d.prop === 'background' && d.selector.includes('step-marker'));
		expect(fills.map((d) => d.selector)).toEqual(['.step.done .step-marker']);
		expect(CSS.filter((d) => d.selector.includes('step.take') && d.selector.includes('step-marker'))).toEqual([]);
	});

	it('the take title keeps the main text colour', () => {
		const title = CSS.find((d) => d.selector === '.step.take .step-title' && d.prop === 'color');
		expect(title?.value).toBe('var(--color-text)');
	});

	it('the take row is a plain row: no caret, no button, nothing to open', () => {
		const row = takeRow();
		expect(row).not.toMatch(/<button/);
		expect(row).not.toMatch(/aria-expanded/);
		expect(row).not.toMatch(/tap-row/);
		expect(row).not.toMatch(/RowMark/);
	});
});
