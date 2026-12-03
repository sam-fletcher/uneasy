-- The abandoned duplicates the up migration closed stay closed.
DROP INDEX IF EXISTS uq_one_open_shake_up_spend_per_game;
CREATE INDEX shake_up_spends_open_idx ON shake_up_spends (game_id)
  WHERE committed_at IS NULL AND abandoned_at IS NULL;
