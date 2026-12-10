-- 076_prologue_automatic_ranking.up.sql
-- Automatic Prologue ranking (house rule, DECISIONS "Simultaneous Prologue rounds").
-- The book's step 6, where the top player orders the players with nothing on a track,
-- is gone: those players are tied at zero and the tie ladder places them. Three things
-- follow.
--
--   1. The ladder reads how each held card was got and when. "Makes beat takes" needs to
--      know whether the holder made the card's asset or took it, and "earliest claim"
--      needs the claim that brought the card to its holder:
--      player_cards.moved_by_take and player_cards.moved_choice_id (the prologue_choices
--      row of that claim). A row from before this migration reads as a make by no known
--      claim, which sorts first and loses nothing it did not already lack.
--
--   2. A no-asset rank joins the hearts, so a player can put it on a track:
--      prologue_slot_anys.committed_track, the track it was placed on (NULL = in hand),
--      the way prologue_committed_hearts records a heart.
--
--   3. A game parked at a place_set_asides_X step has no screen left to leave it by. It
--      moves back to declare_X, and X's partial rankings are cleared, because X resolves
--      again from there and writes them whole. The CHECK on prologue_ranking_step keeps
--      the old values (a wider set is harmless), so the move is the only write.
--
-- The column additions are nullable or defaulted, so the server still running during the
-- deploy keeps working.

ALTER TABLE player_cards
  ADD COLUMN moved_by_take BOOLEAN NOT NULL DEFAULT FALSE,
-- squawk-ignore adding-foreign-key-constraint -- deliberate: the new column is NULL for every row, so the scan is of a small table and the lock is held for a moment; a NOT VALID then VALIDATE pair would add a second step for nothing
  ADD COLUMN moved_choice_id BIGINT REFERENCES prologue_choices(id) ON DELETE SET NULL;

ALTER TABLE prologue_slot_anys
  ADD COLUMN committed_track TEXT
    CHECK (committed_track IN ('power', 'knowledge', 'esteem'));

DELETE FROM rankings r
  USING games g
  WHERE r.game_id = g.id
    AND g.prologue_ranking_step = 'place_set_asides_' || r.category::text;

UPDATE games
  SET prologue_ranking_step = replace(prologue_ranking_step, 'place_set_asides_', 'declare_')
  WHERE prologue_ranking_step LIKE 'place_set_asides_%';
