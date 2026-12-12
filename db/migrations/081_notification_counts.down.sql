-- 081_notification_counts.down.sql
ALTER TABLE pending_notifications
  DROP COLUMN last_one;
