import type { Asset, ScenePeerView } from '#lib/api/index.js';

/**
 * The peers a player currently controls in the active scene, as assets.
 * Destroyed peers stay in the scene's peer list and in the live asset list
 * (flagged), so they are filtered here: speaking as one is refused by the
 * server.
 */
export function controlledPeers(scenePeers: ScenePeerView[], assets: Asset[], playerID: number | null): Asset[] {
	if (playerID == null) return [];
	return scenePeers
		.filter((p) => p.controller_player_id === playerID)
		.map((p) => assets.find((a) => a.id === p.peer_asset_id))
		.filter((a): a is Asset => a != null && !a.is_destroyed);
}

/**
 * The peers of the focus player's that nobody plays yet, which this player may claim by speaking
 * as them in chat (DECISIONS, "Setting a scene"). None for the focus player (they can't claim),
 * outside a turn-scene (a plan-scene's peers all have a player), and for a destroyed peer.
 */
export function claimablePeers(
	scene: { kind: string; focus_player_id: number } | null,
	scenePeers: ScenePeerView[],
	assets: Asset[],
	playerID: number | null,
): Asset[] {
	if (scene == null || scene.kind !== 'turn' || playerID == null || scene.focus_player_id === playerID) return [];
	return scenePeers
		.filter((p) => p.controller_player_id == null)
		.map((p) => assets.find((a) => a.id === p.peer_asset_id))
		.filter((a): a is Asset => a != null && !a.is_destroyed);
}
