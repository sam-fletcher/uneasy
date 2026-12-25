-- A mute ends by itself (owner, 2026-12-25: DECISIONS "Quieter reminders"). It
-- moves from the wait to the seat: players.muted_until, NULL for none. The row
-- of a wait is deleted and made again by things the player did not do (a new
-- turn scene), and does not exist until the reminder check has seen the wait, so
-- a mute kept there could be lost, or could not be set at all.
--
-- ladder_started_at is the day 0 of a wait's ladder when it has been started
-- again (a mute ran out, or the player ended one). NULL, a ladder never started
-- again, counts from first_waiting_at, which stays what it was: how long the
-- table has waited.
--
-- A mute already running ends a week after this runs.
ALTER TABLE players ADD COLUMN muted_until TIMESTAMPTZ;
ALTER TABLE pending_notifications ADD COLUMN ladder_started_at TIMESTAMPTZ;

UPDATE players SET muted_until = now() + INTERVAL '7 days'
WHERE id IN (SELECT player_id FROM pending_notifications WHERE muted);

-- One step: a server on the old code fails loudly on this column until it is
-- replaced (DECISIONS, Hosting and operations).
-- squawk-ignore ban-drop-column
ALTER TABLE pending_notifications DROP COLUMN muted;
