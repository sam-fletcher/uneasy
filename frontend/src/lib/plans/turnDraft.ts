// Which turn a watcher's copy of a half-filled form belongs to.
//
// While the focus player sets a scene or prepares a plan, everyone else draws their form from a
// broadcast draft. The server relays it and keeps no copy, so a phone that slept holds the last
// one it heard and cannot read it again, and the events that would have cleared it are the ones it
// slept through. So nothing relies on clearing it: a draft is filed under its turn as it arrives,
// and drawn only while that is still the turn on screen.

import type { Game, Plan, RecordRow } from '#lib/api/index.js';
import { onStep, type OfStep } from '#lib/shakeUp/shakeUpStep.js';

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

/**
 * The row a scene-setup form is for. The server is at row 1 or later all through the Main Event, but the
 * page can still hold 0 until its opening load lands (no `row.advanced` announces row 1).
 */
export function sceneFormRow(game: Pick<Game, 'current_row'>): number {
	return Math.max(game.current_row, 1);
}

/**
 * The turn the scene-setup form is mounted for: MainEventView mounts one form to each. The form asks
 * for its ideas as it mounts and holds its picks itself, and the row state is `scene_setting` both
 * before and after a phone sleeps through turns, so the form on the page would otherwise stay.
 *
 * A reload that brings the same values gives the same key, and keeps the player's picks. The focus
 * player and the row arrive with `game`. The record's newest line, which tells a draft's turn, lands
 * after it, and would mount every new turn's form twice.
 *
 * A player can set two scenes on one row: each plan that resolves there is followed by a scene of its
 * own (handler/row_state.go, followSceneGate), so the count of resolved plans tells those turns apart.
 * `plans` also land after `game`, so a reload that wakes straight into a follow scene can mount the
 * form twice: its ideas are asked for twice, and a phone that slept on a scene setup of its own can
 * lose a pick made before the plans land. Accepted: nothing that arrives with `game` tells those turns
 * apart, it takes a tap in that moment, and typed words are saved.
 */
export function sceneTurnKey(
	game: Pick<Game, 'focus_player_id' | 'current_row'>,
	plans: readonly Pick<Plan, 'row_number' | 'status'>[],
): string {
	const row = sceneFormRow(game);
	const followed = plans.filter((p) => p.row_number === row && p.status === 'resolved').length;
	return `${game.focus_player_id}|${row}|${followed}`;
}
