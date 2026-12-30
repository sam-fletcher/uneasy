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
// (white-space: pre-wrap, set in chat/LogEntry); the rest of the body still wraps as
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
//
// WHICH ASSET a name is rides beside the body, not in it: the post's system_data
// carries `asset_refs`, one {id, name} per marked name in the body's order
// (handler/log_assets.go; keep the two in step). A name with a ref presses and
// opens its card (DECISIONS "Asset peeks"), as <AssetName> does. A ref with id 0
// is a name with no asset (a draft, a title): it stays plain and only holds its
// place, so a later name like it gets its own. Lines written before the refs
// stay plain too. A name is never looked up by itself: two assets can share one.

import type { Player } from '#lib/api/index.js';
import { playerColorByID } from '#lib/players/playerColor.js';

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
 * A body taken apart: the text with every fenced span taken out, and what each span held, in order.
 * For code that reads a line's parts (a Prologue claim's): a name's marks are only ever outside the
 * quotes, so it looks for them in `outside`, where nothing a player typed can pass for one.
 */
export function splitQuotes(body: string): { outside: string; quotes: string[] } {
	const quotes: string[] = [];
	const outside = body.replace(QUOTE_SPAN, (_span, inside: string) => {
		quotes.push(inside);
		return '';
	});
	return { outside, quotes };
}

/** A player's words as a body of their own: fenced, so `renderLogBody` shows them as typed, and
 *  without the curly marks, for a place where something else says they are quoted. */
export function fencedWords(quote: string): string {
	const words = quote.startsWith('“') && quote.endsWith('”') && quote.length > 1 ? quote.slice(1, -1) : quote;
	return `${QUOTE_OPEN}${words}${QUOTE_CLOSE}`;
}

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

/** One marked name in a log body and the asset it names (0: none). */
export interface AssetRef {
	id: number;
	name: string;
}

/** A post's asset_refs, read defensively: system_data is whatever was stored. */
export function parseAssetRefs(systemData: unknown): AssetRef[] {
	const refs = (systemData as { asset_refs?: unknown } | null | undefined)?.asset_refs;
	if (!Array.isArray(refs)) return [];
	return refs.filter((r): r is AssetRef => Number.isSafeInteger(r?.id) && r.id >= 0 && typeof r?.name === 'string');
}

/** What makes a log line's names press: the post's refs, and which of those assets the table
 *  holds (a name presses only if its card can be drawn). */
export interface LogNames {
	refs: readonly AssetRef[];
	known: (assetID: number) => boolean;
}

/** Marks each name in turn. The refs are in the body's order, so each name takes the next one
 *  if it is for that name. */
function assetMarker(names: LogNames | undefined): (match: string, name: string) => string {
	let next = 0;
	return (_match, name) => {
		const mark = `<em class="asset-name">${name}</em>`;
		const ref = names?.refs[next];
		if (!ref || escapeHtml(ref.name) !== name) return mark;
		next++;
		if (ref.id === 0 || !names.known(ref.id)) return mark;
		// The span <AssetName> draws; the feed handles its presses (logPeek.svelte.ts).
		return `<span class="asset-press" role="button" tabindex="0" aria-expanded="false" data-asset-peek data-asset-id="${Number(ref.id)}">${mark}</span>`;
	};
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
 *
 * `names` makes the asset names press; without it they are italic words.
 */
export function renderLogBody(body: string, players: ColorPlayer[], names?: LogNames): string {
	const markAsset = assetMarker(names);
	const expand = (text: string) =>
		text
			.replace(STRAY_FENCE, '')
			.replace(ASSET_MARK, markAsset)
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
