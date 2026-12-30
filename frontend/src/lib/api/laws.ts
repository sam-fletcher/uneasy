import { apiFetch } from './client';
import type { RecordEditable } from '#lib/record/recordEditable.js';
import type { Law, LawsRumorsSeen, Rumor, Treaty, Truth } from './types';

export function listLaws(gameID: number): Promise<{ laws: Law[]; treaties: Treaty[]; seen_rev: number }> {
	return apiFetch(`/tables/${gameID}/laws`);
}

/** Saves the parts of a law this player typed; a part left out is left alone, and an empty addendum
 *  removes one (only a Prologue law's). */
export function updateLaw(lawID: number, patch: { text?: string; addendum?: string }): Promise<{ law: Law }> {
	return apiFetch(`/laws/${lawID}`, {
		method: 'PATCH',
		body: JSON.stringify(patch),
	});
}

export function listRumors(gameID: number): Promise<{ rumors: Rumor[]; truths: Truth[]; seen_rev: number }> {
	return apiFetch(`/tables/${gameID}/rumors`);
}

export function updateRumor(rumorID: number, text: string): Promise<{ rumor: Rumor }> {
	return apiFetch(`/rumors/${rumorID}`, {
		method: 'PATCH',
		body: JSON.stringify({ text }),
	});
}

export function updateTruth(truthID: number, text: string): Promise<{ truth: Truth }> {
	return apiFetch(`/truths/${truthID}`, {
		method: 'PATCH',
		body: JSON.stringify({ text }),
	});
}

/** What this player may edit on the record now, theirs alone. `GET /state` carries it too. */
export function getRecordEditable(gameID: string | number): Promise<{ record_editable: RecordEditable }> {
	return apiFetch(`/tables/${gameID}/record/editable`);
}

/** Records that the player has seen laws up to `seenRev` (the highest `rev` the
 *  client has shown them; see #lib/record/lawsRumorsSeen). Monotonic and private, like
 *  updateReadMarker for chat. Returns the stored value, which may be higher than
 *  asked if another device already went further, or lower if `seenRev` was past
 *  the newest law. */
export function markLawsSeen(gameID: string | number, seenRev: number): Promise<{ seen_rev: number }> {
	return apiFetch(`/tables/${gameID}/seen/laws`, {
		method: 'PUT',
		body: JSON.stringify({ seen_rev: seenRev }),
	});
}

/** markLawsSeen for rumors. */
export function markRumorsSeen(gameID: string | number, seenRev: number): Promise<{ seen_rev: number }> {
	return apiFetch(`/tables/${gameID}/seen/rumors`, {
		method: 'PUT',
		body: JSON.stringify({ seen_rev: seenRev }),
	});
}

/** Records that the player has seen the rank update `seenUpdate`, the latest the
 *  client knows of (0, 4, 8 or 12; see latestRankingUpdate in #lib/record/rankingsSheet).
 *  Monotonic and private like the two above. Returns the stored value: higher
 *  than asked if another device went further, lower if the game hasn't reached
 *  `seenUpdate`, null while no update has landed. */
export function markRankingsSeen(gameID: string | number, seenUpdate: number): Promise<{ seen_update: number | null }> {
	return apiFetch(`/tables/${gameID}/seen/rankings`, {
		method: 'PUT',
		body: JSON.stringify({ seen_update: seenUpdate }),
	});
}

/** Records that the player has had the Tones sheet open with tone revision
 *  `seenRev` on it, the highest the client knows of. Monotonic and private like
 *  the others; returns the stored value, which may be higher than asked if
 *  another device went further, or lower if `seenRev` is past the newest tone. */
export function markTonesSeen(gameID: string | number, seenRev: number): Promise<{ seen_rev: number }> {
	return apiFetch(`/tables/${gameID}/seen/tones`, {
		method: 'PUT',
		body: JSON.stringify({ seen_rev: seenRev }),
	});
}

/** The reply of getSeenMarkers: the Laws, Rumors and Rankings markers as
 *  `GET /state` carries them, and chat's as `GET /posts` does. */
export type SeenMarkersReply = LawsRumorsSeen & { last_read_post_id: number };

/** The viewer's four "new to me" markers in one small read: the highest law rev
 *  and rumor rev they have seen, the newest chat post they have read, and the
 *  last rank update they have seen. This is
 *  what a tab asks when the player comes back to it, to learn what they read on
 *  another device (see #lib/table/seenMarkers). It is the same data `GET /state` and
 *  `GET /posts` carry, without the board or the feed around it. Always the
 *  caller's own markers; nothing here names another player. */
export function getSeenMarkers(gameID: string | number): Promise<SeenMarkersReply> {
	return apiFetch(`/tables/${gameID}/seen`);
}
