-- sqlc query file for the structured prologue (Phase 4b).

-- name: CreatePrologueChoice :one
INSERT INTO prologue_choices (game_id, player_id, turn_number, sheet_type, tile_id)
VALUES ($1, $2, $3, $4, $5)
RETURNING *;

-- name: CountPrologueChoicesByPlayer :one
SELECT count(*) FROM prologue_choices WHERE game_id = $1 AND player_id = $2;

-- One row per player who has taken at least one turn. Replaces a
-- CountPrologueChoicesByPlayer-per-player loop on the turn-order path, which
-- ran N serial round trips per request against a remote database.
-- name: CountPrologueChoicesByGameGrouped :many
SELECT player_id, count(*)::BIGINT AS taken
FROM prologue_choices
WHERE game_id = $1
GROUP BY player_id;

-- name: PrologueChoiceClaimed :one
SELECT EXISTS (
  SELECT 1 FROM prologue_choices
  WHERE game_id = $1 AND sheet_type = $2 AND tile_id = $3
);

-- name: ListPrologueChoiceClaimsByGame :many
SELECT id, sheet_type, tile_id, player_id, turn_number
FROM prologue_choices
WHERE game_id = $1;

-- ── player_cards ─────────────────────────────────────────────────────────────

-- name: GetPlayerCard :one
SELECT * FROM player_cards
WHERE game_id = $1 AND card_suit = $2 AND card_value = $3;

-- Both writes RETURN the row so the claim handler can hand the resulting
-- hand rows to clients (WS payload + POST response) without re-reading them.
-- name: InsertPlayerCard :one
INSERT INTO player_cards (game_id, player_id, card_suit, card_value, moved_round, moved_by_take, moved_choice_id, peer_track)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
RETURNING *;

-- name: TransferPlayerCard :one
UPDATE player_cards
SET player_id = $1, moved_round = $5, moved_by_take = $6, moved_choice_id = $7, peer_track = $8
WHERE game_id = $2 AND card_suit = $3 AND card_value = $4
RETURNING *;

-- A card slot that could neither make nor take: kept as an ANY, with the round and tile
-- it came from.
-- name: InsertPrologueSlotAny :one
INSERT INTO prologue_slot_anys (game_id, player_id, round, sheet_type, tile_id, card_suit, card_value, points)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
RETURNING *;

-- name: ListPrologueSlotAnysByGame :many
SELECT * FROM prologue_slot_anys WHERE game_id = $1 ORDER BY id;

-- name: GetPrologueSlotAnyByID :one
SELECT * FROM prologue_slot_anys WHERE id = $1;

-- A no-asset rank placed on a track, the way CommitHeart places a heart. NULL = in hand.
-- name: SetPrologueSlotAnyTrack :exec
UPDATE prologue_slot_anys SET committed_track = sqlc.narg(track)
WHERE game_id = $1 AND id = $2;

-- A grey rank returns to the hand when its track resolves.
-- name: ClearPrologueSlotAnyTracks :exec
UPDATE prologue_slot_anys SET committed_track = NULL
WHERE game_id = $1 AND id = ANY(sqlc.arg(any_ids)::BIGINT[]);

-- Every claim of the game with its place in the order, for the ranking's last tie-break.
-- name: ListPrologueClaimOrderByGame :many
SELECT id, player_id, turn_number, sheet_type, tile_id
FROM prologue_choices
WHERE game_id = $1
ORDER BY id;

-- name: ListPlayerCardsByGame :many
SELECT * FROM player_cards WHERE game_id = $1 ORDER BY player_id, card_suit, card_value;

-- name: GetPlayerCardByID :one
SELECT * FROM player_cards WHERE id = $1;

-- The peers gained in a round, in claim order, for the round-end log line. A heart with no
-- track (one gained before migration 077) is left out. Names come from the linked asset.
-- name: ListPeersGainedInRound :many
SELECT pc.player_id, pc.peer_track, a.name AS asset_name
FROM player_cards pc
JOIN assets a ON a.game_id = pc.game_id
             AND a.linked_card_suit = pc.card_suit
             AND a.linked_card_value = pc.card_value
             AND NOT a.is_destroyed
