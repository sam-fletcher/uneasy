// logMarkup.ts — the tiny markup subset system-log bodies are written in, and
// its renderer (adr/CHAT_VISUAL_HIERARCHY_PLAN.md S1/S4).
//
// Only the BACKEND writes this markup, in handler/system_posts.go; player chat
// messages are never passed through here and show their asterisks verbatim.
// Two marks exist, one per element identity the log names:
//
//   **name**      an asset name          → <em class="asset-name"> (italic, not bold)
//   @@<id>|name@@ a player name          → <span class="player-name"> in that player's colour
//
// The classes are the ones <AssetName> and <PlayerName> use, and their look is
// the one sheet shared/inlineText.css, so the log and the panels can't drift.
//
// which is the "one job per channel" ruling applied to typography: shape and
// position carry structure, weight and colour carry importance, and typography
// identifies *what kind of thing* a word is. Verbs and everything else in a
// body deliberately stay plain.
//
// Both marks are deliberately doubled-delimiter. A lone '*' inside quoted
// marginalia can't open an emphasis span, and a lone '@' (or even '@@') can't
// open a player mark — it takes '@@', digits, and a '|' to match. Bodies quote
// player-authored marginalia, rumors, laws and free-text answers verbatim, so
// that margin matters. Neither delimiter contains &, < or >, so both survive
// escapeHtml unchanged — which is what lets us escape FIRST and expand marks
// second (see renderLogBody).
//
// A third, invisible pair of marks fences a player's own words:
//
//   QUOTE_OPEN “text” QUOTE_CLOSE   → the span is shown exactly as typed
//   QUOTE_OPEN text QUOTE_CLOSE     → likewise, with no curly marks (posts written
//                                     before every quoted line carried them)
//
// The span's words are wrapped in .log-quote, which keeps their line breaks
// (white-space: pre-wrap, set in ChatPanel); the rest of the body still wraps as
// before.
//
// The style guide's "Inline text" rule says a quote is never parsed for names
// or assets, so a typed **x** or @@1|bob@@ between the fences stays as typed,
// with or without curly marks around it. Skipping the text between the curly
// marks themselves would not work: a player can type “ or ” (a phone keyboard
// turns a typed " into one), and a line can hold two quotes with a real mark
// between them. The fences are two characters the server strips from the
// player's text before it writes them (handler/log_quotes.go), so nothing typed
// can end a span early or late. They are default-ignorable characters, so an
// old tab that doesn't know them shows nothing extra.
//
// Old posts stored before a mark existed simply render plain; nothing
// rewrites history. That includes posts from before the fences: their quotes
// keep being parsed.

import type { Player } from './api';
import { playerColorByID } from './playerColor';

/** Asset names: **Old Keep**. Non-greedy so adjacent marks don't merge. */
const ASSET_MARK = /\*\*(.+?)\*\*/g;

/**
 * Player names: @@12|alice@@. The id is digits-only and the name may not
 * contain either delimiter char — playerMark() drops the mark entirely rather
 * than emit a name that would break those rules, so a body either has a
 * well-formed token or a plain name, never a half-parsed one.
 */
const PLAYER_MARK = /@@(\d+)\|([^@|]*)@@/g;

/**
 * The invisible fences around a quoted span (U+2063 INVISIBLE SEPARATOR and
 * U+2064 INVISIBLE PLUS). Keep in step with quoteOpen/quoteClose in
 * handler/log_quotes.go.
 */
const QUOTE_OPEN = '\u2063';
const QUOTE_CLOSE = '\u2064';

/**
 * A fenced span, shown verbatim: opener, text with no fence in it (curly marks inside or not), closer.
 * Only that exact shape counts, so a stray fence (one a name carried in) can't pair with a real one.
 */
const QUOTE_SPAN = new RegExp(`${QUOTE_OPEN}([^${QUOTE_OPEN}${QUOTE_CLOSE}]*)${QUOTE_CLOSE}`, 'g');

/** Any fence left over, e.g. an unmatched one: removed, never shown. */
const STRAY_FENCE = new RegExp(`[${QUOTE_OPEN}${QUOTE_CLOSE}]`, 'g');

/**
 * Hex colours only reach the style attribute. playerColorByID can return a
 * player's `token_color`, a free-text DB column, and this value is
 * interpolated into markup — so anything that isn't a plain hex is dropped and
 * the fallback in `.player-name` (the unknown-player grey) takes over.
 */
const HEX_COLOR = /^#[0-9a-fA-F]{3,8}$/;

type ColorPlayer = Pick<Player, 'id' | 'token_color' | 'seat_order'>;

function escapeHtml(s: string): string {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Renders a system-log body to HTML for `{@html}`.
 *
 * Order matters and is load-bearing: escape first (names, marginalia and rumor
 * text in these bodies are all user input), then expand the marks the server
 * wrote into the tags we chose. Nothing after the escape can introduce markup
 * the caller didn't intend, because the only tags in the output are the ones
 * this function emits and the only attribute value it interpolates is a
 * validated hex colour.
 *
 * Asset emphasis renders ITALIC, not bold — a deliberate style choice so names
 * read distinctly from prose without bold's weight (bold is reserved for
 * standalone numeric counters app-wide).
 *
 * `players` is the game's roster, used to resolve a marked id to its colour;
 * an id that isn't in the roster falls back to the unknown-player grey, same
 * as a chat byline's would.
 */
export function renderLogBody(body: string, players: ColorPlayer[]): string {
	const expand = (text: string) =>
		text
			.replace(STRAY_FENCE, '')
			.replace(ASSET_MARK, '<em class="asset-name">$1</em>')
			.replace(PLAYER_MARK, (_match, id: string, name: string) => {
				const color = playerColorByID(Number(id), players);
				const style = HEX_COLOR.test(color) ? ` style="--player-name-color: ${color}"` : '';
				return `<span class="player-name"${style}>${name}</span>`;
			});
	return mapOutsideQuotes(escapeHtml(body), expand, quotedWords);
}

/** A player's words in a log body: kept as typed, line breaks and all. */
function quotedWords(inside: string): string {
	return inside === '' ? '' : `<span class="log-quote">${inside}</span>`;
}

/**
 * Applies `fn` to the text outside the fenced quote spans and leaves the spans'
 * contents as typed (the fences themselves are dropped). `wrap` shapes each
 * span's contents; the default leaves them bare.
 */
function mapOutsideQuotes(
	text: string,
	fn: (outside: string) => string,
	wrap: (inside: string) => string = (inside) => inside,
): string {
	let out = '';
	let last = 0;
	for (const m of text.matchAll(QUOTE_SPAN)) {
		out += fn(text.slice(last, m.index)) + wrap(m[1]);
		last = m.index + m[0].length;
	}
	return out + fn(text.slice(last));
}

/**
 * Drops the delimiters for plain-text contexts (the mobile collapsed strip)
 * where no markup can render. Leaves the words themselves exactly as written.
 */
export function stripLogMarkup(body: string): string {
	return mapOutsideQuotes(body, (outside) =>
		outside.replace(STRAY_FENCE, '').replace(ASSET_MARK, '$1').replace(PLAYER_MARK, '$2'),
	);
}
