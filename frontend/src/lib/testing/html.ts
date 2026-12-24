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

/**
 * Rendered HTML with each PlayerName unwrapped to the name it shows, and Svelte's
 * comments dropped. A watcher's copy draws a name where the player's own screen
 * says "you" (design principle 10), so this is what lets a test swap those words
 * and still compare the rest of the two screens as markup: `disabled`, `aria-*`
 * and classes included. The name's own markup goes, so a name drawn in the wrong
 * colour, or with an extra shape, passes: a name's look is checked in
 * `components/plans/copyNames.test.ts`, for one line.
 */
export function namesUnwrapped(html: string): string {
	// The two forms PlayerName draws: a labelled name (shape, then the name in its
	// own span) and a bare one. One pattern for both would take a parent's `</span>`.
	const open = '<span class="player-name(?: [^"]*)?"[^>]*>';
	const labelled = `${open}\\s*<svg[\\s\\S]*?</svg>\\s*<span class="player-name-text">([^<]*)</span>\\s*</span>`;
	return html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(new RegExp(labelled, 'g'), '$1')
		.replace(new RegExp(`${open}([^<]*)</span>`, 'g'), '$1');
}
