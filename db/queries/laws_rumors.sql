-- sqlc query file for laws and rumors.

-- ── Laws ─────────────────────────────────────────────────────────────

-- name: CreateLaw :one
-- writer_id is the player who wrote the law's text, or NULL for none. Their "new"
-- marker follows the law (migration 058): your own write isn't news to you, as
-- chat never counts your own posts. The marker is one number, so it moves only
-- when the writer had no OTHER unseen law behind this one; otherwise it stays
-- and their own law shows as new, the safe direction. An unseen treaty (migration
-- 061) counts as unseen here too: the marker is one number on the same scale, so
-- moving it past a treaty would mark the treaty seen.
--
-- The catch-up is a data-modifying CTE of THIS statement, not a follow-up
-- statement. A separate "best effort" statement that fails inside a transaction
-- aborts the whole transaction (the Prologue creates laws inside one), whereas
-- a part of the insert itself can only fail when the insert would have. It
-- selects FROM players, so an id that isn't a player at this game inserts
-- nothing and cannot trip the foreign key.
--
-- writer_id is not stored: its only effect is on the writer's own private marker
-- row. What is stored is who typed each part, which decides who may edit it
-- (record_edit_rights, migration 090): text_author_id and addendum_author_id, NULL
-- for nobody. They differ from writer_id after a mar (no text typer) and for an
-- addendum someone else placed. Revs are allocated in call order, not commit order, so a marker
-- can in principle pass a lower rev that commits a moment later and never show
-- that entry as new. Chat's id marker has the same narrow window.
WITH new_rev AS (
  SELECT nextval('laws_rumors_rev_seq') AS rev
),
ack AS (
  INSERT INTO player_laws_rumors_seen (player_id, laws_seen_rev)
  SELECT p.id, new_rev.rev
  FROM players p, new_rev
  WHERE p.id = sqlc.narg(writer_id)::BIGINT
    AND p.game_id = sqlc.arg(game_id)::BIGINT
    AND NOT EXISTS (
      SELECT 1 FROM laws l
      WHERE l.game_id = p.game_id AND l.is_active
        AND l.rev > COALESCE(
          (SELECT s.laws_seen_rev FROM player_laws_rumors_seen s WHERE s.player_id = p.id), 0)
    )
    AND NOT EXISTS (
      SELECT 1 FROM war_peace_proposals t JOIN wars w ON w.id = t.war_id
      WHERE w.game_id = p.game_id AND t.status = 'accepted'
        AND t.rev > COALESCE(
          (SELECT s.laws_seen_rev FROM player_laws_rumors_seen s WHERE s.player_id = p.id), 0)
    )
  ON CONFLICT (player_id) DO UPDATE
    SET laws_seen_rev = GREATEST(player_laws_rumors_seen.laws_seen_rev, EXCLUDED.laws_seen_rev)
)
INSERT INTO laws (game_id, text, addendum, origin_plan_id, signatory_id, display_order, rev,
                  text_author_id, addendum_author_id)
SELECT sqlc.arg(game_id)::BIGINT, sqlc.arg(text)::TEXT, sqlc.narg(addendum)::TEXT,
       sqlc.narg(origin_plan_id)::BIGINT, sqlc.narg(signatory_id)::BIGINT,
       sqlc.arg(display_order)::SMALLINT, new_rev.rev,
       sqlc.narg(text_author_id)::BIGINT, sqlc.narg(addendum_author_id)::BIGINT
FROM new_rev
RETURNING *;

-- name: ListLaws :many
SELECT * FROM laws WHERE game_id = $1 AND is_active = TRUE
ORDER BY display_order ASC, created_at ASC;

-- name: LockLaw :one
-- The law under its row lock, so two edits of one law (its two parts have two
-- typers) run one after the other. After holdGameOpen's lock on the game.
SELECT * FROM laws WHERE id = $1 FOR NO KEY UPDATE;

