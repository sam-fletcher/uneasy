-- 071_scene_situation.down.sql
-- Drops the situation column. Safe only with code that predates 071, which
-- never reads it; the situations themselves are lost.
ALTER TABLE scenes DROP COLUMN IF EXISTS situation;
