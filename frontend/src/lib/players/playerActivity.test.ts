import { describe, it, expect } from 'vitest';
import { lastActiveLabel, reminderLine, activityFor } from './playerActivity';
import type { PlayerActivity, ReminderState } from '#lib/api/index.js';

const NOW = Date.parse('2026-08-16T12:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const ahead = (ms: number) => new Date(NOW + ms).toISOString();

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('lastActiveLabel', () => {
	it('says "here now" for a live socket, whatever the timestamp says', () => {
		// The stored value lags by up to an hour, so a connected player can
		// easily look stale on paper. The socket is the better answer.
		const label = lastActiveLabel({ lastActiveAt: ago(3 * HOUR), online: true }, NOW);
		expect(label).toBe('here now');
	});

	it('says "here now" for a live socket that has never been recorded', () => {
		expect(lastActiveLabel({ lastActiveAt: null, online: true }, NOW)).toBe('here now');
	});

	it('distinguishes "never recorded" from "long ago"', () => {
		expect(lastActiveLabel({ lastActiveAt: null, online: false }, NOW)).toBe('not arrived yet');
	});

	it('stays vague inside the throttle window rather than inventing precision', () => {
		// The server writes at most hourly, so anything under ~1.5h could be
		// off by most of its own value. "recently" is the honest width.
		expect(lastActiveLabel({ lastActiveAt: ago(2 * MINUTE), online: false }, NOW)).toBe('last here recently');
		expect(lastActiveLabel({ lastActiveAt: ago(70 * MINUTE), online: false }, NOW)).toBe('last here recently');
	});

	it('reports hours within the first day', () => {
		expect(lastActiveLabel({ lastActiveAt: ago(3 * HOUR), online: false }, NOW)).toBe('last here 3h ago');
		expect(lastActiveLabel({ lastActiveAt: ago(23 * HOUR), online: false }, NOW)).toBe('last here 23h ago');
	});

	it('reports yesterday, then whole days, then gives up at a week', () => {
		expect(lastActiveLabel({ lastActiveAt: ago(30 * HOUR), online: false }, NOW)).toBe('last here yesterday');
		expect(lastActiveLabel({ lastActiveAt: ago(3 * DAY), online: false }, NOW)).toBe('last here 3 days ago');
		expect(lastActiveLabel({ lastActiveAt: ago(30 * DAY), online: false }, NOW)).toBe('last here over a week ago');
	});

	it('clamps a future timestamp instead of rendering negative time', () => {
		// Server/browser clock skew, not a bug worth crashing a header over.
		expect(lastActiveLabel({ lastActiveAt: ahead(HOUR), online: false }, NOW)).toBe('last here recently');
	});

	it('treats an unparseable timestamp as no record', () => {
		expect(lastActiveLabel({ lastActiveAt: 'not-a-date', online: false }, NOW)).toBe('not arrived yet');
	});
});

describe('reminderLine', () => {
	const line = (
		reminder: ReminderState,
		over: { reminderDueAt?: string | null; lastSentAt?: string; muted?: boolean } = {},
	) =>
		reminderLine(
			{
				reminder,
				muted: over.muted ?? false,
				reminderDueAt: over.reminderDueAt ?? null,
				lastSentAt: over.lastSentAt ?? null,
			},
			NOW,
		);

	it('flags reminders-off as unreachable and names the remedy', () => {
		expect(line('off')).toEqual({ text: 'Reminders off — reach them another way', unreachable: true });
	});

	it('flags the silent failure: notifications on with no subscribed device', () => {
		expect(line('no_device')).toEqual({ text: 'Reminders off — reach them another way', unreachable: true });
	});

	it('says when the player was last notified, plainly, while there are more to come', () => {
		expect(line('reminded', { lastSentAt: ago(8 * HOUR) })).toEqual({
			text: 'Notified 8h ago',
			unreachable: false,
			bell: 'on',
		});
		// The same coarse buckets as "last here".
		expect(line('reminded', { lastSentAt: ago(20 * MINUTE) })?.text).toBe('Notified recently');
		expect(line('reminded', { lastSentAt: ago(30 * HOUR) })?.text).toBe('Notified yesterday');
		expect(line('reminded', { lastSentAt: ago(3 * DAY) })?.text).toBe('Notified 3 days ago');
	});

	it('adds the next reminder once one is queued, after the last notification', () => {
		expect(line('reminded', { lastSentAt: ago(8 * HOUR), reminderDueAt: ahead(4 * HOUR) })).toEqual({
			text: 'Notified 8h ago · next reminder in ~4h',
			unreachable: false,
			bell: 'on',
		});
	});

	it('says "next reminder shortly" when the queued time has passed but the ticker has not sent it', () => {
		expect(line('reminded', { lastSentAt: ago(8 * HOUR), reminderDueAt: ago(10 * MINUTE) })?.text).toBe(
			'Notified 8h ago · next reminder shortly',
		);
	});

	it('never says "next reminder shortly" without a due time: null is not a time', () => {
		expect(line('reminded', { lastSentAt: ago(8 * HOUR), reminderDueAt: null })?.text).toBe('Notified 8h ago');
	});

	it('says the last reminder has gone, when, and that a person has to reach them now', () => {
		expect(line('exhausted', { lastSentAt: ago(2 * DAY) })).toEqual({
			text: 'Last notified 2 days ago: reach them another way',
			unreachable: true,
		});
	});

	it('names no time for a wait that was exhausted before send times were kept', () => {
		expect(line('exhausted')).toEqual({
			text: 'Reminders have stopped — reach them another way',
			unreachable: true,
		});
	});

	it('ignores a stale due time on an exhausted wait rather than counting down to it', () => {
		expect(line('exhausted', { reminderDueAt: ago(2 * DAY) })?.text).not.toContain('due');
	});

	it('reports a pending timer without claiming delivery', () => {
		expect(line('scheduled', { reminderDueAt: ahead(6 * HOUR) })).toEqual({
			text: 'Reminder due in ~6h',
			unreachable: false,
		});
	});

	it('uses minutes under an hour and days beyond one', () => {
		expect(line('scheduled', { reminderDueAt: ahead(40 * MINUTE) })?.text).toBe('Reminder due in ~40m');
		expect(line('scheduled', { reminderDueAt: ahead(3 * DAY) })?.text).toBe('Reminder due in ~3d');
		// Just short of the next unit reads as one of it.
		expect(line('scheduled', { reminderDueAt: ahead(HOUR - MINUTE / 3) })?.text).toBe('Reminder due in ~1h');
		expect(line('scheduled', { reminderDueAt: ahead(DAY - 20 * MINUTE) })?.text).toBe('Reminder due in ~1d');
	});

	it('says "shortly" for an already-due timer rather than a negative one', () => {
		// The tick runs every half hour, so past-due means "about to send", not
		// "overdue".
		expect(line('scheduled', { reminderDueAt: ago(10 * MINUTE) })?.text).toBe('Reminder due shortly');
	});

	it('reads as fine, not broken, in the gap before the ticker inserts a row', () => {
		expect(line('ready')).toEqual({ text: 'Reminders on', unreachable: false });
	});

	it('says reminders are muted and when the next one goes, plainly, with the struck bell', () => {
		expect(line('muted', { muted: true, reminderDueAt: ahead(3 * DAY) })).toEqual({
			text: 'Reminders muted · next reminder in ~3d',
			unreachable: false,
			bell: 'struck',
		});
		expect(line('muted', { muted: true })?.text).toBe('Reminders muted');
	});

	it('says the muted reminded wait was notified, that it is muted, and when the next one goes', () => {
		expect(line('reminded', { muted: true, lastSentAt: ago(8 * HOUR), reminderDueAt: ahead(3 * DAY) })).toEqual({
			text: 'Notified 8h ago · muted, next reminder in ~3d',
			unreachable: false,
			bell: 'struck',
		});
		expect(line('reminded', { muted: true, lastSentAt: ago(8 * HOUR) })?.text).toBe('Notified 8h ago · muted');
	});

	it('leaves an unmuted reminded wait as it was, with no mute word', () => {
		expect(line('reminded', { muted: false, lastSentAt: ago(8 * HOUR) })?.text).toBe('Notified 8h ago');
	});

	it('draws nothing for a state it does not know, so a tab on an older build never promises a reminder', () => {
		// An older build has no 'muted' case. Its default is the same: no line.
		expect(line('some_future_state' as ReminderState)).toBeNull();
	});
});

describe('activityFor', () => {
	const rows: PlayerActivity[] = [
		{
			player_id: 1,
			last_active_at: null,
			reminder: 'off',
			reminder_muted: false,
			reminder_due_at: null,
			last_sent_at: null,
		},
		{
			player_id: 2,
			last_active_at: ago(HOUR),
			reminder: 'ready',
			reminder_muted: false,
			reminder_due_at: null,
			last_sent_at: null,
		},
	];

	it('finds a seat by id', () => {
		expect(activityFor(rows, 2)?.reminder).toBe('ready');
	});

	it('returns null for an unknown seat rather than guessing', () => {
		expect(activityFor(rows, 99)).toBeNull();
	});

	it('returns null when the payload never arrived', () => {
		expect(activityFor(undefined, 1)).toBeNull();
	});
});
