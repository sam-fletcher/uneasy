// copyContext.ts
// A watcher's copy is the first waiting player's own screen (round 16, "Several players
// acting"), so the plan panels draw it AS that player: `currentPlayerID` is theirs, and every
// "am I the actor / the signatory / the one to choose" a panel works out is theirs too. That
// is what makes the copy 1:1 by construction, with no watcher-only screen to drift.
//
// One difference in the words: a fact about whose something is draws the name in a copy, never
// "you" or "your" (design principle 10, owner, 2026-12-24). `ctx.copy` says which it is;
// `readerOf` and `useReader` (screenPlayerContext.ts) read it.
//
// The real viewer stays in `viewerID`. Anything the viewer may not see (secret text, a duel's
// stakes and dice, a vote before its reveal) is decided from that and from the viewer's own
// payload, never from the player the screen is drawn as: the server already masks the payload
// per viewer, and a card of the actor's must not show its underside to a watcher.

import type { PlanContext } from '#lib/components/plans/types.js';
import { readerFor } from '#lib/screenPlayerContext.js';

/** The context a copy of `copyOf`'s screen is drawn from; `ctx` itself when `copyOf` is
 *  null (the viewer's own screen). */
export function copyContext(ctx: PlanContext, copyOf: number | null): PlanContext {
	if (copyOf == null) return ctx;
	return {
		...ctx,
		currentPlayerID: copyOf,
		viewerID: ctx.viewerID !== undefined ? ctx.viewerID : ctx.currentPlayerID,
		copy: true,
	};
}

/** Whose screen a plan panel draws for this viewer, or null for the viewer's own (round 16: every
 *  player sees one screen, in every phase).
 *   - A plan resolving: the first waiting player (`heading.copyOf`, set exactly when the heading
 *     says the viewer is watching).
 *   - Preparation and the Refresh row: the focus player, who alone prepares. Every viewer but them
 *     sees their form, so no prep form needs a watcher branch of its own for "who is this about".
 *  Scene setup and the Shake-Up have no PlanContext, so they apply the same rule by hand: scene setup
 *  draws its form AS the focus player (MainEventView's `sceneScreenPlayer`), and the Shake-Up draws
 *  AS the first waiting player (ShakeUpView's `screenPlayerID`). */
export function screenCopyOf(o: {
	resolving: boolean;
	heading: { watching: boolean; copyOf: number | null } | null;
	isFocusPlayer: boolean;
	focusPlayerID: number | null;
}): number | null {
	if (o.resolving) return o.heading?.watching ? (o.heading.copyOf ?? null) : null;
	return o.isFocusPlayer ? null : o.focusPlayerID;
}

/** The player a fact calls "you" on the screen drawn from `ctx`: nobody in a copy. */
export function readerOf(ctx: Pick<PlanContext, 'currentPlayerID' | 'copy'>): number | null {
	return readerFor(ctx.currentPlayerID, ctx.copy);
}

/** Whether a fact about `subjectID` says "you" or "your" on the screen drawn from `ctx`: only on
 *  their own screen. A copy of theirs names them; "their" may then point back to that name later in
 *  the sentence (planRows.ts). */
export function readsAsYou(ctx: Pick<PlanContext, 'currentPlayerID' | 'copy'>, subjectID: number | null): boolean {
	return subjectID != null && readerOf(ctx) === subjectID;
}
