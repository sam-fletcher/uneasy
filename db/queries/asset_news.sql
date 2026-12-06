-- ── The blue dot on changed assets (migration 069) ────────────────────────

-- name: RecordAssetNews :exec
-- One change to an asset, news to every player but its actor. Recorded only in
-- the Main Event and the Shake-Up: what happens before the Main Event's first row
-- lights nothing (migration 069). The caller names the actor (asset_news.go,
-- WHOSE CHANGE); none means news to everyone.
INSERT INTO asset_news (game_id, asset_id, kind, marginalia_id, actor_id)
SELECT a.game_id, a.id, sqlc.arg(kind)::TEXT, sqlc.narg(marginalia_id)::BIGINT,
       sqlc.narg(actor_id)::BIGINT
FROM assets a
JOIN games g ON g.id = a.game_id
WHERE a.id = sqlc.arg(asset_id)::BIGINT
  AND g.phase IN ('main_event', 'shake_up');

-- name: ListUnseenAssetNews :many
-- The viewer's unseen changes, across the game, oldest first. Their own changes
-- are left out (actor_id), a learned secret shows only to its learner
-- (for_player_id), and a change at or below the viewer's marker for that card
-- has been seen. The actor is never selected: this goes to the viewer alone, but
-- it says only what changed, never who changed it.
SELECT n.id, n.asset_id, n.kind, n.marginalia_id, n.secret_id
FROM asset_news n
LEFT JOIN player_asset_seen s
       ON s.player_id = sqlc.arg(viewer_id)::BIGINT AND s.asset_id = n.asset_id
WHERE n.game_id = sqlc.arg(game_id)::BIGINT
  AND (n.actor_id IS NULL OR n.actor_id <> sqlc.arg(viewer_id)::BIGINT)
  AND (n.for_player_id IS NULL OR n.for_player_id = sqlc.arg(viewer_id)::BIGINT)
  AND n.id > COALESCE(s.seen_news_id, 0)
ORDER BY n.id;

-- name: ListRetinueSeen :many
-- The viewer's chip markers: for each retinue they have opened, the newest change
-- they had then.
SELECT owner_id, seen_news_id
FROM player_retinue_seen
WHERE player_id = sqlc.arg(viewer_id)::BIGINT;

-- name: MarkAssetSeen :exec
-- Moves the viewer's marker for one card forward to requested_id. Monotonic
-- (GREATEST: a late or replayed request can't move it back) and clamped to the
-- newest change on the card the viewer could be shown (LEAST: a client can't
-- mark a change that hasn't happened). The clamp counts no other player's
-- learned secret, so the stored marker (which GET returns for retinues, and
-- which a probe could read back) says nothing about anyone else's grant. The
-- caller checks the asset is in the game.
INSERT INTO player_asset_seen (player_id, asset_id, seen_news_id)
VALUES (
  sqlc.arg(player_id)::BIGINT,
  sqlc.arg(asset_id)::BIGINT,
  LEAST(
    sqlc.arg(requested_id)::BIGINT,
    COALESCE((SELECT max(n.id) FROM asset_news n
              WHERE n.asset_id = sqlc.arg(asset_id)::BIGINT
                AND (n.for_player_id IS NULL OR n.for_player_id = sqlc.arg(player_id)::BIGINT)), 0)
  )
)
ON CONFLICT (player_id, asset_id) DO UPDATE
  SET seen_news_id = GREATEST(player_asset_seen.seen_news_id, EXCLUDED.seen_news_id);

-- name: MarkRetinueSeen :exec
-- MarkAssetSeen for a retinue's chip, clamped to the game's newest change the
-- viewer could be shown (no other player's learned secret). The caller checks
-- the owner sits at the table.
INSERT INTO player_retinue_seen (player_id, owner_id, seen_news_id)
VALUES (
  sqlc.arg(player_id)::BIGINT,
  sqlc.arg(owner_id)::BIGINT,
  LEAST(
    sqlc.arg(requested_id)::BIGINT,
    COALESCE((SELECT max(n.id) FROM asset_news n
              WHERE n.game_id = sqlc.arg(game_id)::BIGINT
                AND (n.for_player_id IS NULL OR n.for_player_id = sqlc.arg(player_id)::BIGINT)), 0)
  )
)
ON CONFLICT (player_id, owner_id) DO UPDATE
  SET seen_news_id = GREATEST(player_retinue_seen.seen_news_id, EXCLUDED.seen_news_id);

-- name: RecordSecretLearned :exec
-- One secret_learned row for one player, for a secret that is theirs by authorship
-- but that someone else wrote: Liaise's keep-secret typed by a Make Demands winner
-- standing in for the preparer's seat. The two grant queries (AddSecretVisibility,
-- GrantSecretVisibilityForAsset) skip the author, which here is the seat, so they
-- would record nothing. Same phase rule as RecordAssetNews. The NOT EXISTS makes a
-- repeat call add nothing, so a replayed write can't light a second line.
INSERT INTO asset_news (game_id, asset_id, kind, secret_id, for_player_id)
SELECT a.game_id, s.asset_id, 'secret_learned', s.id, sqlc.arg(player_id)::BIGINT
FROM secrets s
JOIN assets a ON a.id = s.asset_id
JOIN games g ON g.id = a.game_id
WHERE s.id = sqlc.arg(secret_id)::BIGINT
  AND g.phase IN ('main_event', 'shake_up')
  AND NOT EXISTS (
    SELECT 1 FROM asset_news n
    WHERE n.kind = 'secret_learned'
      AND n.secret_id = s.id
      AND n.for_player_id = sqlc.arg(player_id)::BIGINT
  );
