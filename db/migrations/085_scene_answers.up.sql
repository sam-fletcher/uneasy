-- A turn scene waits on everyone in it (owner, 2026-12-22, DECISIONS "Who the
-- scene waits on"). Additive only: the old server keeps serving while this runs.

-- One row per player per scene, made by their first press or mention: speaking
-- in character deletes it, and claiming a character clears its answer.
CREATE TABLE scene_answers (
  scene_id  BIGINT  NOT NULL REFERENCES scenes(id)  ON DELETE CASCADE,
  player_id BIGINT  NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  -- Which button they have pressed; NULL once undone or cleared by a mention.
  answer    TEXT    CHECK (answer IN ('nothing_to_add', 'sit_out')),
  -- An @-mention since they last spoke: it puts the last speaker back among
  -- those waited on. A press leaves it alone, so undoing the press waits on them again.
  called    BOOLEAN NOT NULL DEFAULT FALSE,
  -- They have pressed a button since they last spoke, undone or not: the wait
  -- they are in didn't begin with the scene.
  pressed   BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (scene_id, player_id)
);
CREATE INDEX scene_answers_player ON scene_answers(player_id);

-- "Who last spoke in character, and each player's last such post": read on
-- every row state of a turn scene.
CREATE INDEX scene_posts_in_character
  ON scene_posts(scene_id, author_id, id) WHERE speaking_as_asset_id IS NOT NULL;

-- What the reminder check knows about a scene wait. None has a foreign key:
-- scene_id and scene_spoke_post_id are only compared with the current ones.
--   scene_id, scene_spoke_post_id: the scene and the player's last in-character
--     post when the ladder began; a difference starts it afresh.
--   scene_opening: the wait began with the scene (its first reminder says so).
--   scene_waiting: the wait as of the last check is that scene.
ALTER TABLE pending_notifications
  ADD COLUMN scene_id            BIGINT,
  ADD COLUMN scene_spoke_post_id BIGINT,
  ADD COLUMN scene_opening       BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN scene_waiting       BOOLEAN NOT NULL DEFAULT FALSE;
