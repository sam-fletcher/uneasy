// muteWrites.ts — the client half of the Profile row's reminder writes: muting a
// table, ending the mute, and "Restart reminders".
//
// Two things can go wrong around a write. Its button can be tapped again while
// it is out, so a second write for the same table is ignored, whichever kind it
// is. And a read of the tables that was sent before the answer came can land
// after it, carrying the table as it was: the bell, or the ended line, would
// flip back until the next read. So each read is numbered as it is sent, and
// `settle` lays any answer that came later over what the read brought.
//
// Nothing is painted before the server answers: the sheet stays open, its
// buttons off, and closes once the mute holds (DECISIONS, "Quieter reminders").

import type { MyTable, ReminderChange } from '#lib/api/index.js';

type Muting = Pick<MyTable, 'game_id' | 'reminder_muted_until' | 'reminder_exhausted'>;

/** A table once the server has answered. Muting, ending a mute and restarting
 *  all leave reminders still to come, so it is not one whose reminders have
 *  run out. */
export function withMute<T extends Muting>(table: T, until: string | null): T {
	return { ...table, reminder_muted_until: until, reminder_exhausted: false };
}

export function createMuteWrites(
	send: (gameID: number, change: ReminderChange) => Promise<{ muted_until: string | null }>,
	/** Told the tables with a write out, each time that changes. */
	onPending: (gameIDs: number[]) => void,
) {
	let order = 0;
	const out = new Set<number>();
	const answers = new Map<number, { until: string | null; at: number }>();

	return {
		/** Sends a change. Null if one for this table is already out; rejects as the request does. */
		async write(gameID: number, change: ReminderChange): Promise<{ until: string | null } | null> {
			if (out.has(gameID)) return null;
			out.add(gameID);
			onPending([...out]);
			try {
				const until = (await send(gameID, change)).muted_until;
				answers.set(gameID, { until, at: ++order });
				return { until };
			} finally {
				out.delete(gameID);
				onPending([...out]);
			}
		},
		/** Call as a read of the tables is sent; hand the result to `settle` with what it brought. */
		readSent(): number {
			return ++order;
		},
		settle<T extends Muting>(tables: T[], sent: number): T[] {
			return tables.map((t) => {
				const answer = answers.get(t.game_id);
				return answer && answer.at > sent ? withMute(t, answer.until) : t;
			});
		},
	};
}
