-- 069_asset_news.up.sql
-- The blue "new" dot on changed assets (owner, 2026-12-05): a player's chip, the
-- shut asset card and the changed line inside it carry the dot when an asset
-- changed since that player looked. What counts: a marginalia added, a marginalia
-- torn (the tear that destroys the asset included), a secret the player can newly
-- read, and an asset newly in a retinue (created, taken, introduced). Never the
-- player's own change. Three parts:
--
--   1. asset_news, one row per change, append-only. `id` orders the changes, so
--      a marker is "the newest change I have looked at", the shape the Laws,
--      Rumors and Tones markers have (058, 068). A row is news to every player
--      but its `actor_id`, or, when `for_player_id` is set, to that one player
--      only: a learned secret is news to the one who learned it and to nobody
--      else. Nothing here is ever sent to another player: the viewer's own rows
--      are selected by the viewer's id, and `actor_id` itself is never selected
--      into a response (who tore a note is public in the log; who learned a
--      secret is public only as far as secret.visibility_grant already says).
--      No secret text is stored: a row names a secret by id.
--
--   2. player_asset_seen, per player per asset: the newest change the player has
--      seen on that card. Opening the card moves it.
--
--   3. player_retinue_seen, per player per retinue (its owner): the newest change
--      the player had when they last opened that retinue. Opening the retinue
--      clears its chip's dot while each card keeps its own (the ruling's "as the
--      Public Record tab clears when its sub-tab opens while each new law keeps
--      its own"), so the chip needs a marker of its own.
--
-- Changes made before the Main Event light nothing: the writes (handler/
-- asset_news.go and the two secret-visibility queries) record a row only while
-- the game is in the Main Event or the Shake-Up. Otherwise every asset and note
-- made in the Prologue would light every card at the start of the Main Event.
--
-- Backfill: none. Every game in progress starts with no news and every marker at
-- 0, so nothing lights on deploy; the first change after it does.
--
-- One-way door: the down migration drops the three tables. Dropping them only
-- costs dots, but the code that came with this reads and writes them, so the
-- down migration is safe only paired with code that predates it.

CREATE TABLE asset_news (
  id            BIGSERIAL   PRIMARY KEY,
  game_id       BIGINT      NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  asset_id      BIGINT      NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  kind          TEXT        NOT NULL CHECK (kind IN ('arrived', 'note_added', 'note_torn', 'secret_learned')),
  -- The line that changed: the note for note_added / note_torn (NULL for the
  -- break that destroys a blank asset, which has no note), the secret for
  -- secret_learned.
  marginalia_id BIGINT      REFERENCES marginalia(id) ON DELETE CASCADE,
  secret_id     BIGINT      REFERENCES secrets(id) ON DELETE CASCADE,
  -- Whose change it is: never news to them. NULL when nobody's (a timer).
  actor_id      BIGINT      REFERENCES players(id) ON DELETE CASCADE,
  -- Set for a learned secret: news to this player only.
  for_player_id BIGINT      REFERENCES players(id) ON DELETE CASCADE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((kind = 'secret_learned') = (secret_id IS NOT NULL AND for_player_id IS NOT NULL))
);

CREATE INDEX asset_news_game_id_idx ON asset_news (game_id, id);
CREATE INDEX asset_news_asset_id_idx ON asset_news (asset_id, id);

CREATE TABLE player_asset_seen (
  player_id    BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  asset_id     BIGINT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  seen_news_id BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, asset_id)
);

CREATE TABLE player_retinue_seen (
  player_id    BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  owner_id     BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  seen_news_id BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, owner_id)
);
