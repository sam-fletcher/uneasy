// muteMarks.ts — dropping a stale "muted" mark from the table page's copy of
// player_activity.
//
// player_activity comes only with the page's full load, while who the table
// waits on updates live. So when a player leaves the waited-on set the page
// drops their mute mark itself: they may have moved, which ends a mute, and a
// wait that comes back should show the clock (DECISIONS, "Quieter reminders").
// A load sent before they left still carries the mark, and must not put it
// back.
//
// It goes by who LEFT, not by who is in the set now. A load's activity arrives
// before the views have recomputed the set from the same load, so "not in the
// set" would strip the mark from a wait that has only just begun.

import type { PlayerActivity } from '#lib/api/index.js';

/** `activity` without the mute mark of the players in `ids`. */
function dropMute(activity: PlayerActivity[], ids: ReadonlySet<number>): PlayerActivity[] {
	return activity.map((a) => {
		if (!ids.has(a.player_id) || !a.reminder_muted) return a;
		// A muted seat's due time is its mute's end, so it goes with the mark. What
		// a wait with nothing sent will read is the server's to say: someone else
		// may have ended it, leaving the mute on. So it draws no line till then.
		const reminder = a.reminder === 'muted' ? 'unknown' : a.reminder;
		return { ...a, reminder, reminder_muted: false, reminder_due_at: null };
	});
}

export function createMuteMarks() {
	let order = 0;
	let waited = new Set<number>();
	/** Player id → when they last left the set, in this module's order. */
	const left = new Map<number, number>();

	return {
		/** The waited-on set changed. Returns `activity` without the marks of those who left it. */
		waiting(ids: ReadonlySet<number>, activity: PlayerActivity[]): PlayerActivity[] {
			const gone = new Set([...waited].filter((id) => !ids.has(id)));
			waited = new Set(ids);
			if (gone.size === 0) return activity;
			order++;
			for (const id of gone) left.set(id, order);
			return dropMute(activity, gone);
		},
		/** Call as a full load is sent; hand the result to `settle` with what it brought. */
		loadSent(): number {
			return ++order;
		},
		settle(activity: PlayerActivity[], sent: number): PlayerActivity[] {
			return dropMute(activity, new Set([...left].filter(([, at]) => at > sent).map(([id]) => id)));
		},
	};
}
