-- 076_prologue_automatic_ranking.up.sql
-- Automatic Prologue ranking (house rule, DECISIONS "Simultaneous Prologue rounds"; then points,
-- RULINGS "Points replace the ANY bidding"). The book's step 6, where the top player orders the
-- players with nothing on a track, is gone, and so is every step where players ranked by hand:
-- the last claim of round 3 ranks everyone by points.
--
-- One thing follows, and it is all this migration does: points need to know how each held card
-- was got and by which claim.
--
--   player_cards.moved_by_take: the holder took the card's asset (FALSE: they made it). At two
--   players an asset taken in round 3 scores nothing for its taker, and only this tells a
--   round-3 take from a round-3 make (moved_round says the round, not the kind).
--
--   player_cards.moved_choice_id: the prologue_choices row of the claim that brought the card to
--   its holder. A peer's track is sealed per holder, and a take hands the card to a new holder
--   (claimApply.ts reads this to tell a take from the claimer's own echo).
--
-- A row from before this migration reads as a make by no known claim.
--
-- Games parked at a declare_X or place_set_asides_X step are not touched here: there is no screen
-- left to leave those steps by, and ranking needs Go, not SQL. The server's start-up settle
-- (handler.SettleParkedRankings) ranks each such game by points and moves it to the closing.
--
-- Both columns are defaulted or nullable, so the server still running during the deploy keeps
-- working.
--
-- Edited in place (never reached main): a database that ran the earlier draft keeps its old schema
-- at this same version and must be recreated. That draft also added
-- prologue_slot_anys.committed_track, which nothing reads now and which this one doesn't create.

ALTER TABLE player_cards
  ADD COLUMN moved_by_take BOOLEAN NOT NULL DEFAULT FALSE,
-- squawk-ignore adding-foreign-key-constraint -- deliberate: the new column is NULL for every row, so the scan is of a small table and the lock is held for a moment; a NOT VALID then VALIDATE pair would add a second step for nothing
  ADD COLUMN moved_choice_id BIGINT REFERENCES prologue_choices(id) ON DELETE SET NULL;
