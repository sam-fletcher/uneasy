-- 078_prologue_scores.up.sql
-- Points rank the Prologue (RULINGS, "Points replace the ANY bidding"). When the last claim of
-- round 3 writes the rankings, it also keeps what each player scored on each track. The closing's
-- board shows those numbers and its tie line says who is level, and by then the assets' card links
-- are cleared and the cards alone can't say which asset a tile gave, so the totals can't be rebuilt.
--
-- Written once, by the claim that ends round 3 (or by the start-up settle of a game that was parked
-- mid-ranking). Nothing else reads or writes it, so the server still running during a deploy keeps
-- working: it never touches the table.

CREATE TABLE prologue_scores (
  game_id   BIGINT   NOT NULL REFERENCES games(id)   ON DELETE CASCADE,
  player_id BIGINT   NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  track     TEXT     NOT NULL CHECK (track IN ('power', 'knowledge', 'esteem')),
  -- Raw points, which can be negative. The screens add 100 so nobody reads a minus sign.
  points    SMALLINT NOT NULL,
  PRIMARY KEY (game_id, player_id, track)
);
