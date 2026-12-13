-- 082_secret_revision.up.sql
-- Revising a secret (owner, 2026-12-12). A secret can be revised only by its
-- writer, while they still own the asset, while no other player can read it,
-- while the game is still on the row it was written on, and before the game
-- ends. The row it was written on is what this stores.
--
-- written_row is set by CreateSecret's INSERT: the asset's game's current_row,
-- with the lobby and the Prologue (row 0) counted as row 1.
--
-- Backfill: row 1 for the secrets of games still in the lobby, the Prologue or
-- row 1 of the Main Event. A live game's row only moves forward, so every one of
-- those was written before row 2: exact, not a guess. Every other existing
-- secret keeps NULL, which means it can't be revised.
ALTER TABLE secrets ADD COLUMN written_row SMALLINT;

UPDATE secrets s
SET written_row = 1
FROM assets a
JOIN games g ON g.id = a.game_id
WHERE s.asset_id = a.id
  AND (g.phase IN ('lobby', 'prologue') OR (g.phase = 'main_event' AND g.current_row = 1));

-- The rule, in one place: the UPDATE that revises a secret and the `revisable`
-- flag its writer is sent both read this, so they can't drift apart. "No other
-- player can read it" means no visibility row for anyone but the writer: an
-- owner who breaks their own asset is granted their own secrets, and that
-- doesn't lock them.
CREATE VIEW revisable_secrets AS
SELECT s.id
FROM secrets s
JOIN assets a ON a.id = s.asset_id
JOIN games g ON g.id = a.game_id
WHERE a.owner_id = s.author_id
  AND g.phase <> 'ended'
  AND s.written_row = GREATEST(g.current_row, 1)
  AND NOT EXISTS (
    SELECT 1 FROM secret_visibility v
    WHERE v.secret_id = s.id AND v.player_id <> s.author_id
  );
