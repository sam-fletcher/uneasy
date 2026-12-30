// The Prologue's events go to its round store and channel (#lib/prologue/table.svelte), never to
// `window`.

import { EventTypes } from '#lib/sync/ws.js';
import type { Game } from '#lib/api/index.js';
import { hasRoundState } from '#lib/prologue/claimApply.js';
import type { Handler, Handlers } from './context.js';

const relayPrologueEvent: Handler = (ctx, msg) => {
	// Step changes update the game's ranking_step locally so the
	// view re-renders the right sub-flow without a full reload.
	if (msg.type === EventTypes.PrologueRankingStepChanged && ctx.game) {
		const step = (msg.payload as { step: string }).step;
		ctx.game = { ...ctx.game, prologue_ranking_step: step ? (step as Game['prologue_ranking_step']) : null };
	}
	ctx.prologue.events.relay(msg.type, msg.payload);
};

export const prologueHandlers = {
	[EventTypes.PrologueTurnAdvanced](ctx, msg) {
		// The round store moves the title bar and every screen's round and claimants on (the newer
		// of two by claims_made), and PrologueView hears the event on the channel, after the store
		// has it, to fall back to a reload for a payload with no round. Without this a watcher's
		// screen (and so the copy of the player's screen it draws) stayed on the player who had
		// just claimed until a reload: the claim's own event carries no round state.
		if (hasRoundState(msg.payload)) ctx.prologue.rounds.apply(msg.payload);
		ctx.prologue.events.relay(msg.type, msg.payload);
	},
	[EventTypes.PrologueChoiceClaimed]: relayPrologueEvent,
	[EventTypes.PrologueRankingStepChanged]: relayPrologueEvent,
	[EventTypes.PrologueTrackRanked]: relayPrologueEvent,
	[EventTypes.PrologueExtraPeerCreated]: relayPrologueEvent,
	[EventTypes.PrologueClosingReadyChanged]: relayPrologueEvent,
} satisfies Handlers;
