-- 076_prologue_automatic_ranking.up.sql
-- Automatic Prologue ranking (house rule, DECISIONS "Simultaneous Prologue rounds"; then points,
-- RULINGS "Points replace the ANY bidding"). The book's step 6, where the top player orders the
-- players with nothing on a track, is gone, and so is every step where players ranked by hand:
-- the last claim of round 3 ranks everyone by points.
--
-- Two things follow, and they are all this migration does. Points need to know how each held card
-- was got and by which claim, and the closing needs what each player scored.
--
--   player_cards.moved_by_take: the holder took the card's asset (FALSE: they made it). At two
--   players an asset taken in round 3 scores nothing for its taker, and only this tells a
--   round-3 take from a round-3 make (moved_round says the round, not the kind).
--
--   player_cards.moved_choice_id: the prologue_choices row of the claim that brought the card to
--   its holder. A peer's track is sealed per holder, and a take hands the card to a new holder
--   (claimApply.ts reads this to tell a take from the claimer's own echo).
--
--   prologue_scores: what each player scored on each track, written once with the rankings by the
--   claim that ends round 3 (or by the start-up settle of a game parked mid-ranking). The closing's
--   board shows the numbers and its tie line says who is level. They are kept, not rebuilt, because
--   they are the Prologue's final word: the Main Event changes the assets they were counted from.
--   Nothing else reads or writes it, so the server still running during the deploy never touches it.
--
-- A card row from before this migration reads as a make by no known claim.
--
-- Games parked at a declare_X or place_set_asides_X step are not touched here: there is no screen
-- left to leave those steps by, and ranking needs Go, not SQL. The server's start-up settle
-- (handler.SettleParkedRankings) ranks each such game by points and moves it to the closing.
--
-- Both columns are defaulted or nullable and the table is new, so the server still running during the
-- deploy keeps working.
--
-- Edited in place (never reached main): a database that ran the earlier draft (or the 078 that held prologue_scores) keeps its old schema
-- at this same version and must be recreated. That draft also added
-- prologue_slot_anys.committed_track, which nothing reads now and which this one doesn't create.

ALTER TABLE player_cards
  ADD COLUMN moved_by_take BOOLEAN NOT NULL DEFAULT FALSE,
-- squawk-ignore adding-foreign-key-constraint -- deliberate: the new column is NULL for every row, so the scan is of a small table and the lock is held for a moment; a NOT VALID then VALIDATE pair would add a second step for nothing
  ADD COLUMN moved_choice_id BIGINT REFERENCES prologue_choices(id) ON DELETE SET NULL;

CREATE TABLE prologue_scores (
  game_id   BIGINT   NOT NULL REFERENCES games(id)   ON DELETE CASCADE,
  player_id BIGINT   NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  track     TEXT     NOT NULL CHECK (track IN ('power', 'knowledge', 'esteem')),
  -- Raw points, which can be negative. The screens add 100 so nobody reads a minus sign.
  points    SMALLINT NOT NULL,
  PRIMARY KEY (game_id, player_id, track)
);
