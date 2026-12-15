import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import AssetCreationForm from './AssetCreationForm.svelte';

// The form's three looks, pinned on the server render: the default heading, a
// decided name (fixedName) drawn as text with no name field, and no heading at all
// (heading={false}, the Prologue claim sheet). No effects run server-side, so the
// suggestion fetches never happen here.

/** The rendered markup with Svelte's hydration comments dropped, so text reads as one run. */
const markup = (props: Record<string, unknown>) =>
	render(AssetCreationForm, {
		props: { gameID: 1, assetType: 'peer', name: '', marginalia: '', ...props },
	}).body.replace(/<!--.*?-->/g, '');

/** A single-line input: the name's picker. Svelte appends its scoped hash to the class, so match the prefix. */
const nameInput = /<input[^>]*class="sp-input/;

describe('AssetCreationForm', () => {
	it('by default heads the fields with the sub-heading and the type word', () => {
		const body = markup({});
		expect(body).toContain('sub-heading');
		expect(body).toContain('New peer');
		// The name is a field: a single-line input, beside the marginalia's textarea.
		expect(body).toMatch(nameInput);
	});

	it('draws a decided name as plain text, with no name input', () => {
		const body = markup({ fixedName: 'Lady Ashby' });
		expect(body).toContain('class="acf-fixed-name');
		expect(body).toContain('Lady Ashby');
		expect(body).not.toMatch(nameInput);
		// The marginalia field stays: it is the one thing still to write.
		expect(body).toContain('<textarea');
	});

	it('draws no sub-heading when heading is false', () => {
		const body = markup({ heading: false });
		expect(body).not.toContain('sub-heading');
		expect(body).not.toContain('New peer');
		// The fields themselves are still there.
		expect(body).toMatch(nameInput);
	});

	// Every box that names a new asset says its type, in the owner's words (DECISIONS, Screen anatomy,
	// "Laws and rumors explained"), the Closing's extra peer included.
	describe('the name box placeholder', () => {
		const placeholder = (props: Record<string, unknown>) =>
			markup(props).match(/<input[^>]*placeholder="([^"]*)"/)?.[1];

		it.each([
			['peer', 'Name your new peer asset…'],
			['holding', 'Name your new holding asset…'],
			['artifact', 'Name your new artifact asset…'],
			['resource', 'Name your new resource asset…'],
		])('names the %s type', (assetType, want) => {
			expect(placeholder({ assetType })).toBe(want);
		});

		it('says "the" where the asset goes to someone else', () => {
			expect(placeholder({ assetType: 'resource', forOther: true })).toBe('Name the new resource asset…');
		});
	});
});
