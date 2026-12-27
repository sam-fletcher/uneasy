-- Claims on a request id: see migration 084.

-- name: ClaimMoveRequest :execrows
-- 1 when the id was free and is now this transaction's. 0 when another copy holds it: the
-- insert first waits for that copy's transaction, so by then it has committed (or rolled back,
-- and then this insert succeeds instead).
INSERT INTO move_requests (player_id, request_id, kind)
VALUES ($1, $2, $3)
ON CONFLICT DO NOTHING;

-- name: GetMoveRequest :one
SELECT kind, row_id FROM move_requests WHERE player_id = $1 AND request_id = $2;

-- name: SetMoveRequestRow :exec
UPDATE move_requests SET row_id = $3 WHERE player_id = $1 AND request_id = $2;

-- name: ListPostRequestIDs :many
-- The request ids a player's posts were sent with, for the posts of a chat list that are theirs:
-- the page matches them to the messages it is still sending (handler/chat_post.go). Found by
-- the primary key's player_id, so it reads only that player's own claims.
SELECT row_id, request_id FROM move_requests
WHERE player_id = sqlc.arg(player_id)::BIGINT AND kind = 'post' AND row_id = ANY(sqlc.arg(post_ids)::BIGINT[]);

-- The same three for a move made before there is a player (migration 089): feedback and a
-- new table, claimed by account.

-- name: ClaimAccountMoveRequest :execrows
INSERT INTO account_move_requests (account_id, request_id, kind)
VALUES ($1, $2, $3)
ON CONFLICT DO NOTHING;

-- name: GetAccountMoveRequest :one
SELECT kind, row_id FROM account_move_requests WHERE account_id = $1 AND request_id = $2;

-- name: SetAccountMoveRequestRow :exec
UPDATE account_move_requests SET row_id = $3 WHERE account_id = $1 AND request_id = $2;
