// Wars under way. war.declared carries a plan_id, so it is with the other plan events in ./plans.ts.

import { EventTypes } from '#lib/sync/ws.js';
import type { Handler, Handlers } from './context.js';
import { refreshAllPlans } from './stepReads.js';

const rereadPlansAndAnnounce: Handler = (ctx, msg) => {
	// War events expose war_id only; refresh all plans so any
	// war-bearing plans pick up updated participants / costs / peace state.
	refreshAllPlans(ctx);
	window.dispatchEvent(new CustomEvent(`uneasy:${msg.type}`, { detail: msg.payload }));
};

export const warHandlers = {
	[EventTypes.WarPlayerJoined]: rereadPlansAndAnnounce,
	[EventTypes.WarBattleCostDue]: rereadPlansAndAnnounce,
	[EventTypes.WarBattleCostPaid]: rereadPlansAndAnnounce,
	[EventTypes.WarPlayerSurrendered]: rereadPlansAndAnnounce,
	[EventTypes.WarAssetSeized]: rereadPlansAndAnnounce,
	[EventTypes.WarPeaceProposed]: rereadPlansAndAnnounce,
	[EventTypes.WarPeaceVote]: rereadPlansAndAnnounce,
	[EventTypes.WarEnded]: rereadPlansAndAnnounce,
} satisfies Handlers;
