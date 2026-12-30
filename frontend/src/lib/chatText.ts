// chatText.ts — the words the chat shows in more than one of its parts: a player's or an asset's
// name, who a message is from, the message as it is drawn, and the two forms of a time.
//
// Pure: no Svelte, no fetches.

import type { Asset, ChatPost, Player } from '#lib/api/index.js';
import { copyTextOf } from '#lib/chatEdit.js';

export const playerName = (players: Player[], id: number | null) =>
	id == null ? '' : (players.find((p) => p.id === id)?.display_name ?? 'Unknown');

export const assetName = (assets: Asset[], id: number | null) =>
	id == null ? '' : (assets.find((a) => a.id === id)?.name ?? '');

export const playerByID = (players: Player[], id: number | null) =>
	id == null ? null : (players.find((p) => p.id === id) ?? null);

// Who a message is "from": a peer's name when it speaks as a peer.
export function speakerName(post: ChatPost, players: Player[], assets: Asset[]): string {
	return post.speaking_as_asset_id != null
		? assetName(assets, post.speaking_as_asset_id) || playerName(players, post.author_id)
		: playerName(players, post.author_id);
}

// The message as it is drawn: what a sheet shows and Copy text copies.
export function shownText(post: ChatPost, players: Player[], assets: Asset[]): string {
	return copyTextOf(post, post.speaking_as_asset_id != null, speakerName(post, players, assets), players, assets);
}

export function fmtTime(iso: string) {
	return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function fmtFullTime(iso: string) {
	return new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}
