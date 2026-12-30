// chatMentions.ts — chat pings, naming assets and a peer's Says / Does voice, the
// pure half (owner, 2026-12-05 and 2026-12-27; rulings in the decisions files:
// "Chat and the action log" ("Pings", "Speaking in a scene, and the message box")
// and "Naming an asset in chat").
//
// Three jobs, none touching the DOM, so each can be tested on its own:
//
//   1. THE LIST. "@" offers who the composer can ping, scoped by who you speak as;
//      "#" offers every asset at the table, to name it.
//   2. THE TOKENS. A picked name goes into the box as plain text ("@Lady Wren ",
//      "#The Mill ") and becomes the server's id token only when the message is
//      sent. The feed turns a token back into the CURRENT name.
//   3. THE AFFIXES. What the app adds around a peer's words in the box (grey) and
//      in the feed: curly quotes for Says, the peer's name for Does.
//
// The server never rewrites a body: `<@p:ID>` is a player (players.id),
// `<@a:ID>` a peer (assets.id) and `#<@a:ID>` an asset only named, which pings
// nobody (handler/mentions.go). Any other `<@…>` shape is plain text. Player text
// is never parsed into markup: a segment is data a component draws, never HTML.

import type { Asset, AssetType, ChatPost, Player, Scene, ScenePeerView } from '#lib/api/index.js';
import { sceneSpeakerOf } from '#lib/controlledPeers.js';
import { MAIN_CHARACTER_PLACEHOLDER } from '#lib/prologue/closing.js';
import { TEXT_LIMITS } from '#lib/textLimits.js';

// ── Tokens: parse ────────────────────────────────────────────────────────────

export type MentionSegment =
	| { kind: 'text'; text: string }
	| { kind: 'player'; id: number }
	| { kind: 'peer'; id: number }
	/** An asset only named, with `#`: no ping, no colour, no symbol drawn. */
	| { kind: 'named'; id: number };

/** One token. The same shape the server reads (mentionTokenRE): a `#` directly
 *  before an asset's token is part of it, and a letter where the id should be is
 *  not a token, so it stays text. */
const TOKEN_RE = /#<@a:(\d+)>|<@([pa]):(\d+)>/g;

/**
 * Split a post's body into runs of plain text and tokens, in order. Plain text
 * is returned untouched, so a `<script>` beside a token is still just text for
 * whoever renders it (and nothing here ever produces markup).
 */
export function parseMentionSegments(body: string): MentionSegment[] {
	const out: MentionSegment[] = [];
	let last = 0;
	for (const m of body.matchAll(TOKEN_RE)) {
		const at = m.index ?? 0;
		if (at > last) out.push({ kind: 'text', text: body.slice(last, at) });
		if (m[1] != null) out.push({ kind: 'named', id: Number(m[1]) });
		else out.push({ kind: m[2] === 'p' ? 'player' : 'peer', id: Number(m[3]) });
		last = at + m[0].length;
	}
	if (last < body.length) out.push({ kind: 'text', text: body.slice(last) });
	return out;
}

/** Whether a body pings this player: the server's own list, which is the answer
 *  ("mentioned_player_ids"), not a re-read of the tokens. */
export function mentionsPlayer(post: { mentioned_player_ids?: number[] | null }, playerID: number | null): boolean {
	return playerID != null && !!post.mentioned_player_ids?.includes(playerID);
}

// ── The list ─────────────────────────────────────────────────────────────────

export interface MentionOption {
	/** `player` and `peer` are pings; `named` is an asset named with `#`. */
	kind: 'player' | 'peer' | 'named';
	/** players.id or assets.id, by `kind`. */
	id: number;
	name: string;
	/** Whose shape and colour it wears: the player themself, or an asset's owner. */
	ownerID: number;
	/** A peer nobody can speak for: listed, greyed out, not pickable. */
	disabled: boolean;
	/** A named asset's row: its type's icon, and whether it is destroyed. */
	assetType?: AssetType;
	destroyed?: boolean;
}

