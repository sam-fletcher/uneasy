// muteWrites.ts — the client half of the Profile's reminder writes: muting a
// table or every table, ending a mute, and "Restart reminders".
//
// Two things can go wrong around a write. A button can be tapped while one is
// out, so while it is, no other write starts, whichever table or kind it is: a
// mute on every table and one table's Restart would otherwise race each other.
// And a read of the tables that was sent before the answer came can land after
// it, carrying the tables as they were: the bell, the ended line or the line
// above the list would flip back until the next read. So each read is numbered
// as it is sent, and `settle` lays any answer that came later over what the
// read brought.
//
// Nothing is painted before the server answers: the sheet stays open, its
// buttons off, and closes once the mute holds (DECISIONS, "Quieter reminders").

import type { MuteChange, MyTable, ReminderChange } from '#lib/api/index.js';

type Muting = Pick<MyTable, 'game_id' | 'reminder_muted_until' | 'reminder_exhausted'>;

/** What a read of the profile's tables brings that a write can change. */
export type Reminded<T extends Muting> = {
	tables: T[];
	/** The mute on every table while it runs, else null. */
	muted_until: string | null;
};

/** A table once the server has answered. Muting, ending a mute and restarting
 *  all leave reminders still to come, so it is not one whose reminders have
 *  run out. */
export function withMute<T extends Muting>(table: T, until: string | null): T {
	return { ...table, reminder_muted_until: until, reminder_exhausted: false };
}

/** A table once the mute on every table has changed: its own mute is as it was,
 *  and its reminders have not run out. */
export function withEveryMute<T extends Muting>(table: T): T {
	return { ...table, reminder_exhausted: false };
}

export function createMuteWrites(
	send: (gameID: number, change: ReminderChange) => Promise<{ muted_until: string | null }>,
	sendEvery: (change: MuteChange) => Promise<{ muted_until: string | null }>,
	/** Told whether a write is out, each time that changes. */
	onPending: (out: boolean) => void,
) {
	let order = 0;
	let out = false;
	const answers = new Map<number, { until: string | null; at: number }>();
	let every: { until: string | null; at: number } | null = null;

	/** Runs one write. Null if one is already out; rejects as the request does. */
	async function only<R>(write: () => Promise<R>): Promise<R | null> {
		if (out) return null;
		out = true;
		onPending(true);
		try {
			return await write();
		} finally {
			out = false;
			onPending(false);
		}
	}

	return {
		/** Sends a change to one table's reminders. */
		write(gameID: number, change: ReminderChange): Promise<{ until: string | null } | null> {
			return only(async () => {
				const until = (await send(gameID, change)).muted_until;
				answers.set(gameID, { until, at: ++order });
				return { until };
			});
		},
		/** Sends a change to the mute on every table. */
		writeEvery(change: MuteChange): Promise<{ until: string | null } | null> {
			return only(async () => {
				const until = (await sendEvery(change)).muted_until;
				every = { until, at: ++order };
				return { until };
			});
		},
		/** Call as a read of the tables is sent; hand the result to `settle` with what it brought. */
		readSent(): number {
			return ++order;
		},
		settle<T extends Muting>(read: Reminded<T>, sent: number): Reminded<T> {
			const lateEvery = every && every.at > sent ? every : null;
			return {
				muted_until: lateEvery ? lateEvery.until : read.muted_until,
				tables: read.tables.map((t) => {
					const answer = answers.get(t.game_id);
					const own = answer && answer.at > sent ? withMute(t, answer.until) : t;
					return lateEvery ? withEveryMute(own) : own;
				}),
			};
		},
	};
}
