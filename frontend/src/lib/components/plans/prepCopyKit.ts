// prepCopyKit.ts
// The context a plan's preparation form is drawn from, for each viewer, built the way PlanPanel
// builds it (round 16: every player sees one screen, in every phase). The preparer's own screen is
// their live context; everyone else's is a copy of the preparer's, drawn AS them through
// copyContext, with the real viewer kept in `viewerID`. Tests build prep contexts here, so they
// exercise the same `screenCopyOf` PlanPanel calls instead of restating its rule.

import type { PlanContext } from './types';
import { copyContext, screenCopyOf } from '#lib/plans/copyContext.js';

export interface PrepCtxOptions {
	/** Who is looking. */
	viewer: number;
	/** Whose turn it is: the preparer. */
	focus: number;
	players: unknown[];
	assets?: unknown[];
	plans?: unknown[];
	rankings?: unknown[];
	/** The preparer's broadcast draft: what a watcher's form reads. The preparer has none. */
	prepDraft?: Record<string, unknown> | null;
	emitPrepDraft?: (prep: Record<string, unknown>) => void;
	currentRow?: number;
}

export function prepCtx(o: PrepCtxOptions): PlanContext {
	const isFocusPlayer = o.viewer === o.focus;
	return copyContext(
		{
			gameID: 1,
			currentRow: o.currentRow ?? 5,
			endingMode: null,
			plans: (o.plans ?? []) as never,
			assets: (o.assets ?? []) as never,
			players: o.players as never,
			rankings: (o.rankings ?? []) as never,
			currentPlayerID: o.viewer,
			focusPlayerID: o.focus,
			isFocusPlayer,
			rollActive: false,
			rollOutcome: null,
			activeRoll: null,
			onRollCreated: () => {},
			onPlansChanged: () => {},
			onPlanPrepared: () => {},
			readOnly: !isFocusPlayer,
			prepDraft: isFocusPlayer ? null : (o.prepDraft ?? null),
			emitPrepDraft: o.emitPrepDraft ?? (() => {}),
		} as PlanContext,
		screenCopyOf({ resolving: false, heading: null, isFocusPlayer, focusPlayerID: o.focus }),
	);
}
