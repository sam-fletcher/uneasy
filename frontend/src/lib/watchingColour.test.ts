import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/*
 * The guard behind a watcher's grey copy (decisions: "Several players acting",
 * round 16, R16GreyB). app.css's [data-watching='true'] greys the copy by
 * re-pointing the four TEXT tokens (--color-text, -secondary, -faint, -gold). So a
 * word only goes grey if it is drawn through one of them. A word drawn with
 * `color: var(--color-accent)` (a fill-and-border token) stays gold in the copy, which
 * is how "Leverage from your retinue" and the Shake-Up's "Token pools" were found, one
 * by one, by the owner.
 *
 * The rule, held here for every stylesheet: a `color`, `fill`, `-webkit-text-fill-color`
 * or `caret-color` declaration may not take its value from a palette token (--color-accent,
 * --color-you, --color-danger, a primitive like --gold-400 …) unless it says why the
 * colour is meant to survive a copy. The text tokens, `inherit`, `currentColor` and a
 * player's own colour (a custom property such as --player-color) need no say.
 *
 * To say why, put a comment on the declaration's line, the line above it, or the rule's
 * opening line:
 *
 *     color: var(--color-leveraged); /* copy-keeps: glyph *\/
 *
 *   glyph   a drawn mark (a star, a die, a crown, a tick, a clock): a shape, not a word
 *   name    a player, a war (its name, band and sheet title: red) or a dummy, by its own colour
 *           (R16GreyB: names keep theirs)
 *   pick    a pick's frame, tick or chip (R16GreyB: picks keep border and tick)
 *   ink     the ink on a coloured fill (dark text on a gold button, a badge)
 *   mark    a notice's mark (Edges, 2026-12-02): the words are re-pointed in app.css
 *   status  a word whose COLOUR is its meaning (Make/Mar, won/lost, at-risk, leveraged).
 *           PENDING THE OWNER'S RULING (docs/work/questions/watcher-grey-status-words.md):
 *           this kind is a holding pen, left as built. Once they rule it should go, becoming
 *           either grey (a text token) or a fixed selector allow-list in this file, so a new
 *           coloured word can't claim "status" by writing a comment.
 *   own     the viewer's own, never the copy's: the who-line, an error after their own
 *           request, their own retinue
 *
 * A GOLD WORD takes --color-text-gold, never --color-accent: the same gold outside a copy,
 * grey inside one. There is deliberately no kind for "a word in gold".
 *
 * Screens that no copy ever draws are listed in NEVER below instead, with the reason.
 * A new component that sets a word's colour from a palette token fails here until it
 * names the token the switch can grey, or says what it keeps.
 */

const SRC = join(__dirname, '..');

const KINDS = ['glyph', 'name', 'pick', 'ink', 'mark', 'status', 'own'] as const;

// Whole files and folders (relative to src/, with forward slashes) a copy never draws.
const NEVER: [string, string][] = [
	// Not the whole of routes/: table/[id]/+page.svelte hosts the Shake-Up heading's own switch, so it is held to the rule.
	['routes/+layout.svelte', 'the app shell: its title bar and links, outside any step'],
	['routes/+page.svelte', 'the landing page'],
	['lib/components/home/', "the landing page's pitch, below its sign-in form"],
	['routes/login/', 'the sign-in page'],
	['routes/signup/', 'the sign-up page'],
	['routes/reset-password/', 'the reset page'],
	['routes/locked-out/', 'the locked-out page'],
	['routes/join/', "the invite link's page: it seats you and moves on, outside any table"],
	['routes/profile/', 'the profile page'],
	['routes/dev/', 'the style guide: a developer page'],
	['lib/components/ChatPanel.svelte', 'chat is its own column, never a step'],
	['lib/components/chat/', 'chat is its own column, never a step'],
	['lib/components/HelpContent.svelte', 'the help sheet, written once for every viewer'],
	['lib/components/PublicRecord.svelte', 'the record column: the same for everyone, not a step'],
	['lib/components/table/PaneTabs.svelte', 'navigation chrome, not a step'],
	['lib/components/table/TableTitleBar.svelte', 'navigation chrome, not a step'],
	['lib/components/profile/', 'the profile page'],
	['lib/components/phases/LobbyView.svelte', 'the lobby has no step to copy (stepHeading: never watching)'],
];

