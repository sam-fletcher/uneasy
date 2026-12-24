-- sqlc queries for late arrivals: the newcomers Make Introductions' mar delays (p.52).

-- name: CreateLateArrival :one
INSERT INTO late_arrivals (game_id, origin_plan_id, player_id, row_number, name)
VALUES ($1, $2, $3, $4, $5)
RETURNING *;

-- name: GetLateArrival :one
SELECT * FROM late_arrivals WHERE id = $1;

-- name: LockLateArrival :one
-- The arrival's move decides on this row: a second tap waits here, then sees the
-- newcomer has arrived.
SELECT * FROM late_arrivals WHERE id = $1 FOR NO KEY UPDATE;

-- name: ListLateArrivalsByGame :many
SELECT * FROM late_arrivals WHERE game_id = $1
ORDER BY row_number, id;

-- name: ListDueLateArrivals :many
-- The newcomers who hold the row, in the order they are settled: the one delayed first
-- goes first. A row behind the current one counts too. Play never leaves one there,
-- but a dev jump can, and they then turn up late instead of never.
SELECT * FROM late_arrivals
WHERE game_id = $1 AND row_number <= $2 AND asset_id IS NULL
ORDER BY id;

-- name: SetLateArrivalAsset :execrows
-- They have arrived, as this asset. No row: they already had.
UPDATE late_arrivals SET asset_id = $2 WHERE id = $1 AND asset_id IS NULL;