WHERE pc.game_id = $1 AND pc.card_suit = 'H' AND pc.moved_round = $2 AND pc.peer_track IS NOT NULL
ORDER BY pc.moved_choice_id, pc.card_value;

-- ── linked-card lookups on assets ────────────────────────────────────────────

-- name: GetAssetByLinkedCard :one
SELECT * FROM assets
WHERE game_id = $1 AND linked_card_suit = $2 AND linked_card_value = $3
  AND is_destroyed = FALSE;

-- name: ClearAssetLinkedCards :exec
UPDATE assets SET linked_card_suit = NULL, linked_card_value = NULL
WHERE game_id = $1;

-- name: CreateAssetWithLinkedCard :one
INSERT INTO assets (game_id, owner_id, creator_id, asset_type, name, linked_card_suit, linked_card_value)
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING *;

-- ── games.prologue_ranking_step ──────────────────────────────────────────────

-- name: SetPrologueRankingStep :exec
UPDATE games SET prologue_ranking_step = $2 WHERE id = $1;

-- ── committed hearts (max-commitment model) ──────────────────────────────────

-- name: CommitHeart :exec
INSERT INTO prologue_committed_hearts (game_id, player_id, track, card_id)
VALUES ($1, $2, $3, $4)
ON CONFLICT (game_id, card_id)
DO UPDATE SET track = EXCLUDED.track, player_id = EXCLUDED.player_id;

-- name: UncommitHeart :exec
DELETE FROM prologue_committed_hearts
WHERE game_id = $1 AND card_id = $2;

-- name: DeleteCommittedHeartsByCardIDs :exec
DELETE FROM prologue_committed_hearts
WHERE game_id = $1 AND card_id = ANY(sqlc.arg(card_ids)::BIGINT[]);

-- name: ListCommittedHeartsByGame :many
SELECT ch.id, ch.game_id, ch.player_id, ch.track, ch.card_id,
       pc.card_value, pc.card_suit
FROM prologue_committed_hearts ch
JOIN player_cards pc ON pc.id = ch.card_id
WHERE ch.game_id = $1
ORDER BY ch.player_id, ch.track, ch.card_id;

-- ── track-done signal ────────────────────────────────────────────────────────

-- name: SetTrackDone :exec
INSERT INTO prologue_track_done (game_id, player_id, track, done, updated_at)
VALUES ($1, $2, $3, $4, now())
ON CONFLICT (game_id, player_id, track)
DO UPDATE SET done = EXCLUDED.done, updated_at = now();

-- name: ListTrackDoneByGame :many
SELECT * FROM prologue_track_done WHERE game_id = $1;

-- name: ResetTrackDone :exec
DELETE FROM prologue_track_done
WHERE game_id = $1 AND track = $2;

-- ── extra peers ──────────────────────────────────────────────────────────────

-- name: InsertExtraPeer :one
INSERT INTO prologue_extra_peers (game_id, player_id, tile_id, asset_id)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: ListExtraPeersByGame :many
SELECT * FROM prologue_extra_peers WHERE game_id = $1 ORDER BY created_at;

-- name: ExtraPeerExistsForPlayer :one
SELECT EXISTS (
  SELECT 1 FROM prologue_extra_peers
  WHERE game_id = $1 AND player_id = $2
);

-- name: ExtraPeerTitleClaimed :one
SELECT EXISTS (
  SELECT 1 FROM prologue_extra_peers
  WHERE game_id = $1 AND tile_id = $2
);

-- ── closing-stage ready flags ────────────────────────────────────────────────

-- name: SetClosingReady :exec
INSERT INTO prologue_closing_ready (game_id, player_id, ready, updated_at)
VALUES ($1, $2, $3, now())
ON CONFLICT (game_id, player_id)
DO UPDATE SET ready = EXCLUDED.ready, updated_at = now();

-- name: ListClosingReadyByGame :many
SELECT * FROM prologue_closing_ready WHERE game_id = $1;

-- Games parked at a declare step, for the start-up settle (a track nobody can act on).
-- name: ListGamesAtPrologueDeclareStep :many
SELECT id FROM games
WHERE phase = 'prologue' AND prologue_ranking_step LIKE 'declare\_%';
