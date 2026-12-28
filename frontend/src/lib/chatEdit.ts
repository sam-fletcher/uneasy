// chatEdit.ts — editing and deleting your chat messages, copying one, and what
// "as shown" means for both (owner, 2026-12-05 and 2026-12-23; rulings in the
// decisions file under "Chat and the action log": "Editing a chat message"). The
// pure half: no DOM, so each rule can be tested on its own.
//
//   1. WHICH MESSAGES can be edited or deleted: your own, typed in the chat box,
//      until the next row begins, and your latest one can always be edited (the
//      server's rule, `EditPlayerMessage` and `DeletePlayerMessage`; this only
//      decides what to OFFER).
//   2. NAMES AND TOKENS. The edit field shows each `<@p:ID>` / `<@a:ID>` token as
//      "@Name" and each `#<@a:ID>` as "#Name", as the message box does after a
//      pick, and remembers what
//      each name stands for so that Save can turn them back, exactly as a send does
//      (`applyPickedMentions`). A name the player edits stays plain text.
//   3. COPY TEXT: the message as it is drawn, tokens as names, Says in its quotes.

import type { Asset, ChatPost, Game, Player } from '#lib/api/index.js';
import {
	asVoice,
	mentionToken,
	parseMentionSegments,
	saysFrame,
	type MentionSegment,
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
	return post.author_id != null && post.system_code == null && post.plan_id == null && post.row_number == null;
}

/**
 * The window the game is in now, as the server's `game_chat_windows` view has it
 * (migration 086, which is the rule; keep the two in step): the row, with the
 * lobby and the Prologue counted as Row 1; the Shake-Up one window; and after the
 * game ends a window of its own.
 */
export function chatWindowOf(phase: Game['phase'], currentRow: number): number {
	if (phase === 'ended') return 15;
	if (phase === 'shake_up') return 14;
	return Math.max(currentRow, 1);
}

/**
 * The id of `playerID`'s newest chat message in the loaded feed, or null. A
 * deleted one counts: deleting your newest doesn't reopen an older one. The feed
 * is in post order, but ids decide, so a window that was merged out of order
 * can't pick the wrong one.
 *
 * Only a LIVE window is certain to hold your newest message; the caller passes
 * nothing for a history slice (`posts` of a window that may stop short of it).
 */
export function latestOwnID(posts: ChatPost[], playerID: number | null): number | null {
	if (playerID == null) return null;
	let best: number | null = null;
	for (const p of posts) {
		if (p.author_id === playerID && isChatMessage(p) && (best == null || p.id > best)) best = p.id;
	}
	return best;
}

/** The refusals, in the server's words (handler/posts.go): the sheet says why
 *  with the same line a request would be answered with. */
export const EDIT_CLOSED = 'A new row has started, so this message can no longer be changed.';
export const DELETE_CLOSED = 'A new row has started, so this message can no longer be deleted.';
// A message with no window (written before windows were recorded) may have seen
// no new row at all, so it says so instead.
export const DELETE_PREDATES = 'This message is from before messages could be deleted.';
export const CHANGE_PREDATES = 'This message is from before older messages could be changed or deleted.';

export interface MessageRights {
	canEdit: boolean;
	canDelete: boolean;
	/** Why one of the two isn't offered, for your own message; null otherwise. */
	why: string | null;
}

const NO_RIGHTS: MessageRights = { canEdit: false, canDelete: false, why: null };

/**
 * What to offer on a message. `window` is the game's current one (`chatWindowOf`),
 * `latestID` your newest (`latestOwnID`), null when the loaded window may not hold
 * it (a history slice): then only the row rule applies, and the line says only
 * what is sure to be true, that it can't be deleted.
 */
export function messageRights(
	post: ChatPost,
	playerID: number | null,
	window: number,
	latestID: number | null,
): MessageRights {
	if (playerID == null || post.author_id !== playerID || !isChatMessage(post) || post.deleted_at) return NO_RIGHTS;
	const inWindow = post.chat_window != null && post.chat_window === window;
	const canEdit = inWindow || post.id === latestID;
	if (inWindow) return { canEdit, canDelete: true, why: null };
	// Where your latest is unknown, only the delete is sure to be refused.
	const editRefused = !canEdit && latestID != null;
	const predates = post.chat_window == null;
	const why = editRefused ? (predates ? CHANGE_PREDATES : EDIT_CLOSED) : predates ? DELETE_PREDATES : DELETE_CLOSED;
	return { canEdit, canDelete: false, why };
}

// ── Names ↔ tokens ───────────────────────────────────────────────────────────

type TokenSegment = Exclude<MentionSegment, { kind: 'text' }>;

/** The name a token stands for right now, or null for an id nobody here knows. */
function tokenName(seg: TokenSegment, players: Player[], assets: Asset[]): string | null {
	const name =
		seg.kind === 'player'
			? players.find((p) => p.id === seg.id)?.display_name
			: assets.find((a) => a.id === seg.id)?.name;
	return name || null;
}

/**
 * The text the edit field opens with: each token as "@Name" or "#Name" (the
 * current name), and the picks that turn those names back into tokens on Save. A
 * token whose id nobody here knows reads "@unknown" or "#unknown", never its raw
 * code, and goes back to the same token on Save. Any other `<@…>` is plain text
 * already.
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
		const shown = `${seg.kind === 'named' ? '#' : '@'}${tokenName(seg, players, assets) ?? 'unknown'}`;
		picks.push({ text: shown, token: mentionToken(seg), at: text.length });
		text += shown;
	}
	return { text, picks };
}

// ── Copy text ────────────────────────────────────────────────────────────────

/**
 * A message as it is drawn, for the clipboard: each ping as "@Name", each named
 * asset as its bare name (an unknown one as "@unknown" or "unknown", as the feed
 * draws it), a Says in its curly quotes (none when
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
		else words += `${seg.kind === 'named' ? '' : '@'}${tokenName(seg, players, assets) ?? 'unknown'}`;
	}
	const voice: Voice | null = inCharacter ? asVoice(post.voice) : null;
	if (voice === 'says') {
		const frame = saysFrame(post.body);
		return `${frame.open}${words}${frame.close}`;
	}
	if (voice === 'does') return `${peerName} ${words}`;
	return words;
}
