-- A move the player may send twice (add a marginalia, write a secret, post in chat) lands once
-- when its copies carry the same request id.
--
-- Since a move now runs to its end when the player's connection drops, a player who sees an
-- error and taps again used to land it twice: the first copy had finished, the second made a
-- second row. The page sends an Idempotency-Key header (a uuid it makes at the first try and
-- keeps for that unsent draft). The route's transaction claims the id here before it counts,
-- checks or writes anything of the move's own (after the lock the route takes, where it takes
-- one), so:
--
--   * a copy that finds the id taken waits for the first copy's transaction (the primary key
--     makes it) and then answers with the row the first one made, announcing nothing;
--   * a first copy that fails rolls its claim back with everything else, so the retry runs
--     fresh and no id is burned by a refusal.
--
-- It is a table, not a column on each row type: those rows are sent to every player as JSON,
-- and other moves can claim an id the same way without a migration each. The key includes
-- the player, so a repeat can only ever find a row its own player made. row_id points into
-- the table `kind` names (no foreign key: it is one of several tables); those rows are never
-- deleted, and a player's claims go with the player (a game's own removal).
--
-- A claim is a few dozen bytes per move, a few rows per player a day, so nothing prunes them.
--
-- Additive: the down migration drops the table, which loses only the repeat guard. An old
-- server ignores the table and the header, so a double can still land while a deploy is
-- rolling.

CREATE TABLE move_requests (
  player_id  BIGINT      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  request_id UUID        NOT NULL,
  kind       TEXT        NOT NULL,
  row_id     BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, request_id)
);