export interface MentionList {
	heading: string;
	options: MentionOption[];
}

/** Rows under one heading; `heading` is null once you type, when the list is flat. */
export interface MentionGroup {
	heading: string | null;
	options: MentionOption[];
}

/**
 * The peers in the active scene that can still be named: a scene peer row each,
 * plus the turn-scene focus player's main character, which has no row. A
 * destroyed peer stays in the scene's list, but the server pings nobody through
 * it (resolveMentions skips it), so it isn't offered.
 */
export function scenePeerAssets(scene: Scene | null, scenePeers: ScenePeerView[], assets: Asset[]): Asset[] {
	if (scene == null) return [];
	const out: Asset[] = [];
	const add = (a: Asset | undefined) => {
		if (a && !a.is_destroyed && !out.some((o) => o.id === a.id)) out.push(a);
	};
	for (const p of scenePeers) add(assets.find((a) => a.id === p.peer_asset_id));
	if (scene.kind === 'turn') {
		add(assets.find((a) => a.is_main_character && a.owner_id === scene.focus_player_id));
	}
	return out;
}

/**
 * The list the @ opens. Scoped by who you speak as (owner's idea, "Pings"):
 *   as a peer:     the OTHER peers in the scene, never the one you speak as; one
 *                  nobody speaks for is listed but disabled;
 *   as yourself:   every other player at the table.
 * The scoping is the composer's affordance. The server doesn't enforce it.
 */
export function mentionList(args: {
	speakingAsAssetID: number | null;
	currentPlayerID: number | null;
	players: Player[];
	assets: Asset[];
	scene: Scene | null;
	scenePeers: ScenePeerView[];
}): MentionList {
	const { speakingAsAssetID, currentPlayerID, players, assets, scene, scenePeers } = args;
	if (speakingAsAssetID != null) {
		const options = scenePeerAssets(scene, scenePeers, assets)
			.filter((a) => a.id !== speakingAsAssetID)
			.map<MentionOption>((a) => ({
				kind: 'peer',
				id: a.id,
				name: a.name,
				ownerID: a.owner_id,
				disabled: sceneSpeakerOf(scene, scenePeers, a) == null,
			}));
		return { heading: 'Peers in this scene', options };
	}
	return {
		heading: 'Players at this table',
		options: players
			.filter((p) => p.id !== currentPlayerID)
			.map<MentionOption>((p) => ({
				kind: 'player',
				id: p.id,
				name: p.display_name,
				ownerID: p.id,
				disabled: false,
			})),
	};
}

/**
 * The assets named with `#` in the loaded messages, newest first, each once: what
 * "Named lately" is read from. A deleted message's words are gone, and a system
 * post's body is not parsed for tokens.
 */
export function recentlyNamed(posts: ChatPost[]): number[] {
	const seen = new Set<number>();
	const inOrder = [...posts].sort((a, b) => b.id - a.id);
	for (const post of inOrder) {
		if (post.author_id == null || post.deleted_at) continue;
		const segments = parseMentionSegments(post.body);
		for (let i = segments.length - 1; i >= 0; i--) {
			const seg = segments[i];
			if (seg.kind === 'named') seen.add(seg.id);
		}
	}
	return [...seen];
}

const LATELY = 3;

/**
 * Every asset at the table, in the order "Name an asset" lists them before you
 * type (ruling `NA1-30`): the scene's place, then the last three named with `#`,
 * then yours, then each other player's in the player row's order. An asset is
 * listed once, in the first group it fits. Within a player's group the main
 * character comes first, then oldest first (the order `assets` arrives in).
 *
 * A main character nobody has named yet is left out: there is nothing to write.
 * (The design session's reading, not the owner's: DECISIONS "Naming an asset in
 * chat".)
 */
