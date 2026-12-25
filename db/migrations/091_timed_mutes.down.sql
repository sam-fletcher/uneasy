ALTER TABLE pending_notifications ADD COLUMN muted BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE pending_notifications pn SET muted = TRUE
FROM players p WHERE p.id = pn.player_id AND p.muted_until > now();
ALTER TABLE pending_notifications DROP COLUMN ladder_started_at;
ALTER TABLE players DROP COLUMN muted_until;