-- name: UpdateLawText :one
-- Writes the parts named (text when not NULL, the addendum when set_addendum) and
-- only if the editor may write each of them now: record_edit_rights, so an edit
-- can't race the row. No row back means nothing was written. An edit draws a
-- fresh rev, so the law counts as new to everyone whose marker is behind it
-- (migration 058); AckLawEdit then moves the editor's own.
UPDATE laws
SET text = COALESCE(sqlc.narg(text)::TEXT, text),
    addendum = CASE WHEN sqlc.arg(set_addendum)::BOOLEAN THEN sqlc.narg(addendum)::TEXT ELSE addendum END,
    rev = nextval('laws_rumors_rev_seq')
WHERE laws.id = sqlc.arg(id)::BIGINT
  AND (sqlc.narg(text)::TEXT IS NULL OR EXISTS (
    SELECT 1 FROM record_edit_rights r
    WHERE r.part = 'law_text' AND r.entry_id = laws.id AND r.player_id = sqlc.arg(editor_id)::BIGINT))
  AND (NOT sqlc.arg(set_addendum)::BOOLEAN OR EXISTS (
    SELECT 1 FROM record_edit_rights r
    WHERE r.part = 'law_addendum' AND r.entry_id = laws.id AND r.player_id = sqlc.arg(editor_id)::BIGINT))
RETURNING *;

-- name: AckLawEdit :exec
-- The editor's marker follows their own edit when they were otherwise caught up
-- (the law being edited is left out of that check), as CreateLaw does for its
-- writer. Run in the edit's transaction, only after it wrote.
INSERT INTO player_laws_rumors_seen (player_id, laws_seen_rev)
SELECT p.id, sqlc.arg(rev)::BIGINT
FROM players p
WHERE p.id = sqlc.arg(editor_id)::BIGINT
  AND p.game_id = sqlc.arg(game_id)::BIGINT
  AND NOT EXISTS (
    SELECT 1 FROM laws l
    WHERE l.game_id = p.game_id AND l.is_active AND l.id <> sqlc.arg(law_id)::BIGINT
      AND l.rev > COALESCE(
        (SELECT s.laws_seen_rev FROM player_laws_rumors_seen s WHERE s.player_id = p.id), 0)
  )
  AND NOT EXISTS (
    SELECT 1 FROM war_peace_proposals t JOIN wars w ON w.id = t.war_id
    WHERE w.game_id = p.game_id AND t.status = 'accepted'
      AND t.rev > COALESCE(
        (SELECT s.laws_seen_rev FROM player_laws_rumors_seen s WHERE s.player_id = p.id), 0)
  )
ON CONFLICT (player_id) DO UPDATE
  SET laws_seen_rev = GREATEST(player_laws_rumors_seen.laws_seen_rev, EXCLUDED.laws_seen_rev);

-- name: GetLawByID :one
SELECT * FROM laws WHERE id = $1;

-- ── Rumors ───────────────────────────────────────────────────────────

-- name: CreateRumor :one
-- writer_id is the player who wrote the rumor's text, whether or not the rumor
-- hides its source (source_player_id is the public attribution and may be NULL
-- for a hidden one; writer_id is not stored). author_id is who typed it, which
-- decides who may edit it (record_edit_rights): stored, and never serialized,
-- or a hidden source would be named. See CreateLaw for how the
-- writer's marker follows the rumor, and why that is part of this statement.
-- An unseen truth counts as unseen here: it shares the marker (migration 083).
WITH new_rev AS (
  SELECT nextval('laws_rumors_rev_seq') AS rev
),
ack AS (
  INSERT INTO player_laws_rumors_seen (player_id, rumors_seen_rev)
  SELECT p.id, new_rev.rev
  FROM players p, new_rev
  WHERE p.id = sqlc.narg(writer_id)::BIGINT
    AND p.game_id = sqlc.arg(game_id)::BIGINT
    AND NOT EXISTS (
      SELECT 1 FROM rumors l
      WHERE l.game_id = p.game_id AND l.is_active
        AND l.rev > COALESCE(
          (SELECT s.rumors_seen_rev FROM player_laws_rumors_seen s WHERE s.player_id = p.id), 0)
    )
    AND NOT EXISTS (
      SELECT 1 FROM truths t
      WHERE t.game_id = p.game_id
        AND t.rev > COALESCE(
          (SELECT s.rumors_seen_rev FROM player_laws_rumors_seen s WHERE s.player_id = p.id), 0)
    )
  ON CONFLICT (player_id) DO UPDATE
    SET rumors_seen_rev = GREATEST(player_laws_rumors_seen.rumors_seen_rev, EXCLUDED.rumors_seen_rev)
)
INSERT INTO rumors (game_id, text, target_asset_id, origin_plan_id, source_player_id, display_order, rev, author_id)
SELECT sqlc.arg(game_id)::BIGINT, sqlc.arg(text)::TEXT, sqlc.narg(target_asset_id)::BIGINT,
       sqlc.narg(origin_plan_id)::BIGINT, sqlc.narg(source_player_id)::BIGINT,
       sqlc.arg(display_order)::SMALLINT, new_rev.rev, sqlc.narg(author_id)::BIGINT
