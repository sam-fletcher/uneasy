-- 075_prologue_make_take_any.up.sql
-- Make, take or ANY (house rule, DECISIONS "Simultaneous Prologue rounds"). Each card
-- on a claimed tile now does one of three things, and which depends on whether the
-- card has already moved this round. That needs two things the app never kept:
--
--   1. The round a card last changed hands in, made or taken
--      (player_cards.moved_round). A card made in round 1 may be taken in round 2,
--      once; an asset made or moved in the open round is out of reach until the
--      next. A row that exists before this migration has no round: NULL reads as
--      "an earlier round", which is exactly how the old code treated every held
--      card (always takeable), so a game parked mid-Prologue plays on as it was.
--
--   2. The ANYs each player holds (prologue_slot_anys): a card slot that could
--      neither make nor take, kept as a wild rank with no asset. One row per slot,
--      with the round and the tile it came from, and the card, so the ranking
--      can read them. Nothing reads the table yet; the claim writes it. (Named
--      "slot ANYs" because the code already calls a heart card an "ANY card".)
--
-- Additive only: a nullable column and a new table, so the server still running
-- during the deploy keeps working. It never writes moved_round (every card it
-- makes or takes reads as takeable, as before) and never writes an ANY.

ALTER TABLE player_cards ADD COLUMN moved_round SMALLINT;

CREATE TABLE prologue_slot_anys (
  id          BIGSERIAL   PRIMARY KEY,
  game_id     BIGINT      NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  player_id   BIGINT      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  round       SMALLINT    NOT NULL CHECK (round BETWEEN 1 AND 3),
  sheet_type  TEXT        NOT NULL,
  tile_id     TEXT        NOT NULL,
  card_suit   TEXT        NOT NULL CHECK (card_suit IN ('C','D','S','H')),
  card_value  TEXT        NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- A tile is claimed once, so a tile's card gives at most one ANY.
  UNIQUE (game_id, sheet_type, tile_id, card_suit, card_value)
);

CREATE INDEX prologue_slot_anys_player_idx
  ON prologue_slot_anys (game_id, player_id);
