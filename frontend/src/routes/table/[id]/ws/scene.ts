// The scene in play, and the focus player's setup of the next one.

import { EventTypes } from '#lib/sync/ws.js';
import type { Scene, ScenePeerView, SceneSetupDraft } from '#lib/api/index.js';
import { fileDraft } from '#lib/plans/turnDraft.js';
import type { Handlers } from './context.js';
import { nextSceneSeq } from './stepReads.js';

export const sceneHandlers = {
	[EventTypes.SceneEnded](ctx) {
		nextSceneSeq();
		// activeScene is content state (which scene is showing); rowState
		// is step state. Both need to update — the latter via
		// RowStateChanged, which arrives separately.
		ctx.activeScene = null;
		ctx.activeScenePeers = [];
	},
	[EventTypes.SceneStarted](ctx, msg) {
		nextSceneSeq();
		const scene = msg.payload.scene as Scene;
		const peers = msg.payload.peers as ScenePeerView[];
		ctx.activeScene = scene;
		ctx.activeScenePeers = peers;
		ctx.sceneSetupDraft = null;
	},
	[EventTypes.SceneSetupDraft](ctx, msg) {
		ctx.sceneSetupDraft = fileDraft(msg.payload as SceneSetupDraft, ctx.recordRows);
	},
	[EventTypes.ScenePeerClaimed](ctx, msg) {
		const { scene_id, peer_asset_id, controller_id } = msg.payload as {
			scene_id: number;
			peer_asset_id: number;
			controller_id: number;
		};
		if (ctx.activeScene && ctx.activeScene.id === scene_id) {
			nextSceneSeq();
			ctx.activeScenePeers = ctx.activeScenePeers.map((p) =>
				p.peer_asset_id === peer_asset_id ? { ...p, controller_player_id: controller_id } : p,
			);
		}
	},
} satisfies Handlers;
