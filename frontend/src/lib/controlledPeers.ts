import type { Asset, ScenePeerView } from '#lib/api/index.js';

type SpeakingScene = { kind: string; focus_player_id: number };

/**
 * Who can speak for a character in the active scene right now, the one statement of it on this
 * side (the server's is handler/scenes.go `sceneSpeakerOf`). A TURN scene owner's main character
 * is theirs, whatever a peer row says: a swap mid-scene can leave the new one in a row nobody has
 * claimed, or one another player claimed. Otherwise it is the peer row's controller. Null when
 * it is present but unclaimed (nobody can speak for it, its owner included), and for an asset
 * that isn't in the scene at all.
 */
export function sceneSpeakerOf(scene: SpeakingScene | null, scenePeers: ScenePeerView[], asset: Asset): number | null {
	if (scene == null) return null;
	if (scene.kind === 'turn' && asset.is_main_character && asset.owner_id === scene.focus_player_id) {
		return asset.owner_id;
	}
	return scenePeers.find((p) => p.peer_asset_id === asset.id)?.controller_player_id ?? null;
}

/** The scene's peer rows as live assets. Destroyed peers stay in both lists (flagged), so they are
 *  dropped here: speaking as one is refused by the server. */
const livePeers = (scenePeers: ScenePeerView[], assets: Asset[]): Asset[] =>
	scenePeers
		.map((p) => assets.find((a) => a.id === p.peer_asset_id))
		.filter((a): a is Asset => a != null && !a.is_destroyed);

/** The peers in the active scene that this player speaks for, as assets. */
export function controlledPeers(
	scene: SpeakingScene | null,
	scenePeers: ScenePeerView[],
	assets: Asset[],
	playerID: number | null,
): Asset[] {
	if (playerID == null) return [];
	return livePeers(scenePeers, assets).filter((a) => sceneSpeakerOf(scene, scenePeers, a) === playerID);
}

/**
 * The peers of the focus player's that nobody plays yet, which this player may claim by speaking
 * as them in chat (DECISIONS, "Setting a scene"). None for the focus player (they can't claim) or
 * outside a turn-scene (a plan-scene's peers all have a player).
 */
export function claimablePeers(
	scene: SpeakingScene | null,
	scenePeers: ScenePeerView[],
	assets: Asset[],
	playerID: number | null,
): Asset[] {
	if (scene == null || scene.kind !== 'turn' || playerID == null || scene.focus_player_id === playerID) return [];
	return livePeers(scenePeers, assets).filter((a) => sceneSpeakerOf(scene, scenePeers, a) == null);
}
