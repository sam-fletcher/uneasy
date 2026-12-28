-- When a push last named a ping at this seat's table (owner, 2026-12-27:
-- DECISIONS, Notifications). Until the player has used the table since, or 24
-- hours have passed, a further ping there starts no push of its own. NULL: no
-- ping has been pushed for this seat.
--
-- It has a column of its own because post_mentions.announced_at is stamped for a
-- ping that was skipped or too old to send, too, so it can't say what was pushed.
ALTER TABLE players ADD COLUMN ping_pushed_at TIMESTAMPTZ;
