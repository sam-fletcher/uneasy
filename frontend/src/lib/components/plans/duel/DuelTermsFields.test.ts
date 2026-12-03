import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import DuelTermsFields from './DuelTermsFields.svelte';

/*
 * The duel's type chip: one phrase for each type, "Arms" and "Wits", the same
 * words the heading and the log line use ("a duel of wits"). The chips are the
 * only place the type is picked, so they must not say "Trial".
 */

const chips = (html: string) =>
	[...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)]
		.map((m) => m[1].replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '').trim());

describe('DuelTermsFields: the type chips', () => {
	it('are "Arms" and "Wits", with no "Trial" in either', () => {
		const html = render(DuelTermsFields, { props: { duelType: 'arms', place: '' } }).body;
		expect(chips(html)).toEqual(['Arms', 'Wits']);
		expect(html).not.toContain('Trial');
		expect(html).not.toContain('trial');
	});

	it('mark the chosen type, and only that one, as selected', () => {
		const wits = render(DuelTermsFields, { props: { duelType: 'wits', place: '' } }).body;
		const [arms, wit] = [...wits.matchAll(/<button\b[^>]*>/g)].map((m) => m[0]);
		expect(wit).toMatch(/aria-pressed="true"|selected/);
		expect(arms).not.toMatch(/aria-pressed="true"/);
	});
});
