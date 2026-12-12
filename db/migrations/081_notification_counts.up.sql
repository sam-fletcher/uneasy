-- 081_notification_counts.up.sql
-- One push per account (owner, 2026-12-12; handler/push_notifications.go).
--
-- last_one says the others who owed this player's step have acted, as the tick
-- last found it (model.WaitState.LastOfSeveral).
ALTER TABLE pending_notifications
  ADD COLUMN last_one BOOLEAN NOT NULL DEFAULT FALSE;
