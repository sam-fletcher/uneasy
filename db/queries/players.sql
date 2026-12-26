-- sqlc query file for players.

-- name: CreatePlayer :one
INSERT INTO players (game_id, display_name, account_id, is_facilitator)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: GetPlayerByAccountAndGame :one
SELECT * FROM players WHERE account_id = $1 AND game_id = $2;

-- name: GetPlayerAndGameByAccount :one
-- The table-route auth floor in one trip: the caller's seat at the game and
-- the game row it sits at. Every /tables/{id}/* handler used to pay these as
-- two serial lookups (~25ms each in production); handlers that need both go
-- through parseGamePlayerGame, which runs this instead.
SELECT sqlc.embed(p), sqlc.embed(g)
FROM players p
JOIN games g ON g.id = p.game_id
WHERE p.account_id = $1 AND p.game_id = $2;

-- name: GetPlayerByID :one
SELECT * FROM players WHERE id = $1;

-- name: GetPlayersByGame :many
-- Seat order: joined_at, then id for players who joined in one transaction and share a timestamp, so
-- two loads never list the same players differently (a watcher's copy is drawn as the first of a list).
SELECT * FROM players WHERE game_id = $1 ORDER BY joined_at, id;

-- name: ListPlayersByGames :many
-- Rosters for several games at once, for the profile page's table list — that
-- handler called GetPlayersByGame once per table, so a player in a dozen games
-- paid a round trip per card just to render the seats.
--
-- Ordered by game then joined_at so each group arrives in exactly the order
-- GetPlayersByGame returns; the caller groups in one pass. Keep the two
-- orderings in step, since the roster order is the seat order the cards render.
SELECT * FROM players
WHERE game_id = ANY(sqlc.arg(game_ids)::BIGINT[])
ORDER BY game_id, joined_at, id;

-- name: ListPlayersByAccount :many
SELECT p.*, g.join_code, g.phase
FROM players p
JOIN games g ON g.id = p.game_id
WHERE p.account_id = $1
ORDER BY p.joined_at DESC;

-- name: UpdateDisplayNameByAccount :exec
-- Propagates an account username change to the denormalized display_name
-- copy held by every player seat that account occupies, across all games.
UPDATE players SET display_name = $2 WHERE account_id = $1;

-- name: SetPlayerSeatOrder :exec
UPDATE players SET seat_order = $2 WHERE id = $1;

-- name: UpdateReadMarker :one
-- Monotonic: never moves the marker backwards, and clamps the requested
-- value to the game's newest post id so a stale/forged id can't overshoot.
UPDATE players AS p
SET last_read_post_id = GREATEST(
  p.last_read_post_id,
  LEAST(
    sqlc.arg(requested_id)::BIGINT,
    COALESCE((SELECT MAX(sp.id) FROM scene_posts sp WHERE sp.game_id = sqlc.arg(game_id)), 0)
  )
)
WHERE p.id = sqlc.arg(player_id)
RETURNING p.last_read_post_id;

-- name: RewindReadMarker :one
-- "Unread from here" (owner, 2026-12-05): moves the marker BACK to just before a
-- post, which UpdateReadMarker above never does. Only ever lowers it, and only
-- when the post is in this game; the caller treats no row as "nothing to do"
-- (the marker was already at or before that point). Post ids are global, so
-- post_id - 1 may belong to another game: harmless, since the marker is only
-- ever compared as "id > marker".
UPDATE players AS p
SET last_read_post_id = sqlc.arg(post_id)::BIGINT - 1
WHERE p.id = sqlc.arg(player_id)::BIGINT
  AND p.last_read_post_id > sqlc.arg(post_id)::BIGINT - 1
  AND EXISTS (
    SELECT 1 FROM scene_posts sp
    WHERE sp.id = sqlc.arg(post_id)::BIGINT AND sp.game_id = p.game_id
  )
RETURNING p.last_read_post_id;

-- name: TouchPlayerActivity :exec
-- Records that this player just had the table on screen (migration 055).
--
-- The throttle lives in the WHERE clause rather than in a read-then-write pair,
-- so the common case — a player flipping back to an already-fresh tab — costs
-- one no-op UPDATE and no round trip to decide it. Same tradeoff as
-- middleware's sessionTouchInterval: an hour of slack is invisible at the
-- coarse buckets the header renders ("last here 3h ago"), and it drops writes
-- by orders of magnitude on an active table, which matters on a database
-- billed by compute time.
UPDATE players
SET last_active_at = now()
WHERE id = sqlc.arg(player_id)
  AND (
    last_active_at IS NULL
    OR last_active_at < now() - make_interval(mins => sqlc.arg(throttle_minutes)::int)
  );

-- name: ListPlayerActivityByGame :many
-- Everything the Retinue header's presence and reminder lines need, for the
-- whole table, in one round trip.
--
-- reminder_due_at, reminder_step, reminder_sent_at, ladder_started_at and
-- first_waiting_at come from pending_notifications, whose rows exist ONLY for players ComputeWaitState
-- currently names AND whose account has notifications on
-- (handler/push_notifications.go) — so a NULL here is not "no reminder ever",
-- it's "no reminder pending right now". The caller pairs them with notifications_on
-- and device columns to say which of those it is. A step that has reached the
-- ladder's last means no more will come, though the row survives with a due_at
-- in the past.
--
-- has_push_device is the one signal that catches the silent failure: a player
-- with notifications on who never granted browser permission has zero
-- subscriptions, believes they are covered, and is not. A browser-level "denied"
-- never reaches us directly, but it kills the live subscription, so it lands in
-- this same column.
--
-- time_zone lets the caller show the due time as quiet hours will move it.
-- muted_until is the seat's mute, which needs no row, and account_muted_until
-- the one on every table: the seat is muted until the later of the two.
SELECT
  p.id AS player_id,
  p.last_active_at,
  a.notifications_on,
  a.time_zone,
  EXISTS (
    SELECT 1 FROM push_subscriptions ps WHERE ps.account_id = a.id
  ) AS has_push_device,
  pn.due_at AS reminder_due_at,
  pn.step AS reminder_step,
  pn.last_sent_at AS reminder_sent_at,
  pn.ladder_started_at,
  pn.first_waiting_at,
  p.muted_until,
  a.muted_until AS account_muted_until
FROM players p
JOIN accounts a ON a.id = p.account_id
LEFT JOIN pending_notifications pn ON pn.player_id = p.id
WHERE p.game_id = sqlc.arg(game_id)::BIGINT
ORDER BY p.id;

-- name: GetNextFocusPlayer :one
-- Returns the next player in join order after the current focus player.
-- Caller must wrap around (use GetFirstFocusPlayer) when no row is returned.
SELECT p.* FROM players p
WHERE p.game_id = $1
  AND p.joined_at > COALESCE(
    (SELECT p2.joined_at FROM players p2 WHERE p2.id = $2),
    'epoch'::timestamptz
  )
ORDER BY p.joined_at ASC
LIMIT 1;

-- name: GetFirstFocusPlayer :one
-- Returns the player who joined first (the facilitator, in practice).
SELECT * FROM players
WHERE game_id = $1
ORDER BY joined_at ASC
LIMIT 1;
