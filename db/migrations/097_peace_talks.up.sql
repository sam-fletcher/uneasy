-- Peace talks in rounds (RULINGS, Make War, "Peace is one price per player").
--
-- Additive, so the old server keeps working beside this schema: every new column has a
-- default or is NULL. An offer open when this runs goes on as a first offer where
-- everyone pays nothing (prices NULL), and an accept already cast in it (a yes vote with
-- no answer row) counts as an accept of that offer.
--
-- war_peace_votes now means "has said yes to the offer that stands": it is rebuilt when
-- the final offer is sent. war_peace_answers keeps each player's one answer to the first.

ALTER TABLE war_peace_proposals
  ADD COLUMN step TEXT NOT NULL DEFAULT 'answering'
    CHECK (step IN ('answering', 'revising', 'final')),
  -- The row the offer was made on: a proposer refused on a row pays on it.
  ADD COLUMN row_number SMALLINT,
  -- What each player pays, as game.PeacePrice JSON. terms and prices are the first offer.
  ADD COLUMN prices JSONB,
  ADD COLUMN final_terms TEXT,
  ADD COLUMN final_prices JSONB;

CREATE TABLE war_peace_answers (
  proposal_id BIGINT      NOT NULL REFERENCES war_peace_proposals(id) ON DELETE CASCADE,
  player_id   BIGINT      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  kind        TEXT        NOT NULL CHECK (kind IN ('accept', 'changes', 'refuse')),
  -- The prices suggested; only a 'changes' answer has its own.
  prices      JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (proposal_id, player_id)
);
