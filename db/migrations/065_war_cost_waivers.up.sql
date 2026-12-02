-- 065_war_cost_waivers.up.sql
-- Marks a cost-of-battle payment whose waiver has been LOGGED, so the line posts once.
--
-- A payer who owns no live assets owes nothing (a payment waived: Make War's cost of
-- battle). That is never stored: every reader re-derives it from the payer's assets
-- (mwCostsForWar, handler/plan_make_war_costs.go), so a payer who later regains an asset
-- owes again, and no row here ever excuses anyone. This table records only that the log
-- line has been posted for a (war, row, payer, opponent) pair. PostWarCostWaiver claims
-- the pair and inserts the post in ONE statement, so a reader that finds a waiver either
-- posts the line and holds the claim, or does neither; two readers racing to the same
-- waiver cannot both post it, and a failed post cannot leave a claim with no line.
--
-- Only game_id references anything, and it takes the KEY SHARE lock every row in a game
-- takes. war_id, payer_id and opponent_id deliberately do NOT: a foreign key to wars needs
-- KEY SHARE on the war row, which the join's FOR UPDATE on that row conflicts with. A claim
-- written by a reader while a join, in its transaction, wrote the same one would then wait
-- on each other: the reader on the join's lock, the join on the reader's uncommitted claim.
-- That deadlock was real before the code stopped claiming inside a transaction (the join
-- and step 5 read the row state in theirs, and now log nothing there); with no foreign
-- key it cannot come back if a future transactional caller forgets. A claim row left by a
-- war that ended is harmless, and the game's cascade removes them all.
--
-- One-way door: nothing reads the table except the post-once claim, but once this has run
-- the database is at version 65 and a server that predates it refuses to start against it
-- ("no migration found for version 65"). Rolling back the code means running the down
-- migration first.
CREATE TABLE war_cost_waivers (
  game_id     BIGINT   NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  war_id      BIGINT   NOT NULL,
  row_number  SMALLINT NOT NULL,
  payer_id    BIGINT   NOT NULL,
  opponent_id BIGINT   NOT NULL,
  logged_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (war_id, row_number, payer_id, opponent_id)
);
