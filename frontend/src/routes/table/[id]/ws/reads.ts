// The reads of the page's whole lists that more than one subject asks for, and the rule they land by.

import { createTableReads, type MarkedReads, type ReadRule } from '#lib/sync/listReads.js';
import { listPlanTokens, getRankings } from '#lib/api/index.js';
import { adoptProjected } from '#lib/record/projectedRankings.js';
import type { WSContext } from './context.js';

type ReadList = 'assets' | 'secrets' | 'bankedDice' | 'planTokens' | 'recordRows';

/**
 * A read of one of the page's whole lists is going out: take its ticket now, and call the function
 * returned with the answer, in the tick that assigns it. The answer is merged with what is on screen
 * by that list's rule (`lib/sync/listReads.ts`) and assigned; `null` is a read that failed (or was
 * tolerated as failed) and assigns nothing, so a failed read never wipes a list and never outranks an
 * older good one. The first load of a list that fails stays at the list it started with, empty.
 */
export function startListRead<K extends ReadList>(ctx: WSContext, list: K): (answer: WSContext[K] | null) => void {
	const rule = tableReads(ctx)[list] as unknown as ReadRule<WSContext[K][number]>;
	const ticket = rule.send(ctx[list]);
	return (answer) => {
		if (!answer) return;
		const next = rule.land(ticket, answer, ctx[list]);
		// A read's own assignment is not a change, whatever setter it goes through.
		if (next) rule.assigning(() => (ctx[list] = next as WSContext[K]));
	};
}

/**
 * Make every write to these lists on `ctx` say so to the list's reads (`wrote`): the socket's handlers
 * write `ctx.assets = ...` and the like, so a read still out may predate the write. A read's own
 * assignment goes through `startListRead`, which mutes it. The page calls this once for its context and
 * the tests call it for theirs, so the two cannot differ. Works on a plain property or an accessor.
 */
export function markWrites(ctx: WSContext, lists: ('assets' | 'recordRows')[]) {
	for (const list of lists) {
		const rule = tableReads(ctx)[list] as unknown as MarkedReads<unknown>;
		const was = Object.getOwnPropertyDescriptor(ctx, list)!;
		let held = was.value;
		const read = was.get ?? (() => held);
		const write = was.set ?? ((v: unknown) => (held = v));
		Object.defineProperty(ctx, list, {
			configurable: true,
			enumerable: true,
			get: read,
			set(v) {
				rule.wrote(read() as unknown[], v as unknown[]);
				write(v);
			},
		});
	}
}

/** The page's whole-list reads, each judged against what changed the list since it went out. One set
 *  per table page, shared by the socket's refetches and the page's own loads. */
const tableReadSets = new WeakMap<WSContext, ReturnType<typeof createTableReads>>();
export function tableReads(ctx: WSContext) {
	let reads = tableReadSets.get(ctx);
	if (!reads) {
		reads = createTableReads();
		tableReadSets.set(ctx, reads);
	}
	return reads;
}

/**
 * Re-fetch the plan tokens so the prep-grid pips stay accurate. Called when a
 * token may have appeared (plan.prepared) or been cleared (rankings.updated).
 * Best-effort: a failed fetch is harmless because the next resync refills them.
 */
export function refreshPlanTokens(ctx: WSContext) {
	const land = startListRead(ctx, 'planTokens');
	listPlanTokens(ctx.gameID)
		.then((d) => land(d.tokens))
		.catch(() => {
			/* ignore — resync keeps us in sync */
		});
}

/**
 * Re-fetch the board the next ranking update leaves (the Rankings sheet's After
 * chip). The server computes it from the plans already prepared, the same for
 * every seat, so any event that adds or clears a token, or moves the row or the
 * rankings, asks again rather than patching. A response applies only while it is
 * still the latest request (#lib/record/projectedRankings), and one that lacks the field
 * (a server older than this client) changes nothing. Best-effort: a failed fetch
 * leaves the old board until the next event or resync.
 */
export function refreshProjectedRankings(ctx: WSContext) {
	const seq = ctx.projectedGuard.next();
	getRankings(ctx.gameID)
		.then((d) => {
			adoptProjected(ctx.projectedGuard, seq, d.projected_rankings, (board) => {
				ctx.projectedRankings = board;
			});
		})
		.catch(() => {
			/* the next event or resync refills it */
		});
}
