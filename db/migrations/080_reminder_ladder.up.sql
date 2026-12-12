-- 080_reminder_ladder.up.sql
-- Turn reminders become one five-step schedule for everyone, held overnight in
-- the player's own time zone (owner, 2026-12-12; handler/reminder_ladder.go).
-- The per-account cadence becomes an on/off switch.
--
-- accounts.notify_cadence_hours stays, and is still written (24 = on, NULL =
-- off): the old server reads it while a deploy rolls over. A later migration
-- drops it (docs/work/next/notifications-drop-cadence-column.md).
--
-- time_zone is the browser's IANA zone; NULL means unknown, and then there are
-- no quiet hours. last_moved_at is when the notification tick last saw a table
-- stop waiting on this account: its local time of day is the player's "usual
-- hour" for the later reminders.
ALTER TABLE accounts
  ADD COLUMN notifications_on BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN time_zone TEXT,
  ADD COLUMN last_moved_at TIMESTAMPTZ;

UPDATE accounts SET notifications_on = FALSE WHERE notify_cadence_hours IS NULL;

-- step is how many reminders have gone for this wait (5 = no more will).
-- last_sent_at is when the last push actually went, for the retinue's line.
ALTER TABLE pending_notifications
  ADD COLUMN step SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN last_sent_at TIMESTAMPTZ;

-- Waits already parked when this deploys, placed on the schedule so that the
-- deploy doesn't send everyone who is waiting a reminder at once:
--   over 7 days old  -> done, no more reminders (when the last one went isn't known);
--   over 1 hour old  -> counts as reminded once, now; the next is 9 hours on;
--   younger          -> not reminded yet, due an hour after the wait began.
UPDATE pending_notifications
SET step = 5
WHERE first_waiting_at < now() - interval '7 days';

UPDATE pending_notifications
SET step = 1, last_sent_at = now(), due_at = now() + interval '9 hours'
WHERE step = 0 AND first_waiting_at < now() - interval '1 hour';

UPDATE pending_notifications
SET due_at = first_waiting_at + interval '1 hour'
WHERE step = 0;
