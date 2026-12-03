-- Back to one-token-at-a-time reactions. The picks and rounds are dropped, so a spend open
-- when this runs starts its reaction again with every pass cleared. The adjustments table comes
-- back empty: extra is turned into one +1 row per token above the base, attributed to the
-- spender (the spend's own player), which keeps final_cost = base_cost + SUM(adjustment) true
-- for the spends that already exist.
DROP TABLE shake_up_rounds;
DROP TABLE shake_up_picks;

CREATE TABLE shake_up_cost_adjustments (
  id         BIGSERIAL PRIMARY KEY,
  spend_id   BIGINT      NOT NULL REFERENCES shake_up_spends(id) ON DELETE CASCADE,
  player_id  BIGINT      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  adjustment SMALLINT    NOT NULL CHECK (adjustment IN (-1, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX shake_up_cost_adjustments_spend_idx ON shake_up_cost_adjustments (spend_id);

INSERT INTO shake_up_cost_adjustments (spend_id, player_id, adjustment)
SELECT s.id, s.player_id, 1
FROM shake_up_spends s, generate_series(1, s.extra);

CREATE TABLE shake_up_spend_passes (
  id         BIGSERIAL PRIMARY KEY,
  spend_id   BIGINT      NOT NULL REFERENCES shake_up_spends(id) ON DELETE CASCADE,
  player_id  BIGINT      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (spend_id, player_id)
);
CREATE INDEX shake_up_spend_passes_spend_idx ON shake_up_spend_passes (spend_id);

ALTER TABLE shake_up_spends DROP COLUMN extra, DROP COLUMN round;
