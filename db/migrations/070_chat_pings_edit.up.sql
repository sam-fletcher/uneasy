-- 070_chat_pings_edit.up.sql
-- Server half of three chat features the owner ruled on 2026-12-05 (design
-- board "Chat pings and editing"; DECISIONS "Chat and the action log"):
-- @mentions (pings), a peer's Says/Does voice, and editing your latest message.
--
-- Three columns on scene_posts, so every endpoint and broadcast that already
-- serialises a scene_posts row (list, create, the WebSocket event) carries them
-- with no wrapping:
--
--   voice                 'says' | 'does' for a post written as a peer, NULL for
--                         table-talk and for every post that exists today (the
--                         client shows those as it always has). The quotes of a
--                         Says are added at render time, never stored.
--   edited_at             set by an edit; NULL = never edited. No history is kept.
--   mentioned_player_ids  the players the post pinged, one entry each. A peer
--                         token in the body resolves to whoever can speak for
--                         that peer when the post is written or edited, so this
--                         is the answer, not the tokens. DEFAULT '{}' keeps old
--                         rows and a server that predates this working.
--
-- post_mentions is the reminder's bookkeeping, one row per (post, recipient):
-- a ping reminds ONCE, at the recipient's own cadence, so the tick needs to know
-- which are still waiting (announced_at IS NULL) and when each was written
-- (created_at). Kept apart from pending_notifications on purpose: that table is
-- one repeating timer per waiting player, and a ping is neither repeating nor a
-- wait. Rows go with their post (ON DELETE CASCADE, which is also how a deleted
-- game cleans up) and with their player (migration-041 invariant).
--
-- Deploy: only adds nullable or defaulted columns and a table, so the previous
-- server keeps working while this runs. A tab still on old client code shows a
-- raw "<@p:12>" in a body until it reloads.

ALTER TABLE scene_posts
  ADD COLUMN voice TEXT CHECK (voice IN ('says', 'does')),
  ADD COLUMN edited_at TIMESTAMPTZ,
  ADD COLUMN mentioned_player_ids BIGINT[] NOT NULL DEFAULT '{}';

CREATE TABLE post_mentions (
  post_id      BIGINT      NOT NULL REFERENCES scene_posts(id) ON DELETE CASCADE,
  player_id    BIGINT      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  announced_at TIMESTAMPTZ,
  PRIMARY KEY (post_id, player_id)
);

-- The tick only ever looks at rows nobody has been told about yet.
CREATE INDEX post_mentions_unannounced ON post_mentions (created_at)
  WHERE announced_at IS NULL;
-- Deleting a player cascades through here by player_id.
CREATE INDEX post_mentions_player ON post_mentions (player_id);
