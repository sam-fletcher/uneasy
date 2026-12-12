-- sqlc query file for rankings.

-- name: UpsertRanking :exec
INSERT INTO rankings (game_id, player_id, category, rank)
VALUES ($1, $2, $3, $4)
ON CONFLICT (game_id, category, rank)
DO UPDATE SET player_id = EXCLUDED.player_id;

-- name: UpsertRankings :many
-- UpsertRanking for a whole board in one statement: the ranking update writes
-- fifteen slots at once, and one at a time they were fifteen round trips in the
-- middle of a row advance. slots is a JSON array of {player_id, category, rank};
-- a null player_id is a dummy. Returns the rows written, in no promised order.
INSERT INTO rankings (game_id, player_id, category, rank)
SELECT sqlc.arg(game_id)::BIGINT,
       (slot.value->>'player_id')::BIGINT,
       slot.value->>'category',
       (slot.value->>'rank')::SMALLINT
FROM jsonb_array_elements(sqlc.arg(slots)::JSONB) AS slot
ON CONFLICT (game_id, category, rank)
DO UPDATE SET player_id = EXCLUDED.player_id
RETURNING *;

-- name: ListRankingsByGame :many
SELECT * FROM rankings WHERE game_id = $1 ORDER BY category, rank;

-- name: GetRanking :one
SELECT * FROM rankings
WHERE game_id = $1 AND player_id = $2 AND category = $3;

-- name: DeleteRankingsByCategory :exec
DELETE FROM rankings WHERE game_id = $1 AND category = $2;
