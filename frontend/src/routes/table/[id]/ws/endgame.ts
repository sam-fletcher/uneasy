// The Shake-Up and the game's end.

import { EventTypes } from '#lib/sync/ws.js';
import type { RecordRow } from '#lib/api/index.js';
import { startListRead } from './reads.js';
import { readPlans } from './stepReads.js';
import type { WSContext, Handler, Handlers } from './context.js';

const announceShakeUp: Handler = (ctx, msg) => {
	if (msg.type === EventTypes.ShakeUpStepChanged && ctx.game) {
		const p = msg.payload as { category: string; step: number };
		ctx.game = { ...ctx.game, shake_up_category: p.category, shake_up_step: p.step };
	}
	window.dispatchEvent(new CustomEvent(`uneasy:${msg.type}`, { detail: msg.payload }));
};

export const endgameHandlers = {
	[EventTypes.EndgameModeSet](ctx, msg) {
		const mode = (msg.payload as { mode: string }).mode;
		// The tally also closed the window and completed the deferred row
		// advance; row.advanced / row_state.changed carry the rest.
		if (ctx.game) ctx.game = { ...ctx.game, ending_mode: mode };
	},
	[EventTypes.EndgameVoteCast](_ctx, msg) {
		// EndgameVotePanel owns the ballot and merges this by player_id —
		// the vote is an upsert, so a changed vote must REPLACE that player's
		// entry rather than append a second one (the optimistic-append/WS
		// duplicate trap: two keyed rows for one id freeze reactivity).
		window.dispatchEvent(new CustomEvent(`uneasy:${msg.type}`, { detail: msg.payload }));
	},
	[EventTypes.ShakeUpStepChanged]: announceShakeUp,
	[EventTypes.ShakeUpRolled]: announceShakeUp,
	[EventTypes.ShakeUpSpendOpened]: announceShakeUp,
	[EventTypes.ShakeUpPicked]: announceShakeUp,
	[EventTypes.ShakeUpPickWithdrawn]: announceShakeUp,
	[EventTypes.ShakeUpRoundResolved]: announceShakeUp,
	[EventTypes.ShakeUpSpendCommitted]: announceShakeUp,
	[EventTypes.ShakeUpSpendAbandoned]: announceShakeUp,
	[EventTypes.ShakeUpEnded]: announceShakeUp,
} satisfies Handlers;

/**
 * The endgame's reads of a load: the roll, which must succeed (a failure goes to the caller), and
 * the Public Record and the plans, which are tolerated. The record's rows are frozen from here on, but
 * a Main Event load still out can land after this one, so its answer takes a ticket as the reads go
 * out, like any other, and an older load's rows cannot put a Row 13 plan back to pending.
 *
 * The plans name who each law, rumor, treaty and truth came from and on which row, and `GET /state`
 * carries none. Nothing waits for them: they land when they answer, newest read winning
 * (`readPlans`), and a failed read keeps what the page holds.
 */
export async function readEndgame(
	ctx: WSContext,
	readRoll: () => Promise<unknown>,
	readRecord: () => Promise<{ rows: RecordRow[] }>,
): Promise<void> {
	const land = startListRead(ctx, 'recordRows');
	void readPlans(ctx).then(
		(landPlans) => landPlans(),
		() => {},
	);
	const [, record] = await Promise.all([
		readRoll(),
		readRecord().catch(() => null) /* the sidebar keeps what it has */,
	]);
	land(record?.rows ?? null);
}
