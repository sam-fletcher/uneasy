import { apiFetch, keyedPost } from './client';
import type { ChatPost, PostWindow } from './types';

/**
 * GET /tables/{id}/posts. Four modes (Chat Overhaul Phase 1b) — pass at
 * most one of afterID/beforeID/aroundID:
 *
 * - (none): the server's initial catch-up window.
 * - afterID: everything newer — reconnect resync / live catch-up. With
 *   editedSince (the previous response's `server_time`) and editedFrom (the
 *   oldest id to ask about; 0 asks about the whole feed up to `afterID`) it also
 *   returns `edited_posts`: the posts edited or deleted since, which a
 *   disconnected client was never told of.
 * - beforeID (+limit): a page of older posts, for scroll-up pagination.
 * - aroundID (+limit): a window centred on a post, for jump-to-anchor.
 */
export function listGamePosts(
	gameID: string | number,
	opts?: {
		afterID?: number;
		beforeID?: number;
		aroundID?: number;
		limit?: number;
		editedSince?: string;
		editedFrom?: number;
		signal?: AbortSignal;
	},
): Promise<PostWindow> {
	const params = new URLSearchParams();
	if (opts?.afterID != null) {
		params.set('after', String(opts.afterID));
		if (opts.editedSince != null && opts.editedFrom != null) {
			params.set('edited_since', opts.editedSince);
			params.set('edited_from', String(opts.editedFrom));
		}
	} else if (opts?.beforeID != null) params.set('before', String(opts.beforeID));
	else if (opts?.aroundID != null) params.set('around', String(opts.aroundID));
	if (opts?.limit != null) params.set('limit', String(opts.limit));
	const qs = params.toString();
	return apiFetch(`/tables/${gameID}/posts${qs ? `?${qs}` : ''}`, { signal: opts?.signal });
}

export function createPlayerPost(
	gameID: string | number,
	body: string,
	opts?: {
		speakingAsAssetID?: number | null;
		voice?: 'says' | 'does' | null;
		key?: string;
		/** Whose message this is: the server refuses one the signed-in seat didn't write. */
		playerID?: number | null;
		signal?: AbortSignal;
	},
): Promise<{ post: ChatPost }> {
	const payload: Record<string, unknown> = { body };
	if (opts?.playerID) payload.player_id = opts.playerID;
	if (opts?.speakingAsAssetID) {
		payload.speaking_as_asset_id = opts.speakingAsAssetID;
		// A voice goes only with a peer: the server refuses one on table-talk.
		if (opts.voice) payload.voice = opts.voice;
	}
	// `key` is the draft's send key: a repeat of a post that landed is answered with it, not posted again.
	return apiFetch(`/tables/${gameID}/posts`, { ...keyedPost(payload, opts?.key), signal: opts?.signal });
}

/**
 * PATCH /tables/{id}/posts/{postID}: edit your own chat message, until the next
 * row begins, and always your latest one (owner, 2026-12-23, "Editing a chat
 * message"). Only the words, and a peer post's voice, can change: the persona
 * never does, so it is not a parameter. An omitted voice keeps the stored one.
 * Throws with the server's words on a 404 ("no such message of yours") or a 409
 * (the row has moved on, or the message was deleted).
 */
export function editPlayerPost(
	gameID: string | number,
	postID: number,
	body: string,
	opts?: { voice?: 'says' | 'does' | null },
): Promise<{ post: ChatPost }> {
	const payload: Record<string, unknown> = { body };
	if (opts?.voice) payload.voice = opts.voice;
	return apiFetch(`/tables/${gameID}/posts/${postID}`, {
		method: 'PATCH',
		body: JSON.stringify(payload),
	});
}

/** DELETE /tables/{id}/posts/{postID}: delete your own chat message, until the
 *  next row begins (owner, 2026-12-23). The answer is the post with its words
 *  gone; a repeat answers the same. Throws with the server's words on a 404 or,
 *  once the row has moved on, a 409. */
export function deletePlayerPost(gameID: string | number, postID: number): Promise<{ post: ChatPost }> {
	return apiFetch(`/tables/${gameID}/posts/${postID}`, { method: 'DELETE' });
}

/** "Unread from here": POST /tables/{id}/read-marker/rewind sets the read marker
 *  to just before `postID` when that is lower than it is now, and answers with the
 *  stored marker either way. The ordinary PUT never goes back, so this is its own
 *  route; the caller must ASSIGN the answer, not merge it with Math.max. */
export function rewindReadMarker(gameID: string | number, postID: number): Promise<{ last_read_post_id: number }> {
	return apiFetch(`/tables/${gameID}/read-marker/rewind`, {
		method: 'POST',
		body: JSON.stringify({ post_id: postID }),
	});
}

/** Monotonic, private read marker (Chat Overhaul Phase 1c). Returns the
 *  stored value, which may be higher than `lastReadPostID` if another
 *  device already advanced it further. */
export function updateReadMarker(
	gameID: string | number,
	lastReadPostID: number,
): Promise<{ last_read_post_id: number }> {
	return apiFetch(`/tables/${gameID}/read-marker`, {
		method: 'PUT',
		body: JSON.stringify({ last_read_post_id: lastReadPostID }),
	});
}

/** One of row/planID/sceneID, alongside the system_code that anchors the
 *  jump gesture (see PublicRecord.svelte's onRowJump/onPlanJump/onSceneJump). */
export type AnchorRequest =
	{ code: string; row: number } | { code: string; planID: number } | { code: string; sceneID: number };

/** A pip on the Public Record: a round of the Prologue or an act of the
 *  Shake-Up. Unlike AnchorRequest it names no post: which line a round or act
 *  opens on is the server's to know (GetPostAnchor in handler/posts.go). */
export type StageAnchorRequest = { prologueRound: number } | { shakeUpAct: string };

/** The post a jump goes to, and the window around it (what `?around=` gives). A
 *  server still on older code, mid-deploy, ignores the request for the window and
 *  sends the id alone, so the window is optional. */
export type AnchorAnswer = { post_id: number } & Partial<PostWindow>;

/** GET /tables/{id}/posts/anchor?window=1 (Chat Overhaul Phase 1d). Resolves a
 *  Public Record jump gesture to the post that anchors it, with the window around
 *  it, for a chat that doesn't have it loaded. Throws (404) if no matching post
 *  exists — callers should catch and treat that as "nothing to jump to". */
export function getPostAnchor(
	gameID: string | number,
	req: AnchorRequest | StageAnchorRequest,
	signal?: AbortSignal,
): Promise<AnchorAnswer> {
	const params = new URLSearchParams();
	if ('prologueRound' in req) params.set('prologue_round', String(req.prologueRound));
	else if ('shakeUpAct' in req) params.set('shake_up_act', req.shakeUpAct);
	else {
		params.set('code', req.code);
		if ('row' in req) params.set('row', String(req.row));
		else if ('planID' in req) params.set('plan_id', String(req.planID));
		else params.set('scene_id', String(req.sceneID));
	}
	params.set('window', '1');
	return apiFetch(`/tables/${gameID}/posts/anchor?${params}`, { signal });
}
