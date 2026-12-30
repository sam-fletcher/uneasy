import { describe, it, expect } from 'vitest';
import type { Player } from '#lib/api/index.js';
import { parseAssetRefs, renderLogBody, stripLogMarkup } from './logMarkup';

// The emitter half of this markup lives in handler/system_posts.go
// (assetMark / playerMark); system_posts_test.go covers the same delimiter
// rules from the writing side. Change the two together.

function makePlayer(over: Partial<Player> = {}): Player {
	return {
		id: 1,
		game_id: 1,
		account_id: 1,
		display_name: 'alice',
		seat_order: 1,
		token_color: null,
		is_facilitator: false,
		...over,
	} as Player;
}

// Seats 1 and 2 of the default palette (playerColor.ts / app.css --player-1,2).
const PLAYERS: Player[] = [
	makePlayer({ id: 7, display_name: 'alice', seat_order: 1 }),
	makePlayer({ id: 8, display_name: 'bob', seat_order: 2 }),
];

describe('renderLogBody — asset marks', () => {
	it('renders **…** as italic emphasis, not bold', () => {
		expect(renderLogBody('destroyed **Old Keep**.', PLAYERS)).toBe('destroyed <em class="asset-name">Old Keep</em>.');
	});

	it('leaves a lone asterisk alone', () => {
		expect(renderLogBody('a *starred* note', PLAYERS)).toBe('a *starred* note');
	});
});

describe('renderLogBody — player marks', () => {
	it("paints a marked name in that player's colour", () => {
		const html = renderLogBody('@@7|alice@@ ends the scene', PLAYERS);
		expect(html).toBe('<span class="player-name" style="--player-name-color: #C5AEFE">alice</span> ends the scene');
	});

	it('gives two different players two different colours', () => {
		const html = renderLogBody('@@7|alice@@ took a peer from @@8|bob@@', PLAYERS);
		expect(html).toContain('#C5AEFE">alice</span>');
		expect(html).toContain('#8AD00B">bob</span>');
	});

	it('still renders the name when the id is not in the roster', () => {
		// A player who left, or a post from another game's window: the name is
		// the content and must survive; only the colour degrades.
		const html = renderLogBody('@@99|ghost@@ acted', PLAYERS);
		expect(html).toContain('>ghost</span>');
		expect(html).toContain('#8a8a8a'); // UNKNOWN_PLAYER_COLOR
	});

	it('drops a non-hex token_color rather than injecting it into the style attribute', () => {
		// token_color is a free-text DB column; anything but a hex is refused
		// and the CSS fallback in .player-name takes over.
		const hostile = [makePlayer({ id: 7, token_color: 'red; background: url(x)' })];
		expect(renderLogBody('@@7|alice@@ acted', hostile)).toBe('<span class="player-name">alice</span> acted');
	});

	it('mixes with asset marks in one body', () => {
		const html = renderLogBody('@@7|alice@@ took **The Crown** from @@8|bob@@', PLAYERS);
		expect(html).toContain('<em class="asset-name">The Crown</em>');
		expect(html).toContain('>alice</span>');
		expect(html).toContain('>bob</span>');
	});
});

describe('renderLogBody — user text can never become markup', () => {
	it('escapes HTML before expanding any mark', () => {
		const html = renderLogBody('@@7|alice@@ added marginalia "<img src=x onerror=alert(1)>"', PLAYERS);
		expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
		expect(html).not.toContain('<img');
	});

	it('escapes HTML inside a marked name', () => {
		// Display names are free text too; the escape runs first, so the name
		// arrives at the mark parser already inert.
		const html = renderLogBody('@@7|<b>al</b>@@ acted', PLAYERS);
		expect(html).toContain('&lt;b&gt;al&lt;/b&gt;');
		expect(html).not.toContain('<b>');
	});

	it('does not treat a stray @ or a bare @@ as a mark', () => {
		// The doubled delimiter plus the digits-and-pipe shape is what keeps
		// quoted marginalia from tripping the parser.
		expect(renderLogBody('wrote "email me @home"', PLAYERS)).toBe('wrote "email me @home"');
		expect(renderLogBody('wrote "@@ meet at dawn"', PLAYERS)).toBe('wrote "@@ meet at dawn"');
		expect(renderLogBody('wrote "@@alice|7@@"', PLAYERS)).toBe('wrote "@@alice|7@@"');
	});
});

