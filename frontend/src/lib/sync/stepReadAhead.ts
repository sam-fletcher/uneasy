// stepReadAhead.ts — what the page must have before it can draw a row state whole: the decision behind
// `readAhead` (lib/sync/handOff.ts), which MainEventView carries out.
//
// Pure (no Svelte, no reads) so each case is unit-tested.

import type { PlanType, RowState, WarStateResponse } from '#lib/api/index.js';
import { warGateActive, warsDraw } from '#lib/war/warGate.js';
import type { WSMessage } from './ws.js';

export interface StepReads {
	/** Whose panel the step draws: the page loads its code if it hasn't. */
	panel: PlanType;
	/** The wars must be read first. */
	wars: boolean;
}

/**
 * What to read ahead of `next`, or null when nothing is read ahead. Null is not a promise that the page
 * holds what the step draws.
 *
 * A war's cost of battle or claim is read for when `frame` says a war changed, or the list on the page
 * doesn't draw it, and on every resync (no `frame`), which may have missed any move. A delay vote is read
 * for as it opens, not when the row state on the page (`shown`) is already that vote. A page painted from
 * its saved copy holds that row state and no wars, so a war's vote there shows the heading alone until the
 * wars' own read is in (docs/work/next/hand-off-delay-vote-first-load.md). The vote's plan may have been
 * declared while the tab was away, so its type is taken from the row state, never from the page's plans. A
 * vote whose row state gives no type (a server rolled back to before it sent one) is read for not at all:
 * guessing a war would read the wars for a liaison.
 */
export function stepReads(
	next: RowState,
	shown: RowState | null,
	frame: readonly WSMessage[] | undefined,
	wars: WarStateResponse[],
): StepReads | null {
	if (warGateActive(next)) {
		const changed = !frame || frame.some((m) => m.type.startsWith('war.')) || !warsDraw(next, wars);
		return { panel: 'make_war', wars: changed };
	}
	if (next.kind !== 'await_delay_reveal' || !next.vote_plan_type) return null;
	if (shown?.kind === next.kind && shown.plan_id === next.plan_id) return null;
	return { panel: next.vote_plan_type, wars: next.vote_plan_type === 'make_war' };
}
