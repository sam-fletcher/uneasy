-- 076_prologue_automatic_ranking.down.sql
-- Forgets how each card was got and which track each no-asset rank was placed on. The
-- games moved back from place_set_asides_X stay at declare_X (a state the old code also
-- understands).
ALTER TABLE prologue_slot_anys DROP COLUMN IF EXISTS committed_track;
ALTER TABLE player_cards DROP COLUMN IF EXISTS moved_choice_id;
ALTER TABLE player_cards DROP COLUMN IF EXISTS moved_by_take;
