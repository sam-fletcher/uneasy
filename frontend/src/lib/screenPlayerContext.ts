// The player whose screen a plan's cards are drawn on: the player the screen is drawn AS.
//
// A card picker deep in a plan form uses it to decide which asset cards are the screen
// player's own (their at-risk red shows only on those; see AssetCardSelectable's viewerID).
// It travels by context because the picker sits several components below the plan root.
//
// Where the screen is drawn from (round 16, one screen for every player):
//   - while a plan resolves, a watcher's copy is the first waiting player's own screen, and
//     `ctx.currentPlayerID` is that player (copyContext). So the screen player is
//     `ctx.currentPlayerID`.
//   - preparation and the Refresh row have no copy: a watcher's screen is a read-only mirror
//     of the FOCUS player's form. So the screen player is `ctx.focusPlayerID`, even though
//     `ctx.currentPlayerID` is the watcher.
//   - the focus player's own screen: both are the same player.
// `ctx.currentPlayerID` itself stays the real viewer (or the copied player in a copy): other
// code reads it as such, so this rule lives here and nowhere else.
//
// A getter, like stepFrame and activeRollContext, so a picker always reads the current player.

import { getContext, setContext } from 'svelte';

export const SCREEN_PLAYER_KEY = Symbol('screenPlayer');

/** The screen player of a plan root's ctx: `resolving` is true while a plan's own steps are drawn
 *  (the copy's player is then `currentPlayerID`), false in preparation and the Refresh row (the
 *  mirror is of the focus player). */
export function screenPlayerOf(
	resolving: boolean,
	ctx: { currentPlayerID: number | null; focusPlayerID: number | null },
): number | null {
	return resolving ? ctx.currentPlayerID : ctx.focusPlayerID;
}

/** A plan root publishes the screen player as a getter. */
export function provideScreenPlayer(get: () => number | null): void {
	setContext(SCREEN_PLAYER_KEY, get);
}

/** The getter provideScreenPlayer set, or null when no plan root is above the caller. */
export function useScreenPlayer(): (() => number | null) | null {
	return getContext<(() => number | null) | undefined>(SCREEN_PLAYER_KEY) ?? null;
}
