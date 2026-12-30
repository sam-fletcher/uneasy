import { describe, expect, it } from 'vitest';
import { createMuteMarks } from './muteMarks';
import { reminderLine } from '#lib/players/playerActivity.js';
import type { PlayerActivity, ReminderState } from '#lib/api/index.js';

const seat = (player_id: number, reminder: ReminderState, muted: boolean): PlayerActivity => ({
	player_id,
	last_active_at: null,
	reminder,
	reminder_muted: muted,
	reminder_due_at: muted || reminder === 'scheduled' ? '2099-01-01T00:00:00Z' : null,
	last_sent_at: null,
});
const muted = () => [seat(1, 'muted', true), seat(2, 'reminded', true), seat(3, 'scheduled', false)];
const marked = (activity: PlayerActivity[]) => activity.filter((a) => a.reminder_muted).map((a) => a.player_id);
const set = (...ids: number[]) => new Set(ids);

describe('createMuteMarks', () => {
	it('drops the mark of a player who stops being waited on, and no other', () => {
		const marks = createMuteMarks();
		marks.waiting(set(1, 2, 3), muted());
		const after = marks.waiting(set(2), muted());
		expect(marked(after)).toEqual([2]);
		expect(after[0]).toEqual(seat(1, 'unknown', false));
		// No line, rather than "Reminders on" about someone who may still be muted.
		expect(
			reminderLine({ reminder: after[0].reminder, muted: false, reminderDueAt: null, lastSentAt: null }, 0),
		).toBeNull();
		// A player with no mark is left as they were, their due time too.
		expect(after[2]).toEqual(seat(3, 'scheduled', false));
	});

	it('drops the time of a reminded line with the mark, since it was the mute’s end', () => {
		const marks = createMuteMarks();
		marks.waiting(set(2), muted());
		expect(marks.waiting(set(), muted())[1]).toEqual({ ...seat(2, 'reminded', false), reminder_due_at: null });
	});

	it('leaves the list itself alone when nobody left, the first time the set is known included', () => {
		const marks = createMuteMarks();
		const activity = muted();
		expect(marks.waiting(set(), activity)).toBe(activity);
		expect(marks.waiting(set(1), activity)).toBe(activity);
		expect(marks.waiting(set(1, 2), activity)).toBe(activity);
	});

	it('does not let a load sent before they left put the mark back', () => {
		const marks = createMuteMarks();
		marks.waiting(set(1, 2), muted());
		const sent = marks.loadSent();
		marks.waiting(set(2), muted());
		expect(marked(marks.settle(muted(), sent))).toEqual([2]);
	});

	it('believes a load sent after they left: the server says they are still muted', () => {
		const marks = createMuteMarks();
		marks.waiting(set(1), muted());
		marks.waiting(set(), muted());
		expect(marked(marks.settle(muted(), marks.loadSent()))).toEqual([1, 2]);
	});

	// The load that first shows a wait lands before the views recompute the set from it.
	it('keeps a mark that arrives with a wait the set does not hold yet', () => {
		const marks = createMuteMarks();
		marks.waiting(set(), []);
		expect(marked(marks.settle(muted(), marks.loadSent()))).toEqual([1, 2]);
	});
});
