-- sqlc query file for the unified chat feed.
--
-- scene_posts is one game-wide stream. Each row is either:
--   - a player message (author_id NOT NULL, system_code NULL, severity 0)
--   - a system post    (author_id NULL,    system_code NOT NULL, severity > 0)
--
-- Severity is an integer scale (see model/severity.go for named constants).
-- row_number / plan_id / scene_id are optional anchors the client uses for
-- the "jump to" UI in the Public Record sidebar.
--
-- scene_entries (the public-record one-line summaries) are unchanged here.

-- name: CreatePlayerMessage :one
-- voice is 'says' | 'does' for a post written as a peer that chose one, NULL
-- otherwise (migration 070); mentioned_player_ids is the deduplicated list of players the
-- body pings, resolved by the handler. A nil slice is stored as '{}', so the
-- other callers (plan posts) need not know this column exists.
INSERT INTO scene_posts (
  game_id, author_id, body, row_number, plan_id, scene_id, severity,
  speaking_as_asset_id, voice, mentioned_player_ids
) VALUES ($1, $2, $3, $4, $5, $6, 0, $7, $8, COALESCE(sqlc.arg(mentioned_player_ids)::BIGINT[], '{}'))
RETURNING *;

-- name: EditPlayerMessage :one
-- Edits a player's latest message, and only that, in ONE statement so a new post
-- or a second edit racing it cannot slip through a check-then-write gap (owner
-- ruling 2026-12-05: "You can edit only your latest message"). The caller has
-- already loaded the post to validate voice against its persona and to choose
-- 404 vs 409; zero rows here therefore means a later message by the same author
-- now exists. An edit that omits voice keeps the stored one (never nulls it). The persona (speaking_as_asset_id) is deliberately not settable.
--
-- "A message" is a line typed in the chat box: author set, no system_code, and
-- no plan or row anchor. (scene_posts.kind was dropped by migration 029.) A
-- plan's narration step also posts as its author, anchored to the plan, but its
-- words are also kept in the plan's resolution_data, so editing the post would
-- leave the two disagreeing; it is not a chat message here, and does not count
-- as a "later message" that locks an earlier chat line either.
UPDATE scene_posts sp
SET body = sqlc.arg(body)::TEXT,
    voice = COALESCE(sqlc.narg(voice)::TEXT, sp.voice),
    mentioned_player_ids = COALESCE(sqlc.arg(mentioned_player_ids)::BIGINT[], '{}'),
    edited_at = now()
WHERE sp.id = sqlc.arg(post_id)::BIGINT
  AND sp.game_id = sqlc.arg(game_id)::BIGINT
  AND sp.author_id = sqlc.arg(author_id)::BIGINT
  AND sp.system_code IS NULL
  AND sp.plan_id IS NULL
  AND sp.row_number IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM scene_posts later
    WHERE later.game_id = sp.game_id
      AND later.author_id = sp.author_id
      AND later.system_code IS NULL
      AND later.plan_id IS NULL
      AND later.row_number IS NULL
      AND later.id > sp.id
  )
RETURNING *;

-- name: InsertPostMentions :exec
-- Arms the once-only ping reminder for each recipient of a post. Used by create
-- (everyone is unread by definition) and by edit. The read filter is what makes
-- "a ping added by an edit counts only if its target hasn't read past the
-- message" hold: a recipient whose marker is already at or past the post gets
-- no row. ON CONFLICT leaves an existing row alone, so an edit that keeps a
-- recipient never re-arms a ping that has already been announced.
INSERT INTO post_mentions (post_id, player_id)
SELECT sqlc.arg(post_id)::BIGINT, p.id
FROM players p
WHERE p.id = ANY(sqlc.arg(player_ids)::BIGINT[])
  AND p.last_read_post_id < sqlc.arg(post_id)::BIGINT
ON CONFLICT (post_id, player_id) DO NOTHING;

-- name: DeleteUnannouncedPostMentionsExcept :exec
-- An edit that drops a ping withdraws it, unless it has already been announced
-- (then it was sent and there is nothing to take back). The COALESCE matters:
-- when the edit leaves nobody pinged the slice is nil, and != ALL(NULL) is NULL
-- for every row, which would withdraw nothing.
DELETE FROM post_mentions
WHERE post_id = sqlc.arg(post_id)::BIGINT
  AND announced_at IS NULL
  AND player_id != ALL(COALESCE(sqlc.arg(player_ids)::BIGINT[], '{}'));

-- name: ListPostMentions :many
SELECT * FROM post_mentions WHERE post_id = $1 ORDER BY player_id;

-- name: CreateSystemPost :one
-- mentioned_player_ids is the pinged players of a system post (only a turn scene's
-- scene.started sets it, "A scene's start pings the players it involves"); NULL or an
-- empty list stores '{}', so every other system post is unchanged.
INSERT INTO scene_posts (
  game_id, body, row_number, plan_id, scene_id, severity, system_code, system_data,
  mentioned_player_ids
) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE(sqlc.arg(mentioned_player_ids)::BIGINT[], '{}'))
RETURNING *;

