// mainCharacterSwap.ts — when a player who already has a main character may
// replace it (owner ruling 2026-11-30: RULINGS, Assets and main characters;
// DECISIONS, Screen anatomy, "Out-of-turn actions").
//
// The window is decided once, on the server: `mainCharacterSwapOpen` in
// handler/assets_main_character.go is an allowlist of row states (a turn's scene
// set or played, and the plan step after it), and the row state carries its answer
// as `main_character_swap_open`. The client keeps no list of its own, so the two
// cannot drift; the server also refuses a swap outside the window with a 409.

import type { GamePhase, RowState } from '#lib/api/index.js';

/** The one line shown where the window is shut, whatever is under way (R13-20).
 *  Also the server's 409 message. */
export const MAIN_CHARACTER_SWAP_CLOSED = 'You can change main character during scenes and plan preparation.';

/** True while a main character may be replaced. A table whose row state has
 *  not loaded yet, or an older server that doesn't send the field, counts as
 *  closed: the server would decide anyway. */
export function mainCharacterSwapOpen(
	rowState: Pick<RowState, 'main_character_swap_open'> | null | undefined,
): boolean {
	return rowState?.main_character_swap_open === true;
}

/** True while the game is being played: the Main Event and the Shake-Up. Before
 *  that (the lobby, the whole Prologue, its closing step too) the "Make main
 *  character" control is not offered at all rather than offered and refused: no
 *  reason to change before play, and it sits badly with Titles, since the title
 *  goes on the main character (owner ruling 2026-12-11: DECISIONS, "Out-of-turn
 *  actions"). Nor once the game has ended, when nothing in it changes (RULINGS,
 *  Turns, scenes and the record, 2026-12-24). The server refuses the swap in all
 *  of those anyway. An unknown phase counts as not yet. */
export function mainCharacterOffered(phase: GamePhase | null | undefined): boolean {
	return phase === 'main_event' || phase === 'shake_up';
}

/**
 * True when a swap in progress can no longer be finished as it began: the main
 * character it would break is gone (destroyed, or no longer the main character:
 * another player's break, another tab) or has changed, or the peer it would
 * promote is no longer a live asset of the player. The retinue cancels such a
 * swap, because with no card in its pick mode the swap would stay "in progress"
 * with nothing to press to end it.
 */
export function mcSwapStale(
	swap: { to: number | null; from: number | null },
	liveAssets: { id: number; is_main_character: boolean }[],
): boolean {
	if (swap.to == null) return false;
	const mc = liveAssets.find((a) => a.is_main_character) ?? null;
	return mc == null || mc.id !== swap.from || !liveAssets.some((a) => a.id === swap.to);
}
