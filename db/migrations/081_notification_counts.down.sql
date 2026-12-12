-- 081_notification_counts.down.sql
DROP TABLE notification_stats;

ALTER TABLE pending_notifications
  DROP COLUMN last_one;
