-- 087_late_arrivals.up.sql
-- A newcomer Make Introductions' mar delays (book p.52) is due on a later row and
-- holds that row, as it opens, until their player finishes them. That is not a plan:
-- nobody prepared it, so no rule about plans applies to it and it takes no turn
-- (owner, 2026-12-23; RULINGS, Make Introductions). It used to be a second row in
-- `plans`, which let Make Demands aim at it and gave the row a turn it should not have.
--
-- player_id is whose newcomer it is: the introduction's preparer, who writes them.
-- Whose retinue they join is worked out as they arrive (AssetRecipientForPlan on
-- the introduction), never stored here. asset_id is NULL until they have arrived.
-- An asset is marked destroyed, never deleted, so a set asset_id stays set.
--
-- One per introduction: each of the mar's fates goes to one newcomer only.
CREATE TABLE late_arrivals (
  id             BIGSERIAL   PRIMARY KEY,
  game_id        BIGINT      NOT NULL REFERENCES games(id)   ON DELETE CASCADE,
  origin_plan_id BIGINT      NOT NULL UNIQUE REFERENCES plans(id) ON DELETE CASCADE,
  player_id      BIGINT      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  row_number     SMALLINT    NOT NULL CHECK (row_number BETWEEN 1 AND 13),
  name           TEXT        NOT NULL CHECK (name <> ''),
  asset_id       BIGINT      REFERENCES assets(id) ON DELETE CASCADE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX late_arrivals_game_idx ON late_arrivals (game_id, row_number);

-- An unfinished arrival stored the old way is dropped, not moved over: no production
-- game had one when this was written, so only a dev game can. Its plan is cancelled and
-- taken off the record, as a plan that falls through is. It is not deleted: that would
-- cascade to a demand aimed at it, and to that demand's roll. A plan whose saved state
-- is not JSON is left alone rather than stopping the server.
DO $$
DECLARE
  p       RECORD;
  delayed TEXT;
BEGIN
  FOR p IN
    SELECT id, resolution_data FROM plans
    WHERE plan_type = 'make_introductions' AND status IN ('pending', 'resolving')
  LOOP
    BEGIN
      delayed := p.resolution_data::jsonb #>> '{make_introductions,delayed_arrival}';
    EXCEPTION WHEN others THEN
      delayed := NULL;
    END;
    IF delayed = 'true' THEN
      UPDATE plans SET status = 'cancelled', row_number = NULL WHERE id = p.id;
    END IF;
  END LOOP;
END $$;
