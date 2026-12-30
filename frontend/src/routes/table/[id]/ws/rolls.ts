// A roll as it is made. Each patch also tells the fetches still out that they are older (./rollReads.ts).

import { EventTypes } from '#lib/sync/ws.js';
import { applyVoteCast } from '#lib/roll/rollVotes.js';
import type { DiceRoll, DiceRollDie, VoteView, RollParticipant } from '#lib/api/index.js';
import type { Handlers } from './context.js';
import { refreshPlan } from './stepReads.js';
import {
	fetchRoll,
	refreshBankedDice,
	rollFetchInFlight,
	rollFetchState,
	rollSyncPending,
	supersedeRollFetch,
} from './rollReads.js';

export const rollHandlers = {
	[EventTypes.RollCreated](ctx, msg) {
		const { roll, dice, participants } = msg.payload as {
			roll: DiceRoll;
			dice?: DiceRollDie[];
			participants?: RollParticipant[];
		};
		rollFetchState(ctx).announced.add(roll.id);
		// Fetch full details (includes dice + participants) so we're in sync.
		fetchRoll(ctx, roll);
		// A plan's cast carries its dice and players, so the roll is drawn in the frame that takes the
		// plan's form away; the fetch still overwrites them. No vote exists yet. The same roll already on
		// screen may be newer than this, unless it is `unread` (showUnread): its dice and players never read.
		if (dice && participants && (ctx.activeRoll?.id !== roll.id || ctx.activeRoll.unread)) {
			ctx.activeRoll = roll;
			ctx.activeRollDice = dice;
			ctx.activeRollVotes = [];
			ctx.activeRollParticipants = participants;
		}
		// A plan-linked roll may have been cast in the request that changed the plan
		// (Chronicle Histories' cast-roll closes its invoke phase). plan.updated, later
		// in the same frame, brings the row and drops this read's answer; the read
		// stands for when that message doesn't come (the server could not read the plan).
		if (roll.plan_id != null) refreshPlan(ctx, roll.plan_id);
	},
	[EventTypes.RollLeverageAdded](ctx, msg) {
		const { roll_id, die } = msg.payload as { roll_id: number; die: DiceRollDie };
		supersedeRollFetch(ctx, roll_id);
		// Append the broadcast die row directly. Refetching the whole roll
		// per event raced: two commits in quick succession issued overlapping
		// getRoll calls, and an older response landing last clobbered the
		// newer dice list, so a die went missing until a manual refresh.
		if (ctx.activeRoll && ctx.activeRoll.id === roll_id) {
			if (!ctx.activeRollDice.some((d) => d.id === die.id)) {
				ctx.activeRollDice = [...ctx.activeRollDice, die];
			}
			// Banked-die spend or asset leverage may have changed our
			// unspent-banked list; refresh.
			refreshBankedDice(ctx);
		}
	},
	[EventTypes.RollStageChanged](ctx, msg) {
		const { roll_id, stage } = msg.payload as { roll_id: number; stage: DiceRoll['stage'] };
		supersedeRollFetch(ctx, roll_id);
		if (ctx.activeRoll && ctx.activeRoll.id === roll_id) {
			ctx.activeRoll = { ...ctx.activeRoll, stage };
		}
	},
	[EventTypes.RollIntentSet](ctx, msg) {
		const { roll_id, player_id, intent } = msg.payload as {
			roll_id: number;
			player_id: number;
			intent: 'aid' | 'interfere';
		};
		supersedeRollFetch(ctx, roll_id);
		if (ctx.activeRoll && ctx.activeRoll.id === roll_id) {
			ctx.activeRollParticipants = ctx.activeRollParticipants.map((p) =>
				p.player_id === player_id ? { ...p, intent } : p,
			);
		}
	},
	[EventTypes.RollReadyChanged](ctx, msg) {
		const { roll_id, player_id, is_ready } = msg.payload as {
			roll_id: number;
			player_id: number;
			is_ready: boolean;
		};
		supersedeRollFetch(ctx, roll_id);
		if (ctx.activeRoll && ctx.activeRoll.id === roll_id) {
			ctx.activeRollParticipants = ctx.activeRollParticipants.map((p) =>
				p.player_id === player_id ? { ...p, is_ready } : p,
			);
		}
	},
	[EventTypes.RollVoteCast](ctx, msg) {
		const { roll_id, player_id } = msg.payload as {
			roll_id: number;
			player_id: number;
		};
		supersedeRollFetch(ctx, roll_id);
		if (ctx.activeRoll && ctx.activeRoll.id === roll_id) {
			// Hidden ballot: only that the player voted.
			ctx.activeRollVotes = applyVoteCast(ctx.activeRollVotes, roll_id, player_id);
		}
	},
	[EventTypes.RollVoteResolved](ctx, msg) {
		const { roll_id, adjusted_difficulty, ballot } = msg.payload as {
			roll_id: number;
			adjusted_difficulty: number;
			ballot: VoteView[];
		};
		supersedeRollFetch(ctx, roll_id);
		if (ctx.activeRoll && ctx.activeRoll.id === roll_id) {
			ctx.activeRoll = { ...ctx.activeRoll, adjusted_difficulty };
			ctx.activeRollVotes = ballot;
		}
	},
	[EventTypes.RollResolved](ctx, msg) {
		const resolvedRoll = msg.payload.roll as DiceRoll;
		const resolvedDice = msg.payload.dice as DiceRollDie[];
		const onScreen = ctx.activeRoll?.id === resolvedRoll.id;
		// A roll cast and resolved in one request (the last duel bout, a
		// festivity guest roll nobody can leverage) sends roll.created and
		// roll.resolved back to back, so this can arrive while the roll's own
		// fetch is still out and nothing is on screen for it yet. The event
		// carries the resolved roll and its dice, so install them now rather
		// than dropping the event and waiting for a fetch that predates it.
		// A page resync still out is the same case: its snapshot may predate
		// this resolution, and the roll may not be on screen for it to patch.
		if (onScreen || rollFetchInFlight(ctx, resolvedRoll.id) || rollSyncPending(ctx)) {
			if (!onScreen) {
				// Whatever roll was still showing is not this one: its
				// participants and ballot must not sit under the new roll.
				ctx.activeRollVotes = [];
				ctx.activeRollParticipants = [];
			}
			ctx.activeRoll = resolvedRoll;
			ctx.activeRollDice = resolvedDice;
		}
		// The payload has no participants or ballot. If a fetch was out, it
		// predates the resolution: drop it and fetch again.
		supersedeRollFetch(ctx, resolvedRoll.id);
	},
} satisfies Handlers;