// A palette token: anything with a meaning of its own, or a primitive step. The text tokens
// and the custom properties that carry a player's colour (--player-*, --persona-color,
// --rank-chip-color) are not in it.
const PALETTE =
	/var\(\s*--(?:color-(?:accent|accent-hover|accent-dim|you|danger|danger-muted|success|info|neutral|leveraged|highlight|warning|warning-border|theirs|tone-include|tone-avoid|bg|surface|surface-2|border[\w-]*)|(?:neutral|parchment|gold|orange|red|green|blue|violet)-\d+|white)\b/;

const PROP = /(?<![\w-])(color|fill|-webkit-text-fill-color|caret-color)\s*:\s*([^;}]*)/g;
const MARKER = /copy-keeps:\s*(\w+)/;

function* walk(dir: string): Generator<string> {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const p = join(dir, entry.name);
		if (entry.isDirectory()) yield* walk(p);
		else if (/\.(svelte|css)$/.test(entry.name)) yield p;
	}
}

export interface Finding {
	line: number;
	prop: string;
	value: string;
	why: string;
}

/**
 * Every declaration in a file's stylesheet that takes a word's colour from a palette token,
 * with whether it said why. `source` is the raw file, so the comments are still there.
 * The marker may sit on the declaration's line, the line above it, the line that opens its rule, or the
 * line that closes it: Prettier moves the trailing comment of a one-line rule to after its `}`.
 */
export function paletteColours(source: string, isSvelte: boolean): Finding[] {
	const lines = source.split('\n');
	const out: Finding[] = [];
	let inStyle = !isSvelte;
	let inComment = false;
	let ruleOpen = -1;
	lines.forEach((raw, i) => {
		if (isSvelte) {
			if (/<style[\s>]/.test(raw)) inStyle = true;
			if (/<\/style>/.test(raw)) inStyle = false;
		}
		if (!inStyle) return;
		// Code on this line, comments blanked, so a comment that merely mentions
		// `color: var(--color-accent)` is not a declaration.
		let code = '';
		for (let k = 0; k < raw.length; k++) {
			if (inComment) {
				if (raw[k] === '*' && raw[k + 1] === '/') {
					inComment = false;
					k++;
				}
			} else if (raw[k] === '/' && raw[k + 1] === '*') {
				inComment = true;
				k++;
			} else code += raw[k];
		}
		if (code.includes('{')) ruleOpen = i;
		for (const m of code.matchAll(PROP)) {
			if (!PALETTE.test(m[2])) continue;
			const ruleClose = lines.findIndex((l, j) => j >= i && l.includes('}'));
			const near = [raw, lines[i - 1] ?? '', lines[ruleOpen] ?? '', lines[ruleClose] ?? ''].map(
				(l) => l.match(MARKER)?.[1],
			);
			out.push({ line: i + 1, prop: m[1], value: m[2].trim(), why: near.find(Boolean) ?? '' });
		}
	});
	return out;
}

