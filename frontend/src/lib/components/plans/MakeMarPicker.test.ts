import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import MakeMarPicker from './MakeMarPicker.svelte';

// The make/mar picker is drawn for the player who chooses. A watcher's screen is a copy of
// that player's (plans/copyContext.ts), so the picker has no read-only form of its own.

const options = [
	{ key: 'messy', level: 0, label: 'Messy', desc: 'The target will break one of your assets.' },
	{ key: 'legal', level: 1, label: 'Legal', desc: 'Everything went according to plan.' },
];
const base = {
	outcome: 'make' as const,
	options,
	selected: [] as string[],
	busy: false,
	onToggle: () => {},
	onSubmit: () => {},
	single: true,
};
const text = (html: string) =>
	html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();

describe('MakeMarPicker', () => {
	it("is live: the card's own wording, and a button that applies the pick", () => {
		const body = render(MakeMarPicker, { props: base }).body;
		expect(body).not.toContain('resolve-mirror');
		expect(text(body)).toContain('one of your assets');
		expect(body).toMatch(/<button[^>]*>\s*Apply choices/);
	});

	it('its prompt says what the player choosing does', () => {
		expect(text(render(MakeMarPicker, { props: base }).body)).toContain('Choose one option:');
		expect(text(render(MakeMarPicker, { props: { ...base, single: false } }).body)).toContain(
			'Select options to apply:',
		);
	});

	it('shows the lock reasons, so the player sees which tiers the margin puts out of reach', () => {
		const t = text(
			render(MakeMarPicker, {
				props: {
					...base,
					disabledKeys: ['legal'],
					lockReason: (k: string) => (k === 'legal' ? 'needs +1' : undefined),
				},
			}).body,
		);
		expect(t).toContain('needs +1');
	});
});
