/**
 * Helpers for the component unit tests, which render a component to an HTML
 * string (`render(Component).body`) and assert on what a player would read.
 *
 * Only tests import this. It lives under lib/ so every test folder reaches it
 * the same way (`#lib/testing/html.js`) instead of pasting its own copy.
 */

export type TextOptions = {
	/** What each tag becomes: a space (the default, so `<b>a</b><i>b</i>` reads "a b"), or nothing. */
	tags?: ' ' | '';
	/** Strip the space at either end (the default). A few copy tests assert on the untrimmed string. */
	trim?: boolean;
};

/**
 * The words in rendered HTML: comments dropped (Svelte's `<!---->` markers),
 * tags turned into single spaces, whitespace collapsed, ends trimmed.
 */
export function text(html: string, { tags = ' ', trim = true }: TextOptions = {}): string {
	const flat = html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, tags)
		.replace(/\s+/g, ' ');
	return trim ? flat.trim() : flat;
}