export function assetGroups(args: {
	assets: Asset[];
	players: Player[];
	currentPlayerID: number | null;
	scene: Scene | null;
	/** `recentlyNamed`: newest first, every asset named, destroyed ones too. */
	recentIDs: number[];
}): MentionGroup[] {
	const { players, currentPlayerID, scene, recentIDs } = args;
	const assets = args.assets.filter((a) => a.name !== MAIN_CHARACTER_PLACEHOLDER);
	const listed = new Set<number>();
	const groups: MentionGroup[] = [];
	const add = (heading: string, picked: Asset[]) => {
		const options = picked
			.filter((a) => !listed.has(a.id))
			.map<MentionOption>((a) => ({
				kind: 'named',
				id: a.id,
				name: a.name,
				ownerID: a.owner_id,
				disabled: false,
				assetType: a.asset_type,
				destroyed: a.is_destroyed,
			}));
		for (const o of options) listed.add(o.id);
		if (options.length > 0) groups.push({ heading, options });
	};
	const byID = new Map(assets.map((a) => [a.id, a]));
	const found = (ids: number[]) => ids.flatMap((id) => byID.get(id) ?? []);
	const place = scene?.location_holding_id;
	add('This scene', place == null ? [] : found([place]));
	// A destroyed asset doesn't take one of the three: it isn't listed until you type.
	add(
		'Named lately',
		found(recentIDs)
			.filter((a) => !a.is_destroyed)
			.slice(0, LATELY),
	);
	const ownedBy = (playerID: number) =>
		assets
			.filter((a) => a.owner_id === playerID)
			.sort((a, b) => Number(b.is_main_character) - Number(a.is_main_character));
	if (currentPlayerID != null) add('Yours', ownedBy(currentPlayerID));
	for (const p of players) {
		if (p.id !== currentPlayerID) add(`${p.display_name}’s`, ownedBy(p.id));
	}
	// An owner no longer in the roster.
	add('Others', assets);
	return groups;
}

/**
 * A name or a typed query as the list compares them: case, accents, and curly
 * against straight apostrophes and quotes (a phone types ’) don't count, so
 * "miller's" finds "The Miller’s Silence".
 */
export function foldName(s: string): string {
	return s
		.normalize('NFD')
		.replace(/\p{M}/gu, '')
		.replace(/[‘’ʼ′]/g, "'")
		.replace(/[“”]/g, '"')
		.toLowerCase();
}

/** The words of a folded name, each with the text from its start to the end. A
 *  word starts after a space, a hyphen, an opening bracket or a quote mark. */
