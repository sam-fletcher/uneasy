// Shared per-plan component contract.
//
// Every plan panel takes the same three props: a context object with the
// game-wide state and callbacks, the optional plan being resolved/viewed,
// and a mode tag telling the panel which UI to render.
//
// Panels destructure ctx into local $derived shims so the rest of their
// script body keeps reading bare names (gameID, assets, …) — the contract
// only changes the top of each file, not its internals.

import type { Plan, Asset, Player, Ranking, DiceRoll, RowState, WarStateResponse } from '#lib/api/index.js';

// A plan's preparation form is not a mode: it is a component of its own (registry.ts).
// 'resolve' — currently resolving plan (also reused for read-only views
//   like the Make War "active wars" drawer, since the resolve UI is
//   already a "show me this war" view).
// 'delayReveal' — Make War / Clandestinely Liaise simultaneous-reveal
//   panel, rendered by MainEventView for every player when the row_state
//   kind is 'await_delay_reveal'.
export type PlanMode = 'resolve' | 'delayReveal';

export interface PlanContext {
	gameID: number;
	currentRow: number;
	/** game.ending_mode — null until the table's row 7 → 8 vote settles it.
	 *  Read by the delay-reveal panels, whose overflow threshold has a different
	 *  consequence under each mode
	 *  (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md §5). */
	endingMode: string | null;
	plans: Plan[];
	/** The wars the table page has read (the last list that loaded), so a war's panel opens drawn whole
	 *  and then reads its own war to bring it up to date. Absent in a hand-built context. */
	wars?: WarStateResponse[];
	/** Goes up each time `wars` is written by a read made ahead of a move's frame, or by the page's resync,
	 *  in time to be drawn with it: a war's panel takes it from there, in the frame that brings the move. */
	warsReadAhead?: number;
	/** The kind of step the row is on, as the server last pushed it. A war's panel reads from it whether
	 *  spoils are untaken in another war. Only the table page's war and takeover context sets it. */
	rowKind?: RowState['kind'];
	assets: Asset[];
	players: Player[];
	rankings: Ranking[];
	/** WHO THE SCREEN IS DRAWN AS. The viewer's own id while the game waits on them (or on no
	 *  one); in a watcher's copy, the first waiting player's id, so every panel draws that
	 *  player's own screen (round 16: a copy is 1:1). Read it for "what would they see / do
	 *  here"; never for what the VIEWER may read. */
	currentPlayerID: number | null;
	/** The real viewer, always. Anything the viewer may not see (secret text, a duel's
	 *  stakes and dice, a vote before its reveal) is decided from this and from the viewer's
	 *  own payload, never from `currentPlayerID`: the copy draws as someone else, and a card
	 *  of theirs must not show its underside to a watcher. */
	viewerID?: number | null;
	/** (Both optional so a hand-built context, in a test, stays the viewer's own: absent
	 *  `viewerID` means `currentPlayerID`, absent `copy` means false. Use `viewerOf`.) */
	/** True in a watcher's copy: `currentPlayerID` is someone else, and every control is
	 *  inert (lib/plans/copyGuard.ts). */
	copy?: boolean;
	/** The focus player: whose turn it is. While a plan is being prepared, this is the
	 *  preparer. A viewer's copy of their form is drawn AS them (`currentPlayerID` is this id in
	 *  it), so a form has no use for this id; the real viewer is `viewerOf(ctx)`. */
	focusPlayerID: number | null;
	isFocusPlayer: boolean;
	rollActive: boolean;
	rollOutcome: 'make' | 'mar' | null;
	activeRoll: DiceRoll | null;
	onRollCreated: (roll: DiceRoll) => void;
	onPlansChanged: () => void;
	onPlanPrepared: () => void;
	/**
	 * True for non-focus viewers preparing: the form is a copy of the preparer's. Decided from
	 * the real viewer. A prep form uses it only to render values from `prepDraft` instead of
	 * local state, never to emit or submit, to grey the picks (`theirs`), and for what the
	 * viewer may not read. The controls are inert through copyGuard (the whole preparation step
	 * is a guarded copy), not through `disabled`, and every word is the preparer's.
	 */
	readOnly: boolean;
	/**
	 * The focus player's in-flight prep snapshot, scoped to the currently
	 * highlighted plan_type. Null until the focus player touches the form
	 * (or when readOnly is false). Shape is plan-specific; each panel casts.
	 */
	prepDraft: Record<string, unknown> | null;
	/**
	 * Called by a prep form (focus player only) when its inputs change.
	 * Fans out an EventPreparePlanDraft over the WS, stitched with the
	 * currently-selected plan_type by PlanPanel.
	 *
	 * The draft goes to EVERY client at the table as it is typed, so it is public:
	 * leave out anything the table must not read (a kept-secret rumor's text), and
	 * build it in lib/plans/prepDraft.ts where a test can pin what is left out.
	 */
	emitPrepDraft: (prep: Record<string, unknown>) => void;
}

export interface PlanPanelProps {
	ctx: PlanContext;
	plan?: Plan | null;
	mode: PlanMode;
}

/** The real viewer of a screen drawn from `ctx`: never the player a copy is drawn as. */
export const viewerOf = (ctx: Pick<PlanContext, 'currentPlayerID' | 'viewerID'>): number | null =>
	ctx.viewerID !== undefined ? ctx.viewerID : ctx.currentPlayerID;
