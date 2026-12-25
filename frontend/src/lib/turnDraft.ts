// Which turn a watcher's copy of a half-filled form belongs to.
//
// While the focus player sets a scene or prepares a plan, everyone else draws their form from a
// broadcast draft. The server relays it and keeps no copy, so a phone that slept holds the last
// one it heard and cannot read it again, and the events that would have cleared it are the ones it
// slept through. So nothing relies on clearing it: a draft is filed under its turn as it arrives,
// and drawn only while that is still the turn on screen.

import type { Game, RecordRow } from '#lib/api/index.js';
import { onStep, type OfStep } from '#lib/shakeUpStep.js';

/**
 * One turn of `playerID`'s: the player and the newest line in the public record. A turn cannot
 * pass on until its turn scene (not a plan's scene) has ended, and that writes a line
 * (handler/turn.go, EndScene), so any later turn has a newer one.
 *
 * Not the row. Once play is under way it moves only after a turn has ended, so it adds nothing.
 * And at the Main Event's start it reaches the page late: no `row.advanced` announces row 1, so a
 * draft can arrive while the page still says row 0, and filed under that it was lost when the
 * load landed.
 */
function turnKey(record: readonly RecordRow[], playerID: number | null | undefined): string {
	let newest = 0;
	for (const row of record) for (const entry of row.entries) newest = Math.max(newest, entry.id);
	return `${playerID}|${newest}`;
}

/** A draft as it arrives: under its sender's turn, as the record stands. */
export function fileDraft<T extends { player_id: number }>(draft: T, record: readonly RecordRow[]): OfStep<T> {
	return { step: turnKey(record, draft.player_id), value: draft };
}

/** The draft to draw: the one held, while its turn is still the focus player's. */
export function draftToDraw<T>(
	held: OfStep<T> | null,
	game: Pick<Game, 'focus_player_id'> | null,
	record: readonly RecordRow[],
): T | null {
	return onStep(held, turnKey(record, game?.focus_player_id));
}
