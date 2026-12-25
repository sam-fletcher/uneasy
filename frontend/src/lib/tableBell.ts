// lib/tableBell.ts — what the profile card's reminder bell shows, if anything.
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
	/** The word under the glyph, and whether a tap opens the mute sheet. Null
	 *  when the bell is not a control: an exhausted wait has already stopped on
	 *  its own, and offering to mute it would promise an effect it can't have. */
	word: 'Mute' | 'Muted' | null;
	/** Accessible name. A control's starts with the word it shows. */
	label: string;
	/** Short line for the tooltip / title. */
	title: string;
};

/**
 * The bell appears only while the table is waiting on this player. A mute is
 * the player's on this table and outlasts the wait it was set in, so a muted
 * table that is not waiting on them shows nothing until it is their move again
 * (handler/mute.go; whether it should is not ruled:
 * docs/work/questions/a-mute-outlasts-its-wait.md).
 */
export function tableBell(t: MyTable, now: number = Date.now()): TableBell | null {
	// Not on a finished or archived table: neither shows a turn, and neither
	// has a reminder left to mute.
	if (!isYourMove(t)) return null;

	// Named by the table's title, the words its row shows. The join code used to
	// do this job, but the row no longer shows one, and a name a screen-reader
	// user can't match to anything on screen tells them nothing.
	const name = tableTitle(t);

	// Muted outranks the give-up: those reminders start again when the mute ends.
	if (isMuted(t.reminder_muted_until, now)) {
		const title = mutedTitle(t.reminder_muted_until as string);
		return { struck: true, word: 'Muted', label: `Muted: reminders for ${name}`, title };
	}
	if (t.reminder_exhausted) {
		return {
			struck: true,
			word: null,
			label: `Reminders have stopped for ${name}`,
			title: 'This table has been waiting so long that reminders stopped on their own',
		};
	}
	return { struck: false, word: 'Mute', label: `Mute reminders for ${name}`, title: 'Mute reminders' };
}
