import { apiFetch, keyedPost } from './client';
import type { Asset, Marginalium, Secret } from './types';
import type { AssetNewsItem } from '#lib/assets/assetNews.js';

export function listAssets(gameID: string | number): Promise<{ assets: Asset[] }> {
	return apiFetch(`/tables/${gameID}/assets`);
}

export function updateAsset(
	assetID: number,
	params: { name?: string; is_main_character?: boolean; tear_position?: number },
): Promise<{ asset: Asset }> {
	return apiFetch(`/assets/${assetID}`, {
		method: 'PUT',
		body: JSON.stringify(params),
	});
}

// Promote a peer while the table waits on that choice. The route is any asset edit's, but this one
// ends the step, so it says it is a move (lib/motion/ownMove.ts).
export function chooseMainCharacter(assetID: number): Promise<{ asset: Asset }> {
	return apiFetch(
		`/assets/${assetID}`,
		{ method: 'PUT', body: JSON.stringify({ is_main_character: true }) },
		{ move: true },
	);
}

// Conscript a brand new peer as your main character — the "no peers left"
// escape hatch when your main character was taken/destroyed and you have no
// peer to promote. Costs all your assets becoming leveraged (server-enforced).
export function replaceMainCharacter(
	gameID: string | number,
	params: { name: string; marginalia: string[] },
): Promise<{ asset: Asset }> {
	return apiFetch(`/tables/${gameID}/replace-main-character`, {
		method: 'POST',
		body: JSON.stringify(params),
	});
}

// ── Marginalia ────────────────────────────────────────────────────────────────

/** `key` is the draft's send key (SavedText.sendKey): a repeat of an add that landed is answered, not added again. */
export function addMarginalia(assetID: number, text: string, key?: string): Promise<{ marginalia: Marginalium }> {
	return apiFetch(`/assets/${assetID}/marginalia`, keyedPost({ text }, key));
}

export function updateMarginalia(
	assetID: number,
	position: number,
	text: string,
): Promise<{ marginalia: Marginalium }> {
	return apiFetch(`/assets/${assetID}/marginalia/${position}`, {
		method: 'PUT',
		body: JSON.stringify({ text }),
	});
}

// ── Secrets ───────────────────────────────────────────────────────────────────

/** A repeat of a write that landed is answered with the secret's id and no text. */
export function writeSecret(assetID: number, text: string, key?: string): Promise<{ secret: Secret }> {
	return apiFetch(`/assets/${assetID}/secrets`, keyedPost({ text }, key));
}

/** Revise a secret you wrote. The server refuses (409, with the reason) once it has locked. */
export function reviseSecret(assetID: number, secretID: number, text: string): Promise<{ secret: Secret }> {
	return apiFetch(`/assets/${assetID}/secrets/${secretID}`, {
		method: 'PUT',
		body: JSON.stringify({ text }),
	});
}

export function getSecrets(assetID: number): Promise<{ secrets: Secret[] }> {
	return apiFetch(`/assets/${assetID}/secrets`);
}

/** All secrets in this game that the caller can see (one query for the retinue). */
export function getVisibleSecrets(gameID: string | number): Promise<{ secrets: Secret[] }> {
	return apiFetch(`/tables/${gameID}/secrets/visible`);
}

/** The viewer's unseen asset changes and their chip markers, for the blue dot on
 *  changed assets (#lib/assets/assetNews; migration 069). Private to the viewer: their
 *  own changes are already left out, and a learned secret is theirs alone.
 *  `retinues` maps a retinue's owner id to the newest change the viewer had
 *  when they last opened it. */
export function getAssetNews(
	gameID: string | number,
): Promise<{ news: AssetNewsItem[]; retinues: Record<string, number> }> {
	return apiFetch(`/tables/${gameID}/seen/assets`);
}

/** Records that the viewer opened a card showing changes up to `seenID`, which
 *  clears its dots. Monotonic and clamped to the card's newest change; answers
 *  204, since the stored value could say how far the clamp reached. */
export function markAssetSeen(gameID: string | number, assetID: number, seenID: number): Promise<null> {
	return apiFetch(`/tables/${gameID}/seen/assets/${assetID}`, {
		method: 'PUT',
		body: JSON.stringify({ seen_id: seenID }),
	});
}

/** Records that the viewer opened `ownerID`'s retinue knowing changes up to
 *  `seenID`, which clears that chip's dot and no card's. */
export function markRetinueSeen(gameID: string | number, ownerID: number, seenID: number): Promise<null> {
	return apiFetch(`/tables/${gameID}/seen/retinues/${ownerID}`, {
		method: 'PUT',
		body: JSON.stringify({ seen_id: seenID }),
	});
}
