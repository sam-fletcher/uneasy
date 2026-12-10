-- 075_prologue_make_take_any.down.sql
-- Forgets which round each card moved in and the ANYs: a card reads as takeable
-- again, as before the rule.
DROP TABLE IF EXISTS prologue_slot_anys;
ALTER TABLE player_cards DROP COLUMN IF EXISTS moved_round;
