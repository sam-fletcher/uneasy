import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import BuffetTabs, { type BuffetTab } from './BuffetTabs.svelte';

// BuffetTabs is what a "What can happen?" row holds (Buffet's, and the Shake-Up's one explainer).
// The Shake-Up draws its one token line above the tabs, so its tabs carry only their lists
// (owner, 2026-12-04); a plan's tab may still carry its own `always` line, drawn above its list.

const TABS: BuffetTab[] = [
	{ key: 'esteem', label: 'Esteem', opts: [{ key: 'a', label: 'Take a peer asset' }] },
	{ key: 'power', label: 'Power', opts: [{ key: 'b', label: 'Claim a new title' }] },
];

describe('BuffetTabs', () => {
	it('draws every tab, and only the open tab\'s list', () => {
		const html = render(BuffetTabs, { props: { tabs: TABS, defaultTab: 'esteem' } }).body;
		expect(html).toContain('Esteem');
		expect(html).toContain('Power');
		expect(html).toContain('Take a peer asset');
		expect(html).not.toContain('Claim a new title');
	});

	it('draws no line of its own when no tab carries one', () => {
		const html = render(BuffetTabs, { props: { tabs: TABS, defaultTab: 'esteem' } }).body;
		expect(html).not.toContain('buffet-always');
	});

	it('draws a tab\'s always line above its list, as the plans do', () => {
		const tabs: BuffetTab[] = [{ ...TABS[0], always: 'Each option costs 1 token.' }];
		const html = render(BuffetTabs, { props: { tabs, defaultTab: 'esteem' } }).body;
		expect(html.indexOf('Each option costs 1 token.')).toBeLessThan(html.indexOf('Take a peer asset'));
		expect(html).toContain('buffet-always');
	});
});
