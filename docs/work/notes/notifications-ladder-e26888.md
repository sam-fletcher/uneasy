# Turn reminders: one five-step ladder, quiet hours, off the hour

## What changed and why

The 2026-12-12 reminder design replaces each player's chosen cadence, the age/2 backoff and the 30-day give-up with
one schedule of five reminders for everyone.

- `handler/reminder_ladder.go` is the whole schedule, as pure functions: when each step falls due, the 23:00–08:00
  quiet hours in the player's zone, and the `:15`/`:45` slot.
- A usual hour inside quiet hours is the morning's first tick, settled before any date is worked out. The tick and
  not 08:00 itself: reminder 3 wants a time at least 12 hours after reminder 2's tick, and 08:00 falls just short of
  a morning's 08:15, which would cost a day.
- The tick is scheduled by the clock and is told its slot. Every time it stamps or compares is that slot, never
  `now()`, so a slow send can't push a due time past the next tick. If the process is frozen past its slot by a
  quarter hour or more, it runs the current one, so a 22:45 tick can't send at 23:30.
- Migration 080 adds `notifications_on`, `time_zone` and `last_moved_at` to accounts, and `step` and `last_sent_at`
  to pending reminders. It places waits that are already parked so that the deploy doesn't remind everyone at once.
- `due_at` is still stored: it is set when the previous reminder goes. Apart from a usual hour in the night, quiet
  hours are not stored in it; a row due at night is simply left alone until the first tick from 08:00.
- The table page sends the browser's zone in its existing activity request. The session lookup reads the stored one,
  so it is written only when it changes. A zone that fails to save is logged, and the request still succeeds.
- A table ceasing to wait on someone stamps `last_moved_at` in the same statement that deletes the timer. Its local
  time of day is the "usual hour" for reminders 3 to 5.
- Pings hold a fixed hour. The quiet-hours decision has to come before the claim, and Postgres errors on a zone name
  it doesn't know, so the claim is now a list, a filter in Go, then a claim. The second statement runs only when
  there is a ping to send.

## How it was verified

All against this branch, on private databases.

- `make check-fast` and the whole integration suite.
- New unit tests: both worked examples, a DST change, unknown zones, a usual hour inside quiet hours, a +05:45 zone,
  a step already past (a parked wait, or downtime), and the slot arithmetic.
- New integration tests drive the tick with explicit slot times (`handler/reminder_ladder_integration_test.go`),
  including migration 080's up and down on the old table shapes in a schema of their own.
- Each new test was watched failing with its change taken out (`make bite`).
- Screenshots at 375px, before and after: the Profile section on and off, a tablemate's view of the retinue line
  before reminder 1, after one and exhausted, and the player's own warning (unchanged).
- The whole Playwright suite against this branch's server: 439 passed.
- **Not run:** a push to a real device through a real push service.
- A tab still open on the old build hides the retinue line for the new `reminded` state (`reminderLine`'s
  `default: return null`). That was read in the code, not run.

## Behaviour changes to look at before merging

- **Waits already parked at deploy.** Over 7 days old: no more reminders, and the retinue says so at once (before,
  they ran to 30 days). Between an hour and 7 days: marked reminded at the deploy, so for a while the line reads
  *Reminded recently* although the last real push was earlier; the next goes 9 hours later.
- **No quiet hours until a player next opens a table.** Nobody has a stored zone at deploy.
- **A parked wait can get fewer than five.** A day 3 or day 7 that has already passed when the step before it goes is
  counted with that push. The same happens after the server has been down.
- Turning notifications off now stops a reminder that was already due. Before, that one last push still went.
- **While the old and new servers overlap during the deploy**, the old server's cadence change doesn't write
  `notifications_on`, and rows it inserts carry due times from the old cadence. Both are brief.
- **The usual hour can come from someone else's move.** `last_moved_at` is stamped whenever a table stops waiting on
  a player, including when another player's move releases them. It only shifts the hour of reminders 3 to 5.

## Choices made without a ruling

- Before reminder 1 the retinue keeps *Reminder due …* and *Reminders on*. The due time shown is moved past the
  player's quiet hours.
- A wait already exhausted at deploy has no send time, so it keeps the old words: *Reminders have stopped — reach
  them another way*.
- Profile hint: *If a table is waiting on you, we'll remind you after an hour, then less often over a week, never
  between 11pm and 8am your time.*
- The switch is drawn like the device row under it: label *Your account*, *Notifications: On*, *Turn off*.
- "Day 3" and "day 7" count from the start date in the player's zone, or in UTC when the zone is unknown.
- A following step already past when one goes is folded into it. With the usual hour handled as above, this only
  arises for a parked wait or after downtime.
- A reminder that comes due with no device to send to counts as a step but dates no *Reminded* line.
- The usual hour is read when the previous reminder goes. A move at another table in between doesn't re-aim a step
  that is already scheduled.

## Open questions for the owner

None new. `questions/ping-age-cap.md` and `questions/rewind-fires-old-pings-at-once.md` are still open; their wording
now says "an hour" where it said "cadence".

## Noticed, not fixed

- **A usual hour just before 23:00 can still slip a day.** A usual time with no tick left before the night (22:46 to
  22:59, or from 22:31 in a +05:45 zone) is not in quiet hours, but the first tick that reaches it is, so reminders
  3 to 5 each go the following morning. Only the last-visit fallback can give such a time: moves are stamped on a
  tick. One fix, not ruled on: read such a time as the evening's last tick.
- **For `notifications-merge-and-wording`:** one push can count as two steps, including the last. "Step 5 says it is
  the last reminder" has to be decided from the step count *after* `advance`, not before.
- **For `notifications-presence-skip`:** a skipped reminder is `advanceWait` without `SentAt`, so the retinue keeps
  dating from the last real push. Today `SentAt` is set whenever the player has a subscription.
- A muted wait's retinue line still reads *Reminder due shortly* or *Reminded …*: the mute isn't part of the verdict.
  This was so before.
- Quiet hours govern when the server sends. A push sent at 22:45 to a phone that is offline can still arrive in the
  night: the push service holds it for up to a day.
