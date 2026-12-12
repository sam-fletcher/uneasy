# Notification cadence: design session

A design session with the owner, 2026-12-09 to 2026-12-12. It started as a question about replacing the
per-account reminder cadence with one shared backoff, and became a research-backed redesign of turn reminders and
pings. The research (game sites, messaging apps, re-engagement data, the reminder-trial and HCI literature) and the
full proposal live in the private folder. The rulings are recorded in the private decisions file under
Notifications: "The reminder design" and "Dead tables: FINISHED / ARCHIVED".

## What was ruled

- **One ladder for everyone, five reminders:** an hour, nine hours later, then at the player's usual hour (when they
  last made a move) the next day, on day 3, and on day 7, which says it's the last. Then the table takes over.
  Replaces the per-account cadence and the 30-day backoff.
- **Quiet hours** 23:00–08:00 in the player's own time zone, with no setting. The tick runs at :15 and :45 by the
  clock.
- **Presence:** skip a reminder or ping if the player used the table in the last hour. Held in hub memory, never in
  the database.
- **Pings** hold a fixed hour, still once, only if unread.
- **Several tables:** one push lists them all, and a reminder due within three hours rides along.
- **Controls:** Notifications On / Off replaces the picker; "Away until…" follows later.
- **App-icon badge:** counts your-move tables.
- **Archive:** a table with no move or chat post in 30 days goes under FINISHED / ARCHIVED.
- **Hard constraint:** no new round trips and no new database wake-ups.

## Where the build stands

Nothing built. Six items in `next/`, chained by `after:` so no two touch the same files at once:
`notifications-ladder.md` first. Then `notifications-merge-and-wording.md`, then `notifications-presence-skip.md`
(both change the send path). `tables-archive.md` (after the ladder: both edit the profile and the send path).
`notifications-app-badge.md` (after the merge). `notifications-away.md` later, after a short design pass.

An independent review on 2026-12-12 tightened the items: day 3 and day 7 are counted from the wait's start date;
due times are stamped with the tick's slot; a reconnect never counts as use; the server decides `archived`. The
archive's date is the latest post in the table's feed, since every move posts to the action log. (A first fix
had the tick store a date instead, on the mistaken belief that the Prologue and Shake-Up post nothing. They do.)

Not ruled, so each build PR should say what it chose: what the retinue shows before reminder 1 (the item keeps
today's line); where tapping a multi-table push leads.

## Open questions

None new. Two earlier ping questions are untouched and still open: `questions/ping-age-cap.md` and
`questions/rewind-fires-old-pings-at-once.md`. The ladder item notes that their "cadence" becomes "the hour".
