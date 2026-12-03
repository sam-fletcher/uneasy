// The player whose screen a plan's cards are drawn on: the player the screen is drawn AS.
//
// A card picker deep in a plan form uses it to decide which asset cards are the screen
// player's own (their at-risk red shows only on those; see AssetCardSelectable's viewerID).
// It travels by context because the picker sits several components below the plan root.
//
// The screen player is `ctx.currentPlayerID`, in every phase (round 16, one screen for every
// player): a watcher's copy is drawn AS the player whose screen it is, while a plan resolves
// (the first waiting player) and in preparation and the Refresh row (the focus player), through
// copyContext. On a player's own screen it is that player. `ctx.currentPlayerID` is never the
// viewer inside a copy, so this needs no rule of its own: the context only carries it down.
//
// A getter, like stepFrame and activeRollContext, so a picker always reads the current player.

import { getContext, setContext } from 'svelte';

export const SCREEN_PLAYER_KEY = Symbol('screenPlayer');

/** A plan root publishes the screen player as a getter. */
export function provideScreenPlayer(get: () => number | null): void {
	setContext(SCREEN_PLAYER_KEY, get);
}

/** The getter provideScreenPlayer set, or null when no plan root is above the caller. */
export function useScreenPlayer(): (() => number | null) | null {
	return getContext<(() => number | null) | undefined>(SCREEN_PLAYER_KEY) ?? null;
}
