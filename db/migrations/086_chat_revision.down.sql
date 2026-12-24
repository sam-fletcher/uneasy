DROP VIEW IF EXISTS game_chat_windows;
ALTER TABLE scene_posts
  DROP COLUMN IF EXISTS chat_window,
  DROP COLUMN IF EXISTS deleted_at;
