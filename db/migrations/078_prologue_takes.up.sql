-- 078_prologue_takes.up.sql
-- A player scores 5 on every track each time an asset is taken from them, and slots with no asset
-- score 16 or 8 (owner, 2026-12-11; RULINGS "Points replace the ANY bidding"). It replaces the 5 an
-- asset held used to cost, and leaves the standings at every round's end the same. Two facts follow.
--
--   1. Each take, with who it was taken from (prologue_takes). player_cards keeps only a card's
--      latest move, so a chain (A takes from B, then C takes it from A) loses B's take the moment C
--      makes the second one: nothing can rebuild the count afterwards, so each take is kept as it
--      happens. The row names no card and no track, so it reveals nothing a sealed peer hides.
--      Takes made before this migration are filled in below, once, from the log: every take posts an
--      asset.taken line whose system_data names both players (old_owner_id, new_owner_id), and a
--      Prologue take has no row number, so each link of a chain is there. This is the only time the
--      log is read for takes: from here on a claim writes the row itself.
--
--   2. The stored value of a slot with no asset: 16 when its card moved this round, 8 when the
--      claimer already held it (prologue_slot_anys.points; 11 and 3 until now). Existing rows are
--      converted, so every game in the Prologue scores under the new rule, and the CHECK narrows to
--      the two values. A server that still writes 3 or 11 would be refused by it: the owner accepted
--      that the old and new servers overlapping during the deploy is unlikely enough not to design
--      for (2026-12-11).
CREATE TABLE prologue_takes (
  id             BIGSERIAL   PRIMARY KEY,
  game_id        BIGINT      NOT NULL REFERENCES games(id)   ON DELETE CASCADE,
  from_player_id BIGINT      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  taker_id       BIGINT      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX prologue_takes_game_idx ON prologue_takes (game_id);

-- The backfill, for the games still in the Prologue (no later phase reads the takes). A post whose
-- players are no longer in that game is skipped rather than failing the migration.
INSERT INTO prologue_takes (game_id, from_player_id, taker_id, created_at)
SELECT sp.game_id,
       (sp.system_data->>'old_owner_id')::BIGINT,
       (sp.system_data->>'new_owner_id')::BIGINT,
       sp.created_at
FROM scene_posts sp
JOIN games g ON g.id = sp.game_id AND g.phase = 'prologue'
JOIN players pf ON pf.id = (sp.system_data->>'old_owner_id')::BIGINT AND pf.game_id = sp.game_id
JOIN players pt ON pt.id = (sp.system_data->>'new_owner_id')::BIGINT AND pt.game_id = sp.game_id
WHERE sp.system_code = 'asset.taken'
  AND sp.row_number IS NULL
  AND sp.system_data ? 'old_owner_id'
  AND sp.system_data ? 'new_owner_id'
ORDER BY sp.id;

-- squawk-ignore ban-drop-constraint -- replaced just below by one that accepts the converted values
ALTER TABLE prologue_slot_anys DROP CONSTRAINT prologue_slot_anys_points_check;
UPDATE prologue_slot_anys SET points = CASE points WHEN 11 THEN 16 WHEN 3 THEN 8 ELSE points END;
ALTER TABLE prologue_slot_anys
  ADD CONSTRAINT prologue_slot_anys_points_check CHECK (points IN (8, 16)) NOT VALID;
ALTER TABLE prologue_slot_anys VALIDATE CONSTRAINT prologue_slot_anys_points_check;
