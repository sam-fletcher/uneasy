-- Which player has seen which roll's dice (owner, 2026-12-27: DECISIONS "The
-- roll's sheet"). One row for each pair, not a "last seen" number like the Laws
-- and Tones markers (058, 068): opening the newest roll must leave an older one
-- unseen.
--
-- It starts empty, so every resolved roll reads as unseen. Nothing shows that
-- yet. The migration that marks old rolls seen belongs to the change that ships
-- the sheet: a mark made here would miss every roll resolved between the two
-- deploys.
--
-- One-way door: the down migration drops the table, and who had seen which roll
-- cannot be worked out again. It is safe only with code that no longer reads or
-- writes it.

CREATE TABLE player_roll_seen (
  player_id BIGINT NOT NULL REFERENCES players(id)    ON DELETE CASCADE,
  roll_id   BIGINT NOT NULL REFERENCES dice_rolls(id) ON DELETE CASCADE,
  PRIMARY KEY (player_id, roll_id)
);

-- The primary key starts with the player, so without this a deleted roll (a
-- deleted game) would scan the table.
CREATE INDEX player_roll_seen_roll_id_idx ON player_roll_seen (roll_id);