-- name: CreateSystemPosts :many
-- A run of system posts written as one statement, for the lines that are written
-- back to back while the table waits (the ranking update's narration and "Row N
-- begins"). posts is a JSON array of {body, severity, system_code, system_data};
-- they share a row anchor and have no plan or scene. Ids are assigned in array
-- order, which is the order the chat shows them in; RETURNING's own order is not
-- promised, so the caller sorts by id.
INSERT INTO scene_posts (game_id, body, row_number, severity, system_code, system_data)
SELECT sqlc.arg(game_id)::BIGINT,
       line.post->>'body',
       sqlc.narg(row_number)::SMALLINT,
       (line.post->>'severity')::INTEGER,
       line.post->>'system_code',
       NULLIF(line.post->'system_data', 'null'::JSONB)
FROM jsonb_array_elements(sqlc.arg(posts)::JSONB) WITH ORDINALITY AS line(post, position)
ORDER BY line.position
RETURNING *;

-- name: ListGamePosts :many
SELECT * FROM scene_posts
WHERE game_id = $1
ORDER BY id ASC;

-- name: GetScenePostByID :one
SELECT * FROM scene_posts WHERE id = $1;

-- name: ListGamePostsAfterLimited :many
-- Oldest `limit` posts after `id`, ascending. Used for the initial-window
-- unread span and the "after" half of an `around` window.
SELECT * FROM scene_posts
WHERE game_id = $1 AND id > $2
ORDER BY id ASC
LIMIT $3;

-- name: ListEditedPostsInRange :many
-- The posts a reconnecting client already holds that were edited after it last
-- synced: ids in [from_id, to_id], edited_at later than `since`. The window is
-- the caller's own (its oldest post up to the newest it had), so a long-ago edit
-- outside it is never returned, and the posts after to_id come from the ordinary
-- catch-up, already carrying their edits. `since` is a time this server's
-- database gave out earlier (the list's server_time), minus `overlap_seconds`:
-- an edit's edited_at is its transaction's START, so one that began just before
-- that reading but committed after the list query would otherwise be skipped by
-- every later catch-up. The overlap only ever returns a post twice, which is
-- harmless (the client keeps whichever copy is newer). One row over the limit is
-- asked for by the caller to learn the answer was cut short.
SELECT * FROM scene_posts
WHERE game_id = $1
  AND id >= sqlc.arg(from_id)::BIGINT
  AND id <= sqlc.arg(to_id)::BIGINT
  AND edited_at > sqlc.arg(since)::TIMESTAMPTZ - make_interval(secs => sqlc.arg(overlap_seconds)::INT)
ORDER BY id ASC
LIMIT sqlc.arg(row_limit)::INT;

-- name: DatabaseNow :one
-- The database's own clock (the one that stamps edited_at), read before a post
-- list is queried so a later catch-up can ask what was edited since.
SELECT clock_timestamp()::TIMESTAMPTZ;

-- name: ListGamePostsBefore :many
-- Newest `limit` posts before `id`, returned newest-first — callers reverse
-- to ascending order themselves before merging into a window.
SELECT * FROM scene_posts
WHERE game_id = $1 AND id < $2
ORDER BY id DESC
LIMIT $3;

-- name: ListGamePostsNewest :many
-- Newest `limit` posts in the game, returned newest-first — callers reverse
-- to ascending order.
SELECT * FROM scene_posts
WHERE game_id = $1
ORDER BY id DESC
LIMIT $2;

-- name: GamePostExistsBefore :one
SELECT EXISTS (
  SELECT 1 FROM scene_posts WHERE game_id = $1 AND id < $2
) AS exists;

-- name: GamePostExistsAfter :one
SELECT EXISTS (
  SELECT 1 FROM scene_posts WHERE game_id = $1 AND id > $2
) AS exists;

-- name: CountUnreadPostsByAccount :many
-- Unread posts for every table an account sits at, in one round trip, for the
-- profile page's per-table badge (adr/CHAT_OVERHAUL_PLAN.md Phase 6). A
-- single-table form used to exist and the table list called it once per table,
-- which is a round trip per card.
--
-- This is the server-side mirror of isUnreadPost() in
-- frontend/src/lib/chatFeed.ts and MUST stay in step with it — newer than that
-- player's read marker, not authored by them, and either a player message
-- (author_id IS NOT NULL) or a system post at or above the "Hide edits"
-- bar. Those are the only two statements of the rule, here and in the
-- frontend; any change to one belongs in both. min_severity is passed in
-- rather than hardcoded so model.SeverityDefault stays the single source of
-- that threshold. `author_id IS DISTINCT FROM` (not `<>`) so system posts,
-- whose author_id is NULL, survive the comparison instead of being silently
-- dropped by it.
--
-- The (game, viewer, marker) triples are read straight off the players table
-- rather than passed in, because that is where the caller got them: its list is
-- ListPlayersByAccount, one row per table. The join is LEFT so a table with
-- nothing unread still returns a row with count 0 — the caller must see every
-- table it asked about, not only the ones with news. Keyed by player id, which
-- is unique per row of that list.
SELECT p.id AS viewer_id, COUNT(sp.id) AS unread_count
FROM players p
LEFT JOIN scene_posts sp
  ON sp.game_id = p.game_id
 AND sp.id > p.last_read_post_id
 AND sp.author_id IS DISTINCT FROM p.id
 AND (sp.author_id IS NOT NULL OR sp.severity >= sqlc.arg(min_severity)::INTEGER)
WHERE p.account_id = sqlc.arg(account_id)
GROUP BY p.id;

-- name: FindAnchorPostByRow :one
SELECT id FROM scene_posts
WHERE game_id = $1 AND system_code = $2 AND row_number = $3
ORDER BY id ASC LIMIT 1;

-- name: FindAnchorPostByPlan :one
SELECT id FROM scene_posts
WHERE game_id = $1 AND system_code = $2 AND plan_id = $3
ORDER BY id ASC LIMIT 1;

-- name: FindAnchorPostByScene :one
SELECT id FROM scene_posts
WHERE game_id = $1 AND system_code = $2 AND scene_id = $3
ORDER BY id ASC LIMIT 1;

-- name: CreateSceneEntry :one
INSERT INTO scene_entries (game_id, row_number, author_id, body)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: ListSceneEntries :many
SELECT * FROM scene_entries
WHERE game_id = $1
ORDER BY row_number ASC, created_at ASC;
