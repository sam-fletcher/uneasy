ALTER TABLE pending_notifications
  DROP COLUMN scene_waiting,
  DROP COLUMN scene_opening,
  DROP COLUMN scene_spoke_post_id,
  DROP COLUMN scene_id;
DROP INDEX scene_posts_in_character;
DROP TABLE scene_answers;