function wordSuffixes(name: string): string[] {
	const out: string[] = [];
	for (let i = 0; i < name.length; i++) {
		const prev = name[i - 1] ?? ' ';
		const quoteOpens = prev === "'" && /\s/.test(name[i - 2] ?? ' ');
		if (i === 0 || /[\s\-–—([{"]/.test(prev) || quoteOpens) out.push(name.slice(i));
	}
	return out;
}

/**
 * The options that match what was typed after the symbol: a name matches when
 * any of its words starts with the text ("wren" finds "Lady Wren"). The text may
 * span words ("lady w"): it must then start a word and run on through the next
 * ones. Case, accents and apostrophes as `foldName`.
 */
export function filterMentionOptions(options: MentionOption[], query: string): MentionOption[] {
	const q = foldName(query);
	if (q === '') return options;
	return options.filter((o) => wordSuffixes(foldName(o.name)).some((s) => s.startsWith(q)));
}

/**
 * The asset tab's rows for what has been typed. Before you type: the groups, and
 * no destroyed asset. Once you type: the same order with no headings, destroyed
 * assets last (ruling `NA1-36`: they show only when you type part of a name).
 */
export function shownAssetGroups(groups: MentionGroup[], query: string): MentionGroup[] {
	if (query === '') {
		return groups
			.map((g) => ({ heading: g.heading, options: g.options.filter((o) => !o.destroyed) }))
			.filter((g) => g.options.length > 0);
	}
	const matches = filterMentionOptions(
		groups.flatMap((g) => g.options),
		query,
	);
	const options = [...matches.filter((o) => !o.destroyed), ...matches.filter((o) => o.destroyed)];
	return options.length > 0 ? [{ heading: null, options }] : [];
}

export type MentionTab = 'ping' | 'name';
export type MentionSymbol = '@' | '#';

export const symbolOfTab: Record<MentionTab, MentionSymbol> = { ping: '@', name: '#' };

/** What the layer over the message box shows. */
export interface MentionLayer {
	tab: MentionTab;
	/** The two tabs' words; null before any asset exists, when there is no second
	 *  tab and the @ list has its heading instead. */
	tabs: { ping: string; name: string } | null;
	/** The ping list's heading, when there are no tabs. */
	heading: string;
	/** The rows, in groups, and flat in the order drawn (which the arrows follow). */
	groups: MentionGroup[];
	options: MentionOption[];
	/** The line under the tabs when the open one has nothing to show. */
	empty: string | null;
}

/**
 * The layer for the symbol being typed at, or null when there is nothing to open.
 * It stays up while the open tab has no match and the other one does (a phone
 * player types "mill" after "@" and hasn't switched: the way across is still
 * there), and closes when neither has. A bare symbol always opens it, with a line
 * saying there is nothing to name (the button must never seem dead).
 */
export function mentionLayer(args: {
	trigger: MentionTrigger;
	speakingAsAssetID: number | null;
	currentPlayerID: number | null;
	players: Player[];
	assets: Asset[];
	scene: Scene | null;
	scenePeers: ScenePeerView[];
	recentIDs: number[];
}): MentionLayer | null {
	const { trigger, speakingAsAssetID } = args;
	const { query } = trigger;
	const tab: MentionTab = trigger.symbol === '#' ? 'name' : 'ping';
	const all = assetGroups(args);
	const hasAssets = all.length > 0;
	// With nothing to name yet, as in the lobby, "#" is just a "#".
	if (tab === 'name' && !hasAssets) return null;

	const ping = mentionList(args);
	const pingShown = filterMentionOptions(ping.options, query);
	const named = shownAssetGroups(all, query);
	const namedShown = named.flatMap((g) => g.options);
	if (query !== '' && pingShown.length === 0 && namedShown.length === 0) return null;

	const who = speakingAsAssetID != null ? 'peer' : 'player';
	const groups = tab === 'name' ? named : pingShown.length > 0 ? [{ heading: null, options: pingShown }] : [];
	const options = tab === 'name' ? namedShown : pingShown;
	let empty: string | null = null;
	if (options.length === 0) {
		if (tab === 'name') empty = query === '' ? 'Nothing here to name' : 'No asset by that name';
		else if (query === '') empty = 'Nobody here to ping';
		else empty = who === 'peer' ? 'No peer here by that name' : 'No player by that name';
	}
	return {
		tab,
		tabs: hasAssets ? { ping: `Ping a ${who}`, name: 'Name an asset' } : null,
		heading: ping.heading,
		groups,
		options,
		empty,
	};
}

/** The DOM id of option i in the list `menuID`: the message box points at the
 *  active one with aria-activedescendant, so the list never takes the focus. */
export function mentionOptionID(menuID: string, i: number): string {
	return `${menuID}-opt-${i}`;
}

// ── Opening the list ─────────────────────────────────────────────────────────

/** The longest text after a symbol still read as a name being typed: any name
 *  fits. */
const MAX_QUERY = TEXT_LIMITS.NAME;

export interface MentionTrigger {
	/** Where the "@" or "#" is. */
	start: number;
	/** What follows it up to the caret. */
	query: string;
	symbol: MentionSymbol;
}

/**
 * Whether the caret is inside an "@name" or "#name" being typed: the symbol at the
 * start or after whitespace, with no line break between it and the caret. The text
 * after it is the filter. (One in the middle of a word, an email address or "C#"
 * say, never opens the list.)
 */
export function findMentionTrigger(text: string, caret: number): MentionTrigger | null {
	let i = caret;
	while (i > 0 && caret - i < MAX_QUERY && !'@#\n'.includes(text[i - 1])) i--;
	const symbol = text[i - 1];
	if (i === 0 || (symbol !== '@' && symbol !== '#')) return null;
	const start = i - 1;
	if (start > 0 && !/\s/.test(text[start - 1])) return null;
	const query = text.slice(i, caret);
	if (/^\s/.test(query)) return null;
	return { start, query, symbol };
}

/**
 * What remains of an Escape on the symbol that started at `dismissedAt`: the same
 * index while that one is still the one being typed at, otherwise nothing. The
 * symbol going away (a send clears the box, the text is deleted) or the caret
 * moving to another one forgets the dismissal, so a later one at the same index
 * opens the list again.
 */
export function dismissalFor(dismissedAt: number | null, trigger: MentionTrigger | null): number | null {
	return trigger != null && trigger.start === dismissedAt ? dismissedAt : null;
}

// ── Picked names → tokens ────────────────────────────────────────────────────

/** A name the player picked from the list: what went into the box, and the token
 *  it becomes on send. */
export interface PickedMention {
	/** "@Lady Wren" or "#The Mill", exactly as inserted (no trailing space). */
	text: string;
	token: string;
	/** Where it stands in the box, kept as the words around it change (`movePicks`).
	 *  Missing once the player has edited it, and on picks saved before it was. */
	at?: number;
}

export function mentionToken(option: Pick<MentionOption, 'kind' | 'id'>): string {
	if (option.kind === 'named') return `#<@a:${option.id}>`;
	return `<@${option.kind === 'player' ? 'p' : 'a'}:${option.id}>`;
}

export function pickedMention(option: MentionOption): PickedMention {
	return { text: `${option.kind === 'named' ? '#' : '@'}${option.name}`, token: mentionToken(option) };
}

/** A letter or digit: a name counts only as a whole. */
const WORD_CHAR = /[\p{L}\p{N}]/u;

/** Whether a pick still stands, whole, where it was put. */
export function standsAt(text: string, pick: PickedMention): boolean {
	const { at } = pick;
	return (
		at != null &&
		text.startsWith(pick.text, at) &&
		!WORD_CHAR.test(text[at - 1] ?? '') &&
		!WORD_CHAR.test(text[at + pick.text.length] ?? '')
	);
}

/**
 * Whether the symbol being typed at is one of a picked name still standing: that
 * name is settled until it is edited, so the list stays shut, though a longer name
 * that begins with it would still match ("#The Mill " and The Mill at Ravensmoor).
 */
export function isSettled(text: string, trigger: MentionTrigger, picks: PickedMention[]): boolean {
	return picks.some((p) => standsAt(text, p) && trigger.start >= p.at! && trigger.start < p.at! + p.text.length);
}

/**
 * The picks after the box's text changed from `before` to `after`, the caret left
 * at `caret`: each stays with its own name, moved along by what went in or out
 * before it. One the change reached into has no place any more. The caret settles
 * which of two like stretches changed (typing a second "#" before a "#", say).
 */
export function movePicks(before: string, after: string, caret: number, picks: PickedMention[]): PickedMention[] {
	// The text is the same: a letter typed over itself changes nothing, so no name is broken,
	// though the caret may sit inside one.
	if (before === after) return picks;
	const max = Math.min(before.length, after.length);
	let tail = 0;
	const tailMax = Math.min(max, after.length - caret);
	while (tail < tailMax && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
	let head = 0;
	while (head < max - tail && before[head] === after[head]) head++;
	const delta = after.length - before.length;
	return picks.map((p) => {
		if (p.at == null || p.at + p.text.length <= head) return p;
		if (p.at >= before.length - tail) return { ...p, at: p.at + delta };
		return { text: p.text, token: p.token };
	});
}

/** The picks of words that now come `by` characters later (or earlier, when
 *  negative): put behind others, or their leading blanks trimmed. */
export function shiftPicks(picks: PickedMention[], by: number): PickedMention[] {
	return picks.map((p) => (p.at == null ? p : { ...p, at: Math.max(0, p.at + by) }));
}

/** The box's words as they are sent, and the picks in them. */
export function trimmedWords(value: string, picks: PickedMention[]): { words: string; picks: PickedMention[] } {
	const lead = value.length - value.trimStart().length;
	return { words: value.trim(), picks: shiftPicks(picks, -lead) };
}

/**
 * Put a picked name into the box in place of the "@query" or "#query" being typed,
 * with a space after it, and say where the caret goes. Null when it would pass the
 * box's limit (the textarea's maxlength only stops typing, not this).
 */
export function insertPick(
	text: string,
	trigger: Pick<MentionTrigger, 'start'>,
	caret: number,
	pick: PickedMention,
	limit: number,
): { text: string; caret: number } | null {
	const inserted = `${pick.text} `;
	const next = text.slice(0, trigger.start) + inserted + text.slice(caret);
	if (next.length > limit) return null;
	return { text: next, caret: trigger.start + inserted.length };
}

/** Punctuation that closes, so it sits against the word before it. A straight `"`
 *  could be opening, so it isn't one. A phone turns an apostrophe typed after a
 *  space into an opening "‘": that is one too. */
const CLOSERS_AFTER_A_NAME = new Set(['.', ',', ';', ':', '!', '?', '…', ')', ']', '”', "'", '’', '‘']);

/**
 * The box after the very next characters typed behind a pick: `base` is the text
 * as the pick left it, `at` the space it added. If what was typed right after that
 * space begins with punctuation that closes, the space goes ("The Rose Garden's",
 * not "The Rose Garden 's"). Null when there is nothing to change. Only the space
 * the pick added goes, and it is told from the text before and after, not from
 * keys: a phone inserts text in several ways.
 */
export function closeUpAfterPick(base: string, at: number, next: string): { text: string; caret: number } | null {
	const added = next.length - base.length;
	const head = base.slice(0, at + 1);
	const tail = base.slice(at + 1);
	if (added <= 0 || base[at] !== ' ' || !next.startsWith(head) || !next.endsWith(tail)) return null;
	const typed = next.slice(head.length, head.length + added);
	if (!CLOSERS_AFTER_A_NAME.has(typed[0])) return null;
	const fixed = typed[0] === '‘' ? `’${typed.slice(1)}` : typed;
	return { text: base.slice(0, at) + fixed + tail, caret: at + fixed.length };
}

function escapeRegExp(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Turn each picked name still in the body into its token. A name edited since
 * stays plain text and pings nobody (that is the point: what is in the box is
 * what is sent). A name counts only as a whole: "@Wren" inside "@Wrenfield" is
 * not a match. A pick takes the name where it stands; other occurrences of the
 * same words take the remaining picks with that text in the order picked, and
 * past those the last of them.
 *
 * A "#" typed right before a picked "@name" would turn the ping into a named
 * asset, which pings nobody, so a space goes between them.
 */
export function applyPickedMentions(body: string, picks: PickedMention[]): string {
	if (picks.length === 0) return body;
	const byText = new Map<string, PickedMention[]>();
	for (const p of picks) byText.set(p.text, [...(byText.get(p.text) ?? []), p]);
	// Longest first, so "@Lady Wren" is tried before "@Lady".
	const texts = [...byText.keys()].sort((a, b) => b.length - a.length);
	const re = new RegExp(`(?<![\\p{L}\\p{N}])(${texts.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}])`, 'gu');
	const matches = [...body.matchAll(re)];
	const placed = new Map<number, PickedMention>();
	for (const m of matches) {
		const pick = byText.get(m[1])!.find((p) => p.at === m.index);
		if (pick) placed.set(m.index, pick);
	}
	const used = new Set(placed.values());
	let out = '';
	let last = 0;
	for (const m of matches) {
		const same = byText.get(m[1])!;
		let pick = placed.get(m.index);
		if (!pick) {
			pick = same.find((p) => !used.has(p)) ?? same[same.length - 1];
			used.add(pick);
		}
		const afterHash = body[m.index - 1] === '#' && pick.token.startsWith('<@a:');
		out += body.slice(last, m.index) + (afterHash ? ' ' : '') + pick.token;
		last = m.index + m[1].length;
	}
	return out + body.slice(last);
}

// ── Says / Does ──────────────────────────────────────────────────────────────

export type Voice = 'says' | 'does';

/** A voice the server sent, or null for table-talk and every post from before. */
export function asVoice(v: unknown): Voice | null {
	return v === 'says' || v === 'does' ? v : null;
}

const OPENERS = new Set(['"', '“']);
const CLOSERS = new Set(['"', '”']);

/**
 * Whether the words already carry their own quotation marks, which is when the
 * app adds none (ruling: "adds none if you typed your own"). A quote at the
 * start and a quote at the end, ignoring surrounding blanks, and more than one
 * character so a lone `"` isn't both.
 */
export function hasOwnQuotes(text: string): boolean {
	const t = text.trim();
	return t.length >= 2 && OPENERS.has(t[0]) && CLOSERS.has(t[t.length - 1]);
}

/** What the box shows in grey around a peer's words. */
export interface ComposeAffix {
	/** Grey text before the words. */
	prefix: string;
	/** Grey text after the last word. */
	suffix: string;
	/** Grey text drawn in place of the words while there are none. */
	empty: string;
}

/**
 * The grey the box draws around a peer's words (ruling, page p3: "what the app
 * adds is grey; what you type is yours"). Says frames them in curly quotes, a
 * grey “…” while empty, the quotes gone once you have typed your own. Does opens
 * with the peer's name, "Name …" while empty. Yourself: nothing.
 */
export function composeAffix(voice: Voice | null, peerName: string | null, text: string): ComposeAffix | null {
	if (voice == null || peerName == null) return null;
	if (voice === 'says') {
		if (text.trim() === '') return { prefix: '“', suffix: '”', empty: '…' };
		return hasOwnQuotes(text) ? { prefix: '', suffix: '', empty: '' } : { prefix: '“', suffix: '”', empty: '' };
	}
	return { prefix: `${peerName} `, suffix: '', empty: '…' };
}

/** The words a Says post is read in: curly quotes round them unless they have
 *  their own. The stored body is never changed. */
export function saysFrame(body: string): { open: string; close: string } {
	return hasOwnQuotes(body) ? { open: '', close: '' } : { open: '“', close: '”' };
}

/** Saved picks read back (lib/savedText), or null if it isn't a list of them. */
export function pickList(data: unknown): PickedMention[] | null {
	const isPick = (d: unknown) => {
		const pick = d as Partial<PickedMention> | null;
		return (
			typeof pick?.text === 'string' &&
			typeof pick.token === 'string' &&
			(pick.at === undefined || typeof pick.at === 'number')
		);
	};
	return Array.isArray(data) && data.every(isPick) ? (data as PickedMention[]) : null;
}

/** A saved message edit read back, or null if it isn't one. */
export function savedEdit(data: unknown): { body: string; picks: PickedMention[] } | null {
	const edit = data as { body?: unknown; picks?: unknown } | null;
	const picks = pickList(edit?.picks);
	return typeof edit?.body === 'string' && picks ? { body: edit.body, picks } : null;
}
