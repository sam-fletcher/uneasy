-- sqlc query file for scenes and scene_peers.
-- See SCENES_PLAN.md for the design.

-- name: CreateScene :one
-- `prompt` is no longer written (a new scene stores its column default, ''):
-- scene ideas only inspire. The player's own `situation` is stored instead.
INSERT INTO scenes (
  game_id, row_number, focus_player_id,
  location_holding_id, location_custom,
  time_elapsed, time_note,
  situation, resolved_plan_id
) VALUES (
  $1, $2, $3,
  $4, $5,
  $6, $7,
  $8, $9
)
RETURNING *;

-- name: GetActiveScene :one
-- Returns the at-most-one active (not yet ended) scene for a game, or no rows.
SELECT * FROM scenes
WHERE game_id = $1 AND ended_at IS NULL
LIMIT 1;

-- name: CreatePlanScene :one
-- Opens a plan-scene (adr/CHAT_OVERHAUL_PLAN.md Phase 5) at the moment a
-- roleplay-heavy plan flips to resolving. No location/time setup step —
-- those columns stay NULL, per the scenes_location_by_kind CHECK.
INSERT INTO scenes (
  game_id, row_number, focus_player_id, kind, plan_id
) VALUES (
  $1, $2, $3, 'plan', $4
)
RETURNING *;

-- name: GetScenePeerByOwner :one
-- Finds a scene's peer row for whichever asset is currently owned by
-- playerID, regardless of which specific asset id it references. Used to
-- repoint a stale peer row after a main-character swap/replacement — the
-- caller doesn't need to know the old asset id, just whose row it was.
SELECT sp.* FROM scene_peers sp
JOIN assets a ON a.id = sp.peer_asset_id
WHERE sp.scene_id = $1 AND a.owner_id = $2
LIMIT 1;

-- name: UpdateScenePeerAsset :execrows
-- Repoints a scene peer row at a new asset id (a main-character swap while a
-- scene is active) without disturbing controller_player_id.
UPDATE scene_peers
SET peer_asset_id = sqlc.arg(new_peer_asset_id)
WHERE scene_id = sqlc.arg(scene_id)
  AND peer_asset_id = sqlc.arg(old_peer_asset_id);

-- name: DeleteScenePeer :exec
-- Takes a character out of a scene. What was already said as them stays: a post
-- names its own speaker.
DELETE FROM scene_peers WHERE scene_id = $1 AND peer_asset_id = $2;

-- name: GetSceneByID :one
SELECT * FROM scenes WHERE id = $1;

-- name: ListScenesForRow :many
SELECT * FROM scenes
WHERE game_id = $1 AND row_number = $2
ORDER BY started_at;

-- name: EndScene :exec
UPDATE scenes
SET ended_at = now()
WHERE id = $1 AND ended_at IS NULL;

-- name: EndSceneOnce :execrows
-- EndScene for a handler that writes the scene's record entry: the row count
-- says whether THIS call ended it. Two requests racing to end one scene (a
-- double tap, or two tabs) both see it active, but only one UPDATE matches, so
-- only that one writes the entry and the post.
UPDATE scenes
SET ended_at = now()
WHERE id = $1 AND ended_at IS NULL;

-- name: InsertScenePeer :exec
-- Seating a character already in the scene does nothing: the opening of a plan
-- scene and a recast of it can seat the same one at once.
INSERT INTO scene_peers (scene_id, peer_asset_id, controller_player_id)
VALUES ($1, $2, $3)
ON CONFLICT (scene_id, peer_asset_id) DO NOTHING;

-- name: InsertScenePeers :exec
-- Batched InsertScenePeer for scene creation: every present peer in one
-- statement. The two arrays are parallel; a controller of 0 means unclaimed
-- (NULL) — player ids start at 1, so 0 is free to mean "none".
-- (Indexed by subscript rather than a two-array unnest: sqlc's analyzer
-- only knows the one-array form.)
INSERT INTO scene_peers (scene_id, peer_asset_id, controller_player_id)
SELECT sqlc.arg(scene_id)::BIGINT,
       (sqlc.arg(peer_asset_ids)::BIGINT[])[i],
       NULLIF((sqlc.arg(controller_player_ids)::BIGINT[])[i], 0)
FROM generate_subscripts(sqlc.arg(peer_asset_ids)::BIGINT[], 1) AS i;

-- name: ListScenePeers :many
-- Ordered by asset id so a push that names peers names them in the same order every time.
SELECT * FROM scene_peers WHERE scene_id = $1 ORDER BY peer_asset_id;

-- name: GetScenePeer :one
SELECT * FROM scene_peers
WHERE scene_id = $1 AND peer_asset_id = $2;

-- name: ClaimScenePeer :execrows
-- Atomically claim a previously-unclaimed peer for the caller. Caller is
-- expected to have already verified the peer is owned by the focus player;
-- this query just enforces the "still unclaimed" invariant.
UPDATE scene_peers
SET controller_player_id = $3
WHERE scene_id = $1
  AND peer_asset_id = $2
  AND controller_player_id IS NULL;

-- name: GetMostRecentResolvedPlanOnRow :one
-- Used to look up the follow-on prompt source when a focus player creates
-- a new scene on a row where a plan just resolved.
SELECT * FROM plans
WHERE game_id = $1
  AND row_number = $2
  AND status = 'resolved'
