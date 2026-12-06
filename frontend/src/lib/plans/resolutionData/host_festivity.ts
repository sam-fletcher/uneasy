// host_festivity.ts — typed resolution_data view for Host Festivity.

import type { Plan } from '#lib/api/index.js';
import { parseResolutionData } from '#lib/components/plans/shared.js';
import type { DraftPeer } from './draft_peer';

export interface PendingChallenge {
	challenger_id: number;
	target_id: number;
	/** The duel's type: "arms" or "wits". */
	duel_type?: 'arms' | 'wits';
	/** The duel's place. */
	notes?: string;
}

/** The server's answer to one question about a player: a closed option or
 *  target is `unavailable`, with the line to show beside it. */
export interface FestivityCheck {
	unavailable: boolean;
	reason?: string;
}

/** The server's per-player answers, keyed by player id. Written on every
 *  festivity save (server: FestivityAvailability). Absent on a state saved before
 *  the server sent it: nothing is greyed then, and the server still refuses. */
export interface FestivityAvailability {
	/** May this player take "break yourself"? */
	break_self?: Record<string, FestivityCheck>;
	/** May this player call a duel (a make)? */
	challenger?: Record<string, FestivityCheck>;
	/** May this player be challenged to a duel? */
	challenge_target?: Record<string, FestivityCheck>;
}

// Host Festivity has no phases — the event is open while the plan is resolving
// and ends when the host winds it down. There is no stored guest list either:
// every player at the table attends, so the guest set is derived from the
// game's players, not from resolution_data.
export interface FestivityResolutionData {
	outcomes?: Record<string, string>;
	guest_makes?: Record<string, string>;
	guest_mars?: Record<string, string>;
	host_makes_taken?: string[];
	guest_roll_ids?: Record<string, number>;
	guest_ious?: number[];
	host_mar_insists?: string[];
	/** Guests who insisted the host take a mar the host hasn't chosen yet. */
	unchosen_host_mars?: number[];
	accept_duels?: number[];
	pending_duel_plan_id?: number | null;
	pending_challenge?: PendingChallenge | null;
	/** Real peers shoved to the centre by a disagreement — still owned. */
	centered_asset_ids?: number[];
	disagreement_asset_ids?: number[];
	/** Peers introduced at the party. Drafts, not assets: they belong to nobody
	 *  until a guest claims one, or the event ends and they leave with their
	 *  introducer (D7). Players see these merged with `centered_asset_ids`. */
	centered_drafts?: DraftPeer[];
	/** Which greyed options and duel targets the server closes right now, and why. */
	availability?: FestivityAvailability;
}

/** The plan the table is actually playing. Normally the one `resolving` plan —
 *  but a Host Festivity that spawned a duel stays `resolving` underneath it, so
 *  two are. The duel is then the live one: the play area shows it (for every
 *  player alike) and the festivity returns when it ends. Mirrors the server's
 *  planSuspendedByNested, which picks the same plan for the waiting bar. A viewer
 *  who owes a counter-propaganda step is shown that plan (see below). */
export function activeResolvingPlan(plans: Plan[], viewerID: number | null = null): Plan | null {
	const resolving = plans.filter((p) => p.status === 'resolving');
	// A counter-propaganda plan opens only once its Spread Propaganda parent has
	// finished its own steps (the game waits on one step at a time; the server refuses
	// the cast and the decline until then, spCounterWaitsOnParent). From then the
	// interferer's controls live on that plan, so it is theirs to see; everyone else,
	// and the interferer while the parent is still resolving, keep the parent.
	const counterAwaitingMe = resolving.find((p) => {
		if (p.plan_type !== 'spread_propaganda' || viewerID == null || p.preparer_id !== viewerID) return false;
		const sp = parseResolutionData(p).spread_propaganda;
		if (sp?.original_plan_id == null || sp.pre_roll_done || sp.counter_declined) return false;
		return !resolving.some((q) => q.id === sp.original_plan_id);
	});
	if (counterAwaitingMe) return counterAwaitingMe;
	const suspended = (p: Plan): boolean => {
		const nested = p.plan_type === 'host_festivity' ? parseFestivityData(p).pending_duel_plan_id : null;
		return nested != null && resolving.some((q) => q.id === nested);
	};
	return resolving.find((p) => !suspended(p)) ?? resolving[0] ?? null;
}

export function parseFestivityData(plan: Plan | null | undefined): FestivityResolutionData {
	return parseResolutionData(plan).festivity ?? {};
}
