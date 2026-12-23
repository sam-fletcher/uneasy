import { apiFetch } from './client';
import type { SceneIdeas } from '../sceneIdeas';

export type TimeElapsed = 'moments' | 'hours' | 'days' | 'weeks' | 'flashback' | 'simultaneous';

/**
 * kind distinguishes a focus player's turn-scene (location/time setup) from
 * a plan-scene (adr/CHAT_OVERHAUL_PLAN.md Phase 5) — a roleplay container
 * opened for the duration of a roleplay-heavy plan's resolution, with no
 * location/time setup step. time_elapsed/location are always null for a
 * plan-scene; plan_id is always set for one, null otherwise.
 */
export type SceneKind = 'turn' | 'plan';

export interface Scene {
	id: number;
	game_id: number;
	row_number: number;
	focus_player_id: number;
	location_holding_id: number | null;
	location_custom: string | null;
	time_elapsed: TimeElapsed | null;
	time_note: string | null;
	/** Old scenes only: new ones store "" (scene ideas only inspire, and are never saved). */
	prompt: string;
	/**
	 * What is happening as the scene opens (a new turn-scene always has it). Null on
	 * every scene that began before it existed, and on plan-scenes: nothing may
	 * assume it is there.
	 */
	situation?: string | null;
	resolved_plan_id: number | null;
	started_at: string;
	ended_at: string | null;
	kind: SceneKind;
	plan_id: number | null;
}

export interface ScenePeerView {
	peer_asset_id: number;
	/** null = unclaimed focus-player peer (a non-focus player can claim it in chat). */
	controller_player_id: number | null;
}

export interface SceneResponse {
	scene: Scene | null;
	peers: ScenePeerView[];
}

/**
 * Ephemeral broadcast of the focus player's in-flight scene-setup
 * selections. Mirrors model.SceneSetupDraftPayload. Not persisted; consumed
 * by SceneSetupForm in read-only mode so non-focus players can see what's
 * being chosen as it happens.
 */
export interface SceneSetupDraft {
	player_id: number;
	holding_id: number | null;
	custom_location: string;
	time_elapsed: string;
	time_note: string;
	present_peer_ids: number[];
	/** The scene idea the focus player is looking at, one entry per paragraph (Row 1 shows two). [] when none. */
	idea: string[];
	/** The asset name inside `idea` that is drawn in italics, or "". */
	idea_asset: string;
	idea_asset_id: number;
	/** The player whose name inside `idea` is drawn in their colour, or 0. */
	idea_player_id: number;
	/** Whether the focus player has a reroll to press (an open row with more than one idea). */
	idea_reroll: boolean;
	/** What the focus player has typed under THE SITUATION so far. Plain public text. */
	situation: string;
}

/**
 * Ephemeral broadcast of the focus player's currently-highlighted plan
 * card during the post-scene "prepare a plan" step. Mirrors
 * model.PreparePlanDraftPayload. Not persisted. plan_type is "" when the
 * focus player has nothing selected.
 */
export interface PreparePlanDraft {
	player_id: number;
	plan_type: string;
	/**
	 * Opaque per-plan-type snapshot of the prep form. The shape is owned
	 * by the plan's panel component; consumers cast based on plan_type.
	 * May be undefined/null when only a card is highlighted but no fields
	 * have been touched yet.
	 */
	prep?: Record<string, unknown> | null;
}

export function getActiveScene(gameID: string | number): Promise<SceneResponse> {
	return apiFetch(`/tables/${gameID}/scenes/active`);
}

export function createScene(
	gameID: string | number,
	params: {
		location_holding_id?: number | null;
		location_custom?: string;
		/** Send exactly one of time_elapsed / time_note — a chip or the
		 *  player's own wording. The server rejects neither, and prefers the
		 *  note if a stale tab somehow sends both. */
		time_elapsed?: TimeElapsed;
		time_note?: string;
		present_peer_ids: number[];
		/** What is happening as the scene opens. Required: the server refuses a scene without it. */
		situation: string;
	},
): Promise<SceneResponse> {
	return apiFetch(`/tables/${gameID}/scenes`, {
		method: 'POST',
		body: JSON.stringify(params),
	});
}

export function claimScenePeer(
	gameID: string | number,
	sceneID: number,
	peerAssetID: number,
): Promise<{ scene_id: number; peer_asset_id: number; controller_id: number }> {
	return apiFetch(`/tables/${gameID}/scenes/${sceneID}/claim-peer`, {
		method: 'POST',
		body: JSON.stringify({ peer_asset_id: peerAssetID }),
	});
}

export type SceneAnswer = 'nothing_to_add' | 'sit_out';

/** "Nothing to add" or "Sit this one out", on or off (never a toggle). */
export function answerScene(
	gameID: string | number,
	sceneID: number,
	answer: SceneAnswer,
	on: boolean,
): Promise<unknown> {
	return apiFetch(`/tables/${gameID}/scenes/${sceneID}/answer`, {
		method: 'POST',
		body: JSON.stringify({ answer, on }),
	});
}

/**
 * The ideas the setup form offers under SCENE IDEA, built by the server so the
 * hidden-information filtering stays there. Focus player only.
 */
export function getSceneIdeas(gameID: string | number): Promise<SceneIdeas> {
	return apiFetch(`/tables/${gameID}/scene-ideas`);
}