FROM new_rev
RETURNING *;

-- name: ListRumors :many
SELECT * FROM rumors WHERE game_id = $1 AND is_active = TRUE
ORDER BY display_order ASC, created_at ASC;

-- name: SetRumorSourceHidden :exec
-- Remove the source attribution from a rumor (Spread Rumors hide-source option).
UPDATE rumors SET source_player_id = NULL WHERE id = $1;

-- name: GetRumorByID :one
SELECT * FROM rumors WHERE id = $1;

-- name: UpdateRumorText :one
-- Writes only if the editor may edit it now (record_edit_rights), and draws a
-- fresh rev (an edit counts as new, migration 058). No row back means nothing was
-- written. AckRumorsEdit then moves the editor's own marker. rumors rows are
-- served whole to every player, so the typer column is never serialized.
UPDATE rumors
SET text = sqlc.arg(text)::TEXT,
    rev = nextval('laws_rumors_rev_seq')
WHERE rumors.id = sqlc.arg(id)::BIGINT
  AND EXISTS (
    SELECT 1 FROM record_edit_rights r
    WHERE r.part = 'rumor' AND r.entry_id = rumors.id AND r.player_id = sqlc.arg(editor_id)::BIGINT)
RETURNING *;

-- name: AckRumorsEdit :exec
-- AckLawEdit for the Rumors tab's one marker. The entry being edited (rumor_id or
-- truth_id) is left out of the "anything else unseen" check.
INSERT INTO player_laws_rumors_seen (player_id, rumors_seen_rev)
SELECT p.id, sqlc.arg(rev)::BIGINT
FROM players p
WHERE p.id = sqlc.arg(editor_id)::BIGINT
  AND p.game_id = sqlc.arg(game_id)::BIGINT
  AND NOT EXISTS (
    SELECT 1 FROM rumors l
    WHERE l.game_id = p.game_id AND l.is_active AND l.id IS DISTINCT FROM sqlc.narg(rumor_id)::BIGINT
      AND l.rev > COALESCE(
        (SELECT s.rumors_seen_rev FROM player_laws_rumors_seen s WHERE s.player_id = p.id), 0)
  )
  AND NOT EXISTS (
    SELECT 1 FROM truths t
    WHERE t.game_id = p.game_id AND t.id IS DISTINCT FROM sqlc.narg(truth_id)::BIGINT
      AND t.rev > COALESCE(
        (SELECT s.rumors_seen_rev FROM player_laws_rumors_seen s WHERE s.player_id = p.id), 0)
  )
ON CONFLICT (player_id) DO UPDATE
  SET rumors_seen_rev = GREATEST(player_laws_rumors_seen.rumors_seen_rev, EXCLUDED.rumors_seen_rev);

-- ── Truths ───────────────────────────────────────────────────────────

