// Two things about the screen a plan's panels draw, carried down by context because the pieces
// that need them sit several components below the plan root.
//
// 1. The screen player: the player the screen is drawn AS. A card picker deep in a plan form uses
//    it to decide which asset cards are theirs (their at-risk red shows only on those; see
//    AssetCardSelectable's viewerID). It is `ctx.currentPlayerID`, in every phase (round 16, one
//    screen for every player): a watcher's copy is drawn AS the player whose screen it is, while a
//    plan resolves (the first waiting player) and in preparation and the Refresh row (the focus
//    player), through copyContext. It is never the viewer inside a copy.
//
// 2. The reader: the player a fact about whose something is calls "you" (design principle 10,
//    <PlayerName reader>). On a player's own screen it is the screen player. In a copy it is
//    nobody, so every fact draws the name, for every watcher (owner, 2026-12-24). Only facts read
//    it, whether they draw a name or pick a typed "you": an instruction keeps the actor's words in a
//    copy, "you" included.
//
// Getters, like stepFrame and activeRollContext, so a caller always reads the current value.

import { getContext, setContext } from 'svelte';

const SCREEN_PLAYER_KEY = Symbol('screenPlayer');
const READER_KEY = Symbol('reader');

type Getter = () => number | null;

/** The player who reads "you" on a screen drawn as `screenPlayerID`: nobody when it is a copy. */
export function readerFor(screenPlayerID: number | null, copy: boolean | undefined): number | null {
	return copy ? null : screenPlayerID;
}

function entries(screenPlayer: Getter, copy: () => boolean): [symbol, Getter][] {
	return [
		[SCREEN_PLAYER_KEY, screenPlayer],
		[READER_KEY, () => readerFor(screenPlayer(), copy())],
	];
}

/** A plan root publishes the screen player, and whether the screen is a copy. `copy` is required:
 *  a root that forgot it would put a "you" into every watcher's copy. */
export function provideScreenPlayer(screenPlayer: Getter, copy: () => boolean): void {
	for (const [key, value] of entries(screenPlayer, copy)) setContext(key, value);
}

/** What provideScreenPlayer publishes, as a context map: for a test that renders a panel or a step
 *  directly, with no plan root above it. */
export function screenContext(screenPlayerID: number | null, copy = false): Map<symbol, Getter> {
	return new Map(
		entries(
			() => screenPlayerID,
			() => copy,
		),
	);
}

/** The screen player's getter, or null when no plan root is above the caller. */
export function useScreenPlayer(): Getter | null {
	return getContext<Getter | undefined>(SCREEN_PLAYER_KEY) ?? null;
}

/** The player a fact calls "you" here. Null in a copy, and with no plan root above the caller. */
export function useReader(): Getter {
	const reader = getContext<Getter | undefined>(READER_KEY);
	return () => reader?.() ?? null;
}
