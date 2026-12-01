-- 064_rankings_seen.down.sql
-- Drops the marker. Only safe paired with the code that predates it: that code
-- never reads the column and shows no podium dot, so nothing visible changes. The
-- code that came with 064 selects the column in GetLawsRumorsSeen, so running it
-- against a database this has been applied to breaks that read and with it the
-- Laws and Rumors dots (and /state's marker). Re-applying the up migration
-- backfills every player in a running game again.
ALTER TABLE player_laws_rumors_seen DROP COLUMN IF EXISTS rankings_seen_update;
