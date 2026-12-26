-- One mute for every table (owner, 2026-12-25: DECISIONS "Quieter reminders").
-- accounts.muted_until is its end, NULL for none. A seat is quiet until the
-- later of this and its own players.muted_until.
--
-- The reminder check never clears it: one that has run out stays as a past date
-- until the player's next move or Unmute (handler/mute.go).
ALTER TABLE accounts ADD COLUMN muted_until TIMESTAMPTZ;
