-- 089_account_move_requests.up.sql
-- A move made before there is a player lands once too: sending feedback and creating a
-- table. move_requests (084) keys a claim by player, and neither has one, so these are
-- claimed by account here, under the same rules (handler/move_requests.go): the route
-- claims the request's id in its transaction first, a second copy waits for the first and
-- answers with the row it made, and a first copy that fails rolls its claim back.
--
-- A table of its own, not a nullable player_id on move_requests (it is half of that
-- table's primary key), nor a column on games or feedback_submissions (a game's row is
-- sent to every player as JSON).
--
-- row_id points into the table `kind` names (feedback_submissions or games; no foreign
-- key). A claim goes with its account, not with its game: a game can be deleted, and the
-- route answers a repeat of one as gone.
--
-- Additive: the down migration drops the table, which loses only the repeat guard. An old
-- server ignores the table and the header, so a double can still land while a deploy is
-- rolling.

CREATE TABLE account_move_requests (
  account_id BIGINT      NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  request_id UUID        NOT NULL,
  kind       TEXT        NOT NULL,
  row_id     BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, request_id)
);
