-- 072_tone_settings.down.sql
-- Drops every player's own tone setting. The tiles (tone_topics.status) keep
-- their status. Safe only with code that predates 072, which never reads the
-- table and treats the tile as one shared status.
DROP TABLE IF EXISTS tone_settings;
DROP FUNCTION IF EXISTS tone_rank(TEXT);