describe('stripLogMarkup', () => {
	it('reduces both marks to their plain words for the collapsed strip', () => {
		expect(stripLogMarkup('@@7|alice@@ took **The Crown** from @@8|bob@@')).toBe('alice took The Crown from bob');
	});

	it('leaves unmarked text untouched', () => {
		expect(stripLogMarkup('Row 4 begins')).toBe('Row 4 begins');
	});
});

// A player's own words in a log line sit between QUOTE_OPEN and QUOTE_CLOSE
// (handler/log_quotes.go writes them). The text between is shown exactly as
// typed: the style guide's "Inline text" rule says a quote is never parsed.
// The two sentinels are invisible, and the server strips them from the player's
// text, so no typed text can end the span early or late.
const OPEN = '\u2063';
const CLOSE = '\u2064';
const quoted = (text: string) => `${OPEN}“${text}”${CLOSE}`;

describe('renderLogBody — a quote is never parsed', () => {
	it('leaves **x** inside a quote as typed', () => {
		const html = renderLogBody(`@@7|alice@@ added marginalia ${quoted('the **x** is mine')}`, PLAYERS);
		expect(html).toContain('“the **x** is mine”');
		expect(html).not.toContain('<em');
	});

	it('leaves @@1|name@@ inside a quote as typed', () => {
		const html = renderLogBody(`@@7|alice@@ edited a law to ${quoted('ask @@8|bob@@ first')}`, PLAYERS);
		expect(html).toContain('“ask @@8|bob@@ first”');
		// only alice, outside the quote, is a name
		expect(html.match(/class="player-name/g)).toHaveLength(1);
	});

	it('still renders the same marks outside the quote', () => {
		const html = renderLogBody(`@@7|alice@@ added ${quoted('**x**')} to **Old Keep**`, PLAYERS);
		expect(html).toContain('“**x**”');
		expect(html).toContain('<em class="asset-name">Old Keep</em>');
		expect(html).toContain('>alice</span>');
	});

	it('survives a curly quote typed inside the words', () => {
		// A phone keyboard turns a typed " into a curly mark, so this is routine.
		const html = renderLogBody(`added ${quoted('he said “no” and **x**')} to **Old Keep**`, PLAYERS);
		expect(html).toContain('“he said “no” and **x**”');
		expect(html.match(/<em class="asset-name">/g)).toHaveLength(1);
	});

	it('handles two quotes in one line, with a mark between them', () => {
		const html = renderLogBody(`${quoted('**a**')} then **Old Keep** then ${quoted('@@7|b@@')}`, PLAYERS);
		expect(html).toContain('“**a**”');
		expect(html).toContain('“@@7|b@@”');
		expect(html).toContain('<em class="asset-name">Old Keep</em>');
	});

	it('handles an empty quote', () => {
		expect(renderLogBody(`wrote ${quoted('')} to **Old Keep**`, PLAYERS)).toBe(
			'wrote <span class="log-quote">“”</span> to <em class="asset-name">Old Keep</em>',
		);
	});

	it('still escapes HTML inside a quote', () => {
		const html = renderLogBody(`wrote ${quoted('<img src=x onerror=alert(1)>')}`, PLAYERS);
		expect(html).toContain('&lt;img');
		expect(html).not.toContain('<img');
	});

	it('shows no sentinel in the output, and ignores a stray one', () => {
		expect(renderLogBody(`wrote ${quoted('hi')}`, PLAYERS)).toBe('wrote <span class="log-quote">“hi”</span>');
		expect(renderLogBody(`odd ${OPEN}**x**`, PLAYERS)).toBe('odd <em class="asset-name">x</em>');
	});

	it('keeps parsing a quote in an old post that has no sentinels', () => {
		// Posts stored before the sentinels existed are not rewritten.
		expect(renderLogBody('wrote “**x**”', PLAYERS)).toBe('wrote “<em class="asset-name">x</em>”');
	});
});

describe('renderLogBody — a stray fence', () => {
	it('does not pair with a real one and swallow the text between', () => {
		// An asset named a<fence>b, then a real quote: the stray opener must not
		// reach the real closer.
		const html = renderLogBody(`**a${OPEN}b** held ${quoted('m **x**')} by @@7|alice@@`, PLAYERS);
		expect(html).toContain('<em class="asset-name">ab</em>');
		expect(html).toContain('“m **x**”');
		expect(html).toContain('>alice</span>');
	});
});

describe('stripLogMarkup — a quote is never parsed', () => {
	it('keeps a quoted **x** and drops the sentinels', () => {
		expect(stripLogMarkup(`@@7|alice@@ wrote ${quoted('**x**')} on **Old Keep**`)).toBe(
			'alice wrote “**x**” on Old Keep',
		);
	});
});

// A fenced span with no curly marks around it: posts written before every quoted
// line carried them (handler/log_quotes.go no longer writes one). The chat shows
// it as typed all the same.
const fenced = (text: string) => `${OPEN}${text}${CLOSE}`;

describe('renderLogBody — a fenced span with no marks is never parsed', () => {
	it('leaves **x** and @@1|name@@ inside it as typed', () => {
		const html = renderLogBody(`@@7|alice@@ prepared Seek Answers: ${fenced('ask **x** of @@8|bob@@')}`, PLAYERS);
		expect(html).toBe(
			'<span class="player-name" style="--player-name-color: #C5AEFE">alice</span> prepared Seek Answers: <span class="log-quote">ask **x** of @@8|bob@@</span>',
		);
	});

	it('adds no visible text: the sentinels are removed and nothing else changes', () => {
		expect(renderLogBody(`wrote ${fenced('hi & bye')}`, PLAYERS)).toBe(
			'wrote <span class="log-quote">hi &amp; bye</span>',
		);
	});

	it('shows an empty span as nothing', () => {
		expect(renderLogBody(`prepared X: ${fenced('')}`, PLAYERS)).toBe('prepared X: ');
	});

	it('still parses marks outside a marks-less span', () => {
		const html = renderLogBody(`@@7|alice@@ noted ${fenced('**x**')} on **Old Keep**`, PLAYERS);
		expect(html).toContain('**x**');
		expect(html).toContain('<em class="asset-name">Old Keep</em>');
		expect(html.match(/class="player-name/g)).toHaveLength(1);
	});

	it('keeps the curly-mark case exactly as it renders', () => {
		expect(renderLogBody(`wrote ${quoted('**x**')}`, PLAYERS)).toBe('wrote <span class="log-quote">“**x**”</span>');
	});

	it('strips a marks-less span to its words, keeping the markup as typed', () => {
		expect(stripLogMarkup(`@@7|alice@@ wrote ${fenced('**x**')} on **Old Keep**`)).toBe(
			'alice wrote **x** on Old Keep',
		);
	});
});

// A player's words keep their line breaks (the chat's behaviour). Only a fenced
// span is marked for it, so the app's own log text still wraps as it always did.
describe("renderLogBody — a player's line breaks are kept", () => {
	it('keeps the break inside a fenced multi-line quote', () => {
		expect(renderLogBody(`wrote ${quoted('line one\nline two')}`, PLAYERS)).toBe(
			'wrote <span class="log-quote">“line one\nline two”</span>',
		);
	});

	it('keeps the break inside a marks-less fenced span too', () => {
		expect(renderLogBody(`wrote ${fenced('line one\nline two')}`, PLAYERS)).toBe(
			'wrote <span class="log-quote">line one\nline two</span>',
		);
	});

	it("leaves unfenced text unmarked, so its newline is not a player's break", () => {
		const html = renderLogBody('line one\nline two', PLAYERS);
		expect(html).toBe('line one\nline two');
		expect(html).not.toContain('log-quote');
	});

	it("leaves the app's own text outside the quote unmarked", () => {
		expect(renderLogBody(`**Old Keep**\n${quoted('a\nb')}`, PLAYERS)).toBe(
			'<em class="asset-name">Old Keep</em>\n<span class="log-quote">“a\nb”</span>',
		);
	});

	it('still shows **x** and @@8|bob@@ inside a multi-line quote as typed', () => {
		const html = renderLogBody(`@@7|alice@@ wrote ${quoted('**x**\n@@8|bob@@')}`, PLAYERS);
		expect(html).toContain('“**x**\n@@8|bob@@”');
		expect(html).not.toContain('<em');
		// only alice, outside the quote, is a name
		expect(html.match(/class="player-name/g)).toHaveLength(1);
	});
});

// The ids ride in system_data beside the body (handler/log_assets.go), one per mark in order.
describe('renderLogBody — names that press', () => {
	const all = () => true;
	const press = (id: number, name: string) =>
		`<span class="asset-press" role="button" tabindex="0" aria-expanded="false" data-asset-peek data-asset-id="${id}"><em class="asset-name">${name}</em></span>`;
	const plain = (name: string) => `<em class="asset-name">${name}</em>`;

	it('gives each name the asset the post says, so two that share a name stay two', () => {
		const refs = [
			{ id: 4, name: 'Steward' },
			{ id: 9, name: 'Steward' },
		];
		expect(renderLogBody('**Steward** met **Steward**.', PLAYERS, { refs, known: all })).toBe(
			`${press(4, 'Steward')} met ${press(9, 'Steward')}.`,
		);
	});

	it('leaves a line written before the refs as italic words', () => {
		expect(renderLogBody('**Steward** left.', PLAYERS, { refs: [], known: all })).toBe(`${plain('Steward')} left.`);
	});

	it('keeps a draft plain, and gives a later asset of the same name its own ref', () => {
		const refs = [
			{ id: 0, name: 'Steward' },
			{ id: 9, name: 'Steward' },
		];
		expect(renderLogBody('**Steward** met **Steward**.', PLAYERS, { refs, known: all })).toBe(
			`${plain('Steward')} met ${press(9, 'Steward')}.`,
		);
	});

	it('does not press a name the table holds no asset for, and keeps the rest in step', () => {
		const refs = [
			{ id: 4, name: 'Gone' },
			{ id: 9, name: 'Ada' },
		];
		expect(renderLogBody('**Gone** and **Ada**.', PLAYERS, { refs, known: (id) => id === 9 })).toBe(
			`${plain('Gone')} and ${press(9, 'Ada')}.`,
		);
	});

	it('never takes a ref for a mark typed inside a quote', () => {
		const refs = [{ id: 9, name: 'Crown' }];
		const html = renderLogBody(`${quoted('**Crown**')} then **Crown**.`, PLAYERS, { refs, known: all });
		expect(html.match(/data-asset-id/g)).toHaveLength(1);
		expect(html.endsWith(`then ${press(9, 'Crown')}.`)).toBe(true);
	});

	it('matches a ref to a name that needed escaping', () => {
		const refs = [{ id: 2, name: `Tom's <"Inn">` }];
		const html = renderLogBody(`**Tom's <"Inn">** burned.`, PLAYERS, { refs, known: all });
		expect(html).toContain('data-asset-id="2"');
		expect(html).not.toContain('<"Inn">');
	});

	it('reads asset_refs defensively', () => {
		expect(
			parseAssetRefs({
				asset_refs: [
					{ id: 3, name: 'A' },
					{ id: 0, name: 'B' },
				],
			}),
		).toEqual([
			{ id: 3, name: 'A' },
			{ id: 0, name: 'B' },
		]);
		expect(parseAssetRefs(null)).toEqual([]);
		expect(parseAssetRefs({ row_number: 2 })).toEqual([]);
		expect(parseAssetRefs({ asset_refs: 'x' })).toEqual([]);
		expect(parseAssetRefs({ asset_refs: [null, { id: '3', name: 'A' }, { id: -1, name: 'B' }, { id: 5 }] })).toEqual(
			[],
		);
	});

	it('leaves the plain-text form alone: the body is unchanged', () => {
		expect(stripLogMarkup('**Steward** left.')).toBe('Steward left.');
	});
});
