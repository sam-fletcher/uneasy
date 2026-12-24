-- 086_chat_revision.up.sql
-- Editing and deleting a chat message by row (owner, 2026-12-23; DECISIONS
-- "Editing a chat message"). A player may edit or delete their own message
-- until the next row begins, and may always edit their latest one.
--
-- chat_window is the window a message was written in, stamped by
-- CreatePlayerMessage's INSERT. It is not row_number, which marks a post as not
-- a chat message at all. NULL means "no window": the message can't be deleted
-- and can be edited only as its author's latest. A server from before this
-- migration inserts without it, which is what posts written mid-deploy get.
--
-- deleted_at marks a deleted message. The row stays (read markers, `around`
-- paging and reconnect catch-up all need it) with its words blanked, and the
-- CHECK keeps them blank: during the deploy the old server's edit, which knows
-- nothing of deleted_at, is refused by it rather than writing words back. It is
-- NOT VALID, which still checks every later write but scans nothing: every row
-- that exists already passes, deleted_at being new.
ALTER TABLE scene_posts
  ADD COLUMN chat_window SMALLINT,
  ADD COLUMN deleted_at  TIMESTAMPTZ,
  ADD CONSTRAINT scene_posts_deleted_blank_chk CHECK (deleted_at IS NULL OR body = '') NOT VALID;

-- The one definition of the window a game is in now: the stamp, the edit and the
-- delete all read this. The lobby and the Prologue (row 0) count as Row 1, the
-- Shake-Up is one window (14, past the last row), and what is written after the
-- game ends has a window of its own, so messages from before the end lock then.
-- The client mirrors it in chatWindowOf (frontend/src/lib/chatEdit.ts).
CREATE VIEW game_chat_windows AS
SELECT g.id AS game_id,
       (CASE g.phase
          WHEN 'ended'    THEN 15
          WHEN 'shake_up' THEN 14
          ELSE GREATEST(g.current_row, 1)
        END)::SMALLINT AS chat_window
FROM games g;

-- Backfill: window 1 for the chat messages of games still in the lobby, the
-- Prologue or row 1 of the Main Event. A live game's row only moves forward, so
-- every one of those was written before row 2: exact, not a guess (as 082 did
-- for secrets). Every other existing message keeps NULL.
UPDATE scene_posts sp
SET chat_window = 1
FROM games g
WHERE g.id = sp.game_id
  AND sp.author_id IS NOT NULL
  AND sp.plan_id IS NULL
  AND sp.row_number IS NULL
  AND (g.phase IN ('lobby', 'prologue') OR (g.phase = 'main_event' AND g.current_row = 1));
