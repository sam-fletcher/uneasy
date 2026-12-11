-- 076_prologue_automatic_ranking.down.sql
-- Forgets how each card was got.
ALTER TABLE player_cards DROP COLUMN IF EXISTS moved_choice_id;
ALTER TABLE player_cards DROP COLUMN IF EXISTS moved_by_take;
