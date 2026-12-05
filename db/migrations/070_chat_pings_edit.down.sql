-- 070_chat_pings_edit.down.sql
-- Drops the ping bookkeeping and the three post columns. Voices, edit marks and
-- the ping lists are lost; the bodies keep their raw "<@p:12>" tokens. Only safe
-- paired with the code that predates 070, because the code that came with it
-- selects scene_posts.* into a struct that has these columns.
DROP TABLE IF EXISTS post_mentions;
ALTER TABLE scene_posts
  DROP COLUMN IF EXISTS mentioned_player_ids,
  DROP COLUMN IF EXISTS edited_at,
  DROP COLUMN IF EXISTS voice;
