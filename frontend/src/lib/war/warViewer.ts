// warViewer.ts
// What belongs to the REAL VIEWER of a war step drawn as a watcher's copy (round 16). A copy is the first
// waiting player's own screen, drawn with their identity (`ctx.currentPlayerID`), so everything the war panel
// works out from that id is theirs. Four things are the viewer's and are drawn beside the copy, in normal
// colours, from the viewer's own payload: their locked delay ballot, their own vote on a peace proposal, the
// way into the war while the server would take it, and taking back peace terms they proposed. They are
// decided here, from `viewerOf(ctx)`, never from the player the screen is drawn as.

import type { Plan, WarStateResponse } from '#lib/api/index.js';
import { viewerOf, type PlanContext } from '#lib/components/plans/types.js';

export interface WarViewerView {
	/** The real viewer. */
	viewerID: number | null;
	/** The seats the viewer fills in the delay reveal (their own, or none if they are not in the war), inside a
	 *  copy; undefined on a live screen, where the ballot is the viewer's own. */
	viewerSeats: number[] | undefined;
	/** The viewer's own vote on the open peace proposal, shown only inside a copy. */
	viewerVote: { accepted: boolean } | null;
	/** Whether the viewer, inside a copy, may be offered the way into the war: they are not in it, it is being
	 *  fought, and it is joined in its delay vote (no row yet) or in the cost of battle, never between
	 *  (plan_make_war_join.go). */
	mayJoin: boolean;
	/** Whether the viewer, inside a copy, proposed the open peace terms and so may withdraw them
	 *  (RULINGS, Make War, owner 2026-12-24; handler/plan_make_war_peace.go asks the same: their own
	 *  proposal, still open, in a war still on). On their own screen the button is PeaceFlow's. */
	mayWithdraw: boolean;
}

export function warViewerView(
	ctx: Pick<PlanContext, 'copy' | 'currentPlayerID' | 'viewerID'>,
	war: WarStateResponse | null,
	plan: Plan | null,
): WarViewerView {
	const viewerID = viewerOf(ctx);
	const inCopy = !!ctx.copy;
	const part = war && viewerID != null ? (war.participants.find((p) => p.player_id === viewerID) ?? null) : null;
	const proposal = war?.open_proposal ?? null;
	return {
		viewerID,
		viewerSeats: inCopy ? (part ? [part.player_id] : []) : undefined,
		viewerVote:
			inCopy && proposal && viewerID != null ? (proposal.votes.find((v) => v.player_id === viewerID) ?? null) : null,
		mayJoin:
			inCopy &&
			war != null &&
			plan != null &&
			viewerID != null &&
			part == null &&
			war.status === 'active' &&
			(plan.row_number == null || war.join_open),
		mayWithdraw: inCopy && war?.status === 'active' && proposal != null && proposal.proposer_id === viewerID,
	};
}
