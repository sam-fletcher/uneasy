// chatMentions.ts — chat pings and a peer's Says / Does voice, the pure half
// (owner, 2026-12-05; rulings in the private decisions file under "Chat and the
// action log": "Pings" and "Speaking in a scene, and the message box").
//
// Three jobs, none touching the DOM, so each can be tested on its own:
//
//   1. THE @ LIST. Who the composer offers to ping, scoped by who you speak as.
//   2. THE TOKENS. A picked name goes into the box as plain text ("@Lady Wren ")
//      and becomes the server's id token only when the message is sent. The feed
//      turns a token back into the CURRENT name.
//   3. THE AFFIXES. What the app adds around a peer's words in the box (grey) and
//      in the feed: curly quotes for Says, the peer's name for Does.
//
// The server never rewrites a body: `<@p:ID>` is a player (players.id) and
// `<@a:ID>` a peer (assets.id), and any other `<@…>` shape is plain text
// (handler/mentions.go). Player text is never parsed into markup: a segment is
// data a component draws, never HTML.

import type { Asset, Player, Scene, ScenePeerView } from '#lib/api/index.js';

// ── Tokens: parse ────────────────────────────────────────────────────────────

export type MentionSegment =
	{ kind: 'text'; text: string } | { kind: 'player'; id: number } | { kind: 'peer'; id: number };

/** One token. The same shape the server reads (mentionTokenRE): a letter where
 *  the id should be is not a token, so it stays text. */
const TOKEN_RE = /<@([pa]):(\d+)>/g;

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
		out.push({ kind: m[1] === 'p' ? 'player' : 'peer', id: Number(m[2]) });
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

// ── The @ list ───────────────────────────────────────────────────────────────

export interface MentionOption {
	kind: 'player' | 'peer';
	/** players.id or assets.id, by `kind`. */
	id: number;
	name: string;
	/** Whose shape and colour it wears: the player themself, or a peer's owner. */
	ownerID: number;
	/** A peer nobody can speak for: listed, greyed out, not pickable. */
	disabled: boolean;
}

export interface MentionList {
	heading: string;
	options: MentionOption[];
}

/**
 * Who can speak for a peer in the active scene right now, as the server answers
 * it (handler/scenes.go `sceneSpeakerOf`): the scene peer's controller, or, in a
 * TURN scene only, the focus player's own main character, which is implicitly
 * present and spoken for by its owner. Null when it is present but unclaimed (a
 * peer with no controller: nobody can speak for it, its owner included), and
 * for an asset that isn't in the scene at all.
 */
