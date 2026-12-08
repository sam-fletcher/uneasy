-- sqlc query file for tone-setting topics.

-- name: CreateToneTopic :one
-- rev (migration 068) is drawn here, so a topic added after the game began
-- counts as a change for the Tones dot; SeedToneTopics leaves it at 0.
INSERT INTO tone_topics (game_id, topic, status, rev)
VALUES ($1, $2, $3, nextval('tone_rev_seq'))
RETURNING *;

-- name: ListToneTopics :many
SELECT * FROM tone_topics WHERE game_id = $1 ORDER BY id;

-- name: ListToneTopicViews :many
-- One viewer's view of every topic in a game, and the only shape in which tones
-- leave the server (GET /tone and the state bundle). Three values per topic and
-- nothing else (migration 072):
--   status        the tile: the strictest setting anyone holds
--   own_status    this viewer's own setting
--   floor_status  the strictest setting among everyone ELSE: the lowest the
--                 viewer can take the tile to
-- At a two-player table the floor is the other player's setting. That is
-- inherent to the ruling and accepted. No per-level count, no list of settings
-- and no player id is selected, so none can reach a response.
SELECT
    t.id,
    t.game_id,
    t.topic,
    t.status,
    t.rev,
    COALESCE(own.status, 'default')::TEXT AS own_status,
    COALESCE((
        SELECT s.status
        FROM tone_settings s
        WHERE s.topic_id = t.id AND s.player_id <> sqlc.arg(player_id)
        ORDER BY tone_rank(s.status) DESC
        LIMIT 1
    ), 'default')::TEXT AS floor_status
FROM tone_topics t
LEFT JOIN tone_settings own
    ON own.topic_id = t.id AND own.player_id = sqlc.arg(player_id)
WHERE t.game_id = sqlc.arg(game_id)
ORDER BY t.id;

-- name: LockToneTopic :one
-- Step 1 of a tone write (handler/tone.go): lock the topic's row and read the
-- phase gate in the same statement. The lock makes two players' writes to one
-- topic take turns, so neither misses the other's row when it recomputes the
-- tile. FOR NO KEY UPDATE, not FOR UPDATE: an insert into tone_settings takes
-- a key-share lock on its tone_topics row for the foreign key, and FOR UPDATE
-- would block those inserts from other transactions (the seed, a migration, a
-- path that skips this step). Updating status and rev touches no key column, so
-- this lock is enough.
--
-- Selected by id alone, so the caller can still tell "no such topic" (no rows)
-- from "wrong game" (game_id) from "tones are locked" (unlocked = false).
-- allowed_phases is passed in so handler/tone.go's tonesLocked stays the one
-- definition of the rule.
SELECT t.game_id, t.topic, t.rev,
       (g.phase::text = ANY(@allowed_phases::text[]))::BOOLEAN AS unlocked
FROM tone_topics t
JOIN games g ON g.id = t.game_id
WHERE t.id = $1
FOR NO KEY UPDATE OF t;

-- name: SetToneSetting :one
-- Step 2: store the caller's own setting. A player may store any level, so the
-- server refuses none for being low: the tile is the maximum, and a setting at
-- or under the floor cannot lower it. A write that changes nothing (the same
-- level, or No opinion where there is no row) stores nothing and reports
-- changed = false, so it broadcasts nothing.
WITH old AS (
    SELECT o.status FROM tone_settings o
    WHERE o.topic_id = sqlc.arg(topic_id) AND o.player_id = sqlc.arg(player_id)
), written AS (
    INSERT INTO tone_settings (topic_id, player_id, status)
    SELECT sqlc.arg(topic_id)::BIGINT, sqlc.arg(player_id)::BIGINT, sqlc.arg(status)::TEXT
    WHERE sqlc.arg(status)::TEXT <> COALESCE((SELECT status FROM old), 'default')
    ON CONFLICT (topic_id, player_id) DO UPDATE SET status = EXCLUDED.status
    RETURNING 1
)
SELECT EXISTS (SELECT 1 FROM written) AS changed;

-- name: RecomputeToneTile :one
-- Steps 3 and 4, and the writer's own view: recompute the tile as the maximum
-- over every player's setting, and if it differs from tone_topics.status store
-- it and draw a new rev (migration 068: rev moves only when the tile does, so
-- a write hidden under a stricter setting cannot light anyone's Tones dot).
-- Runs under the topic lock taken by LockToneTopic, so every other writer's row
-- is already visible.
-- Returns the writer's view: the tile, the rev now on the topic, and the floor
-- (the maximum over everyone else, never the writer's own row).
WITH tile AS (
    SELECT COALESCE((
        SELECT s.status FROM tone_settings s
        WHERE s.topic_id = sqlc.arg(topic_id)
        ORDER BY tone_rank(s.status) DESC LIMIT 1
    ), 'default')::TEXT AS status
), floor AS (
    SELECT COALESCE((
        SELECT s.status FROM tone_settings s
        WHERE s.topic_id = sqlc.arg(topic_id) AND s.player_id <> sqlc.arg(player_id)
        ORDER BY tone_rank(s.status) DESC LIMIT 1
    ), 'default')::TEXT AS status
), moved AS (
    UPDATE tone_topics
    SET status = (SELECT status FROM tile),
        rev = nextval('tone_rev_seq')
    WHERE tone_topics.id = sqlc.arg(topic_id)
      AND tone_topics.status IS DISTINCT FROM (SELECT status FROM tile)
    RETURNING tone_topics.rev
)
SELECT
    (SELECT status FROM tile) AS status,
    (SELECT status FROM floor) AS floor_status,
    COALESCE(
        (SELECT rev FROM moved),
        (SELECT t.rev FROM tone_topics t WHERE t.id = sqlc.arg(topic_id))
    )::BIGINT AS rev;

-- name: SeedToneTopics :exec
-- Seeds every default topic for a game in one statement; silently skips
-- duplicates. One trip instead of one per topic (there are ~45), which was
-- the bulk of table creation's cost against a remote database.
INSERT INTO tone_topics (game_id, topic, status)
SELECT sqlc.arg(game_id)::BIGINT, unnest(sqlc.arg(topics)::TEXT[]), sqlc.arg(status)::TEXT
ON CONFLICT (game_id, topic) DO NOTHING;

-- name: MarkTonesSeen :one
-- Moves the viewer's tones marker forward to requested_rev and returns the
-- stored value (migration 068). Monotonic (GREATEST: a late or replayed request
-- can't move it back) and clamped to the game's newest tone rev (LEAST: a client
-- can't mark changes that haven't happened yet). The mirror of MarkRumorsSeen.
INSERT INTO player_laws_rumors_seen (player_id, tones_seen_rev)
VALUES (
  sqlc.arg(player_id),
  LEAST(
    sqlc.arg(requested_rev)::BIGINT,
    COALESCE((SELECT max(rev) FROM tone_topics WHERE game_id = sqlc.arg(game_id)), 0)
  )
)
ON CONFLICT (player_id) DO UPDATE
  SET tones_seen_rev = GREATEST(player_laws_rumors_seen.tones_seen_rev, EXCLUDED.tones_seen_rev)
RETURNING tones_seen_rev;