ORDER BY resolved_at DESC NULLS LAST, id DESC
LIMIT 1;

-- name: LockScene :one
-- Takes the scene's row lock, held to the end of the transaction, so a press, a
-- claim and a post's answer changes run one after another. Two posts that
-- mention each other would otherwise deadlock, each clearing its author's row
-- and writing the other's. FOR NO KEY UPDATE for the reason GetGameForUpdate
-- gives: inserting a post takes a KEY SHARE lock on its scene.
SELECT * FROM scenes WHERE id = $1 FOR NO KEY UPDATE;

-- name: ListSceneSeats :many
-- Everything sceneWaitees needs about a turn scene, one row per player in seat
-- order. The scene owner's main character counts as theirs even from a peer row
-- (a main-character swap can put it in one): it gives nobody else a character
-- and is never free. A deleted message has no persona (DeletePlayerMessage), so
-- spoke_post_id falls back to the player's earlier in-character line, or 0.
SELECT
  p.id AS player_id,
  EXISTS (
    SELECT 1 FROM scene_peers sp JOIN assets a ON a.id = sp.peer_asset_id
    WHERE sp.scene_id = s.id AND sp.controller_player_id = p.id AND NOT a.is_destroyed
      AND NOT (a.is_main_character AND a.owner_id = s.focus_player_id)
  )::BOOLEAN AS has_character,
  EXISTS (
    SELECT 1 FROM scene_peers sp JOIN assets a ON a.id = sp.peer_asset_id
    WHERE sp.scene_id = s.id AND sp.controller_player_id IS NULL AND NOT a.is_destroyed
      AND NOT (a.is_main_character AND a.owner_id = s.focus_player_id)
  )::BOOLEAN AS character_free,
  COALESCE(sa.answer, '')::TEXT AS answer,
  COALESCE(sa.called, FALSE)::BOOLEAN AS called,
  COALESCE(sa.pressed, FALSE)::BOOLEAN AS pressed,
  COALESCE((
    SELECT max(sc.id) FROM scene_posts sc
    WHERE sc.scene_id = s.id AND sc.author_id = p.id AND sc.speaking_as_asset_id IS NOT NULL
  ), 0)::BIGINT AS spoke_post_id
FROM scenes s
JOIN players p ON p.game_id = s.game_id
LEFT JOIN scene_answers sa ON sa.scene_id = s.id AND sa.player_id = p.id
WHERE s.id = $1
ORDER BY p.joined_at, p.id;

-- name: DeleteSceneAnswer :exec
DELETE FROM scene_answers WHERE scene_id = $1 AND player_id = $2;

-- name: NoteSceneLineDeleted :exec
-- A player deleted their own in-character line in a turn scene. Speaking had
-- removed their row here, so two things it held are put back. pressed: they
-- have acted since the scene began, so a wait they are now back in didn't begin
-- with it, and the opening reminder isn't sent again. called: a mention of them
-- newer than the line that is now their last one still asks them to reply, and
-- the delete must not lose it. A called already true stays, and answer is left as
-- it is.
INSERT INTO scene_answers (scene_id, player_id, pressed, called)
SELECT sqlc.arg(scene_id)::BIGINT, sqlc.arg(player_id)::BIGINT, TRUE, EXISTS (
  SELECT 1 FROM scene_posts m
  WHERE m.scene_id = sqlc.arg(scene_id)::BIGINT
    AND m.deleted_at IS NULL
    AND sqlc.arg(player_id)::BIGINT = ANY(m.mentioned_player_ids)
    AND m.id > COALESCE((
      SELECT max(s.id) FROM scene_posts s
      WHERE s.scene_id = sqlc.arg(scene_id)::BIGINT
        AND s.author_id = sqlc.arg(player_id)::BIGINT
        AND s.speaking_as_asset_id IS NOT NULL
    ), 0)
)
ON CONFLICT (scene_id, player_id) DO UPDATE
SET pressed = TRUE, called = scene_answers.called OR EXCLUDED.called;

-- name: ClearSceneAnswer :exec
-- A claim takes back the claimer's press and nothing else: a mention holds until
-- they next speak or press.
UPDATE scene_answers SET answer = NULL WHERE scene_id = $1 AND player_id = $2;

-- name: CallSceneAnswers :exec
-- An @-mention in the scene: clears each mentioned player's press and marks them
-- called, until they next speak or press.
INSERT INTO scene_answers (scene_id, player_id, answer, called)
SELECT sqlc.arg(scene_id)::BIGINT, unnest(sqlc.arg(player_ids)::BIGINT[]), NULL, TRUE
ON CONFLICT (scene_id, player_id) DO UPDATE SET answer = NULL, called = TRUE;

-- name: SetSceneAnswer :exec
-- A press (an answer) or an undo (NULL). Leaves called alone; pressed, once
-- true, stays.
INSERT INTO scene_answers (scene_id, player_id, answer, pressed)
VALUES (sqlc.arg(scene_id), sqlc.arg(player_id), sqlc.narg(answer), sqlc.narg(answer)::TEXT IS NOT NULL)
ON CONFLICT (scene_id, player_id) DO UPDATE
SET answer = EXCLUDED.answer, pressed = scene_answers.pressed OR EXCLUDED.pressed;
