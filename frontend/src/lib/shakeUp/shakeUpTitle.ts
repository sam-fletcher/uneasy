// shakeUpTitle.ts
// A Shake-Up "Claim a new title" and the peer that bears it, as data (pure: no Svelte, no state).
//
// Owner, 2026-12-15: a peer with all four marginalia full still takes the title, onto one
// of its marginalia, which the spender picks and rewrites ("let the player edit an existing note
// to add the title"; the Prologue already lets a character hold several titles). Mirrors the
// server's titleRoom (handler/shake_up_effects.go), which decides at the announce and again at
// commit; the screen only decides what to draw and what to wait for. Both read
// game/testdata/title_room_cases.json (handler/title_room_test.go is the server's side).

import { MAX_MARGINALIA } from '#lib/prologue/marginaliaCap.js';
import { TEXT_LIMITS } from '#lib/textLimits.js';

interface NoteLike {
	is_torn: boolean;
	title?: string | null;
}

/** A marginalia that can carry a title: intact, with no title on it. `marginalia.title` holds one
 *  title id, so one that already bears a title can't take a second without erasing the first (the
 *  crown and "already claimed" both read it), and a torn one is struck out. */
export function plainNote(m: NoteLike): boolean {
	return !m.is_torn && m.title == null;
}

/** Whether all four slots are full: a torn marginalia keeps its slot, so a peer with a torn note
 *  has no free slot either. */
export function peerIsFull(peer: { marginalia: unknown[] }): boolean {
	return peer.marginalia.length >= MAX_MARGINALIA;
}

/** Whether a peer can bear a title at all: a free slot, or a marginalia to put it on. */
export function canBearTitle(peer: { marginalia: NoteLike[] }): boolean {
	return !peerIsFull(peer) || peer.marginalia.some(plainNote);
}

/** The words that stand for the title in the field: the player's own wording for it, given when they
 *  announced the claim ("Ears in every wall"), or the title's name when they gave none or it only
 *  repeats the name. Mirrors the server's titleFlavorText. */
export function titleWords(flavor: string | null | undefined, titleName: string): string {
	const f = (flavor ?? '').trim();
	return f === '' || f === titleName ? titleName : f;
}

/** What the field opens with once a marginalia is picked: the title's words first, then the words
 *  the marginalia has ("The Spymaster — Proud to a fault"; owner, 2026-12-15). The marginalia keeps
 *  its own capitals: lowercasing its first letter would spoil one that opens with a name. The player
 *  rewrites it freely, so adding the title and replacing the words are the one control. */
export function notePrefill(noteText: string, words: string): string {
	return `${words} — ${noteText.trimEnd()}`;
}

/** Where the words typed for one spend's pick are saved. Per spend and per marginalia, so a second
 *  claim, or another pick, never opens with the first one's words. */
export function titleNoteScope(spendID: number, marginaliaID: number): string {
	return `shakeup:titlenote:${spendID}:${marginaliaID}`;
}

/** Why the Commit / Pay button waits, or null when it need not. `needsNote` is whether the peer is
 *  full, so the title goes on a picked marginalia; a peer with a free slot waits on nothing. */
export type TitleNoteWait = 'pick' | 'lost' | 'landed' | 'empty' | 'long' | null;

export function titleNoteWait(o: {
	needsNote: boolean;
	picked: NoteLike | null;
	/** The picked marginalia already bears this spend's own title: the claim has landed and the
	 *  spend's refetch is still on its way, so nothing is wrong and nothing more can be sent. */
	landed?: boolean;
	pickedID: number | '';
	text: string;
}): TitleNoteWait {
	if (!o.needsNote) return null;
	if (o.pickedID === '') return 'pick';
	if (o.landed) return 'landed';
	// Picked, then torn or titled meanwhile (or gone): the words stay in the field and the button waits.
	if (o.picked == null || !plainNote(o.picked)) return 'lost';
	const length = [...o.text.trim()].length;
	if (length === 0) return 'empty';
	return length > TEXT_LIMITS.MARGINALIA ? 'long' : null;
}

/** How many characters past the limit the words are, 0 when they fit. Counted as the server counts
 *  them (runes of the trimmed text), not as a text field's maxlength does (UTF-16 units). */
export function charactersOver(text: string): number {
	return Math.max(0, [...text.trim()].length - TEXT_LIMITS.MARGINALIA);
}
