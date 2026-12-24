-- 088_drop_cadence_and_prologue_hearts.down.sql
-- Puts back the shapes the latest schema had: the column as 048 and 080 left it, and both Prologue tables
-- as 024 made them, with the ON DELETE CASCADE foreign keys 039 and 041 gave them. The tables come back
-- empty. The column is refilled in step with notifications_on (24 = on, NULL = off, as 080 kept it), so an
-- older server reads the same switch the ladder does.

ALTER TABLE accounts
  ADD COLUMN notify_cadence_hours SMALLINT DEFAULT 24
    CHECK (notify_cadence_hours IN (1, 3, 8, 24, 72));

UPDATE accounts SET notify_cadence_hours = NULL WHERE NOT notifications_on;

CREATE TABLE prologue_committed_hearts (
  id          BIGSERIAL PRIMARY KEY,
  game_id     BIGINT      NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  player_id   BIGINT      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  track       TEXT        NOT NULL CHECK (track IN ('power','knowledge','esteem')),
  card_id     BIGINT      NOT NULL REFERENCES player_cards(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- A given card can be committed to at most one track at a time.
  UNIQUE (game_id, card_id)
);

CREATE INDEX prologue_committed_hearts_player_track_idx
  ON prologue_committed_hearts (game_id, player_id, track);

CREATE TABLE prologue_track_done (
  id          BIGSERIAL PRIMARY KEY,
  game_id     BIGINT      NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  player_id   BIGINT      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  track       TEXT        NOT NULL CHECK (track IN ('power','knowledge','esteem')),
  done        BOOLEAN     NOT NULL DEFAULT FALSE,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (game_id, player_id, track)
);
