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
