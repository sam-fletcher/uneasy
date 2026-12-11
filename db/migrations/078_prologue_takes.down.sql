-- 078_prologue_takes.down.sql
-- The new values go back to the old ones (16 to 11, 8 to 3) with the old CHECK.
ALTER TABLE prologue_slot_anys DROP CONSTRAINT prologue_slot_anys_points_check;
UPDATE prologue_slot_anys SET points = CASE points WHEN 16 THEN 11 WHEN 8 THEN 3 ELSE points END;
ALTER TABLE prologue_slot_anys
  ADD CONSTRAINT prologue_slot_anys_points_check CHECK (points IN (3, 11)) NOT VALID;
ALTER TABLE prologue_slot_anys VALIDATE CONSTRAINT prologue_slot_anys_points_check;
DROP TABLE IF EXISTS prologue_takes;