describe("a watcher's grey copy reaches every word", () => {
	it('no word takes its colour from a palette token without saying what it keeps', () => {
		const offenders: string[] = [];
		const badKinds: string[] = [];
		for (const file of walk(SRC)) {
			const rel = relative(SRC, file).split(sep).join('/');
			if (rel === 'app.css') continue;
			if (NEVER.some(([prefix]) => rel.startsWith(prefix))) continue;
			for (const f of paletteColours(readFileSync(file, 'utf8'), file.endsWith('.svelte'))) {
				if (!f.why) offenders.push(`${rel}:${f.line}  ${f.prop}: ${f.value}`);
				else if (!(KINDS as readonly string[]).includes(f.why)) badKinds.push(`${rel}:${f.line}  copy-keeps: ${f.why}`);
			}
		}
		expect(
			offenders,
			"a word drawn from a palette token stays coloured inside a watcher's copy. A gold word takes " +
				'--color-text-gold (the same gold, but app.css [data-watching] greys it). If the colour is meant to ' +
				'survive a copy, say why on the line: /* copy-keeps: glyph | name | pick | ink | mark | status | own */ ' +
				'(the kinds are in watchingColour.test.ts):\n' +
				offenders.join('\n'),
		).toEqual([]);
		expect(badKinds, `unknown copy-keeps kind (use ${KINDS.join(', ')}):\n${badKinds.join('\n')}`).toEqual([]);
	});

	it('the never-in-a-copy list names files that exist', () => {
		const files = [...walk(SRC)].map((f) => relative(SRC, f).split(sep).join('/'));
		for (const [prefix] of NEVER) {
			expect(
				files.some((f) => f.startsWith(prefix)),
				`${prefix} is listed as a screen a copy never draws, but nothing is there`,
			).toBe(true);
		}
	});

	// The scanner itself: what it must flag, and what it must not.
	describe('the scanner', () => {
		const css = (body: string) => paletteColours(body, false);

		it('flags a word in a palette token, and says nothing of a text token', () => {
			expect(css('.a { color: var(--color-accent); }')).toHaveLength(1);
			expect(css('.a { color: var(--color-text-gold); }')).toEqual([]);
			expect(css('.a { color: var(--gold-400); }')).toHaveLength(1);
			expect(css('.a { fill: var(--color-danger); }')).toHaveLength(1);
			expect(css('.a { color: color-mix(in srgb, var(--color-accent) 50%, red); }')).toHaveLength(1);
		});

		it("leaves a player's colour, inherit and borders alone", () => {
			expect(css('.a { color: var(--player-color, var(--player-unknown)); }')).toEqual([]);
			expect(css('.a { color: inherit; }')).toEqual([]);
			expect(css('.a { border-color: var(--color-accent); background-color: var(--color-you); }')).toEqual([]);
			expect(css('.a { outline: 2px solid var(--color-accent); }')).toEqual([]);
		});

		it("reads a say on the line, the line above, the rule's opening line, or the line that closes it", () => {
			expect(css('.a { color: var(--color-you); /* copy-keeps: pick */ }')[0].why).toBe('pick');
			expect(css('.a {\n\t/* copy-keeps: glyph */\n\tcolor: var(--color-you);\n}')[0].why).toBe('glyph');
			expect(css('.a { /* copy-keeps: ink */\n\tborder: 0;\n\tcolor: var(--color-bg);\n}')[0].why).toBe('ink');
			expect(css('.a {\n\tcolor: var(--color-you);\n}')[0].why).toBe('');
			// Prettier moves the trailing comment of a one-line rule to after its brace.
			expect(css('.a {\n\tcolor: var(--color-you);\n} /* copy-keeps: status */')[0].why).toBe('status');
			// ...but a say on the NEXT rule's closing line is that rule's, not this one's.
			expect(css('.a {\n\tcolor: var(--color-you);\n}\n.b {\n\tmargin: 0;\n} /* copy-keeps: status */')[0].why).toBe(
				'',
			);
		});

		it('ignores a comment that only mentions a colour, and anything outside <style>', () => {
			expect(css('/* color: var(--color-accent) is for fills */\n.a { margin: 0; }')).toEqual([]);
			const svelte = '<p style="color: var(--color-accent)">x</p>\n<style>\n.a { margin: 0; }\n</style>';
			expect(paletteColours(svelte, true)).toEqual([]);
			const inStyle = '<style>\n.a { color: var(--color-accent); }\n</style>';
			expect(paletteColours(inStyle, true)).toHaveLength(1);
		});
	});
});
