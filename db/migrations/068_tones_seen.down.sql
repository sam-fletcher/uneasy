-- 068_tones_seen.down.sql
-- Drops the marker, the revisions and the sequence. Only safe paired with the
-- code that predates 068: the code that came with it selects both columns, so
-- running it against a database this has been applied to breaks the topic list
-- and every read of the seen markers (Laws, Rumors, podium and Tones dots, and
-- /state's marker). Re-applying the up migration leaves every topic at rev 0 and
-- every marker at 0, so no dot lights.
ALTER TABLE player_laws_rumors_seen DROP COLUMN IF EXISTS tones_seen_rev;
ALTER TABLE tone_topics DROP COLUMN IF EXISTS rev;
DROP SEQUENCE IF EXISTS tone_rev_seq;
