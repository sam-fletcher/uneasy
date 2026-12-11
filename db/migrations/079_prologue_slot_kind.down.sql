-- 079_prologue_slot_kind.down.sql
-- The kinds go back to the scores they were worth when this migration ran (moved 16, held 8), under
-- the CHECK 078 left. A retune made since is not recoverable: the rows kept only the kind.
ALTER TABLE prologue_slot_anys ADD COLUMN points SMALLINT;
UPDATE prologue_slot_anys SET points = CASE kind WHEN 'moved' THEN 16 WHEN 'held' THEN 8 END;
ALTER TABLE prologue_slot_anys
  ADD CONSTRAINT prologue_slot_anys_points_check CHECK (points IN (8, 16)) NOT VALID;
ALTER TABLE prologue_slot_anys VALIDATE CONSTRAINT prologue_slot_anys_points_check;
ALTER TABLE prologue_slot_anys DROP COLUMN kind;
