// lib/tableBell.ts — what the profile card shows about a table's reminders, if
// anything: the bell, or the line that stands in for it once they have ended.
//
// Pure over a MyTable so the rules are unit-testable away from the card's
// layout, and so "when does the bell exist?" is one readable answer rather than
// a chain of conditions inside the markup.

import type { MyTable } from '#lib/api/index.js';
import { tableTitle } from '#lib/tableTitle.js';
import { isYourMove } from '#lib/tableGroups.js';
import { isMuted, mutedTitle } from '#lib/muteWords.js';

export type TableBell = {
	/** Draw the struck variant — this table is currently sending nothing. */
	struck: boolean;
	/** The word under the glyph. A tap opens the mute sheet. */
	word: 'Mute' | 'Muted';
	/** Accessible name. It starts with the word shown. */
	label: string;
	/** Short line for the tooltip / title. */
	title: string;
	/** The sheet the tap opens is the one for every table, not this table's. */
	everyTable: boolean;
};

/**
 * Whether the row offers "Restart reminders" across it, in the bell's place:
 * the wait has had its last reminder (owner, 2026-12-25: DECISIONS "Quieter
 * reminders"). A running mute wins, the table's own or the one on every table
 * (`everyUntil`), since its reminders start again when it ends. Not while the
 * account is cut off (`cutOff`): no device can be reached, so there is nothing
 * to restart, and "Notifications are off" says so above the tables (DECISIONS
 * "Notification help").
 */
export function remindersEnded(
	t: MyTable,
	everyUntil: string | null,
	now: number = Date.now(),
	cutOff = false,
): boolean {
	if (cutOff) return false;
	return isYourMove(t) && t.reminder_exhausted && !isMuted(t.reminder_muted_until, now) && !isMuted(everyUntil, now);
}

/**
 * While every table is muted (`everyUntil`), each bell reads "Muted" and opens
 * that mute's sheet, even where the table's own ends later; once it is over, a
 * table whose own mute still runs says "Muted" still, and opens its own.
 *
 * The bell appears only while the table is waiting on this player, and not once
 * their reminders have ended. A mute is the player's on this table and outlasts
 * the wait it was set in, so a muted table that is not waiting on them shows
 * nothing until it is their move again (handler/mute.go; whether it should is
 * not ruled: docs/work/questions/a-mute-outlasts-its-wait.md). No bell while the
 * account is cut off (`cutOff`): there is nothing to mute.
 */
export function tableBell(
	t: MyTable,
	everyUntil: string | null,
	now: number = Date.now(),
	cutOff = false,
): TableBell | null {
	// Not on a finished or archived table: neither shows a turn, and neither
	// has a reminder left to mute.
	if (cutOff || !isYourMove(t) || remindersEnded(t, everyUntil, now)) return null;

	// Named by the table's title, the words its row shows. The join code used to
	// do this job, but the row no longer shows one, and a name a screen-reader
	// user can't match to anything on screen tells them nothing.
	const name = tableTitle(t);

	const everyTable = isMuted(everyUntil, now);
	if (everyTable || isMuted(t.reminder_muted_until, now)) {
		const title = mutedTitle((everyTable ? everyUntil : t.reminder_muted_until) as string);
		return { struck: true, word: 'Muted', label: `Muted: reminders for ${name}`, title, everyTable };
	}
	return { struck: false, word: 'Mute', label: `Mute reminders for ${name}`, title: 'Mute reminders', everyTable };
}
