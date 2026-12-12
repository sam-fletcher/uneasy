-- 080_reminder_ladder.down.sql
-- notify_cadence_hours was kept in step, so nothing needs converting. Rows keep
-- the due_at the ladder gave them. A finished wait (step 5) has one in the past,
-- so the old server sends each of those one more reminder, if the wait is under
-- 30 days old. An older build won't start on a database still at version 80, so
-- this runs first.
ALTER TABLE pending_notifications
  DROP COLUMN step,
  DROP COLUMN last_sent_at;

ALTER TABLE accounts
  DROP COLUMN notifications_on,
  DROP COLUMN time_zone,
  DROP COLUMN last_moved_at;
