// chatEdit.ts — editing your latest chat message, copying a message, and what
// "as shown" means for both (owner, 2026-12-05; rulings in the private decisions
// file under "Chat and the action log": "Editing a chat message"). The pure half:
// no DOM, so each rule can be tested on its own.
//
//   1. WHICH MESSAGE can be edited: your own latest one, and only a line typed in
//      the chat box (the server's rule, `EditPlayerMessage`).
//   2. NAMES AND TOKENS. The edit field shows each `<@p:ID>` / `<@a:ID>` token as
//      the plain name, as the message box does after a pick, and remembers what
//      each name stands for so that Save can turn them back, exactly as a send does
//      (`applyPickedMentions`). A name the player edits stays plain text.
//   3. COPY TEXT: the message as it is drawn, tokens as names, Says in its quotes.

import type { Asset, ChatPost, Player } from '#lib/api/index.js';
import {
	asVoice,
	parseMentionSegments,
	saysFrame,
	type PickedMention,
	type Voice,
} from '#lib/chatMentions.js';

// ── Which message ────────────────────────────────────────────────────────────

/**
 * Whether a post is a line someone typed in the chat box: it has an author, and
 * is no system post (`system_code`), no plan's narration (`plan_id`) and no row's
 * log line (`row_number`). Mirrors the server's `WHERE` in `EditPlayerMessage`,
 * which is the authority: this only decides whether to OFFER an edit.
 */
export function isChatMessage(post: ChatPost): boolean {
	return (
		post.author_id != null &&
		post.system_code == null &&
		post.plan_id == null &&
		post.row_number == null
	);
}

/**
 * The id of the one message `playerID` may edit: their newest chat message in the
 * loaded feed, or null. The feed is in post order, but ids decide, so a window
 * that was merged out of order can't pick the wrong one.
 *
 * Only a LIVE window is certain to hold your newest message; the caller passes
 * nothing for a history slice (`posts` of a window that may stop short of it).
 */
export function editablePostID(posts: ChatPost[], playerID: number | null): number | null {
	if (playerID == null) return null;
	let best: number | null = null;
	for (const p of posts) {
		if (p.author_id === playerID && isChatMessage(p) && (best == null || p.id > best)) best = p.id;
	}
	return best;
}

// ── Names ↔ tokens ───────────────────────────────────────────────────────────

/** The name a token stands for right now, with its "@", or null for an id nobody
 *  here knows. */
function tokenName(
	seg: { kind: 'player' | 'peer'; id: number },
	players: Player[],
	assets: Asset[],
): string | null {
	const name =
		seg.kind === 'player'
			? players.find((p) => p.id === seg.id)?.display_name
			: assets.find((a) => a.id === seg.id)?.name;
	return name ? `@${name}` : null;
}

/**
 * The text the edit field opens with: each token as "@Name" (the current name),
 * and the picks that turn those names back into tokens on Save. A token whose id
 * nobody here knows stays as the token itself, so Save puts back what was there.
 * Any other `<@…>` is plain text already.
 */
export function namesForEdit(
	body: string,
	players: Player[],
	assets: Asset[],
): { text: string; picks: PickedMention[] } {
	let text = '';
	const picks: PickedMention[] = [];
	for (const seg of parseMentionSegments(body)) {
		if (seg.kind === 'text') {
			text += seg.text;
			continue;
		}
		const token = `<@${seg.kind === 'player' ? 'p' : 'a'}:${seg.id}>`;
		const name = tokenName(seg, players, assets);
		if (name == null) {
			text += token;
			continue;
		}
		text += name;
		picks.push({ text: name, token });
	}
	return { text, picks };
}

// ── Copy text ────────────────────────────────────────────────────────────────

/**
 * A message as it is drawn, for the clipboard: each token as "@Name" (an unknown
 * one as "@unknown", as the feed draws it), a Says in its curly quotes (none when
 * the words carry their own), and a Does opening with the peer's name, as the
 * feed's one paragraph does. Table-talk and a peer post with no voice are just
 * the words.
 */
export function copyTextOf(
	post: Pick<ChatPost, 'body' | 'voice'>,
	inCharacter: boolean,
	peerName: string,
	players: Player[],
	assets: Asset[],
): string {
	let words = '';
	for (const seg of parseMentionSegments(post.body)) {
		if (seg.kind === 'text') words += seg.text;
		else words += tokenName(seg, players, assets) ?? '@unknown';
	}
	const voice: Voice | null = inCharacter ? asVoice(post.voice) : null;
	if (voice === 'says') {
		const frame = saysFrame(post.body);
		return `${frame.open}${words}${frame.close}`;
	}
	if (voice === 'does') return `${peerName} ${words}`;
	return words;
}