-- name: CreateTruth :one
-- A truth (migration 083): from Seek Answers, what the preparer learned before the
-- roll, a declared truth, or a truthful answer with its question; from Spread
-- Propaganda, the changes society undergoes. Listed on the Rumors tab under the
-- rumors, so it draws from the same sequence and counts against the same marker.
--
-- author_id is whoever typed it: the preparer, a Make Demands winner typing in
-- their stead, or the answering player. It is stored and never serialized; it
-- decides who may edit the truth, and their marker follows the truth, as a rumor
-- writer's does in CreateRumor. The
-- asker of a question did not type the answer, so it is new to them.
WITH new_rev AS (
  SELECT nextval('laws_rumors_rev_seq') AS rev
),
ack AS (
  INSERT INTO player_laws_rumors_seen (player_id, rumors_seen_rev)
  SELECT p.id, new_rev.rev
  FROM players p, new_rev
  WHERE p.id = sqlc.narg(author_id)::BIGINT
    AND p.game_id = sqlc.arg(game_id)::BIGINT
    AND NOT EXISTS (
      SELECT 1 FROM rumors l
      WHERE l.game_id = p.game_id AND l.is_active
        AND l.rev > COALESCE(
          (SELECT s.rumors_seen_rev FROM player_laws_rumors_seen s WHERE s.player_id = p.id), 0)
    )
    AND NOT EXISTS (
      SELECT 1 FROM truths t
      WHERE t.game_id = p.game_id
        AND t.rev > COALESCE(
          (SELECT s.rumors_seen_rev FROM player_laws_rumors_seen s WHERE s.player_id = p.id), 0)
    )
  ON CONFLICT (player_id) DO UPDATE
    SET rumors_seen_rev = GREATEST(player_laws_rumors_seen.rumors_seen_rev, EXCLUDED.rumors_seen_rev)
)
INSERT INTO truths (game_id, origin_plan_id, question, text, author_id, rev)
SELECT sqlc.arg(game_id)::BIGINT, sqlc.arg(origin_plan_id)::BIGINT,
       sqlc.narg(question)::TEXT, sqlc.arg(text)::TEXT, sqlc.narg(author_id)::BIGINT, new_rev.rev
FROM new_rev
RETURNING *;

-- name: ListTruths :many
-- A game's truths, oldest first. Public to the whole table. By id, not rev: an
-- edit draws a new rev and must not move the truth to the end.
SELECT * FROM truths WHERE game_id = $1 ORDER BY id ASC;

-- name: GetTruthByID :one
SELECT * FROM truths WHERE id = $1;

-- name: UpdateTruthText :one
-- UpdateRumorText for a truth. The question of an answer isn't editable.
UPDATE truths
SET text = sqlc.arg(text)::TEXT,
    rev = nextval('laws_rumors_rev_seq')
WHERE truths.id = sqlc.arg(id)::BIGINT
  AND EXISTS (
    SELECT 1 FROM record_edit_rights r
    WHERE r.part = 'truth' AND r.entry_id = truths.id AND r.player_id = sqlc.arg(editor_id)::BIGINT)
RETURNING *;

-- ── Who may edit (migration 090) ─────────────────────────────────────

-- name: ListEntryEditRights :many
-- The open parts of one entry and who may edit each. No rows: the entry's row is
-- past, so nobody can. parts keeps a law's id from matching a rumor's.
SELECT part, player_id FROM record_edit_rights
WHERE entry_id = sqlc.arg(entry_id)::BIGINT AND part = ANY(sqlc.arg(parts)::TEXT[]);

-- name: ListPlayerEditRights :many
-- Everything this player may edit now: what their record_editable ids are built
-- from.
SELECT part, entry_id FROM record_edit_rights
WHERE game_id = sqlc.arg(game_id)::BIGINT AND player_id = sqlc.arg(player_id)::BIGINT
ORDER BY part, entry_id;

-- ── "New" markers (migration 058) ────────────────────────────────────

