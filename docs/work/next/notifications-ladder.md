---
title: "Turn reminders: one five-step ladder for everyone, quiet hours, off the hour"
order: 60
---

Replaces the per-account reminder cadence and the age/2 backoff with one schedule, ruled by the owner on
2026-12-12 (private DECISIONS, Notifications, "The reminder design"). The reasons are there; this is the build.

**The ladder.** Steps 1–3 are timed from when the previous reminder actually went out (or was skipped, see
`next/notifications-presence-skip.md`), never from the wait's start:
1. an hour after the wait begins;
2. nine hours after reminder 1;
3. at the player's usual hour, the first time it comes round at least 12 hours after reminder 2;
4. at the usual hour on day 3: the wait's start date plus three days, in the player's time zone;
5. at the usual hour on day 7 (start date plus seven days), the last one. After it nothing more is sent for that
   wait, and the retinue reports it as exhausted. This replaces `reminderGiveUpDays = 30`.

Worked example, the usual hour being 21:00: a wait that begins Monday 10:00 sends Mon 11:15, Mon 20:15, Tue 21:15,
Thu 21:15 and the next Mon 21:15. One that begins Monday 18:00 sends Mon 19:15, Tue 08:15 (held from 04:15),
Tue 21:15, Thu 21:15, Mon 21:15.

**Usual hour** = the local time of day the player last made a move at any table. Add one timestamp per account,
written by the notification tick when it sees a table stop waiting on that player. `DeleteDepartedPendingNotifications`
is the natural place, but it is `:exec` today: make it `DELETE … RETURNING player_id` feeding an `UPDATE accounts`
in one statement. No hook in any action handler. Accepted gaps: a move made before any tick saw the wait is never
stamped (the previous time stands), and a game ending stamps everyone. Fallbacks: the time of day of the player's
latest `players.last_active_at`, then the time of day reminder 2 went out.

**Quiet hours.** Nothing pushed 23:00–08:00 in the player's time zone; anything due overnight goes at the first check
at or after 08:00 local (08:15 in most zones). Until `next/notifications-merge-and-wording.md` lands that is one push
per table; after it, one push. Store the browser's IANA zone on the account
(`Intl.DateTimeFormat().resolvedOptions().timeZone`), sent in the body of the table page's existing activity request
(`POST /api/tables/{id}/activity`, sent on mount and on tab-visible). Add the zone to the session middleware's
account join (`db/queries/sessions.sql`, which already reads `a.notify_cadence_hours`) so comparing costs no extra
query, and write only when it differs. Unknown zone: no quiet hours. No setting.

**The tick runs at :15 and :45 by the clock** (UTC), not from server boot. Same interval, same number of database
wake-ups. Stamp every time the ladder computes from (wait start, last send, due times) with the tick's *scheduled*
slot, not `now()`: sends run one at a time, so `now()` drifts seconds or more past the slot, and a due time a few
seconds after the next slot would slip a whole 30 minutes.

**Pings and scene starts** keep "once, only if unread, through a muted wait", but hold a fixed hour instead of the
target's cadence, with quiet hours applied. Re-read `questions/ping-age-cap.md` and
`questions/rewind-fires-old-pings-at-once.md`: both are still open, and their wording says "cadence", which becomes
"the hour".

**Profile.** The "Remind me" picker becomes one account switch, Notifications On / Off. Migrate
`notify_cadence_hours`: any value → on, NULL → off.

**The retinue's reminder line** (`frontend/src/lib/playerActivity.ts`, `reminderLine`, fed by
`handler/player_activity.go`): once a reminder has gone out, *Reminded 8h ago* (plain) replaces "Reminder due …".
Once reminder 5 has gone, *Last reminder sent 2 days ago: reach them another way* (warning) replaces "Reminders
have stopped". Before reminder 1, keep "Reminder due …" and "Reminders on" as built. That part wasn't ruled, so
say so in the PR. Off and no-device are unchanged. The server computes which state applies; the client only words
it.

**Hard constraint:** no new round trips and no new database wake-ups. Everything rides the existing tick or a
request the page already makes.
