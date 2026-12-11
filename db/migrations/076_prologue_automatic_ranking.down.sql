-- 076_prologue_automatic_ranking.down.sql
-- Forgets how each card was got, and the scores.
DROP TABLE IF EXISTS prologue_scores;
ALTER TABLE player_cards DROP COLUMN IF EXISTS moved_choice_id;
ALTER TABLE player_cards DROP COLUMN IF EXISTS moved_by_take;
