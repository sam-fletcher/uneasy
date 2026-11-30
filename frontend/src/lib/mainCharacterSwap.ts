// mainCharacterSwap.ts — when a player who already has a main character may
// replace it (owner ruling 2026-11-30: RULINGS, Assets and main characters;
// DECISIONS, Screen anatomy, "Out-of-turn actions").
//
// The window is decided once, on the server: `mainCharacterSwapOpen` in
// handler/assets_main_character.go is an allowlist of row states (a turn's scene
// set or played, and the plan step after it), and the row state carries its answer
// as `main_character_swap_open`. The client keeps no list of its own, so the two
// cannot drift; the server also refuses a swap outside the window with a 409.

import type { RowState } from '$lib/api';

/** The one line shown where the window is shut, whatever is under way (R13-20).
 *  Also the server's 409 message. */
export const MAIN_CHARACTER_SWAP_CLOSED =
	'You can change main character during scenes and plan preparation.';

/** True while a main character may be replaced. A table whose row state has
 *  not loaded yet, or an older server that doesn't send the field, counts as
 *  closed: the server would decide anyway. */
export function mainCharacterSwapOpen(
	rowState: Pick<RowState, 'main_character_swap_open'> | null | undefined,
): boolean {
	return rowState?.main_character_swap_open === true;
}
