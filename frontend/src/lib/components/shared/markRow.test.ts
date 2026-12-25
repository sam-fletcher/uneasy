import { describe, expect, it } from 'vitest';
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ErrorText from './ErrorText.svelte';
import Notice from './Notice.svelte';
import { winning } from './cssTestKit';

// A notice and an error are one row, a mark beside its words, laid out by markRow.css. No DOM
// here, so this checks the two halves of that: the sheet starts the words beside the mark whatever
// the parent centres, and each component draws the sheet's classes and imports it.

const source = (file: string) => readFileSync(join(__dirname, file), 'utf8');
const words = createRawSnippet(() => ({ render: () => '<span>Nothing can be spent yet.</span>' }));

describe.each([
	['Notice.svelte', render(Notice, { props: { children: words } }).body],
	['ErrorText.svelte', render(ErrorText, { props: { message: 'Could not save.' } }).body],
])('%s', (file, html) => {
	it('starts its words beside its mark, however the parent centres its text', () => {
		const classes = /<p class="([^"]*)"/.exec(html)![1]!.split(' ');
		expect(winning(source('markRow.css'), 'text-align', { classes })).toBe('start');
		expect(html).toMatch(/class="[^"]*\bmark-box\b/);
		expect(html).toMatch(/class="[^"]*\bmark-words\b/);
		expect(source(file)).toContain("import './markRow.css';");
	});
});
