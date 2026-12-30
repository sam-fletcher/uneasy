// lib/players/playerActivity.ts — the words for the Retinue header's two status
// lines: how long since a player had the table on screen, and whether a turn
// reminder can actually reach them.
//
// Pure functions over a supplied `now`, so both are unit-testable without
// faking timers. The components pass Date.now().

import type { PlayerActivity, ReminderState } from '#lib/api/index.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * How long ago this player last had the table on screen.
 *
 * Buckets are coarse on purpose. The server throttles the write to at most
 * once an hour (playerActivityThrottle), so the stored value can lag the truth
 * by up to that much — the smallest bucket here is deliberately wider than the
 * throttle, so we never render more precision than we have. The error also
 * only ever runs one way (a stored timestamp is never *newer* than the real
 * visit), which is why "recently" rather than a specific sub-hour figure: it
 * absorbs the slack without ever overstating how present someone is.
 *
 * `online` short-circuits everything — a live WebSocket is a better answer to
 * "are they here?" than any timestamp, and it's the one case where the
 * present tense is honest.
 */
export function lastActiveLabel(input: { lastActiveAt: string | null; online: boolean }, now: number): string {
	if (input.online) return 'here now';
	if (!input.lastActiveAt) return 'not arrived yet';

	const then = Date.parse(input.lastActiveAt);
	if (Number.isNaN(then)) return 'not arrived yet';

	return `last here ${agoPhrase(then, now)}`;
}

/** "recently" / "3h ago" / "yesterday" / "4 days ago" / "over a week ago". */
function agoPhrase(then: number, now: number): string {
	// A clock skew between server and browser can put the stored time slightly
	// in the future. Clamp rather than render "in -3 hours".
	const elapsed = Math.max(0, now - then);

	if (elapsed < 1.5 * HOUR) return 'recently';
	if (elapsed < DAY) return `${Math.round(elapsed / HOUR)}h ago`;
	if (elapsed < 2 * DAY) return 'yesterday';
	if (elapsed < 7 * DAY) return `${Math.floor(elapsed / DAY)} days ago`;
	return 'over a week ago';
}

/** What the reminder line says, or null when it should not be rendered. */
export type ReminderLine = {
	text: string;
	/** True for the three states that mean "no ping will reach them" — the
	 *  caller styles these as a warning and leaves the rest plain. */
	unreachable: boolean;
	/** The bell glyph the caller draws before it, so the line reads as the
	 *  notification system's, as the bell on Profile does (owner, 2026-12-20):
	 *  'on' before "Notified …", struck before anything said of a muted wait
	 *  (owner, 2026-12-25). */
	bell?: 'on' | 'struck';
};

/**
 * Whether a turn reminder will reach this player, phrased for a tablemate
 * rather than for the player themselves.
 *
 * Only meaningful while the table is waiting on them, and the caller enforces
 * that (see RetinueView) — a persistent "reminders on" label on every seat
 * would be noise, and the answer only changes what anyone would *do* at the
 * moment someone owes the table a move.
 *
 * The copy never claims delivery. The server knows what is set up, not what an
 * OS chose to show or whether anyone looked (see model.ReminderState), so
 * "a reminder is due" is the strongest true statement available.
 */
export function reminderLine(
	input: { reminder: ReminderState; muted: boolean; reminderDueAt: string | null; lastSentAt: string | null },
	now: number,
): ReminderLine | null {
	switch (input.reminder) {
		// Switched off for the account, or no device turned on: to the player those
		// are one thing (DECISIONS, "Quieter reminders").
		case 'off':
		case 'no_device':
			return { text: 'Reminders off — reach them another way', unreachable: true };
		case 'exhausted': {
			// The wait has had its last reminder (owner, 2026-12-12; the server's
			// handler/reminder_ladder.go), so unless this player restarts them
			// from their Profile, only a person can reach them. A wait that was already this old when the
			// five-reminder schedule arrived has no send time to name.
			const sent = sentPhrase(input.lastSentAt, now);
			return {
				text: sent
					? `Last notified ${sent}: reach them another way`
					: 'Reminders have stopped — reach them another way',
				unreachable: true,
			};
		}
		case 'reminded': {
			// The last notification, then the next reminder when one is queued
			// (owner, 2026-12-20). A null due time is no time at all: it must not
			// reach duePhrase, which would say "next reminder shortly".
			const sent = sentPhrase(input.lastSentAt, now);
			if (!sent) return null;
			const next = input.reminderDueAt ? `next reminder ${duePhrase(input.reminderDueAt, now)}` : null;
			// A muted wait's next reminder is the one its mute's end brings (owner,
			// 2026-12-25).
			if (input.muted) {
				return { text: `Notified ${sent} · muted${next ? `, ${next}` : ''}`, unreachable: false, bell: 'struck' };
			}
			return { text: `Notified ${sent}${next ? ` · ${next}` : ''}`, unreachable: false, bell: 'on' };
		}
		case 'muted': {
			// Nothing has gone: the player chose to mute this table (owner,
			// 2026-12-24 and 2026-12-25). Plain, never a warning, with when the
			// reminders start again but not the date the mute ends.
			const next = input.reminderDueAt ? ` · next reminder ${duePhrase(input.reminderDueAt, now)}` : '';
			return { text: `Reminders muted${next}`, unreachable: false, bell: 'struck' };
		}
		case 'scheduled':
			return { text: `Reminder due ${duePhrase(input.reminderDueAt, now)}`, unreachable: false };
		case 'ready':
			// Reachable, but nothing pending yet — the reconcile ticker runs
			// every half hour, so this is the window after someone becomes a
			// waitee, and it shouldn't read as a problem.
			return { text: 'Reminders on', unreachable: false };
		default:
			return null;
	}
}

/** How long ago a push went, or null without a readable time. */
function sentPhrase(sentAt: string | null, now: number): string | null {
	const sent = sentAt ? Date.parse(sentAt) : NaN;
	return Number.isNaN(sent) ? null : agoPhrase(sent, now);
}

/** "in ~6h" / "in ~40m" / "shortly" for an already-due or imminent timer. */
function duePhrase(dueAt: string | null, now: number): string {
	if (!dueAt) return 'shortly';
	const due = Date.parse(dueAt);
	if (Number.isNaN(due)) return 'shortly';

	const remaining = due - now;
	// Past due means the ticker hasn't picked it up yet (it runs every half
	// hour), so it is genuinely about to send rather than overdue in any real
	// sense. An exhausted wait keeps a past due time too, but never reaches this
	// function: the server reports it as 'exhausted' rather than 'scheduled'.
	if (remaining < 5 * MINUTE) return 'shortly';
	// Each unit is judged once rounded, so an hour off never reads "~60m", nor a day "~24h".
	const minutes = Math.round(remaining / MINUTE);
	if (minutes < 60) return `in ~${minutes}m`;
	const hours = Math.round(remaining / HOUR);
	if (hours < 24) return `in ~${hours}h`;
	return `in ~${Math.round(remaining / DAY)}d`;
}

/** Finds one seat's entry. Returns null when the payload predates this
 *  feature or the fetch hasn't landed, so callers render nothing rather than
 *  guessing. */
export function activityFor(activity: PlayerActivity[] | undefined, playerID: number): PlayerActivity | null {
	return activity?.find((a) => a.player_id === playerID) ?? null;
}