-- name: GetLawsRumorsSeen :one
-- The viewer's markers. A player with no row reads 0 for the two lists
-- (everything is new to them), which is why this joins from players rather than
-- selecting from the markers table: it always returns a row for a real player.
-- rankings_seen_update (migration 064) rides along so /state needs no extra
-- read; it stays NULL for a player who has seen no rank update, and means
-- nothing to the two lists. tones_seen_rev (migration 068) rides along the same
-- way; 0 for a player with no row, which is right: topics start at rev 0.
SELECT COALESCE(s.laws_seen_rev, 0)::BIGINT   AS laws_seen_rev,
       COALESCE(s.rumors_seen_rev, 0)::BIGINT AS rumors_seen_rev,
       s.rankings_seen_update                 AS rankings_seen_update,
       COALESCE(s.tones_seen_rev, 0)::BIGINT  AS tones_seen_rev
FROM players p
LEFT JOIN player_laws_rumors_seen s ON s.player_id = p.id
WHERE p.id = $1;

-- name: MarkLawsSeen :one
-- Moves the viewer's laws marker forward to requested_rev and returns the
-- stored value. Monotonic (GREATEST: a late or replayed request can't move it
-- back) and clamped to the game's newest law or treaty rev (LEAST: a client can't mark
-- laws or treaties that don't exist yet seen). The mirror of UpdateReadMarker for chat.
INSERT INTO player_laws_rumors_seen (player_id, laws_seen_rev)
VALUES (
  sqlc.arg(player_id),
  LEAST(
    sqlc.arg(requested_rev)::BIGINT,
    GREATEST(
      COALESCE((SELECT max(l.rev) FROM laws l WHERE l.game_id = sqlc.arg(game_id) AND l.is_active), 0),
      -- Treaties share the Laws tab and its marker (migration 061).
      COALESCE((SELECT max(t.rev) FROM war_peace_proposals t JOIN wars w ON w.id = t.war_id
                WHERE w.game_id = sqlc.arg(game_id) AND t.status = 'accepted'), 0)
    )
  )
)
ON CONFLICT (player_id) DO UPDATE
  SET laws_seen_rev = GREATEST(player_laws_rumors_seen.laws_seen_rev, EXCLUDED.laws_seen_rev)
RETURNING laws_seen_rev;

-- name: MarkRumorsSeen :one
-- MarkLawsSeen for rumors: clamped to the game's newest rumor or truth rev.
INSERT INTO player_laws_rumors_seen (player_id, rumors_seen_rev)
VALUES (
  sqlc.arg(player_id),
  LEAST(
    sqlc.arg(requested_rev)::BIGINT,
    GREATEST(
      COALESCE((SELECT max(r.rev) FROM rumors r WHERE r.game_id = sqlc.arg(game_id) AND r.is_active), 0),
      -- Truths share the Rumors tab and its marker (migration 083).
      COALESCE((SELECT max(t.rev) FROM truths t WHERE t.game_id = sqlc.arg(game_id)), 0)
    )
  )
)
ON CONFLICT (player_id) DO UPDATE
  SET rumors_seen_rev = GREATEST(player_laws_rumors_seen.rumors_seen_rev, EXCLUDED.rumors_seen_rev)
RETURNING rumors_seen_rev;

-- name: MarkRankingsSeen :one
-- Moves the viewer's rank-update marker forward to requested_update and returns
-- the stored value (migration 064). Monotonic (GREATEST ignores the NULL of a
-- player who has seen none, so any value beats it; a late or replayed request
-- can't move it back) and clamped to latest_update (LEAST: a client can't mark an
-- update that hasn't landed). latest_update comes from the game, derived in Go
-- by latestRankingUpdate, never stored; the caller does not call this when no
-- update has landed. Two devices racing end at the higher value in either order.
INSERT INTO player_laws_rumors_seen (player_id, rankings_seen_update)
VALUES (
  sqlc.arg(player_id),
  LEAST(sqlc.arg(requested_update)::SMALLINT, sqlc.arg(latest_update)::SMALLINT)
)
ON CONFLICT (player_id) DO UPDATE
  SET rankings_seen_update = GREATEST(
    player_laws_rumors_seen.rankings_seen_update, EXCLUDED.rankings_seen_update)
RETURNING rankings_seen_update::SMALLINT AS rankings_seen_update;
