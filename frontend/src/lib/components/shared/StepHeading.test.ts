import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import StepHeading from './StepHeading.svelte';
import type { Player } from '#lib/api/index.js';
import { whileYouWaitHeading } from '#lib/stepHeading.js';

const alice = { id: 1, display_name: 'alice', seat_order: 1, token_color: null } as Player;
const text = (body: string) =>
	body
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();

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

	it('draws nothing for no heading', () => {
		expect(text(render(StepHeading, { props: { heading: null } }).body)).toBe('');
	});
});
