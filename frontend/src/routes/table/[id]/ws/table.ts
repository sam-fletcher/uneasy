// Who is at the table and where the game is: phase, row, focus, players, presence, tones, rankings.

import { EventTypes } from '#lib/sync/ws.js';
import type { Game, Player, PresenceMember, ToneTopic, Ranking, RowState } from '#lib/api/index.js';
import { acceptToneEcho } from '#lib/tones/toneWrites.js';
import type { Handlers } from './context.js';
import { refreshPlanTokens, refreshProjectedRankings } from './reads.js';
import { closeRecordEditing } from './record.js';
import { refetchSecrets } from './assets.js';

export const tableHandlers = {
	[EventTypes.PhaseChanged](ctx, msg) {
		const newPhase = msg.payload.phase as Game['phase'];
		if (ctx.game) ctx.game = { ...ctx.game, phase: newPhase };
		// The Shake-Up counts as a row of its own. Not on the Prologue's close: its entries are
		// Row 1's and stay editable through it.
		if (newPhase === 'shake_up' || newPhase === 'ended') closeRecordEditing(ctx);
		// The player is watching this happen, so what it brings may move.
		void ctx.loadGameState('live');
	},
	[EventTypes.PlayerJoined](ctx, msg) {
		const player = msg.payload.player as Player;
		if (!ctx.players.find((p) => p.id === player.id)) {
			ctx.players = [...ctx.players, player];
			ctx.members = [...ctx.members, { id: player.id, display_name: player.display_name, online: false }];
		}
	},
	[EventTypes.PresenceSnapshot](ctx, msg) {
		const snap = msg.payload.members as PresenceMember[];
		ctx.members = ctx.members.map((m) => ({
			...m,
			online: snap.some((s) => s.id === m.id),
		}));
	},
	[EventTypes.ToneUpdated](ctx, msg) {
		const { topic_id, topic, status, rev } = msg.payload as {
			topic_id: number;
			topic: string;
			status: string;
			rev?: number;
		};
		// Applying our own echoes made a rapidly-cycled tile replay the
		// cycle one step per round trip. A topic with no write in flight
		// (every other player's edit, and every freshly added topic) falls
		// straight through. The payload's status is the TILE, not anyone's
		// own setting.
		if (!acceptToneEcho(ctx.toneWrites, topic_id, status as ToneTopic['status'])) return;
		const held = ctx.toneTopics.find((t) => t.id === topic_id);
		if (!held) {
			// A topic someone just added: no settings yet, so nothing to fetch.
			ctx.toneTopics = [
				...ctx.toneTopics,
				{
					id: topic_id,
					game_id: Number(ctx.gameID),
					topic,
					status: status as ToneTopic['status'],
					rev: rev ?? 0,
					own_status: 'default',
					floor_status: 'default',
				},
			];
			return;
		}
		// Revs come in order (the server writes a topic under a lock), so an
		// echo older than the rev already held is a late one: ignore it. An
		// equal rev is a write hidden under a stricter setting: the tile stands,
		// but a floor may have moved.
		if (rev !== undefined && rev < (held.rev ?? 0)) return;
		ctx.toneTopics = ctx.toneTopics.map((t) =>
			t.id === topic_id ? { ...t, status: status as ToneTopic['status'], rev: Math.max(t.rev ?? 0, rev ?? 0) } : t,
		);
		ctx.refreshTone(topic_id);
	},
	[EventTypes.RankingsUpdated](ctx, msg) {
		ctx.rankings = msg.payload.rankings as Ranking[];
		// A ranking update may clear plan tokens for a full category.
		refreshPlanTokens(ctx);
		// And the next update's board is then a different one.
		refreshProjectedRankings(ctx);
	},
	[EventTypes.FocusChanged](ctx, msg) {
		if (ctx.game) ctx.game = { ...ctx.game, focus_player_id: msg.payload.player_id as number };
		// rowState is updated separately by RowStateChanged.
	},
	[EventTypes.RowAdvanced](ctx, msg) {
		const newRow = msg.payload.row_number as number;
		if (ctx.game) ctx.game = { ...ctx.game, current_row: newRow };
		closeRecordEditing(ctx);
		// The update ahead is the next line from the new row, and from row 13
		// there is none.
		refreshProjectedRankings(ctx);
		// A secret written on the row just left can't be revised now (`revisable`), and one
		// written from here on can be until the next.
		ctx.secretRevisableUntil = (msg.payload.secret_revisable_until as string | null | undefined) ?? null;
		refetchSecrets(ctx);
		// Chat is now a single continuous game-wide feed; no reset needed.
	},
	[EventTypes.RowStateChanged](ctx, msg) {
		ctx.rowState = msg.payload.row_state as RowState;
	},
} satisfies Handlers;