export function sceneSpeakerOf(scene: Scene | null, scenePeers: ScenePeerView[], asset: Asset): number | null {
	if (scene == null) return null;
	const row = scenePeers.find((p) => p.peer_asset_id === asset.id);
	if (row) return row.controller_player_id ?? null;
	if (scene.kind === 'turn' && asset.is_main_character && asset.owner_id === scene.focus_player_id) {
		return asset.owner_id;
	}
	return null;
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

/** The words of a name, each with the text from its start to the end. */
function wordSuffixes(name: string): string[] {
	const lower = name.toLowerCase();
	const out: string[] = [];
	for (let i = 0; i < lower.length; i++) {
		if (i === 0 || /\s/.test(lower[i - 1])) out.push(lower.slice(i));
	}
	return out;
}

/**
 * The options that match what was typed after the "@": case-insensitive, and a
 * name matches when any of its words starts with the text ("wren" finds "Lady
 * Wren"). The text may span words ("lady w"): it must then start a word and run
 * on through the next ones.
 */
export function filterMentionOptions(options: MentionOption[], query: string): MentionOption[] {
	const q = query.toLowerCase();
	if (q === '') return options;
	return options.filter((o) => wordSuffixes(o.name).some((s) => s.startsWith(q)));
}

/** The DOM id of option i in the list `menuID`: the message box points at the
 *  active one with aria-activedescendant, so the list never takes the focus. */
export function mentionOptionID(menuID: string, i: number): string {
	return `${menuID}-opt-${i}`;
}

// ── Opening the list ─────────────────────────────────────────────────────────

/** The longest text after an "@" still read as a name being typed. */
const MAX_QUERY = 40;

export interface MentionTrigger {
	/** Where the "@" is. */
	start: number;
	/** What follows it up to the caret. */
	query: string;
}

/**
 * Whether the caret is inside an "@name" being typed: an "@" at the start or
 * after whitespace, with no line break between it and the caret. The text after
 * it is the filter. (An "@" in the middle of a word, an email address say, never
 * opens the list.)
 */
export function findMentionTrigger(text: string, caret: number): MentionTrigger | null {
	let i = caret;
	while (i > 0 && caret - i < MAX_QUERY && text[i - 1] !== '@' && text[i - 1] !== '\n') i--;
	if (i === 0 || text[i - 1] !== '@') return null;
	const start = i - 1;
	if (start > 0 && !/\s/.test(text[start - 1])) return null;
	const query = text.slice(i, caret);
	if (/^\s/.test(query)) return null;
	return { start, query };
}

/**
 * What remains of an Escape on the "@" that started at `dismissedAt`: the same
 * index while that "@" is still the one being typed at, otherwise nothing. The
 * "@" going away (a send clears the box, the text is deleted) or the caret
 * moving to another "@" forgets the dismissal, so a later "@" at the same index
 * opens the list again.
 */
export function dismissalFor(dismissedAt: number | null, trigger: MentionTrigger | null): number | null {
	return trigger != null && trigger.start === dismissedAt ? dismissedAt : null;
}

// ── Picked names → tokens ────────────────────────────────────────────────────

/** A name the player picked from the list: what went into the box, and the token
 *  it becomes on send. */
export interface PickedMention {
	/** "@Lady Wren", exactly as inserted (no trailing space). */
	text: string;
	token: string;
}

export function mentionToken(option: Pick<MentionOption, 'kind' | 'id'>): string {
	return `<@${option.kind === 'player' ? 'p' : 'a'}:${option.id}>`;
}

export function pickedMention(option: MentionOption): PickedMention {
	return { text: `@${option.name}`, token: mentionToken(option) };
}

/**
 * Put a picked name into the box in place of the "@query" being typed, with a
 * space after it, and say where the caret goes. Null when it would pass the
 * box's limit (the textarea's maxlength only stops typing, not this).
 */
export function insertPick(
	text: string,
	trigger: MentionTrigger,
	caret: number,
	pick: PickedMention,
	limit: number,
): { text: string; caret: number } | null {
	const inserted = `${pick.text} `;
	const next = text.slice(0, trigger.start) + inserted + text.slice(caret);
	if (next.length > limit) return null;
	return { text: next, caret: trigger.start + inserted.length };
}

function escapeRegExp(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Turn each picked name still in the body into its token. A name edited since
 * stays plain text and pings nobody (that is the point: what is in the box is
 * what is sent). A name counts only as a whole: "@Wren" inside "@Wrenfield" is
 * not a match. Two picks with the same text (a player and a peer both called
 * Wren) take the occurrences in the order they were picked.
 */
export function applyPickedMentions(body: string, picks: PickedMention[]): string {
	if (picks.length === 0) return body;
	const byText = new Map<string, string[]>();
	for (const p of picks) byText.set(p.text, [...(byText.get(p.text) ?? []), p.token]);
	// Longest first, so "@Lady Wren" is tried before "@Lady".
	const texts = [...byText.keys()].sort((a, b) => b.length - a.length);
	const re = new RegExp(`(?<![\\p{L}\\p{N}])(${texts.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}])`, 'gu');
	const seen = new Map<string, number>();
	return body.replace(re, (whole, text: string) => {
		const tokens = byText.get(text)!;
		const n = seen.get(text) ?? 0;
		seen.set(text, n + 1);
		return tokens[Math.min(n, tokens.length - 1)] ?? whole;
	});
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
		return typeof pick?.text === 'string' && typeof pick.token === 'string';
	};
	return Array.isArray(data) && data.every(isPick) ? (data as PickedMention[]) : null;
}

/** A saved message edit read back, or null if it isn't one. */
export function savedEdit(data: unknown): { body: string; picks: PickedMention[] } | null {
	const edit = data as { body?: unknown; picks?: unknown } | null;
	const picks = pickList(edit?.picks);
	return typeof edit?.body === 'string' && picks ? { body: edit.body, picks } : null;
}
