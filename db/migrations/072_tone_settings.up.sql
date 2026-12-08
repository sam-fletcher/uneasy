-- 072_tone_settings.up.sql
-- Each player keeps their own setting for each tone, and the tile shows the
-- strictest of them (owner, 2026-12-07: "Anyone can raise a tone; only the
-- player who raised it can lower it"). Before this a tone was one shared
-- status anyone could change, and playtesters wiped each other's choices.
--
-- tone_topics.status stays and now means the TILE: the strictest setting held
-- by anyone, kept in step by every write (handler/tone.go). So everything that
-- reads a tone's status (the locked list, the Tones count, scene ideas, the
-- blue dot's rev) keeps reading it unchanged.
--
-- A player's own setting is stored for them alone. No response ever carries
-- another player's row: a viewer is sent the tile, their own setting and their
-- floor (the strictest of everyone else's), nothing more. That, not the lack of
-- a player column, is what keeps "no one is told who set what" true.
--
--   Order, lowest to highest: default (No opinion) < include < avoid_detail <
--   never. tone_rank() is that order, written once so the queries can't drift.
--
-- Backfill (the owner's call, 2026-12-07: keep old tones as a floor if it's
-- cheap): a tone already set in a game still in the lobby or the prologue has a
-- status and no player. It is copied into EVERY seated player's own setting, so
-- no one player can lower it alone and it drops only once every holder has come
-- back down. Locked games are left alone: they show only the tile, which does
-- not change. `rev` is not touched, or every player's Tones dot would light on
-- deploy.
--
-- Deploy window: a tab or server still on the old code writes tone_topics.status
-- directly, skipping these rows. The next new write recomputes the tile from
-- the rows and may lower it again. It lasts seconds, in a phase where tones are
-- still open.
--
-- One-way door: the down migration drops every player's own settings. The tiles
-- keep their status, so only the memory of who holds what is lost; paired with
-- the code that predates this, tones go back to being shared and lowerable.

CREATE FUNCTION tone_rank(s TEXT) RETURNS INT
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT CASE s WHEN 'include' THEN 1 WHEN 'avoid_detail' THEN 2 WHEN 'never' THEN 3 ELSE 0 END
$$;

CREATE TABLE tone_settings (
  topic_id  BIGINT NOT NULL REFERENCES tone_topics(id) ON DELETE CASCADE,
  player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  status    TEXT   NOT NULL CHECK (status IN ('default','include','avoid_detail','never')),
  PRIMARY KEY (topic_id, player_id)
);

INSERT INTO tone_settings (topic_id, player_id, status)
SELECT t.id, p.id, t.status
FROM tone_topics t
JOIN games g ON g.id = t.game_id
JOIN players p ON p.game_id = t.game_id
WHERE t.status <> 'default'
  AND g.phase IN ('lobby', 'prologue');
