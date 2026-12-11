import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import StepHeading from './StepHeading.svelte';
import type { Player } from '#lib/api/index.js';
import { whileYouWaitHeading } from '#lib/stepHeading.js';
import { text } from '#lib/testing/html.js';
import { readHeading } from '#lib/stepHeadingTestKit.js';

const alice = { id: 1, display_name: 'alice', seat_order: 1, token_color: null } as Player;

describe('StepHeading', () => {
	it('draws a who-line over the step when someone is owed', () => {
		const out = render(StepHeading, {
			props: {
				heading: {
					label: 'Spend a token',
					yours: false,
					watching: true,
					copyOf: 1,
					who: [{ player: alice }],
					more: false,
				},
			},
		}).body;
		expect(out).toContain('who-line');
		expect(text(out)).toBe('Waiting on alice . Spend a token');
	});

	it('draws the alone case (the end) as the step only: no who-line, no screen-reader full stop', () => {
		const out = render(StepHeading, {
			props: {
				heading: {
					label: 'Final standings',
					yours: false,
					watching: false,
					copyOf: null,
					who: [],
					more: false,
					alone: true,
				},
			},
		}).body;
		expect(out).not.toContain('who-line');
		expect(out).not.toContain('sr-only');
		expect(text(out)).toBe('Final standings');
	});

	it('draws a viewer\'s own optional move as "While you wait" over the move\'s step, never "Your move"', () => {
		const out = render(StepHeading, { props: { heading: whileYouWaitHeading('the festivity') } }).body;
		expect(out).toMatch(/<span class="who-you[^"]*">While you wait<\/span>/);
		expect(out).toContain('who-line');
		expect(text(out)).toBe('While you wait . The festivity');
		expect(out).not.toContain('Your move');
		expect(out).not.toContain('Waiting on');
	});

	// A wrapped who-line once began with the comma after a name: the comma was its own
	// span after the name's box, so the browser could break before it. Each name now
	// shares its span with the comma (or "and") that follows, which is nowrap.
	it('keeps each comma and "and" inside the name\'s own nowrap span', () => {
		const bob = { id: 2, display_name: 'bob', seat_order: 2, token_color: null } as Player;
		const carol = { id: 3, display_name: 'carol', seat_order: 3, token_color: null } as Player;
		const heading = {
			label: 'The roll',
			yours: false,
			watching: true,
			copyOf: 1,
			who: [{ player: alice }, { player: bob }, { player: carol }],
			more: false,
		};
		const out = render(StepHeading, { props: { heading } }).body;
		expect(readHeading(heading)).toBe('Waiting on alice, bob and carol. The roll');
		// The class carries Svelte's scope hash, so split on the prefix.
		const items = out.split(/<span class="who-item[^"]*">/).slice(1);
		expect(items).toHaveLength(3);
		// alice's comma and bob's "and" sit before the close of their own item, not after it.
		const alicesClose = items[0].lastIndexOf('</span>');
		const bobsClose = items[1].lastIndexOf('</span>');
		expect(items[0].search(/<span class="who-faint[^"]*">,<\/span>/)).toBeGreaterThan(-1);
		expect(items[0].search(/<span class="who-faint[^"]*">,<\/span>/)).toBeLessThan(alicesClose);
		expect(items[1].search(/<span class="who-faint[^"]*">and<\/span>/)).toBeGreaterThan(-1);
		expect(items[1].search(/<span class="who-faint[^"]*">and<\/span>/)).toBeLessThan(bobsClose);
	});

	it('names one other and then "and others" on the "Your move" line', () => {
		const bob = { id: 2, display_name: 'bob', seat_order: 2, token_color: null } as Player;
		const heading = {
			label: 'The ending vote',
			yours: true,
			watching: false,
			copyOf: null,
			who: [{ player: bob }],
			more: true,
		};
		expect(readHeading(heading)).toBe('Your move · also bob and others. The ending vote');
	});

	it('draws nothing for no heading', () => {
		expect(text(render(StepHeading, { props: { heading: null } }).body)).toBe('');
	});
});
